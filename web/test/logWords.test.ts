import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { eventsOf, swapRows, type RawLog, type SwapRow } from '../src/log/row.ts'
import { poolAlone } from '../src/log/alone.ts'
import { driftPercent, headline, registryWords, underLine, waterFigures } from '../src/log/words.ts'

const walk = JSON.parse(readFileSync(new URL('./fixtures/walk.json', import.meta.url), 'utf8')) as { blocks: { block: number; logs: RawLog[] }[] }
const rows = swapRows(eventsOf(walk.blocks.flatMap((b) => b.logs))).map((r) => ({ ...r, clean: true }))
const at = (block: number) => rows.find((r) => r.block === BigInt(block))!
const under = (row: SwapRow, had = true) => underLine(row, poolAlone(row), had).text

describe('test_P303_words', () => {
  it('a row: paid rounded up in the last digit shown, got cut', () => {
    assert.equal(headline(at(67_137_473)), '1,000 mUSDC for 991.54 mMUMB')
    assert.equal(headline(at(67_143_046)), '1,011.07 mUSDC for 991.54 mMUMB')
  })

  it('a tiny amount keeps as many decimals as it needs', () => {
    assert.equal(headline(at(67_129_803)), '0.000001 mUSDC for 0 mMUMB')
    assert.equal(headline({ ...at(67_137_473), paid: 4_200n, got: 4_150_000_000_000_000n }), '0.0042 mUSDC for 0.0041 mMUMB')
  })

  it('more than the pool alone, or cheaper', () => {
    assert.equal(under(at(67_137_473)), '6.61 more than the pool alone')
    assert.equal(under(at(67_143_046)), '6.90 cheaper than the pool alone')
    assert.equal(underLine(at(67_137_473), { kind: 'figure', amount: at(67_137_473).got }, true).text, 'The same as the pool alone.')
    assert.equal(underLine(at(67_137_473), { kind: 'dry' }, true).text, 'The pool alone would have run dry.')
    assert.equal(underLine(at(67_137_473), { kind: 'none' }, true).text, '')
  })

  it('under 1, the gain has four decimals', () => {
    const row = at(67_137_473)
    assert.equal(underLine(row, { kind: 'figure', amount: row.got - 250_000_000_000_000_000n }, true).text, '0.2500 more than the pool alone')
  })

  it('no maker yet before the first registration ever; no maker then after one has left', () => {
    assert.equal(under(at(67_129_803), false), 'No maker yet.')
    assert.equal(under(at(67_129_803), true), 'No maker then.')
  })

  const sentences: [number, string][] = [
    [1, 'The maker’s fill failed.'],
    [2, 'The price was outside the maker’s limit.'],
    [3, 'The price moved too fast for the maker.'],
    [4, 'The maker couldn’t cover a fill.'],
    [5, 'The pool filled all of it.'],
    [6, 'The gas limit was too low for the maker’s part.'],
    [9, 'The pool filled all of it.'],
  ]
  for (const [status, text] of sentences) {
    it(`status ${status}: ${text}`, () => {
      const row = at(67_137_473)
      assert.equal(under({ ...row, legs: row.legs.map((l) => ({ ...l, status })) }), text)
    })
  }

  it('a lone pool swap', () => assert.equal(under({ ...at(67_129_803), before: null }), 'The pool filled all of it.'))

  it('registry rows', () => {
    const row = { what: 'evicted', reason: 0, again: false } as const
    assert.deepEqual(registryWords({ what: 'joins', again: false }), { head: 'A maker joins', sub: '', alarm: '' })
    assert.deepEqual(registryWords({ what: 'back', again: false }), { head: 'The maker is back', sub: '', alarm: '' })
    assert.deepEqual(registryWords({ what: 'leaves', again: false }), { head: 'A maker leaves', sub: '', alarm: '' })
    assert.deepEqual(registryWords({ what: 'changes', again: false }), { head: 'The maker changes its rules', sub: '', alarm: '' })
    assert.equal(registryWords(row).sub, 'A deeper maker took its place')
    assert.equal(registryWords({ ...row, reason: 1 }).sub, 'It had closed its strategy')
    assert.equal(registryWords({ ...row, reason: 2 }).sub, 'It had nothing left to fill with')
    assert.equal(registryWords({ ...row, again: true }).alarm, 'The second time in a day.')
    assert.equal(registryWords({ what: 'changes', again: true }).alarm, 'The second time in a day.')
  })

  it('the drift, as a percentage to the nearest 0.1', () => {
    assert.equal(driftPercent(300), '3%')
    assert.equal(driftPercent(100), '1%')
    assert.equal(driftPercent(250), '2.5%')
  })

  it('with no decimals on the water, what was paid is cut, as the reference does', () => {
    assert.deepEqual(waterFigures(at(67_143_046), 0), { maker: '557', pool: '454' })
  })

  it('the two figures on the water add up to what was paid: rounded up at 2 places, cut at 0; 1,000 random amounts', () => {
    // A fixed generator, so a failure repeats.
    let seed = 0x2545f491n
    const random = (below: bigint) => (seed = (seed * 6_364_136_223_846_793_005n + 1n) % (1n << 64n)) % below
    const number = (text: string) => BigInt(text.replace(/[,.]/g, ''))
    for (let i = 0; i < 1000; i++) {
      const zeroForOne = i % 2 === 0
      const one = 10n ** BigInt(zeroForOne ? 6 : 18)
      const paid = one + random(5_000n * one)
      const makerIn = random(paid)
      for (const places of [0, 2]) {
        const { maker, pool } = waterFigures({ ...at(67_137_473), zeroForOne, paid, makerIn, poolIn: paid - makerIn }, places)
        const step = one / 10n ** BigInt(places)
        const whole = places === 0 ? paid / step : (paid + step - 1n) / step
        assert.equal(number(maker) + number(pool), whole, `${paid} ${makerIn} at ${places}`)
        assert.equal(number(maker), makerIn / step)
      }
    }
  })
})
