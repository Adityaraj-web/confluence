// The only shapes that leave the chain layer. reader.ts decodes; quote.ts decides what the page shows.
import {
  BaseError, decodeErrorResult, decodeFunctionResult, encodeFunctionData, toFunctionSelector,
  type ContractFunctionReturnType,
} from 'viem'
import { call, multicall, readContract } from 'viem/actions'
import { hookReadAbi } from '../abi/hook.ts'
import { lensAbi } from '../abi/lens.ts'
import { quoterAbi } from '../abi/quoter.ts'
import { atOneBlock, type Client, type Options } from './client.ts'
import {
  HOOK, LADDER_CHUNK, LADDER_RUNGS, LADDER_STEP, LENS, POOL_ID, POOL_KEY, QUOTER, TOKENS,
} from './constants.ts'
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

type Breakdown = ContractFunctionReturnType<typeof lensAbi, 'view' | 'nonpayable' | 'pure', 'quote'>

export function toLensQuote(b: Breakdown): LensQuote {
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

export const decodeLens = (data: Hex): LensQuote =>
  toLensQuote(decodeFunctionResult({ abi: lensAbi, functionName: 'quote', data }))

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

export interface Strategy { maker: Hex; strategyHash: Hex; feeE9: number; bandBps: number; driftTicks: number }

export interface LiveQuote { block: bigint; url: string; lens: LensQuote; quoter: QuoterResult; strategies: Strategy[] }
export interface Ladder { block: bigint; url: string; rungs: { amount: bigint; lens: LensQuote }[] }

/** Rejects on failure; never returns a partial value. */
export interface ChainReader {
  quote(amount: bigint, zeroForOne: boolean): Promise<LiveQuote>
  ladder(zeroForOne: boolean): Promise<Ladder>
}

/** Exact input is a negative amount in v4's convention. */
const lensCall = (amount: bigint, zeroForOne: boolean) =>
  ({ address: LENS, abi: lensAbi, functionName: 'quote', args: [POOL_KEY, zeroForOne, -amount] }) as const

async function readQuoter(client: Client, amount: bigint, zeroForOne: boolean, blockNumber: bigint) {
  const data = encodeFunctionData({
    abi: quoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey: POOL_KEY, zeroForOne, exactAmount: amount, hookData: '0x' }],
  })
  try {
    const answer = await call(client, { to: QUOTER, data, blockNumber })
    const [amountOut] = decodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInputSingle', data: answer.data! })
    return { ok: true, amountOut } as const
  } catch (error) {
    const revert = revertData(error)
    if (!revert) throw error
    return decodeQuoterRevert(revert)
  }
}

export function revertData(error: unknown): Hex | undefined {
  if (!(error instanceof BaseError)) return undefined
  const { data } = error.walk() as { data?: Hex | { data?: Hex } }
  return typeof data === 'object' ? data.data : data
}

/** One quote's three reads at a block: the Lens, the quoter and the registered strategies. */
export async function readQuoteAt(client: Client, blockNumber: bigint, amount: bigint, zeroForOne: boolean) {
  const [breakdown, quoter, registered] = await Promise.all([
    readContract(client, { ...lensCall(amount, zeroForOne), blockNumber }),
    readQuoter(client, amount, zeroForOne, blockNumber),
    readContract(client, { address: HOOK, abi: hookReadAbi, functionName: 'strategiesOf', args: [POOL_ID], blockNumber }),
  ])
  const strategies: Strategy[] = registered.map(({ maker, strategyHash, params }) => ({
    maker, strategyHash, feeE9: params.feeE9, bandBps: params.bandBps, driftTicks: params.driftTicks,
  }))
  return { lens: toLensQuote(breakdown), quoter, strategies }
}

/** The ladder at a block: 50 to 3,000 of the input token in steps of 50, in Multicall3 chunks. */
export async function readLadderAt(client: Client, blockNumber: bigint, zeroForOne: boolean) {
  const unit = 10n ** BigInt(TOKENS[zeroForOne ? 0 : 1].decimals)
  const amounts = Array.from({ length: LADDER_RUNGS }, (_, i) => BigInt((i + 1) * LADDER_STEP) * unit)
  const chunks = Array.from({ length: Math.ceil(amounts.length / LADDER_CHUNK) }, (_, i) =>
    amounts.slice(i * LADDER_CHUNK, (i + 1) * LADDER_CHUNK))
  const answers = await Promise.all(chunks.map((chunk) =>
    multicall(client, {
      contracts: chunk.map((amount) => lensCall(amount, zeroForOne)),
      allowFailure: false,
      batchSize: 0,
      blockNumber,
    })))
  return answers.flat().map((breakdown, i) => ({ amount: amounts[i]!, lens: toLensQuote(breakdown) }))
}

export function createReader(options: Options = {}): ChainReader {
  const read = atOneBlock(options)
  return {
    async quote(amount, zeroForOne) {
      const { value, block, url } = await read((client, at) => readQuoteAt(client, at, amount, zeroForOne))
      return { block, url, ...value }
    },
    async ladder(zeroForOne) {
      const { value, block, url } = await read((client, at) => readLadderAt(client, at, zeroForOne))
      return { block, url, rungs: value }
    },
  }
}
