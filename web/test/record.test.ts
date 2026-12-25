import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { STRATEGY } from '../src/chain/constants.ts'
import { readRecord, type RecordFile } from '../src/log/row.ts'
import { books, difference } from '../src/log/sums.ts'
import { FROZEN_FILE, frozenRecord } from './fixtures/frozen.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const now = read('../src/data/history.json')
const before = read('./fixtures/history-p302.json')
const walk = read('./fixtures/walk.json')

/** What Aqua held for the maker when the walk's fixture was taken, and at the block the frozen copy was read. */
const HELD = [
  { block: BigInt(walk.head), chain: [BigInt(walk.maker.now[0]), BigInt(walk.maker.now[1])] as [bigint, bigint] },
  { block: 67_400_788n, chain: [100_687_398_974n, 99_322_958_256_601_375_204_856n] as [bigint, bigint] },
]

/** Holds of the committed record at any length: nothing here counts what `history` may add. */
describe('test_P303_recordKept: the committed record', () => {
  it('parses into rows, one anchor a block, none newer than it was read at', () => {
    const record = readRecord(now as RecordFile)
    assert.equal(record.anchors.size, new Set(record.rows.map((r) => r.block)).size)
    for (const e of now.events) assert.match(e.tx, /^0x[0-9a-f]{64}$/)
    assert.ok(record.rows.every((r) => r.block <= record.readAt.block))
  })

  it('the first 13 events are what they were, less the new `pool`', () => {
    const kept = now.events.slice(0, 13).map((event: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'pool')))
    assert.deepEqual(kept, before.events)
  })

  it('the demo block is what it was', () => assert.deepEqual(now.demo, before.demo))

  it('it only grows: all that was in it at C4 is still there, in order', () => {
    assert.deepEqual(now.events.slice(0, FROZEN_FILE.events.length), FROZEN_FILE.events)
    assert.deepEqual(now.opened, FROZEN_FILE.opened)
    for (const [hash, maker] of Object.entries(FROZEN_FILE.makers!)) assert.deepEqual(now.makers[hash], maker)
  })

  it('each ConfluenceSwap has the pool’s part, and a verdict when a leg filled', () => {
    for (const e of now.events.filter((e: { name: string }) => e.name === 'ConfluenceSwap')) {
      assert.match(e.pool.sqrtPriceX96, /^\d+$/)
      const filled = e.args.legs.some((l: { status: number }) => l.status === 0)
      assert.equal(typeof e.pool.clean, filled ? 'boolean' : 'undefined', `block ${e.block}`)
    }
  })

  // The record holds no reading of the chain, and anyone may push tokens to a maker later: so the books are compared
  // at the blocks where Aqua was read. `history` and the live test compare the whole length against the chain.
  it('the books add up: what Aqua held at each block it was read, and no maker ever gives what it does not have', () => {
    const record = readRecord(now as RecordFile)
    const brought = record.makers[STRATEGY]!.balances
    for (const { block, chain } of HELD)
      assert.deepEqual(difference(books(brought, STRATEGY, record.rows, block), chain), [0n, 0n], `block ${block}`)
    for (const [hash, maker] of Object.entries(record.makers))
      for (const row of record.rows) {
        const { should } = books(maker.balances, hash as `0x${string}`, record.rows, row.block)
        assert.ok(should[0] >= 0n && should[1] >= 0n, `${hash} at block ${row.block}`)
      }
  })
})

describe('test_P303_recordKept: as it stood at C4', () => {
  it('seven swaps; when the pool opened, when the maker joined and what it brought', () => {
    assert.equal(frozenRecord.rows.length, 7)
    assert.deepEqual(FROZEN_FILE.opened, { block: 67_129_788, timestamp: 1_797_878_147 })
    const maker = FROZEN_FILE.makers![STRATEGY]!
    assert.equal(maker.block, 67_129_812)
    assert.deepEqual(maker.balances, ['100000000000', '100000000000000000000000'])
    assert.equal(typeof FROZEN_FILE.times!['67129812'], 'number')
    assert.equal(FROZEN_FILE.registry!.length, 1)
  })
})
