import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { eventsOf, swapRows, type RawLog } from '../src/log/row.ts'
import { books, difference, feesEarned, gainOf, makerPercent, totals } from '../src/log/sums.ts'
import { poolAlone } from '../src/log/alone.ts'
import { STRATEGY } from '../src/chain/constants.ts'

const walk = JSON.parse(readFileSync(new URL('./fixtures/walk.json', import.meta.url), 'utf8')) as {
  blocks: { block: number; logs: RawLog[] }[]
  maker: { start: [string, string]; now: [string, string] }
}
const rows = swapRows(eventsOf(walk.blocks.flatMap((b) => b.logs))).map((r) => ({ ...r, clean: true }))
const pair = (v: [string, string]): [bigint, bigint] => [BigInt(v[0]), BigInt(v[1])]
const start = pair(walk.maker.start)
const chain = pair(walk.maker.now)

describe('test_P303_books', () => {
  it('starting balances plus the rows equal what Aqua holds, to the last digit', () => {
    const mine = books(start, STRATEGY, rows)
    assert.deepEqual(start, [100_000_000_000n, 100_000n * 10n ** 18n])
    assert.deepEqual(mine.should, chain)
    assert.deepEqual(mine.should, [100_549_531_869n, 99_458_735_005_502_398_294_675n])
    assert.deepEqual(difference(mine, chain), [0n, 0n])
  })

  it('a token pushed by someone else shows as the difference', () => {
    assert.deepEqual(difference(books(start, STRATEGY, rows), [chain[0] + 25_000_000n, chain[1]]), [25_000_000n, 0n])
  })

  it('one row left out is noticed', () => {
    for (const row of rows.filter((r) => r.makerIn > 0n)) {
      const [a, b] = difference(books(start, STRATEGY, rows.filter((r) => r !== row)), chain)
      assert.ok(a !== 0n && b !== 0n, `block ${row.block}`)
    }
  })

  it('only the rows up to the block the balances were read at', () => {
    const upTo = rows[2]!.block
    assert.deepEqual(books(start, STRATEGY, rows, upTo).should, books(start, STRATEGY, rows.slice(0, 3)).should)
  })

  it('another strategy’s books are its own', () => {
    assert.deepEqual(books(start, `0x${'bb'.repeat(32)}`, rows).should, start)
  })

  it('fees earned are each fill’s fee as the guard rounds it', () => {
    const fees = feesEarned(rows, STRATEGY, 3_000_000)
    const up = (x: bigint) => (x * 3_000_000n + 999_999_999n) / 1_000_000_000n
    const by = (zeroForOne: boolean) => rows.filter((r) => r.zeroForOne === zeroForOne && r.makerIn > 0n).reduce((s, r) => s + up(r.makerIn), 0n)
    assert.deepEqual(fees, [by(true), by(false)])
  })
})

describe('test_P303_books: the totals', () => {
  it('swaps, the maker’s share on the mUSDC side, and one sum per token', () => {
    const all = totals(rows)
    assert.equal(all.swaps, 6)
    const usdc = (r: (typeof rows)[number]) => (r.zeroForOne ? [r.makerIn, r.paid] : [r.makerOut, r.got])
    const [mine, whole] = rows.reduce(([m, w], r) => [m + usdc(r)[0]!, w + usdc(r)[1]!], [0n, 0n])
    assert.deepEqual(all.maker, [mine, whole])
    assert.equal(makerPercent(all), Number((mine * 100n) / whole))
    const gains: [bigint, bigint] = [0n, 0n]
    for (const r of rows) {
      const g = gainOf(r, poolAlone(r))
      if (g) gains[g.token] += g.amount
    }
    assert.deepEqual(all.gain, gains)
    assert.ok(all.gain[0] > 0n && all.gain[1] > 0n)
  })

  it('the 21 December swap: 6.6157 mMUMB more, 0.67% better', () => {
    const row = rows.find((r) => r.block === 67_137_473n)!
    assert.deepEqual(gainOf(row, poolAlone(row)), { amount: 6_615_665_327_148_622_106n, token: 1, bps: 67n })
  })

  it('nothing to add up: 0%', () => assert.equal(makerPercent(totals([])), 0))
})
