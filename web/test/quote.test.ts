import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { sliderEnd, makerShare, toView, type QuoteView } from '../src/chain/quote.ts'
import { decodeLens, decodeQuoterRevert, type QuoterResult } from '../src/chain/reader.ts'
import { gainLine, plain } from '../src/chain/status.ts'
import { AT_1000, AT_2000, encodeLens, makerOut, quoterOtherRevert, quoterTooBig, type Fill } from './fixtures/lens.ts'

const MUSDC = { symbol: 'mUSDC', decimals: 6 }
const TRY = 3_000_000_000n

const view = (f: Fill, quoter: QuoterResult | undefined = { ok: true, amountOut: f.totalOut }): QuoteView => {
  const v = toView({ amount: f.amount, zeroForOne: true, lens: decodeLens(encodeLens(f)), quoter, tryAtMost: TRY })
  assert.ok(v)
  return v
}
const says = (v: QuoteView) => plain(gainLine(v, MUSDC, 18))
const bold = (v: QuoteView) => gainLine(v, MUSDC, 18).flatMap((p) => (typeof p === 'string' ? [] : [p.b]))

describe('test_P301_quoteCases', () => {
  it('decodes the Lens without its gainBps', () => {
    const lens = decodeLens(encodeLens(AT_1000))
    assert.equal(lens.totalOut, AT_1000.totalOut)
    assert.equal(lens.legs[0]!.amountOut, AT_1000.legOut)
    assert.equal(lens.legs[0]!.status, 0)
    assert.equal(lens.snapTick, 276104)
    assert.equal('gainBps' in lens, false)
  })

  it('normal: total, both streams, the gain and the better price', () => {
    const v = view(AT_1000)
    assert.ok(v.kind === 'normal')
    assert.equal(v.totalOut, 970027437255456339666n)
    assert.equal(v.makerOut, 534425504640656820177n)
    assert.equal(v.poolOut, 970027437255456339666n - 534425504640656820177n)
    assert.equal(v.more, 6393418793947460702n)
    assert.equal(v.betterBps, 66n)
    assert.equal(says(v), '6.39 more than the pool alone would give: a 0.66% better price.')
    assert.deepEqual(bold(v), ['6.39 more'])
    assert.ok(Math.abs(makerShare(v)! - 0.55094) < 1e-5)
  })

  it('normal: a gain under one token has four decimals, and one that cuts to nothing says so', () => {
    const half = view({ ...AT_1000, poolOnlyOut: AT_1000.totalOut - 5n * 10n ** 17n })
    assert.equal(says(half), '0.5000 more than the pool alone would give: a 0.05% better price.')
    const none = view({ ...AT_1000, poolOnlyOut: AT_1000.totalOut - 3n })
    assert.equal(says(none), 'The same as the pool alone would give.')
  })

  it('pool alone runs dry: no percentage, ever', () => {
    const v = view(AT_2000)
    assert.ok(v.kind === 'poolDry')
    assert.equal(v.dryAt, 1_684_281_016n)
    assert.equal(says(v), 'The pool alone would run dry at 1,684 mUSDC. With the maker, all 2,000 goes through.')
    assert.deepEqual(bold(v), ['1,684 mUSDC'])
    for (const amount of [1_700_000_000n, 2_500_000_000n, 3_000_000_000n])
      assert.equal(says(view({ ...AT_2000, amount, totalIn: amount })).includes('%'), false)
  })

  it('too big for both: the quoter says so, whatever the Lens claims', () => {
    const quoter = decodeQuoterRevert(quoterTooBig())
    assert.deepEqual(quoter, { ok: false, reason: 'notEnoughLiquidity' })
    const big: Fill = { ...makerOut(AT_2000, 8), amount: 4_000_000_000n, totalIn: 1_684_281_016n }
    for (const fill of [big, { ...big, totalIn: big.amount }]) {
      const v = view(fill, quoter)
      assert.ok(v.kind === 'tooBig')
      assert.equal(v.tryAtMost, TRY)
      assert.equal(says(v), 'That is more than the pool and the maker can fill right now. Try 3,000 or less.')
      assert.equal(makerShare(v), null)
    }
  })

  it('too big, seen on a ladder value: the Lens did not fill the amount', () => {
    const fill: Fill = { ...makerOut(AT_2000, 8), totalIn: 1_684_281_016n }
    const v = toView({ amount: fill.amount, zeroForOne: true, lens: decodeLens(encodeLens(fill)), tryAtMost: TRY })
    assert.equal(v?.kind, 'tooBig')
  })

  it('a failed read keeps the last numbers: any other revert, or a plan that ran out of gas', () => {
    assert.throws(() => decodeQuoterRevert(quoterOtherRevert()), /quoter reverted/)
    const lens = decodeLens(encodeLens({ ...AT_1000, planCode: 6 }))
    assert.equal(toView({ amount: AT_1000.amount, zeroForOne: true, lens, tryAtMost: TRY }), null)
  })

  it('past the pool walk: the quoter’s total, one stream', () => {
    const v = view({ ...AT_1000, poolExact: false }, { ok: true, amountOut: 900n * 10n ** 18n })
    assert.ok(v.kind === 'pastWalk')
    assert.equal(v.totalOut, 900n * 10n ** 18n)
    assert.equal(says(v), '')
    assert.equal(makerShare(v), 0)
  })

  it('quotes disagree and the quoter gives the pool-alone figure: the maker is out', () => {
    const v = view(AT_1000, { ok: true, amountOut: AT_1000.poolOnlyOut })
    assert.ok(v.kind === 'makerOut')
    assert.equal(v.reason, 'wouldFail')
    assert.equal(v.totalOut, AT_1000.poolOnlyOut)
    assert.equal(says(v), 'The maker’s fill would fail right now, so the pool fills all of it.')
    assert.equal(makerShare(v), 0)
  })

  it('quotes disagree otherwise: the quoter’s total and no split', () => {
    const v = view(AT_1000, { ok: true, amountOut: 965n * 10n ** 18n })
    assert.ok(v.kind === 'noSplit')
    assert.equal(v.totalOut, 965n * 10n ** 18n)
    assert.equal(says(v), '')
    assert.equal(makerShare(v), null)
  })

  it('maker out: the sentence comes from the status code', () => {
    const cases = [
      [2, 'band', 'The price is outside the maker’s limit, so the pool fills all of it.'],
      [3, 'drift', 'The price moved too fast for the maker, so the pool fills all of it.'],
      [4, 'underfunded', 'The maker can’t cover a fill right now, so the pool fills all of it.'],
      [5, 'other', 'The pool fills all of it.'],
      [8, 'other', 'The pool fills all of it.'],
      [9, 'other', 'The pool fills all of it.'],
    ] as const
    for (const [status, reason, sentence] of cases) {
      const v = view(makerOut(AT_1000, status))
      assert.ok(v.kind === 'makerOut', `status ${status}`)
      assert.equal(v.reason, reason)
      assert.equal(v.totalOut, AT_1000.poolOnlyOut)
      assert.equal(says(v), sentence)
      assert.equal(makerShare(v), 0)
    }
  })
})

describe('test_P301_sliderEndFollowsLadder', () => {
  const ladder = (fullUpTo: bigint) =>
    Array.from({ length: 60 }, (_, i) => {
      const amount = BigInt(i + 1) * 50_000_000n
      return { amount, lens: { totalIn: amount <= fullUpTo ? amount : fullUpTo } }
    })
  it('ends at 3,000 when every step fills', () => assert.equal(sliderEnd(ladder(5_000_000_000n)), 3_000_000_000n))
  it('shortens when the last steps do not fill', () =>
    assert.equal(sliderEnd(ladder(2_870_000_000n)), 2_850_000_000n))
})
