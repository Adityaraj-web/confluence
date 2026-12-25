// Every sentence on /lab (P3-04, C3), from states the port works out: the reference's own where it has one.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseAmount } from '../src/chain/format.ts'
import type { Checked } from '../src/lab/run.ts'
import { opening, startFrom, stateOf, takeOut, withAmount, withDepth, type Lab } from '../src/lab/model.ts'
import { split } from '../src/lab/split.ts'
import {
  aloneLabel, axisLine, checkWords, gainLine, holdsWords, limitLabel, makerName, nothingWords, poolLabel, sceneLabel,
  slipRows, takeOutName, waterFigures, whenLine,
} from '../src/lab/words.ts'
import { frozenRecord } from './fixtures/frozen.ts'

const tx = (start: string) => frozenRecord.rows.find((r) => r.tx.startsWith(start))!.tx
const USDC = 1_000_000n
const MUMB = 1_000_000_000_000_000_000n
const open = () => opening().lab
const usdc = (lab: Lab, n: bigint) => withAmount(lab, n * USDC)
const maker = (id: number, x: bigint, y: bigint) => ({ id, x: x * USDC, y: y * MUMB, base: { x: x * USDC, y: y * MUMB } })
const three = (): Lab => ({ ...usdc(open(), 2_000n), makers: [maker(1, 100_000n, 100_000n), maker(2, 60_000n, 60_000n), maker(3, 30_000n, 30_000n)] })
const mumbIn = () => startFrom(frozenRecord, tx('0xf2181a61'))!.lab

const gain = (lab: Lab) => {
  const { before, bold, after } = gainLine(split(stateOf(lab)), lab)
  return `${before}[${bold}]${after}`
}
const slip = (lab: Lab) => slipRows(split(stateOf(lab)), lab).map((r) => `${r.k} | ${r.v}${r.c && ` (${r.c})`}`)

describe('test_P304_words: the lab', () => {
  it('the heading’s line, the axis and the names, in both directions', () => {
    assert.equal(whenLine(null), 'This is the pool on the day it opened.')
    assert.equal(whenLine(startFrom(frozenRecord, tx('0xbd479a51'))!.timestamp), 'This is the pool on 24 December.')
    assert.equal(axisLine(true), 'What the next mUSDC buys, in mMUMB')
    assert.equal(axisLine(false), 'What the next mMUMB buys, in mUSDC')
    assert.deepEqual([makerName(0, 1), makerName(0, 2), makerName(2, 3)], ['The maker', 'Maker 1', 'Maker 3'])
    assert.deepEqual([takeOutName(0, 1), takeOutName(1, 2)], ['Take the maker out', 'Take maker 2 out'])
    assert.equal(holdsWords(2_500, true, false), '2,500 mMUMB')
    assert.equal(holdsWords(100_000, false, false), '100,000 mUSDC')
    assert.equal(holdsWords(100_000, true, true), '100,000')
    assert.deepEqual([0, 1, 3].map(sceneLabel), ['No maker and the pool.', '1 maker and the pool.', '3 makers and the pool.'])
  })

  it('the labels in the drawing', () => {
    assert.deepEqual([poolLabel(false, false), poolLabel(false, true), poolLabel(true, false), poolLabel(true, true)],
      ['the pool ends', 'alone, it runs dry', 'pool ends', 'runs dry'])
    assert.equal(limitLabel(200, false), '2% limit')
    assert.equal(limitLabel(50, false), '0.5% limit')
    assert.equal(limitLabel(500, true), '5% limit, higher up')
    assert.deepEqual([aloneLabel(200), aloneLabel(100), aloneLabel(40)], ['the pool alone', 'alone', ''])
  })

  it('more than the pool alone: the reference’s three states', () => {
    assert.equal(gain(open()), '[6.61 more] than the pool alone would give: a 0.67% better price.')
    assert.deepEqual(slip(open()), [
      'from the maker | 546.6538 mMUMB (j)', 'from the pool | 444.8959 mMUMB (s)', 'Price with fees | 0.9915 mMUMB per mUSDC',
    ])
    const from24 = startFrom(frozenRecord, tx('0xbd479a51'))!.lab
    assert.equal(gain(from24), '[0.4124 more] than the pool alone would give: a 0.16% better price.')
    assert.equal(gain(three()), '[33.14 more] than the pool alone would give: a 1.70% better price.')
    assert.deepEqual(slip(three()), [
      'from maker 1 | 729.3894 mMUMB (j)', 'from maker 2 | 437.6336 mMUMB (j)', 'from maker 3 | 218.8168 mMUMB (j)',
      'from the pool | 593.6159 mMUMB (s)', 'Price with fees | 0.9897 mMUMB per mUSDC',
    ])
  })

  it('the pool alone would run dry', () => {
    assert.equal(gain(usdc(open(), 4_000n)), 'The pool alone would run dry at [2,586 mUSDC].')
  })

  it('a swap that goes through short, with and without a maker (D-144)', () => {
    assert.equal(gain(usdc(open(), 10_000n)),
      '[Only 2,586 of 10,000 goes through.] The best split would ask the pool for more than it holds, so the hook leaves it all to the pool.')
    // The maker's part was dropped, which the sentence says: no row repeats it.
    assert.deepEqual(slip(usdc(open(), 10_000n)).map((r) => r.split(' | ')[0]), ['from the pool', 'Price with fees'])
    const none = takeOut(usdc(open(), 4_000n), 1)
    assert.equal(gain(none), '[Only 2,586 of 4,000 goes through.] The pool holds no more.')
    assert.equal(gainLine(split(stateOf(none)), none).tone, 'no')
    // A typed amount keeps its own decimals in the sentence.
    assert.match(gain(takeOut(withAmount(open(), 2_587_250_000n), 1)), /Only 2,586 of 2,587\.25 goes through/)
  })

  it('no maker', () => {
    assert.equal(gain(takeOut(open(), 1)), '[No maker.] The pool fills all of it.')
  })

  it('a maker that takes nothing: price outside its limit, or part too small', () => {
    const outside: Lab = { ...open(), makers: [maker(1, 100_000n, 110_000n)] }
    assert.equal(split(stateOf(outside)).legs[0]!.status, 2)
    assert.equal(gain(outside), '[The price is outside the limit.] The pool fills all of it.')
    const small: Lab = { ...usdc(open(), 50n), makers: [maker(1, 100_000n, 99_000n)] }
    assert.equal(split(stateOf(small)).legs[0]!.status, 5)
    assert.equal(gain(small), '[Too small a part for a maker.] The pool fills all of it.')
    // Different reasons: the sentence cannot say both, so each maker's row does.
    const mixed: Lab = { ...usdc(open(), 50n), makers: [maker(1, 100_000n, 110_000n), maker(2, 100_000n, 99_000n)] }
    assert.equal(gain(mixed), '[No maker takes a part.] The pool fills all of it.')
    assert.deepEqual(slip(mixed).slice(0, 2),
      ['from maker 1 | nothing: price outside its limit (q)', 'from maker 2 | nothing: part too small (q)'])
    // One fills, the other does not.
    const one: Lab = { ...open(), makers: [maker(1, 100_000n, 100_000n), maker(2, 100_000n, 110_000n)] }
    assert.equal(slip(one)[1], 'from maker 2 | nothing: price outside its limit (q)')
    // Short, and a maker out for its price: the sentence is about the pool, so the row says it.
    const short: Lab = { ...usdc(open(), 10_000n), makers: [maker(1, 100_000n, 110_000n)] }
    assert.equal(slip(short)[0], 'from the maker | nothing: price outside its limit (q)')
    assert.deepEqual([0, 2, 5, 8].map(nothingWords), ['', 'price outside its limit', 'part too small', 'no better than the pool alone'])
  })

  it('paying mMUMB, the token names swap', () => {
    const lab = mumbIn()
    assert.equal(slip(lab).at(-1)!.endsWith('mUSDC per mMUMB'), true)
    assert.match(slip(lab)[0]!, /^from the maker \| [\d,.]+ mUSDC \(j\)$/)
    assert.match(gain(withAmount(lab, 9_000n * MUMB)), /run dry at \[[\d,]+ mMUMB\]|^\[Only [\d,]+ of 9,000 goes through\.\]/)
  })

  const lines = (checked: Checked | null, lab = open()) => checkWords(checked, split(stateOf(lab)), lab)
  const found = (lab: Lab) => {
    const s = split(stateOf(lab))
    return { paid: s.paid, got: s.got, poolIn: s.poolIn, poolOut: s.poolOut, makerIn: 0n, makerOut: 0n, legs: s.legs }
  }

  it('the check’s five answers', () => {
    assert.deepEqual(lines(null), { head: 'Running it on the real contracts…', under: 'Nothing is sent.', tone: '' })
    assert.deepEqual(lines({ kind: 'equal', block: 67_438_513n }),
      { head: 'The real contracts give the same, to the last digit.', under: 'Run on Unichain at block 67,438,513. Nothing was sent.', tone: 'ok' })
    const s = found(open())
    assert.deepEqual(lines({ kind: 'differs', block: 1n, contracts: { ...s, got: s.got - 10n ** 16n } }),
      { head: 'The contracts give 991.5398 mMUMB.', under: 'That is not what this page worked out. Trust the contracts.', tone: 'bad' })
    assert.deepEqual(lines({ kind: 'differs', block: 67_438_513n, contracts: null }),
      { head: 'The contracts didn’t let this swap through.', under: 'Run on Unichain at block 67,438,513. Nothing was sent.', tone: 'bad' })
    assert.deepEqual(lines({ kind: 'silent' }),
      { head: 'Worked out in your browser.', under: 'Unichain didn’t answer, so the contracts haven’t checked it.', tone: '' })
  })

  it('a difference too small for four places is shown in all of them; one not in what is got is named', () => {
    const s = found(open())
    const differs = (change: Partial<typeof s>) => lines({ kind: 'differs', block: 1n, contracts: { ...s, ...change } }).head
    assert.equal(differs({ got: s.got + 1n }), 'The contracts give 991.549859869719173234 mMUMB.')
    assert.equal(differs({ paid: s.paid - 1n }), 'The contracts take 999.999999 mUSDC.')
    assert.equal(differs({ poolIn: s.poolIn + 1n }), 'The contracts split it differently.')
  })

  it('the figures on the water add up to what was paid, to the cent, in both directions', () => {
    const states = [open(), three(), mumbIn(), usdc(open(), 10_000n), withAmount(open(), 1_000_000_001n), withAmount(mumbIn(), 1_234_567_891_234_567_891_234n),
      withDepth(usdc(open(), 3_000n), open(), 500), takeOut(open(), 1)]
    for (const lab of states) {
      const s = split(stateOf(lab))
      const decimals = lab.zeroForOne ? 6 : 18
      const cent = 10n ** BigInt(decimals - 2)
      const { pool, makers } = waterFigures(s, lab)
      const sum = [pool, ...makers].reduce((total, f) => total + (f === null ? 0n : parseAmount(f, decimals)!), 0n)
      assert.equal(sum, ((s.paid + cent - 1n) / cent) * cent, `${lab.amount}: ${pool} ${makers.join(' ')}`)
      // A basin with water has a figure, one without has none.
      assert.equal(pool !== null, s.poolIn > 0n)
      assert.deepEqual(makers.map((f) => f !== null), s.legs.map((l) => l.amountIn > 0n))
    }
  })
})
