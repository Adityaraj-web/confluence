// What only the swap page reads. Kept out of reader.ts so the home page's bundle does not carry it; methods the home
// page does not use go through `client.request` (D-82). Every read is one endpoint at one block, as reader.ts.
import { decodeFunctionResult, encodeFunctionData, encodePacked, keccak256, numberToHex } from 'viem'
import { call, readContract } from 'viem/actions'
import { lensAbi } from '../abi/lens.ts'
import { poolManagerAbi } from '../abi/poolManager.ts'
import { quoterAbi } from '../abi/quoter.ts'
import { quoterExactOutAbi } from '../abi/quoterOut.ts'
import { readFaucetNext, type FaucetNext } from './accountReader.ts'
import { atOneBlock, type Client, type Options } from './client.ts'
import { FAUCET, LENS, POOL_ID, POOL_KEY, POOL_MANAGER, QUOTER } from './constants.ts'
import { decodeQuoterRevert, readLadderAt, revertData, toLensQuote, type Hex, type Ladder, type LensQuote } from './reader.ts'

export interface Ask { amount: bigint; mode: 'in' | 'out'; zeroForOne: boolean }
/** The Lens's `minHookGas` is D-55's floor. */
export interface SwapQuote extends LensQuote { minHookGas: bigint }
/** Exact input: the amount out. Exact output: the amount in. */
export type QuoterAmount = { ok: true; amount: bigint } | { ok: false; reason: 'notEnoughLiquidity' }

export interface SwapRead {
  block: bigint
  url: string
  lens: SwapQuote
  quoter: QuoterAmount
  sqrtPriceX96: bigint
  tick: number
  baseFee: bigint
  tip: bigint
  /** What the faucet gives next; null without one. No wallet is needed to know it. */
  faucet?: FaucetNext | null
}

export interface SwapReader {
  quote(ask: Ask): Promise<SwapRead>
  /** Only after a `tooBig` answer, for the amount to suggest. */
  ladder(zeroForOne: boolean): Promise<Ladder>
}

/** v4-core StateLibrary: `pools` is slot 6 of the PoolManager, and slot0 is the pool's first word. */
export const SLOT0 = keccak256(encodePacked(['bytes32', 'uint256'], [POOL_ID, 6n]))
/** The pool's tick in slot0's word. */
export const tickOf = (word: `0x${string}`) => Number(BigInt.asIntN(24, BigInt(word) >> 160n))

async function readQuoter(client: Client, { amount, mode, zeroForOne }: Ask, blockNumber: bigint): Promise<QuoterAmount> {
  const exactIn = mode === 'in'
  const params = { poolKey: POOL_KEY, zeroForOne, exactAmount: amount, hookData: '0x' } as const
  const data = exactIn
    ? encodeFunctionData({ abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [params] })
    : encodeFunctionData({ abi: quoterExactOutAbi, functionName: 'quoteExactOutputSingle', args: [params] })
  try {
    const answer = await call(client, { to: QUOTER, data, blockNumber })
    const [quoted] = exactIn
      ? decodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInputSingle', data: answer.data! })
      : decodeFunctionResult({ abi: quoterExactOutAbi, functionName: 'quoteExactOutputSingle', data: answer.data! })
    return { ok: true, amount: quoted }
  } catch (error) {
    const revert = revertData(error)
    if (!revert) throw error
    const decoded = decodeQuoterRevert(revert)
    if (decoded.ok) throw error
    return decoded
  }
}

/** Everything a quote reads, at `blockNumber` on `client`, with that block's timestamp. The rehearsal uses it so its
 *  quote and its run are one endpoint and one block. */
export async function readSwapAt(client: Client, blockNumber: bigint, ask: Ask) {
  const specified = ask.mode === 'in' ? -ask.amount : ask.amount
  const [breakdown, quoter, word, header, tip] = await Promise.all([
    readContract(client, { address: LENS, abi: lensAbi, functionName: 'quote', args: [POOL_KEY, ask.zeroForOne, specified], blockNumber }),
    readQuoter(client, ask, blockNumber),
    readContract(client, { address: POOL_MANAGER, abi: poolManagerAbi, functionName: 'extsload', args: [SLOT0], blockNumber }),
    client.request({ method: 'eth_getBlockByNumber', params: [numberToHex(blockNumber), false] }),
    client.request({ method: 'eth_maxPriorityFeePerGas' }),
  ])
  const slot0 = BigInt(word)
  return {
    lens: { ...toLensQuote(breakdown), minHookGas: breakdown.minHookGas },
    quoter,
    sqrtPriceX96: slot0 & ((1n << 160n) - 1n),
    tick: tickOf(word),
    baseFee: BigInt(header!.baseFeePerGas!),
    tip: BigInt(tip),
    timestamp: BigInt(header!.timestamp),
  }
}

export function createSwapReader(options: Options & { faucet?: Hex } = {}): SwapReader {
  const read = atOneBlock(options)
  // Only a faucet the deployments file records; a test names its own.
  const faucet = 'faucet' in options ? options.faucet : FAUCET
  return {
    async quote(ask) {
      const { value, block, url } = await read(async (client, at) => {
        const [{ timestamp: _, ...swap }, next] = await Promise.all([
          readSwapAt(client, at, ask),
          // The line under the ruler is not worth losing a quote for.
          faucet ? readFaucetNext(client, at, faucet).catch(() => null) : null,
        ])
        return { ...swap, faucet: next }
      })
      return { block, url, ...value }
    },
    async ladder(zeroForOne) {
      const { value, block, url } = await read((client, at) => readLadderAt(client, at, zeroForOne))
      return { block, url, rungs: value }
    },
  }
}
