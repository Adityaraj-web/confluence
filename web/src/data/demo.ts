// The two live swaps of 21 December, as history.json holds them (scripts/history.ts, checked against the receipts).
import raw from './history.json' with { type: 'json' }
import type { Hex } from '../chain/reader.ts'

type Swap = (typeof raw.demo)['exactIn']

const swap = (s: Swap) => ({
  tx: s.tx as Hex,
  timestamp: s.timestamp,
  amountIn: BigInt(s.amountIn),
  amountOut: BigInt(s.amountOut),
  legIn: BigInt(s.legIn),
  legOut: BigInt(s.legOut),
  poolOnlyOut: BigInt(s.before.poolOnlyOut),
})

export const exactIn = swap(raw.demo.exactIn)
export const exactOut = swap(raw.demo.exactOut)
