// scripts/scan.ts: what `history` writes the record from, and what the walk is checked against.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createClient, http } from 'viem'
import { unichain } from 'viem/chains'
import { disagreement, scan, scanHead } from '../scripts/scan.ts'
import { HOOK, POOL_ID, POOL_MANAGER } from '../src/chain/constants.ts'
import { readRecord, type RecordFile, type SwapRow } from '../src/log/row.ts'
import { walk } from '../src/log/walk.ts'
import { Node, OTHER_POOL, URLS, otherPool, type Block } from './fixtures/node.ts'

const clientOf = (node: Node) =>
  createClient({ chain: unichain, transport: http(URLS[0], { fetchFn: node.fetchFn, retryCount: 0 }) })
const json = (value: unknown) => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v)))
const scanOf = async (node: Node) => json(await scan(clientOf(node), 100n, 200n, 0))
const history = JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as RecordFile
const CHAIN: Block[] = [{ block: 100 }, { block: 120 }]

describe('test_P303_thisPool: nothing of another pool on the hook gets in', () => {
  it('a swap and a MakerRegistered on another pool change nothing the scan finds', async () => {
    const node = new Node(CHAIN)
    // In a block of their own, and in the same block and transaction as one of ours.
    node.extra = [...otherPool(110), ...otherPool(120)]
    const got = await scanOf(node)
    assert.deepEqual(got, await scanOf(new Node(CHAIN)))
    assert.equal(got.length, 4)
    const filter = node.log.find((r) => r.method === 'eth_getLogs')!.params![0] as { address: string[]; topics: unknown[] }
    assert.deepEqual([filter.address, filter.topics], [[HOOK, POOL_MANAGER], [null, [POOL_ID]]])
  })

  it('nor anything readRecord reads', () => {
    const registered = history.events.find((e) => e.name === 'MakerRegistered')!
    const theirs = (e: RecordFile['events'][number], args: object = {}) =>
      ({ ...e, logIndex: e.logIndex + 100, args: { ...(e.args as object), poolId: OTHER_POOL, ...args } })
    const events = [
      ...history.events,
      ...history.events.filter((e) => e.block === 67_137_473).map((e) => theirs(e)),
      theirs(registered, { maker: `0x${'88'.repeat(20)}`, strategyHash: `0x${'99'.repeat(32)}` }),
    ].sort((a, b) => a.block - b.block || a.logIndex - b.logIndex)
    assert.deepEqual(readRecord({ ...history, events }), readRecord(history))
  })
})

const walkOf = async (node: Node) => {
  const rows: SwapRow[] = []
  await walk({ urls: URLS, fetchFn: node.fetchFn, known: () => null, onBlock: (step) => void rows.push(...step.rows) })
  return rows.sort((a, b) => Number(a.block - b.block) || a.logIndex - b.logIndex)
}
const figures = (rows: readonly SwapRow[]) =>
  rows.map((r) => [r.block, r.logIndex, r.tx, r.paid, r.got, r.makerIn, r.before === null])

describe('test_P303_loneSwap: a swap of ours that the hook did not report', () => {
  const cases: [string, Block][] = [
    ['alone in its block', { block: 120, lone: [0] }],
    ['as the second swap of its block', { block: 120, swaps: 2, lone: [1] }],
  ]
  for (const [where, block] of cases) {
    it(`${where}: stored, read back as a row the pool filled alone, and the walk agrees`, async () => {
      const node = new Node([{ block: 100 }, block])
      const events = await scanOf(node)
      assert.equal(events.filter((e: { name: string }) => e.name === 'Swap').length, 1)
      const record = readRecord({ ...history, events })
      const lone = record.rows.at(-1)!
      assert.deepEqual([lone.before, lone.legs, lone.paid, lone.got],
        [null, [], 1_000_000_000n, 445_000_000_000_000_000_000n])
      const walked = await walkOf(node)
      assert.equal(disagreement(events, walked), null)
      assert.deepEqual(figures(walked), figures(record.rows))
    })
  }

  it('one of two swaps of a block missing from either side is seen', async () => {
    const node = new Node([{ block: 120, swaps: 2 }])
    const events = await scanOf(node)
    const walked = await walkOf(node)
    assert.equal(disagreement(events, walked), null)
    assert.match(disagreement(events, walked.slice(0, 1))!, /only the scan: block 120/)
    assert.match(disagreement(events.slice(0, 2), walked)!, /only the walk: block 120/)
  })
})

describe('test_P303_scanHead', () => {
  it('history reads to two blocks behind the head, as every read does (D-64)', async () => {
    const head = await scanHead(clientOf(new Node(CHAIN, 1_000)))
    assert.deepEqual([head.number, head.timestamp], [998n, 1_790_000_998n])
  })
})
