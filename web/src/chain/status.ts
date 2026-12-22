import type { QuoteView } from './quote.ts'

/** A sentence, with the parts set in bold marked. */
export type Line = (string | { b: string })[]

export const plain = (line: Line): string => line.map((p) => (typeof p === 'string' ? p : p.b)).join('')

/** The line under the total. Empty when the quote has nothing to say (no split to speak of). */
export function gainLine(view: QuoteView, inToken: { symbol: string; decimals: number }, outDecimals: number): Line {
  throw new Error(`not built: gainLine ${view.kind} ${inToken.symbol} ${outDecimals}`)
}
