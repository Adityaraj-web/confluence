import type { LensQuote, QuoterResult } from './reader.ts'

export type MakerOutReason = 'band' | 'drift' | 'underfunded' | 'wouldFail' | 'other'

export type QuoteView = { amount: bigint; zeroForOne: boolean } & (
  | { kind: 'normal'; totalOut: bigint; makerOut: bigint; poolOut: bigint; more: bigint; betterBps: bigint }
  | { kind: 'poolDry'; totalOut: bigint; makerOut: bigint; poolOut: bigint; dryAt: bigint }
  | { kind: 'makerOut'; totalOut: bigint; reason: MakerOutReason }
  | { kind: 'tooBig'; tryAtMost: bigint }
  | { kind: 'noSplit'; totalOut: bigint }
  | { kind: 'pastWalk'; totalOut: bigint }
)

export interface QuoteInput {
  amount: bigint
  zeroForOne: boolean
  lens: LensQuote
  /** Absent for a ladder value: the quoter is read only when the amount rests. */
  quoter?: QuoterResult
  /** The largest ladder step that fills in full. */
  tryAtMost: bigint
}

/** LegStatus codes (contracts/src/libraries, SplitterTypes). */
const FILLED = 0
export const REASONS: Record<number, MakerOutReason> = { 2: 'band', 3: 'drift', 4: 'underfunded' }
/** The plan ran out of gas inside the call: the answer says nothing about the pool. */
const PLAN_SKIP_GAS = 6

/** The quote table of P3-01, first match wins. Null: keep the last numbers (the plan could not run). */
export function toView({ amount, zeroForOne, lens, quoter, tryAtMost }: QuoteInput): QuoteView | null {
  const base = { amount, zeroForOne }
  if (quoter ? !quoter.ok : lens.totalIn < amount) return { ...base, kind: 'tooBig', tryAtMost }
  if (lens.planCode === PLAN_SKIP_GAS) return null
  const totalOut = quoter?.ok ? quoter.amountOut : lens.totalOut
  if (!lens.poolExact) return { ...base, kind: 'pastWalk', totalOut }
  if (totalOut !== lens.totalOut)
    return totalOut === lens.poolOnlyOut
      ? { ...base, kind: 'makerOut', totalOut, reason: 'wouldFail' }
      : { ...base, kind: 'noSplit', totalOut }

  const filled = lens.legs.filter((l) => l.status === FILLED)
  if (filled.length === 0)
    return { ...base, kind: 'makerOut', totalOut, reason: REASONS[lens.legs[0]?.status ?? -1] ?? 'other' }

  const makerOut = filled.reduce((sum, l) => sum + l.amountOut, 0n)
  const split = { ...base, totalOut, makerOut, poolOut: totalOut - makerOut }
  if (lens.poolOnlyIn < amount) return { ...split, kind: 'poolDry', dryAt: lens.poolOnlyIn }
  const more = totalOut > lens.poolOnlyOut ? totalOut - lens.poolOnlyOut : 0n
  return { ...split, kind: 'normal', more, betterBps: (more * 10_000n) / lens.poolOnlyOut }
}

/** The maker's share of the output, 0 to 1, or null to keep the river's last shape. */
export function makerShare(view: QuoteView): number | null {
  switch (view.kind) {
    case 'normal':
    case 'poolDry':
      return Number((view.makerOut * 1_000_000n) / view.totalOut) / 1_000_000
    case 'makerOut':
    case 'pastWalk':
      return 0
    default:
      return null
  }
}

/** The largest ladder step that fills in full. */
export function sliderEnd(rungs: { amount: bigint; lens: Pick<LensQuote, 'totalIn'> }[]): bigint {
  return rungs.reduce((end, r) => (r.lens.totalIn === r.amount && r.amount > end ? r.amount : end), 0n)
}

/** Exact output (P3-02): `amount` is what is asked for, `totalIn` what it costs. */
export type ExactOutView = { amount: bigint; zeroForOne: boolean } & (
  | { kind: 'normal'; totalIn: bigint; makerIn: bigint; poolIn: bigint; less: bigint; betterBps: bigint }
  | { kind: 'makerOut'; totalIn: bigint; reason: MakerOutReason }
  | { kind: 'noSplit'; totalIn: bigint }
  | { kind: 'pastWalk'; totalIn: bigint }
  | { kind: 'pastEnd'; upTo: bigint }
)

export interface OutInput {
  amount: bigint
  zeroForOne: boolean
  lens: LensQuote
  quoter: { ok: true; amount: bigint } | { ok: false; reason: 'notEnoughLiquidity' }
  /** Of the token asked for. */
  outDecimals: number
}

/** Null: keep the last numbers (the plan could not run). */
export function toOutView({ amount, zeroForOne, lens, quoter, outDecimals }: OutInput): ExactOutView | null {
  const base = { amount, zeroForOne }
  if (!quoter.ok) {
    // Past the pool's end. What the pool alone can still give, to a whole token.
    const one = 10n ** BigInt(outDecimals)
    return { ...base, kind: 'pastEnd', upTo: (lens.poolOnlyOut / one) * one }
  }
  if (lens.planCode === PLAN_SKIP_GAS) return null
  const totalIn = quoter.amount
  if (!lens.poolExact) return { ...base, kind: 'pastWalk', totalIn }
  if (totalIn !== lens.totalIn)
    return totalIn === lens.poolOnlyIn
      ? { ...base, kind: 'makerOut', totalIn, reason: 'wouldFail' }
      : { ...base, kind: 'noSplit', totalIn }

  const filled = lens.legs.filter((l) => l.status === FILLED)
  if (filled.length === 0)
    return { ...base, kind: 'makerOut', totalIn, reason: REASONS[lens.legs[0]?.status ?? -1] ?? 'other' }
  const makerIn = filled.reduce((sum, l) => sum + l.amountIn, 0n)
  const less = lens.poolOnlyIn > totalIn ? lens.poolOnlyIn - totalIn : 0n
  return {
    ...base, kind: 'normal', totalIn, makerIn, poolIn: totalIn - makerIn, less,
    betterBps: less === 0n ? 0n : (less * 10_000n) / lens.poolOnlyIn,
  }
}
