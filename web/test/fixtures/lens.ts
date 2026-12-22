// Lens and quoter answers built with the real ABIs, then decoded by the reader's own decoders. The 1,000 and 2,000
// figures are the live pool's on 22 December 2026 (block 67182749 and on; no trade since 67143046).
import { encodeErrorResult, encodeFunctionResult } from 'viem'
import { lensAbi } from '../../src/abi/lens.ts'
import { quoterAbi } from '../../src/abi/quoter.ts'
import type { Hex } from '../../src/chain/reader.ts'

export const MAKER = '0xe4B6175C1549A20c57919c0EC776f50907FC61DD'
export const HASH = '0xd9199c2452c9a2a87f4dc9aed92a2176e39153cd0a9fa708f87d2c82f6124a18'
export const POOL_ID = '0x5221a5866b6b4df5540522daf5b04607b3e5cc31808b8310e57757ad5823c263'

export interface Fill {
  amount: bigint
  totalIn: bigint
  totalOut: bigint
  legIn: bigint
  legOut: bigint
  status: number
  poolOnlyIn: bigint
  poolOnlyOut: bigint
  poolExact: boolean
  planCode: number
}

export const AT_1000: Fill = {
  amount: 1_000_000_000n, totalIn: 1_000_000_000n, totalOut: 970027437255456339666n,
  legIn: 550940589n, legOut: 534425504640656820177n, status: 0,
  poolOnlyIn: 1_000_000_000n, poolOnlyOut: 963634018461508878964n, poolExact: true, planCode: 0,
}

export const AT_2000: Fill = {
  amount: 2_000_000_000n, totalIn: 2_000_000_000n, totalOut: 1929621413243049253413n,
  legIn: 1102257211n, legOut: 1063465613850104978405n, status: 0,
  poolOnlyIn: 1_684_281_016n, poolOnlyOut: 1609843045918060772176n, poolExact: true, planCode: 0,
}

/** A fill with the maker out: everything is the pool's, and the leg carries `status`. */
export const makerOut = (base: Fill, status: number): Fill =>
  ({ ...base, legIn: 0n, legOut: 0n, status, totalOut: base.poolOnlyOut })

export function encodeLens(f: Fill): Hex {
  return encodeFunctionResult({
    abi: lensAbi,
    functionName: 'quote',
    result: {
      exactIn: true, totalIn: f.totalIn, totalOut: f.totalOut, poolIn: f.totalIn - f.legIn,
      poolOut: f.totalOut - f.legOut, poolOnlyIn: f.poolOnlyIn, poolOnlyOut: f.poolOnlyOut,
      poolExact: f.poolExact, poolOnlyExact: f.poolOnlyIn === f.amount, gainBps: 126n, snapTick: 276104,
      emaTickX: 18094751744n, anchorFresh: false, planCode: f.planCode, minHookGas: 2_151_859n,
      legs: [{ maker: MAKER, strategyHash: HASH, amountIn: f.legIn, amountOut: f.legOut, status: f.status }],
    },
  })
}

/** What V4Quoter reverts with past the pool: NotEnoughLiquidity wrapped in UnexpectedRevertBytes. */
export function quoterTooBig(): Hex {
  const inner = encodeErrorResult({ abi: quoterAbi, errorName: 'NotEnoughLiquidity', args: [POOL_ID] })
  return encodeErrorResult({ abi: quoterAbi, errorName: 'UnexpectedRevertBytes', args: [inner] })
}

export function quoterOtherRevert(): Hex {
  return encodeErrorResult({ abi: quoterAbi, errorName: 'UnexpectedRevertBytes', args: ['0xdeadbeef'] })
}
