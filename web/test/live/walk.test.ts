// The walk against Unichain as it is now, on each of its endpoints alone: down to the pool's start, the same rows
// as the record holds up to its block; and the pool alone against the Lens one block before. Read only.
// A walk that a slow endpoint stopped is resumed, three times per endpoint at most (D-122).
// Run: pnpm --dir web run test:live
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, describe, it } from 'node:test'
import { decodeEventLog, numberToHex, toEventSelector } from 'viem'
import { readContract } from 'viem/actions'
import { aquaAbi, aquaPushedAbi } from '../../src/abi/aqua.ts'
import { lensAbi } from '../../src/abi/lens.ts'
import { atOneBlock } from '../../src/chain/client.ts'
import { AQUA, LENS, POOL_KEY, ROUTER, TOKENS, WALK_ENDPOINTS } from '../../src/chain/constants.ts'
import { poolAlone } from '../../src/log/alone.ts'
import { sameAnchor } from '../../src/log/anchor.ts'
import { filledLegs, readRecord, type RecordFile, type SwapRow } from '../../src/log/row.ts'
import { books, difference, type Pair } from '../../src/log/sums.ts'
import { walk, type Step } from '../../src/log/walk.ts'
import { patientWalk, RESUMES, slowness } from '../fixtures/resume.ts'

const file = JSON.parse(readFileSync(new URL('../../src/data/history.json', import.meta.url), 'utf8')) as RecordFile
const record = readRecord(file)
const figures = (r: SwapRow) =>
  ({ block: r.block, tx: r.tx, paid: r.paid, got: r.got, makerIn: r.makerIn, makerOut: r.makerOut, clean: r.clean })
const seen: Record<string, string | number>[] = []
const budgets = new Map(WALK_ENDPOINTS.map((url) => [url, { left: RESUMES }]))
const why = (error: unknown) => (error ? `${slowness(error) ?? 'not slowness'}: ${(error as Error).message.split('\n')[0]}` : '')

/** fetch, counted, with every fault printed: the walk itself says only that it stopped. */
function watched(url: string, count: () => void): typeof fetch {
  const host = new URL(url).host
  return async (input, init) => {
    count()
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: unknown[] }
    const started = performance.now()
    const fault = (what: string) => console.log(
      `fault: ${host} ${method} ${JSON.stringify(params).slice(0, 120)} after ${Math.round(performance.now() - started)} ms: ${what}`)
    try {
      const response = await fetch(input, init)
      const body = await response.clone().text()
      if (!response.ok || body.includes('"error"')) fault(`HTTP ${response.status} ${body.slice(0, 200)}`)
      return response
    } catch (error) {
      const { name, message, cause } = error as Error & { cause?: { code?: string } }
      fault(`${name} ${message} ${cause?.code ?? ''}`)
      throw error
    }
  }
}

describe('test_P303_walkLive', () => {
  after(() => console.table(seen))

  for (const url of WALK_ENDPOINTS) {
    it(`${new URL(url).host}: down to the start, the record’s rows`, { timeout: 120_000 }, async () => {
      let requests = 0
      let resumes = 0
      const fetchFn = watched(url, () => requests++)
      const budget = budgets.get(url)!
      const say = (line: string) => (resumes++, console.log(line))
      const steps: Step[] = []
      let from: Parameters<typeof walk>[0]['from']
      const started = performance.now()
      for (;;) {
        const result = await patientWalk(
          { urls: [url], fetchFn, from, known: () => null, onBlock: (s) => steps.push(s) }, budget, say)
        if (result.end === 'start') break
        assert.equal(result.end, 'limit', `the walk stopped at block ${result.rest?.block}: ${why(result.error)}`)
        from = result.rest!
      }
      const seconds = ((performance.now() - started) / 1000).toFixed(1)
      seen.push({ endpoint: new URL(url).host, blocks: steps.length, requests, resumes, seconds })
      const held = steps.filter((s) => s.anchor.block <= record.readAt.block)
      for (const step of held) assert.ok(sameAnchor(step.anchor, record.anchors.get(step.anchor.block)!), `block ${step.anchor.block}`)
      const rows = held.flatMap((s) => s.rows).sort((a, b) => Number(a.block - b.block) || a.logIndex - b.logIndex)
      assert.deepEqual(rows.map(figures), record.rows.map(figures))
    })

    it(`${new URL(url).host}: with nothing new, two requests`, async () => {
      let requests = 0
      let resumes = 0
      let read = 0
      const result = await patientWalk({
        urls: [url], fetchFn: watched(url, () => requests++), onBlock: () => read++,
        known: (next) => {
          const held = record.anchors.get(next.block)
          return held && sameAnchor(held, next) ? 'met' : null
        },
      }, budgets.get(url)!, (line) => {
        // The count below is of one walk: a resumed one starts again.
        resumes++
        requests = 0
        console.log(line)
      })
      assert.equal(result.end, 'met', why(result.error))
      // A swap since the record was written costs two more requests, and the ticks two more if a leg filled.
      assert.ok(read > 0 || requests === 2, `${requests} requests for nothing new`)
      seen.push({ endpoint: `${new URL(url).host}, from the record`, blocks: read, requests, resumes, seconds: '' })
    })
  }
})

describe('test_P303_poolAloneLive', () => {
  it('equals the Lens one block before, to the wei, for every recorded swap with a leg', { timeout: 60_000 }, async () => {
    const legged = record.rows.filter((r) => filledLegs(r.legs).length > 0 && r.filledInFull)
    assert.ok(legged.length >= 5)
    const { value, url } = await atOneBlock({ urls: WALK_ENDPOINTS })(async (client) => {
      const quotes = []
      for (const r of legged) {
        const asked = r.exactIn ? -r.paid : r.got
        quotes.push(await readContract(client, {
          address: LENS, abi: lensAbi, functionName: 'quote', args: [POOL_KEY, r.zeroForOne, asked], blockNumber: r.block - 1n,
        }))
      }
      return quotes
    })
    legged.forEach((r, i) => {
      const lens = r.exactIn ? value[i]!.poolOnlyOut : value[i]!.poolOnlyIn
      assert.deepEqual(poolAlone(r), { kind: 'figure', amount: lens }, `block ${r.block}`)
      console.log(`  block ${r.block}: pool alone ${lens}, the same from ${new URL(url).host}`)
    })
  })
})

describe('test_P303_booksLive', () => {
  it('each registered maker’s books balance at the head, or `Pushed` logs explain the difference', { timeout: 600_000 }, async () => {
    const newer: Step[] = []
    const read = atOneBlock({ urls: WALK_ENDPOINTS })
    const reached = await walk({
      onBlock: (s) => newer.push(s),
      known: (next) => (next.block <= record.readAt.block ? 'met' : null),
    })
    assert.equal(reached.end, 'met', why(reached.error))
    const head = reached.at!
    const rows = [...record.rows, ...newer.flatMap((s) => s.rows)]
    for (const slot of record.registry) {
      const { balances, block: since } = record.makers[slot.strategyHash]!
      const mine = books(balances, slot.strategyHash, rows, head)
      const { value: chain } = await read(async (client) => Promise.all(TOKENS.map(async (token) => (await readContract(client, {
        address: AQUA, abi: aquaAbi, functionName: 'rawBalances', args: [slot.maker, ROUTER, slot.strategyHash, token.address],
        blockNumber: head,
      }))[0])))
      const off = difference(mine, chain as Pair)
      console.log(`  ${slot.maker} at block ${head}: beyond what the swaps explain, ${off[0]} and ${off[1]}`)
      if (off[0] === 0n && off[1] === 0n) continue

      // Someone pushed tokens into the strategy: every push that is not part of a swap.
      const pushed: Pair = [0n, 0n]
      const swaps = new Set(rows.map((r) => r.tx))
      for (let at = since; at <= head; at += 1_000n) {
        const to = at + 999n < head ? at + 999n : head
        const { value: logs } = await read((client) => client.request({
          method: 'eth_getLogs',
          params: [{ address: AQUA, topics: [toEventSelector(aquaPushedAbi[0])], fromBlock: numberToHex(at), toBlock: numberToHex(to) }],
        }))
        for (const log of logs) {
          const { args } = decodeEventLog({ abi: aquaPushedAbi, data: log.data, topics: log.topics })
          const token = TOKENS.findIndex((t) => t.address.toLowerCase() === args.token.toLowerCase())
          if (args.strategyHash === slot.strategyHash && token >= 0 && !swaps.has(log.transactionHash!)) pushed[token] += args.amount
        }
      }
      assert.deepEqual(off, pushed)
    }
  })
})
