import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseAmount, cut, cutUp } from '../src/chain/format.ts'
import { toOutView, type ExactOutView } from '../src/chain/quote.ts'
import { decodeLens } from '../src/chain/reader.ts'
import { outLine, plain } from '../src/chain/status.ts'
import { parts } from '../src/swap/parts.ts'
import { parseQuery } from '../src/swap/query.ts'
import { encodeLens, type Fill } from './fixtures/lens.ts'

const MUSDC = { symbol: 'mUSDC', decimals: 6 }
const MMUMB = { symbol: 'mMUMB', decimals: 18 }
const E18 = 10n ** 18n

// The exact-out quote of Dec 22 (block 67229725): the live pair; the pool-alone figure is a fixture's.
const ASK: Fill = {
  amount: 991549859869719173233n, totalIn: 1022310748n, totalOut: 991549859869719173233n,
  legIn: 563240876n, legOut: 546291174301111948639n, status: 0,
  poolOnlyIn: 1029000001n, poolOnlyOut: 991549859869719173233n, poolExact: true, planCode: 0,
}
const view = (f: Fill, quoter: { ok: true; amount: bigint } | { ok: false } = { ok: true, amount: f.totalIn }) =>
  toOutView({
    amount: f.amount, zeroForOne: true, lens: decodeLens(encodeLens(f)), outDecimals: 18,
    quoter: quoter.ok ? quoter : { ok: false, reason: 'notEnoughLiquidity' },
  })
const must = (v: ExactOutView | null): ExactOutView => {
  assert.ok(v)
  return v
}

describe('test_P302_quoteExactOut', () => {
  it('normal: pay, both parts, what the pool alone would have cost', () => {
    const v = must(view(ASK))
    assert.ok(v.kind === 'normal')
    assert.equal(v.totalIn, 1022310748n)
    assert.equal(v.makerIn, 563240876n)
    assert.equal(v.poolIn, 1022310748n - 563240876n)
    assert.equal(v.less, 1029000001n - 1022310748n)
    assert.equal(v.betterBps, (6689253n * 10_000n) / 1029000001n)
    assert.equal(plain(outLine(v, MUSDC, MMUMB)),
      '6.68 less than the pool alone would cost: a 0.65% better price.')
  })

  it('a difference that shows as nothing is said plainly', () => {
    const v = must(view({ ...ASK, poolOnlyIn: ASK.totalIn + 1n }))
    assert.equal(plain(outLine(v, MUSDC, MMUMB)), 'The same as the pool alone would cost.')
  })

  it('maker out, by status', () => {
    const v = must(view({ ...ASK, legIn: 0n, legOut: 0n, status: 2 }))
    assert.ok(v.kind === 'makerOut' && v.reason === 'band')
    assert.equal(plain(outLine(v, MUSDC, MMUMB)), 'The price is outside the maker’s limit, so the pool fills all of it.')
  })

  it('past the pool’s end: up to the Lens’s poolOnlyOut, cut to a whole token', () => {
    const past: Fill = {
      amount: 1700n * E18, totalIn: 1684281016n, totalOut: 1609843045918060772176n, legIn: 0n, legOut: 0n, status: 8,
      poolOnlyIn: 1684281016n, poolOnlyOut: 1609843045918060772176n, poolExact: false, planCode: 0,
    }
    const v = must(view(past, { ok: false }))
    assert.ok(v.kind === 'pastEnd')
    assert.equal(v.upTo, 1609n * E18)
    assert.equal(plain(outLine(v, MUSDC, MMUMB)), 'You can ask for up to 1,609 mMUMB. To get more, type what you pay.')
  })

  it('the quoter and the Lens differ: a failed fill, or no split', () => {
    const failed = must(view(ASK, { ok: true, amount: ASK.poolOnlyIn }))
    assert.ok(failed.kind === 'makerOut' && failed.reason === 'wouldFail')
    const other = must(view(ASK, { ok: true, amount: ASK.totalIn + 5n }))
    assert.ok(other.kind === 'noSplit' && other.totalIn === ASK.totalIn + 5n)
  })

  it('past the walk, and a plan that ran out of gas', () => {
    assert.equal(must(view({ ...ASK, poolExact: false })).kind, 'pastWalk')
    assert.equal(view({ ...ASK, planCode: 6 }), null)
  })

  it('what is paid is rounded up, what is got is cut', () => {
    assert.equal(cutUp(1022310748n, 6, 4), '1,022.3108')
    assert.equal(cutUp(1022310000n, 6, 4), '1,022.3100')
    assert.equal(cutUp(1n, 18, 4), '0.0001')
    assert.equal(cut(991549859869719173233n, 18, 4), '991.5498')
  })
})

describe('test_P302_partsAddUp', () => {
  it('the maker’s part cut to 2 decimals and the pool’s the rest, 1,000 random amounts, both directions', () => {
    let seed = 7n
    const random = (below: bigint) => (seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n)) % below
    for (let i = 0; i < 1000; i++) {
      for (const [decimals, places] of [[6, 4], [18, 4], [6, 0], [18, 18]] as const) {
        const total = cut(1n + random(5000n * 10n ** BigInt(decimals)), decimals, places).replaceAll(',', '')
        const shown = parseAmount(total, decimals)
        if (shown === null) continue
        const maker = random(shown + 1n)
        const p = parts(total, maker, decimals)
        const sum = (parseAmount(p.maker, decimals) ?? 0n) + (parseAmount(p.pool, decimals) ?? 0n)
        assert.equal(sum, shown, `${total} = ${p.maker} + ${p.pool}`)
        assert.match(p.maker, /\.\d\d$/)
      }
    }
  })
})

describe('the two query parameters', () => {
  it('one of the two symbols and a strict amount; anything else is ignored', () => {
    assert.deepEqual(parseQuery('?pay=mUSDC&amount=1000'), { zeroForOne: true, text: '1000' })
    assert.deepEqual(parseQuery('?pay=mMUMB&amount=1614.019888732665784448'), { zeroForOne: false, text: '1614.019888732665784448' })
    for (const bad of ['', '?pay=ETH&amount=1', '?amount=1e9', '?amount=-1', '?amount=0', '?to=0x1234', '?pay=musdc'])
      assert.deepEqual(parseQuery(bad), { zeroForOne: true, text: '1,000' }, bad)
  })
})
