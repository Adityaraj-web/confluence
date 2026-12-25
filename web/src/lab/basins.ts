// The split as water: each venue a basin whose width is k/g and whose floor is its price with its fee, so the area
// under the water is exactly what it takes, and the best split is one level across all of them. The scale up the side
// is 1 / level^2, what the next token in buys. Pure; floats, for drawing only.
import { POOL_KEY } from '../chain/constants.ts'
import { MAKER_PARAMS, segments, type LabState, type Split } from './split.ts'

export interface Basin {
  /** -1: the pool. Otherwise the maker's index. */
  who: number
  floor: number
  width: number
  level: number
  /** The level at which it can take no more. */
  lid: number
  amount: number
  cap: number
  atLid: boolean
}

function basin(who: number, x: bigint, y: bigint, feeE9: number, amount: bigint, cap: bigint): Basin {
  const g = 1 - feeE9 / 1e9
  const k = Math.sqrt(g * Number(x) * Number(y))
  const level = (a: bigint) => (Number(x) + g * Number(a)) / k
  return {
    who, floor: level(0n), width: k / g, level: level(amount), lid: level(cap),
    amount: Number(amount), cap: Number(cap), atLid: cap > 0n && amount >= cap,
  }
}

export function basinsOf(state: LabState, split: Split): Basin[] {
  // All of the pool's steps to the position's end are one curve: one basin, lidded at that end.
  const walk = segments(state, 1n << 255n)
  const [first] = walk
  const end = walk.reduce((sum, s) => sum + s.capIn, 0n)
  const pool = first ? [basin(-1, first.x, first.y, POOL_KEY.fee * 1000, split.poolIn, end)] : []
  return [...pool, ...state.makers.map((m, i) => {
    const [x, y] = state.zeroForOne ? [m.x, m.y] : [m.y, m.x]
    return basin(i, x, y, MAKER_PARAMS.feeE9, split.legs[i]!.amountIn, split.caps[i]!)
  })]
}
