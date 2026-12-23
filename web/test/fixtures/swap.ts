// Quotes for the swap page's tests and its state gallery, decoded from real-ABI answers. The exact-input and
// exact-output figures are the live pool's on 22 December 2026 (block 67229725).
import { decodeLens } from '../../src/chain/reader.ts'
import type { SwapShown } from '../../src/swap/quoteStore.ts'
import { AT_1000, encodeLens, type Fill } from './lens.ts'

export const OUT_ASK = 991549859869719173233n
const OUT: Fill = {
  amount: OUT_ASK, totalIn: 1022310748n, totalOut: OUT_ASK, legIn: 563240876n, legOut: 546291174301111948639n,
  status: 0, poolOnlyIn: 1029000001n, poolOnlyOut: OUT_ASK, poolExact: true, planCode: 0,
}

/** `fill` as an answer at block 67229725 with the pool at tick 276104. */
export function quoteShown(mode: 'in' | 'out' = 'in', fill: Fill = mode === 'in' ? AT_1000 : OUT, zeroForOne = true,
  quoterOk = true): SwapShown {
  return {
    failed: false, waiting: false, end: {},
    answer: {
      ask: { amount: fill.amount, mode, zeroForOne },
      block: 67_229_725n, url: 'fixture',
      lens: { ...decodeLens(encodeLens(fill)), minHookGas: 2_151_413n },
      quoter: quoterOk
        ? { ok: true, amount: mode === 'in' ? fill.totalOut : fill.totalIn }
        : { ok: false, reason: 'notEnoughLiquidity' },
      sqrtPriceX96: 78361599562334048374370274547203943n, tick: 276104,
      baseFee: 500_000n, tip: 1_000_000n,
    },
  }
}
