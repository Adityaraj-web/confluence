// The only shapes that leave the chain layer. reader.ts decodes; quote.ts decides what the page shows.
import { decodeErrorResult, decodeFunctionResult, toFunctionSelector } from 'viem'
import { lensAbi } from '../abi/lens.ts'
import { quoterAbi } from '../abi/quoter.ts'
export type Hex = `0x${string}`

export interface LegQuote { maker: Hex; strategyHash: Hex; amountIn: bigint; amountOut: bigint; status: number }

/** ConfluenceLens.Breakdown, without `gainBps`: it is never shown, so it is never decoded. */
export interface LensQuote {
  totalIn: bigint
  totalOut: bigint
  poolIn: bigint
  poolOut: bigint
  poolOnlyIn: bigint
  poolOnlyOut: bigint
  poolExact: boolean
  poolOnlyExact: boolean
  snapTick: number
  planCode: number
  legs: LegQuote[]
}

const NOT_ENOUGH_LIQUIDITY = toFunctionSelector('NotEnoughLiquidity(bytes32)')

export type QuoterResult = { ok: true; amountOut: bigint } | { ok: false; reason: 'notEnoughLiquidity' }

export function decodeLens(data: Hex): LensQuote {
  const b = decodeFunctionResult({ abi: lensAbi, functionName: 'quote', data })
  return {
    totalIn: b.totalIn,
    totalOut: b.totalOut,
    poolIn: b.poolIn,
    poolOut: b.poolOut,
    poolOnlyIn: b.poolOnlyIn,
    poolOnlyOut: b.poolOnlyOut,
    poolExact: b.poolExact,
    poolOnlyExact: b.poolOnlyExact,
    snapTick: b.snapTick,
    planCode: b.planCode,
    legs: b.legs.map((l) => ({ ...l })),
  }
}

/** The one revert that is an answer: the pool and the maker can't fill the amount. Anything else throws. */
export function decodeQuoterRevert(data: Hex): QuoterResult {
  let error = decodeErrorResult({ abi: quoterAbi, data })
  if (error.errorName === 'UnexpectedRevertBytes') {
    const inner = error.args[0]
    if (inner.startsWith(NOT_ENOUGH_LIQUIDITY)) error = decodeErrorResult({ abi: quoterAbi, data: inner })
  }
  if (error.errorName === 'NotEnoughLiquidity') return { ok: false, reason: 'notEnoughLiquidity' }
  throw new Error(`quoter reverted: ${data.slice(0, 74)}`)
}
