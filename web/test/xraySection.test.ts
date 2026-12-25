// The X-ray's drawing as shapes: one block a call in its own column, the debts over the same scale, and where the step
// buttons stand.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { debtsOf } from '../src/xray/debts.ts'
import { FILL, litBy, section, spread, stepHolding } from '../src/xray/section.ts'
import { stepsOf } from '../src/xray/steps.ts'
import { POOL_PLACES, readTrace, type RawCall } from '../src/xray/trace.ts'
import { frozenRecord } from './fixtures/frozen.ts'

const json = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
const S7 = frozenRecord.rows.find((r) => r.tx.startsWith('0xbd479a51'))!.tx
const traceOf = (name: string) => readTrace(json<RawCall>(
  name.startsWith('0x') ? `../public/traces/${name}.json` : `./fixtures/p304/${name}.json`))
const ALL = [...frozenRecord.rows.map((r) => r.tx as string), 'three', 'refused', 'refused-out', 'last-refused']
const draw = (name: string, W = 1368, phone = false) => {
  const trace = traceOf(name)
  return { trace, drawing: section(trace, debtsOf(trace), { W, phone, low: false }) }
}

describe('section', () => {
  it('one block a call, each in its own places and inside the width; the pool’s four beside them', () => {
    for (const name of ALL) {
      const { trace, drawing } = draw(name)
      const { U, blocks, pool, W } = drawing
      assert.equal(U, W / trace.places)
      assert.equal(blocks.length, trace.calls.length, name)
      blocks.forEach((b, i) => {
        const call = trace.calls[i]!
        assert.ok(Math.abs(b.rect.x - call.place * U) < 1, `${name}: call ${i} is not in its place`)
        assert.ok(b.rect.x >= 0 && b.rect.x + b.rect.w <= W + 1, `${name}: call ${i} outside`)
      })
      assert.ok(pool && Math.abs(pool.rect.w - POOL_PLACES * U + 2) < 0.5, `${name}: the pool’s four places`)
      for (const debt of drawing.debts) assert.ok(debt.rect.w > 0 && debt.rect.x + debt.rect.w <= W + 0.5, `${name}: a debt outside`)
    }
  })
  it('the debts of the 24 December swap, as the reference labels them', () => {
    const { drawing } = draw(S7)
    assert.deepEqual(drawing.debts.map((d) => d.label?.text), ['−137.86 mUSDC', '+135.77 mMUMB', '−250 mUSDC', '+246.2 mMUMB'])
    assert.deepEqual(drawing.debts.map((d) => d.who), ['hook', 'hook', 'trader', 'trader'])
    // Below the line what is owed to the pool, above it what the pool owes.
    for (const d of drawing.debts) assert.equal(d.rect.y >= drawing.mid - 0.01, d.label!.text.startsWith('−'))
    assert.equal(drawing.zero, true)
  })
  it('what a refused fill did is red, and nothing else is', () => {
    const red = (name: string) => draw(name).drawing.blocks.filter((b) => b.fill === FILL.refused).length
    assert.equal(red(S7), 0)
    assert.ok(red('refused') >= 2 && red('last-refused') >= 2)
  })
  it('a chosen step lights its own calls; Pool fills, the swap and the pool’s places', () => {
    const { trace, drawing } = draw(S7)
    const swap = stepsOf(trace)!
    const guard = swap.steps.find((s) => s.id === 'guard')!
    const lit = litBy(guard, trace)
    assert.deepEqual(drawing.blocks.filter((b) => lit(b.i)).map((b) => b.i).sort((a, b) => a - b),
      trace.calls.map((c, i) => [c, i] as const).filter(([c]) => guard.stretches.some(([a, z]) => c.place <= z && c.end >= a && c.place >= a)).map(([, i]) => i))
    assert.equal(lit(-1), false, 'the pool’s places')
    const pool = litBy(swap.steps.find((s) => s.id === 'pool')!, trace)
    assert.equal(pool(-1), true)
    assert.equal(pool(trace.calls.findIndex((c) => c.pool !== undefined)), true)
    assert.equal(litBy(null, trace)(0), true)
  })
  it('the step holding a place', () => {
    const swap = stepsOf(traceOf('three'))!
    const [first, second] = swap.steps.find((s) => s.id === 'guard')!.stretches
    assert.equal(stepHolding(swap.steps, first![0]), 'guard')
    assert.equal(stepHolding(swap.steps, second![0]), 'guard')
    assert.equal(stepHolding(swap.steps, 0), 'ask')
    assert.equal(stepHolding(swap.steps, 10_000), 'settle')
  })
  it('buttons that do not fit spill to the left, into the margin, and never onto each other', () => {
    // Seven of them at 701 px, as measured: 653 px of buttons over 631 px of section.
    const widths = [63, 73, 94, 85, 126, 105, 83]
    const lefts = spread([22, 140, 205, 290, 400, 525, 600], widths, 631)
    lefts.forEach((left, i) => i && assert.ok(left >= lefts[i - 1]! + widths[i - 1]!, `buttons ${i - 1} and ${i} overlap`))
    assert.equal(lefts.at(-1)! + widths.at(-1)!, 631)
    assert.ok(lefts[0]! < 0 && lefts[0]! >= -22)
  })
  it('step buttons stand over their place and give way to each other, inside the width', () => {
    for (const [wants, widths, W] of [
      [[20, 200, 500, 520, 540, 900, 990], [60, 60, 80, 70, 110, 100, 80], 1000],
      [[5, 6, 7], [90, 90, 90], 300],
    ] as const) {
      const lefts = spread(wants, widths, W)
      lefts.forEach((left, i) => {
        assert.ok(left >= 0 && left + widths[i]! <= W, `button ${i} outside`)
        if (i > 0) assert.ok(left >= lefts[i - 1]! + widths[i - 1]!, `buttons ${i - 1} and ${i} overlap`)
      })
    }
  })
})
