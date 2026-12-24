// scripts/scan.ts: what `history` writes the record from, and what the walk is checked against.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createClient, http } from 'viem'
import { unichain } from 'viem/chains'
import { scan } from '../scripts/scan.ts'
import { HOOK, POOL_ID, POOL_MANAGER } from '../src/chain/constants.ts'
import { readRecord, type RecordFile } from '../src/log/row.ts'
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
