// recorded.json as the page uses it: the state of one block, for the first paint and for when no endpoint answers.
import raw from './recorded.json' with { type: 'json' }
import type { Hex, LensQuote, QuoterResult, Strategy } from '../chain/reader.ts'

type RawLens = (typeof raw.quotes.zeroForOne)['lens']

const lens = (l: RawLens): LensQuote => ({
  totalIn: BigInt(l.totalIn),
  totalOut: BigInt(l.totalOut),
  poolIn: BigInt(l.poolIn),
  poolOut: BigInt(l.poolOut),
  poolOnlyIn: BigInt(l.poolOnlyIn),
  poolOnlyOut: BigInt(l.poolOnlyOut),
  poolExact: l.poolExact,
  poolOnlyExact: l.poolOnlyExact,
  snapTick: l.snapTick,
  planCode: l.planCode,
  legs: l.legs.map((g) => ({
    maker: g.maker as Hex, strategyHash: g.strategyHash as Hex, status: g.status,
    amountIn: BigInt(g.amountIn), amountOut: BigInt(g.amountOut),
  })),
})

const both = <T>(of: (direction: 'zeroForOne' | 'oneForZero') => T) =>
  ({ true: of('zeroForOne'), false: of('oneForZero') })

export const recorded = {
  block: BigInt(raw.block),
  /** The two ends of the pool's one position. */
  range: [raw.ticks[0]!.tick, raw.ticks[1]!.tick] as const,
  timestamp: Number(raw.timestamp),
  strategies: raw.strategies as Strategy[],
  /** Keyed by `zeroForOne`. */
  quotes: both((d) => ({
    amount: BigInt(raw.quotes[d].amount),
    lens: lens(raw.quotes[d].lens),
    quoter: { ok: true, amountOut: BigInt(raw.quotes[d].quoterOut) } as QuoterResult,
  })),
  ladders: both((d) => raw.ladders[d].map((r) => ({ amount: BigInt(r.amount), lens: lens(r.lens) }))),
}
