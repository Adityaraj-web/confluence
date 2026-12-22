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

/** The quote table of P3-01, first match wins. Null: keep the last numbers (the plan could not run). */
export function toView(input: QuoteInput): QuoteView | null {
  throw new Error(`not built: toView ${input.amount}`)
}

/** The maker's share of the output, 0 to 1, or null to keep the river's last shape. */
export function makerShare(view: QuoteView): number | null {
  throw new Error(`not built: makerShare ${view.kind}`)
}

export function sliderEnd(rungs: { amount: bigint; lens: Pick<LensQuote, 'totalIn'> }[]): bigint {
  throw new Error(`not built: sliderEnd ${rungs.length}`)
}
