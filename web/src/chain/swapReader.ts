// What only the swap page reads. Kept out of reader.ts so the home page's bundle does not carry it (D-82).
import type { LensQuote, Strategy } from './reader.ts'

export interface Ask { amount: bigint; mode: 'in' | 'out'; zeroForOne: boolean }
export type SwapQuote = LensQuote
export type { Strategy }
