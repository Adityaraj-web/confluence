// Totals over the rows, and a maker's books.
import { netOfFee } from '../chain/guard.ts'
import type { Hex } from '../chain/reader.ts'
import { poolAlone, type Alone } from './alone.ts'
import { filledLegs, type SwapRow } from './row.ts'

/** token0, token1. */
export type Pair = [bigint, bigint]

const fills = (rows: readonly SwapRow[], strategyHash: Hex, upTo?: bigint) =>
  rows
    .filter((row) => upTo === undefined || row.block <= upTo)
    .flatMap((row) => filledLegs(row.legs)
      .filter((leg) => leg.strategyHash.toLowerCase() === strategyHash.toLowerCase())
      .map((leg) => ({ leg, zeroForOne: row.zeroForOne })))

/** What the maker should hold: what it brought, plus what it took in, less what it gave out. */
export function books(start: Pair, strategyHash: Hex, rows: readonly SwapRow[], upTo?: bigint) {
  const took: Pair = [0n, 0n]
  const gave: Pair = [0n, 0n]
  for (const { leg, zeroForOne } of fills(rows, strategyHash, upTo)) {
    took[zeroForOne ? 0 : 1] += leg.amountIn
    gave[zeroForOne ? 1 : 0] += leg.amountOut
  }
  const should: Pair = [start[0] + took[0] - gave[0], start[1] + took[1] - gave[1]]
  return { start, took, gave, should }
}

/** What is on chain less what the swaps explain. */
export const difference = (mine: { should: Pair }, chain: Pair): Pair =>
  [chain[0] - mine.should[0], chain[1] - mine.should[1]]

/** Each fill's fee as the guard rounds it. */
export function feesEarned(rows: readonly SwapRow[], strategyHash: Hex, feeE9: number): Pair {
  const fees: Pair = [0n, 0n]
  for (const { leg, zeroForOne } of fills(rows, strategyHash))
    fees[zeroForOne ? 0 : 1] += leg.amountIn - netOfFee(leg.amountIn, feeE9)
  return fees
}

export interface Gain { amount: bigint; token: 0 | 1; bps: bigint }

/** What the trader got beyond the pool alone: more out for an exact input, less in for an exact output. */
export function gainOf(row: SwapRow, alone: Alone): Gain | null {
  if (alone.kind !== 'figure') return null
  const better = row.exactIn ? row.got - alone.amount : alone.amount - row.paid
  const amount = better > 0n ? better : 0n
  const token = row.exactIn === row.zeroForOne ? 1 : 0
  return { amount, token, bps: alone.amount === 0n ? 0n : (amount * 10_000n) / alone.amount }
}

export interface Totals {
  swaps: number
  /** The maker's part of the mUSDC side, and the whole of that side. */
  maker: Pair
  /** One sum per token; never added together. */
  gain: Pair
}

export function totals(rows: readonly SwapRow[]): Totals {
  const sum: Totals = { swaps: rows.length, maker: [0n, 0n], gain: [0n, 0n] }
  for (const row of rows) {
    sum.maker[0] += row.zeroForOne ? row.makerIn : row.makerOut
    sum.maker[1] += row.zeroForOne ? row.paid : row.got
    const gain = gainOf(row, poolAlone(row))
    if (gain) sum.gain[gain.token] += gain.amount
  }
  return sum
}

/** Cut. */
export const makerPercent = ({ maker: [part, whole] }: Totals) => (whole === 0n ? 0 : Number((part * 100n) / whole))
