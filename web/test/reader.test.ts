import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createReader } from '../src/chain/reader.ts'
import { AT_1000, encodeLens, quoterTooBig } from './fixtures/lens.ts'
import { answer, type Seen, type World } from './fixtures/rpc.ts'

const world: World = {
  lens: (amount) => encodeLens({
    ...AT_1000, amount, totalIn: amount, poolOnlyIn: amount,
    legIn: (AT_1000.legIn * amount) / AT_1000.amount,
  }),
  quoter: (amount) => (amount > 3_000_000_000n ? { revert: quoterTooBig() } : { out: AT_1000.totalOut }),
}

type Node = { head: bigint; fails?: boolean; hangs?: boolean; seen: Seen[] }
const URLS = ['https://a.example/', 'https://b.example/', 'https://c.example/']

function network(nodes: Partial<Node>[]) {
  const all = URLS.map((_, i): Node => ({ head: 100n, seen: [], ...nodes[i] }))
  const fetchFn = async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const node = all[URLS.indexOf(url.endsWith('/') ? url : `${url}/`)]!
    if (node.hangs)
      return new Promise<Response>((_, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    if (node.fails) return new Response('down', { status: 502 })
    const { id, method, params } = JSON.parse(String(init!.body))
    return Response.json({ jsonrpc: '2.0', id, ...answer(world, node.head, method, params ?? [], node.seen) })
  }
  return { nodes: all, reader: createReader({ urls: URLS, fetchFn: fetchFn as typeof fetch, timeout: 50 }) }
}

const calls = (n: Node) => n.seen.filter((s) => s.method === 'eth_call')

describe('test_P301_reader', () => {
  it('reads the Lens, the quoter and the strategies at one block, two behind the head', async () => {
    const { reader, nodes } = network([{ head: 105n }])
    const q = await reader.quote(1_000_000_000n, true)
    assert.equal(q.block, 103n)
    assert.equal(q.lens.totalOut, AT_1000.totalOut)
    assert.deepEqual(q.quoter, { ok: true, amountOut: AT_1000.totalOut })
    assert.equal(q.strategies[0]!.bandBps, 200)
    assert.equal(calls(nodes[0]!).length, 3)
    for (const c of calls(nodes[0]!)) assert.equal(c.block, 103n)
  })

  it('takes the quoter’s NotEnoughLiquidity as an answer, without asking another endpoint', async () => {
    const { reader, nodes } = network([{}])
    const q = await reader.quote(4_000_000_000n, true)
    assert.deepEqual(q.quoter, { ok: false, reason: 'notEnoughLiquidity' })
    assert.equal(nodes[1]!.seen.length, 0)
  })

  it('falls back, and asks the next endpoint only for a block it has', async () => {
    // The first endpoint is far ahead and fails after naming its head; the second lags five blocks behind it.
    const { reader, nodes } = network([{ head: 105n }, { head: 100n }])
    let first = true
    const lagging: World['lens'] = world.lens
    world.lens = (amount, zeroForOne) => {
      if (first) { first = false; throw new Error('the first endpoint drops the call') }
      return lagging(amount, zeroForOne)
    }
    try {
      const q = await reader.quote(1_000_000_000n, true)
      assert.equal(q.url, URLS[1])
      assert.equal(q.block, 98n)
      for (const c of calls(nodes[1]!)) assert.equal(c.block, 98n)
    } finally {
      world.lens = lagging
    }
  })

  it('moves on after no answer in time, and stays with the endpoint that answered', async () => {
    const { reader, nodes } = network([{ hangs: true }, {}])
    assert.equal((await reader.quote(1_000_000_000n, true)).url, URLS[1])
    assert.equal((await reader.quote(1_000_000_000n, true)).url, URLS[1])
    assert.equal(nodes[2]!.seen.length, 0)
  })

  it('rejects when every endpoint fails', async () => {
    const { reader } = network([{ fails: true }, { fails: true }, { fails: true }])
    await assert.rejects(reader.quote(1_000_000_000n, true))
  })

  it('reads the ladder as 60 quotes in two Multicall3 calls at one block', async () => {
    const { reader, nodes } = network([{ head: 200n }])
    const ladder = await reader.ladder(true)
    assert.equal(ladder.block, 198n)
    assert.equal(ladder.rungs.length, 60)
    assert.equal(ladder.rungs[0]!.amount, 50_000_000n)
    assert.equal(ladder.rungs[59]!.amount, 3_000_000_000n)
    assert.equal(ladder.rungs[59]!.lens.totalIn, 3_000_000_000n)
    assert.deepEqual(calls(nodes[0]!).map((c) => c.amounts.length), [30, 30])
    for (const c of calls(nodes[0]!)) assert.equal(c.block, 198n)
    const reverse = await reader.ladder(false)
    assert.equal(reverse.rungs[0]!.amount, 50n * 10n ** 18n)
  })
})
