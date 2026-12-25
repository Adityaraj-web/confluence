// What the lab holds and what each control changes (P3-04, C3): where it opens, the values a slider can give, and
// that a swap opened from the record keeps its own figures until the visitor changes them.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { POSITION } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import {
  addMaker, amountText, amountValues, depthValues, fromSwap, holdsOf, moved, nearest, opening, positionOf, startFrom,
  stateOf, stepFrom, stockValues, takeOut, typed, valueAt, withAmount, withBand, withDepth, withStock, type Lab,
} from '../src/lab/model.ts'
import { split } from '../src/lab/split.ts'
import { frozenRecord } from './fixtures/frozen.ts'

const tx = (start: string) => frozenRecord.rows.find((r) => r.tx.startsWith(start))!.tx
const USDC = 1_000_000n
const MUMB = 1_000_000_000_000_000_000n

/** A state with nothing round in it, as a swap's own balances are. */
const odd = (): Lab => {
  const start = startFrom(frozenRecord, tx('0xf2181a61'))!.lab
  return { ...start, amount: 1_000_123_456_789_012_345_678n, bandBps: 175 }
}

describe('where the lab opens', () => {
  it('the opening state is the 21 December swap’s own, and gives its result to the wei', () => {
    const open = opening()
    assert.deepEqual(stateOf(open.lab), fromSwap(frozenRecord, tx('0x0bdc5396'))!.state)
    assert.equal(split(stateOf(open.lab)).got, 991_549_859_869_719_173_233n)
    assert.equal(open.timestamp, null)
  })
  it('every suitable recorded swap opens with its own state and date; any other opens none', () => {
    const suitable = frozenRecord.rows.filter((r) => fromSwap(frozenRecord, r.tx))
    assert.equal(suitable.length, 4)
    for (const row of suitable) {
      const start = startFrom(frozenRecord, row.tx)!
      assert.deepEqual(stateOf(start.lab), fromSwap(frozenRecord, row.tx)!.state, row.tx)
      assert.equal(start.timestamp, row.timestamp)
    }
    assert.equal(startFrom(frozenRecord, `0x${'ab'.repeat(32)}` as Hex), null)
    assert.equal(startFrom(frozenRecord, tx('0xf2f1518a')), null)
  })
})

describe('a control changes what it names and nothing else', () => {
  const others = (before: Lab, after: Lab, changed: keyof Lab) => {
    for (const key of Object.keys(before) as (keyof Lab)[]) {
      if (key !== changed) assert.deepEqual(after[key], before[key], `${changed} changed ${key}`)
    }
  }
  it('amount, depth, one maker’s stock and the limit', () => {
    const lab = addMaker(odd(), odd())
    others(lab, withAmount(lab, 250n * MUMB), 'amount')
    others(lab, withBand(lab, 250), 'bandBps')
    others(lab, withDepth(lab, odd(), 5_000), 'liquidity')
    const stocked = withStock(lab, lab.makers[1]!.id, 40_000)
    others(lab, stocked, 'makers')
    assert.deepEqual(stocked.makers[0], lab.makers[0])
  })
  it('the depth is what the pool can give, to a whole token', () => {
    const start = opening().lab
    const deeper = withDepth(start, start, 5_000)
    assert.equal(holdsOf(deeper).pool, 5_000)
    assert.equal(holdsOf(start).pool, 2_500)
    assert.equal(holdsOf(start).makers[0], 100_000)
  })
  it('back at the start’s figure, the start’s own amounts, to the wei', () => {
    const start = odd()
    const away = withStock(withDepth(start, start, 700), start.makers[0]!.id, 5_000)
    assert.notEqual(away.liquidity, start.liquidity)
    const back = withStock(withDepth(away, start, holdsOf(start).pool), start.makers[0]!.id, holdsOf(start).makers[0]!)
    assert.deepEqual(stateOf(back), stateOf(start))
  })
  it('a maker’s stock is what it holds of the token paid out, at the price it started at', () => {
    const start = opening().lab
    const [maker] = withStock(start, start.makers[0]!.id, 40_000).makers
    assert.equal(maker!.y, 40_000n * MUMB)
    assert.equal(maker!.x, 40_000n * USDC)
    const other = odd()
    const [before] = other.makers
    const [after] = withStock(other, before!.id, 30_000).makers
    assert.equal(after!.x, 30_000n * USDC)
    // The same price, to the unit the other balance is cut at.
    const off = before!.y * after!.x - after!.y * before!.x
    assert.ok(off >= 0n && off < before!.x, String(off))
  })
})

describe('makers', () => {
  it('a new maker has 100,000 to give at the first maker’s price, and its own name to be told by', () => {
    const start = opening().lab
    const two = addMaker(start, start)
    const three = addMaker(two, start)
    assert.deepEqual(three.makers.map((m) => m.id), [1, 2, 3])
    assert.deepEqual([three.makers[2]!.x, three.makers[2]!.y], [100_000n * USDC, 100_000n * MUMB])
    assert.equal(addMaker(three, start).makers.length, 3, 'three at most')
    const fewer = takeOut(three, 2)
    assert.deepEqual(fewer.makers.map((m) => m.id), [1, 3])
    assert.deepEqual(addMaker(fewer, start).makers.map((m) => m.id), [1, 3, 4])
  })
  it('after every maker is taken out, one can be added at the start’s price, or at the pool’s', () => {
    const start = odd()
    const none = takeOut(start, start.makers[0]!.id)
    const [again] = addMaker(none, start).makers
    assert.equal(again!.x, 100_000n * USDC, 'the token paid out here is mUSDC')
    const [first] = start.makers
    const off = first!.y * again!.x - again!.y * first!.x
    assert.ok(off >= 0n && off < first!.x, String(off))
    // A start with no maker at all: at the pool's own price, which at the opening is one for one.
    const open = opening().lab
    const [priced] = addMaker({ ...open, makers: [] }, { ...open, makers: [] }).makers
    assert.deepEqual([priced!.x, priced!.y], [100_000n * USDC, 100_000n * MUMB])
  })
})

describe('the values a slider gives', () => {
  it('the amount: 50 to 10,000, in steps of 10, then 50, then 100', () => {
    assert.equal(nearest(amountValues, 1), 50)
    assert.equal(nearest(amountValues, 996), 1_000)
    assert.equal(nearest(amountValues, 1_024), 1_000)
    assert.equal(nearest(amountValues, 3_040), 3_000)
    assert.equal(nearest(amountValues, 1e9), 10_000)
    assert.equal(stepFrom(amountValues, 1_000, -1), 990)
    assert.equal(stepFrom(amountValues, 1_000, 1), 1_050)
    assert.equal(stepFrom(amountValues, 3_000, 1), 3_100)
    assert.equal(stepFrom(amountValues, 10_000, 1), 10_000)
    assert.equal(stepFrom(amountValues, 250.123456, 1), 260)
    assert.equal(stepFrom(amountValues, 250.123456, -1), 250)
    assert.equal(stepFrom(amountValues, 20, -1), 20, 'below the slider, nothing lower')
    assert.equal(stepFrom(amountValues, 20, 1), 50)
    assert.equal(stepFrom(amountValues, 1_000, 1, 10), 1_500)
  })
  it('every press of an arrow key moves one value, from end to end', () => {
    for (const values of [amountValues, depthValues(2_499.999999), stockValues(99_458.74)]) {
      let value = values.min
      const seen = [value]
      while (value < values.max) seen.push((value = stepFrom(values, value, 1)))
      assert.equal(new Set(seen).size, seen.length)
      for (let i = seen.length - 2; i >= 0; i--) assert.equal((value = stepFrom(values, value, -1)), seen[i])
    }
  })
  it('a depth from 0.2 to 5 times the start’s, a stock from 0.05 to 3 times', () => {
    assert.deepEqual([depthValues(2_499.999999).min, depthValues(2_499.999999).max], [500, 12_500])
    assert.deepEqual([stockValues(100_000).min, stockValues(100_000).max], [5_000, 300_000])
  })
  it('the thumb’s place is the logarithm of the value, pinned at the ends', () => {
    assert.equal(positionOf(amountValues, 50), 0)
    assert.equal(positionOf(amountValues, 10_000), 1_000)
    assert.equal(positionOf(amountValues, 1_000), 565)
    assert.equal(positionOf(amountValues, 20), 0)
    assert.equal(positionOf(amountValues, 50_000), 1_000)
    assert.equal(valueAt(amountValues, 0), 50)
    assert.equal(valueAt(amountValues, 1_000), 10_000)
    assert.equal(valueAt(amountValues, 565), 1_000)
  })
})

describe('the amount as typed', () => {
  it('shows all of it, and reads it back the same', () => {
    const lab = odd()
    assert.equal(amountText(lab), '1,000.123456789012345678')
    assert.deepEqual(typed(amountText(lab), lab), { amount: lab.amount, inRange: true })
    assert.equal(amountText(opening().lab), '1,000')
  })
  it('50 to 10,000 whole tokens of what is paid; outside is held to the nearer end, nonsense is nothing', () => {
    const lab = opening().lab
    assert.deepEqual(typed('2,000.5', lab), { amount: 2_000_500_000n, inRange: true })
    assert.deepEqual(typed('20', lab), { amount: 50n * USDC, inRange: false })
    assert.deepEqual(typed('999999', lab), { amount: 10_000n * USDC, inRange: false })
    assert.equal(typed('', lab), null)
    assert.equal(typed('0', lab), null)
    assert.equal(typed('1e9', lab), null)
    assert.deepEqual(typed('60', odd()), { amount: 60n * MUMB, inRange: true })
  })
})

describe('moved', () => {
  it('the pool, the makers or the limit: not the amount', () => {
    const start = opening().lab
    assert.equal(moved(start, start), false)
    assert.equal(moved(withAmount(start, 5n * USDC), start), false)
    assert.equal(moved(withBand(start, 250), start), true)
    assert.equal(moved(withDepth(start, start, 600), start), true)
    assert.equal(moved(withStock(start, 1, 6_000), start), true)
    assert.equal(moved(takeOut(start, 1), start), true)
    assert.equal(moved(addMaker(start, start), start), true)
    assert.equal(stateOf(start).liquidity, POSITION.liquidity)
  })
})
