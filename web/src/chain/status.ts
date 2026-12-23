import { cut, trimmed } from './format.ts'
import type { ExactOutView, MakerOutReason, QuoteView } from './quote.ts'

/** A sentence, with the parts set in bold marked. */
export type Line = (string | { b: string })[]

export const plain = (line: Line): string => line.map((p) => (typeof p === 'string' ? p : p.b)).join('')

export const MAKER_OUT: Record<MakerOutReason, string> = {
  band: 'The price is outside the maker’s limit, so the pool fills all of it.',
  drift: 'The price moved too fast for the maker, so the pool fills all of it.',
  underfunded: 'The maker can’t cover a fill right now, so the pool fills all of it.',
  wouldFail: 'The maker’s fill would fail right now, so the pool fills all of it.',
  other: 'The pool fills all of it.',
}

/** The line under the total. Empty when the quote has nothing to say (no split to speak of). */
export function gainLine(view: QuoteView, inToken: { symbol: string; decimals: number }, outDecimals: number): Line {
  switch (view.kind) {
    case 'normal': {
      const one = 10n ** BigInt(outDecimals)
      const more = cut(view.more, outDecimals, view.more < one ? 4 : 2)
      if (/^[0.]+$/.test(more)) return ['The same as the pool alone would give.']
      const percent = cut(view.betterBps, 2, 2)
      return [{ b: `${more} more` }, ` than the pool alone would give: a ${percent}% better price.`]
    }
    case 'poolDry':
      return [
        'The pool alone would run dry at ',
        { b: `${cut(view.dryAt, inToken.decimals, 0)} ${inToken.symbol}` },
        `. With the maker, all ${trimmed(view.amount, inToken.decimals, 2)} goes through.`,
      ]
    case 'makerOut':
      return [MAKER_OUT[view.reason]]
    case 'tooBig':
      return [
        'That is more than the pool and the maker can fill right now. ' +
          `Try ${trimmed(view.tryAtMost, inToken.decimals, 0)} or less.`,
      ]
    default:
      return []
  }
}

type Token = { symbol: string; decimals: number }

/** The line under the total for exact output. */
export function outLine(view: ExactOutView, inToken: Token, outToken: Token): Line {
  switch (view.kind) {
    case 'normal': {
      const one = 10n ** BigInt(inToken.decimals)
      const less = cut(view.less, inToken.decimals, view.less < one ? 4 : 2)
      if (/^[0.]+$/.test(less)) return ['The same as the pool alone would cost.']
      return [{ b: `${less} less` }, ` than the pool alone would cost: a ${cut(view.betterBps, 2, 2)}% better price.`]
    }
    case 'makerOut':
      return [MAKER_OUT[view.reason]]
    case 'pastEnd':
      return [`You can ask for up to ${cut(view.upTo, outToken.decimals, 0)} ${outToken.symbol}. To get more, type what you pay.`]
    default:
      return []
  }
}
