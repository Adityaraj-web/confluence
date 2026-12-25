// What the pool alone would have given, from the swap's own log: v4's swap maths inside the pool's one position,
// step by step as Pool.swap takes them, rounding included (lib/v4-core SwapMath, SqrtPriceMath, TickBitmap).
import { POOL_KEY, POSITION } from '../chain/constants.ts'
import { sqrtPriceAtTick } from '../chain/guard.ts'
import { filledLegs, type SwapRow } from './row.ts'

const Q96 = 1n << 96n
export const ONE = 1_000_000n
const SPACING = POOL_KEY.tickSpacing

export const divUp = (a: bigint, b: bigint) => (a + b - 1n) / b
export const mulDiv = (a: bigint, b: bigint, d: bigint) => (a * b) / d
export const mulDivUp = (a: bigint, b: bigint, d: bigint) => divUp(a * b, d)

export function amount0(a: bigint, b: bigint, liquidity: bigint, up: boolean): bigint {
  const [low, high] = a < b ? [a, b] : [b, a]
  const n = liquidity << 96n
  return up ? divUp(mulDivUp(n, high - low, high), low) : mulDiv(n, high - low, high) / low
}

export function amount1(a: bigint, b: bigint, liquidity: bigint, up: boolean): bigint {
  const d = a < b ? b - a : a - b
  return up ? mulDivUp(liquidity, d, Q96) : mulDiv(liquidity, d, Q96)
}

export const priceFromInput = (p: bigint, liquidity: bigint, amount: bigint, zeroForOne: boolean) => {
  if (!zeroForOne) return p + (amount << 96n) / liquidity
  const n = liquidity << 96n
  return mulDivUp(n, p, n + amount * p)
}

const priceFromOutput = (p: bigint, liquidity: bigint, amount: bigint, zeroForOne: boolean) => {
  if (zeroForOne) return p - divUp(amount << 96n, liquidity)
  const n = liquidity << 96n
  return mulDivUp(n, p, n - amount * p)
}

/** The prices at which v4 ends a step on the way to the position's end: each bitmap word's edge, then the end. */
export function stops(from: bigint, zeroForOne: boolean): bigint[] {
  const word = (tick: number) => Math.floor(tick / SPACING / 256)
  const edges: number[] = []
  for (let w = word(POSITION.lower); w <= word(POSITION.upper); w++) {
    const tick = (w * 256 + (zeroForOne ? 0 : 255)) * SPACING
    if (tick > POSITION.lower && tick < POSITION.upper) edges.push(tick)
  }
  const ticks = zeroForOne ? [...edges.reverse(), POSITION.lower] : [...edges, POSITION.upper]
  return ticks.map(sqrtPriceAtTick).filter((p) => (zeroForOne ? p < from : p > from))
}

export interface PoolState { sqrtPriceX96: bigint; liquidity: bigint; fee: number }

/** `amount` is what goes in (exact input) or what comes out (exact output). `dry`: the position ends first. */
export function alonePath(before: PoolState, zeroForOne: boolean, exactIn: boolean, amount: bigint) {
  const { liquidity } = before
  const fee = BigInt(before.fee)
  const inOf = zeroForOne ? amount0 : amount1
  const outOf = zeroForOne ? amount1 : amount0
  let price = before.sqrtPriceX96
  let left = amount
  let result = 0n
  for (const target of stops(price, zeroForOne)) {
    if (left <= 0n) break
    let next = target
    if (exactIn) {
      const lessFee = mulDiv(left, ONE - fee, ONE)
      let take = inOf(target, price, liquidity, true)
      let paidFee: bigint
      if (lessFee >= take) {
        paidFee = mulDivUp(take, fee, ONE - fee)
      } else {
        take = lessFee
        next = priceFromInput(price, liquidity, lessFee, zeroForOne)
        paidFee = left - take
      }
      result += outOf(next, price, liquidity, false)
      left -= take + paidFee
    } else {
      let give = outOf(target, price, liquidity, false)
      if (left < give) {
        give = left
        next = priceFromOutput(price, liquidity, give, zeroForOne)
      }
      const take = inOf(next, price, liquidity, true)
      result += take + mulDivUp(take, fee, ONE - fee)
      left -= give
    }
    price = next
  }
  return { dry: left > 0n, amount: result }
}

/** The bitmap words that cover the position. */
export const TICK_WORDS = [Math.floor(POSITION.lower / SPACING / 256), Math.floor(POSITION.upper / SPACING / 256)]

/** True when, from the position's lower tick to its upper, exactly those two are initialized. */
export function onlyEnds(words: readonly bigint[]): boolean {
  const [low, high] = [POSITION.lower / SPACING, POSITION.upper / SPACING]
  return TICK_WORDS.every((w, i) => {
    const word = words[i]
    if (word === undefined) return false
    const bit = (compressed: number) => BigInt(compressed - w * 256)
    const inside = (from: number, to: number) => {
      const [a, b] = [Math.max(from, w * 256), Math.min(to, w * 256 + 255)]
      return a > b ? 0n : ((1n << (bit(b) - bit(a) + 1n)) - 1n) << bit(a)
    }
    return (word & inside(low, high)) === (inside(low, low) | inside(high, high))
  })
}

export type Alone = { kind: 'figure'; amount: bigint } | { kind: 'dry' } | { kind: 'none' }

/** For exact input the pool alone's output, for exact output its input. */
export function poolAlone(row: SwapRow): Alone {
  const { before } = row
  if (!before || !row.filledInFull || row.clean !== true || filledLegs(row.legs).length === 0) return { kind: 'none' }
  const price = before.sqrtPriceX96
  if (before.liquidity !== POSITION.liquidity) return { kind: 'none' }
  if (price < sqrtPriceAtTick(POSITION.lower) || price > sqrtPriceAtTick(POSITION.upper)) return { kind: 'none' }
  const path = alonePath(before, row.zeroForOne, row.exactIn, row.exactIn ? row.paid : row.got)
  return path.dry ? { kind: 'dry' } : { kind: 'figure', amount: path.amount }
}
