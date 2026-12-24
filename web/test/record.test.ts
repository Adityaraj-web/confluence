import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { difference, books } from '../src/log/sums.ts'
import { readRecord, type RecordFile } from '../src/log/row.ts'
import { STRATEGY } from '../src/chain/constants.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const now = read('../src/data/history.json')
const before = read('./fixtures/history-p302.json')

describe('test_P303_recordKept', () => {
  it('the first 13 events are what they were, less the new `pool`', () => {
    const kept = now.events.slice(0, 13).map((event: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'pool')))
    assert.deepEqual(kept, before.events)
  })

  it('the demo block is what it was', () => assert.deepEqual(now.demo, before.demo))

  it('each ConfluenceSwap has the pool’s part, and a verdict when a leg filled', () => {
    for (const e of now.events.filter((e: { name: string }) => e.name === 'ConfluenceSwap')) {
      assert.match(e.pool.sqrtPriceX96, /^\d+$/)
      const filled = e.args.legs.some((l: { status: number }) => l.status === 0)
      assert.equal(typeof e.pool.clean, filled ? 'boolean' : 'undefined', `block ${e.block}`)
    }
  })

  it('it says when the pool opened, when each maker joined and what each brought', () => {
    assert.deepEqual(now.opened, { block: 67_129_788, timestamp: 1_797_878_147 })
    const maker = now.makers[STRATEGY]
    assert.equal(maker.block, 67_129_812)
    assert.deepEqual(maker.balances, ['100000000000', '100000000000000000000000'])
    assert.equal(typeof now.times['67129812'], 'number')
    assert.equal(now.registry.length, 1)
  })

  it('it reads into rows, and the books balance from it', () => {
    const record = readRecord(now as RecordFile)
    assert.equal(record.rows.length >= 7, true)
    assert.equal(record.anchors.size, new Set(record.rows.map((r) => r.block)).size)
    const walk = read('./fixtures/walk.json')
    const chain: [bigint, bigint] = [BigInt(walk.maker.now[0]), BigInt(walk.maker.now[1])]
    assert.deepEqual(difference(books(record.makers[STRATEGY]!.balances, STRATEGY, record.rows, BigInt(walk.head)), chain), [0n, 0n])
  })
})
