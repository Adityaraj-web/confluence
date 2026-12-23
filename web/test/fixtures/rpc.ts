// A scripted JSON-RPC node for the reader's tests and the browser tests. It decodes each call with the real ABIs and
// fails on anything it was not told about, so a new read can't pass unnoticed.
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, numberToHex, toFunctionSelector } from 'viem'
import { hookReadAbi } from '../../src/abi/hook.ts'
import { lensAbi } from '../../src/abi/lens.ts'
import { quoterAbi } from '../../src/abi/quoter.ts'
import { quoterExactOutAbi } from '../../src/abi/quoterOut.ts'
import { poolManagerAbi } from '../../src/abi/poolManager.ts'
import { HOOK, LENS, PERMIT2, POOL_MANAGER, QUOTER, TOKENS, UNIVERSAL_ROUTER } from '../../src/chain/constants.ts'
import type { Hex } from '../../src/chain/reader.ts'
import { HASH, MAKER } from './lens.ts'

const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11'

export interface World {
  /** Encoded Lens answer for an exact-input amount. */
  lens(amount: bigint, zeroForOne: boolean): Hex
  quoter(amount: bigint, zeroForOne: boolean): { out: bigint } | { revert: Hex }
  /** The swap page's reads. A world without them answers none. */
  lensOut?(amount: bigint, zeroForOne: boolean): Hex
  quoterOut?(amount: bigint, zeroForOne: boolean): { in: bigint } | { revert: Hex }
  slot0?(): { sqrtPriceX96: bigint; tick: number }
  /** What the router does inside `eth_simulateV1`, given its calldata. */
  swap?(data: Hex, from: string): { logs: unknown[]; gasUsed: bigint } | { revert: Hex }
  /** slot0 as the simulation reads it after the swap; without it, `slot0`. */
  slot0After?(): { sqrtPriceX96: bigint; tick: number }
}

/** One call of an `eth_simulateV1` request. */
export interface SimCall { from: string; to: string; data: Hex; gas?: Hex }

/** Lens, quoter and extsload answer as they do to `eth_call`; the token and Permit2 calls succeed; the router's is `world.swap`. */
function simulate(world: World, calls: SimCall[], seen: Seen) {
  return calls.map((c) => {
    const to = c.to.toLowerCase()
    const done = (returnData: Hex, logs: unknown[] = [], gasUsed = 50_000n) =>
      ({ status: '0x1', returnData, logs, gasUsed: numberToHex(gasUsed) })
    const failed = (data: Hex) =>
      ({ status: '0x0', returnData: data, logs: [], gasUsed: '0x1', error: { code: 3, message: 'execution reverted', data } })
    if (to === UNIVERSAL_ROUTER.toLowerCase()) {
      const r = world.swap!(c.data, c.from)
      return 'revert' in r ? failed(r.revert) : done('0x', r.logs, r.gasUsed)
    }
    if ([PERMIT2, ...TOKENS.map((t) => t.address)].some((a) => a.toLowerCase() === to)) return done('0x')
    const after = to === POOL_MANAGER.toLowerCase() && world.slot0After ? { ...world, slot0: world.slot0After } : world
    const r = ethCall(after, c.to, c.data, seen)
    return 'data' in r ? done(r.data) : failed(r.revert)
  })
}

export interface Seen { method: string; to?: string; block?: bigint; amounts: bigint[] }

type Answer = { result: unknown } | { error: { code: number; message: string; data?: Hex } }

const strategies = () =>
  encodeFunctionResult({
    abi: hookReadAbi,
    functionName: 'strategiesOf',
    result: [{
      maker: MAKER, strategyHash: HASH,
      params: { feeE9: 3_000_000, bandBps: 200, driftTicks: 300, exclusive: true, salt: 0n },
    }],
  })

function ethCall(world: World, to: string, data: Hex, seen: Seen): { data: Hex } | { revert: Hex } {
  const target = to.toLowerCase()
  if (target === LENS.toLowerCase()) {
    const [, zeroForOne, specified] = decodeFunctionData({ abi: lensAbi, data }).args as [unknown, boolean, bigint]
    if (specified > 0n && world.lensOut) {
      seen.amounts.push(specified)
      return { data: world.lensOut(specified, zeroForOne) }
    }
    seen.amounts.push(-specified)
    return { data: world.lens(-specified, zeroForOne) }
  }
  if (target === QUOTER.toLowerCase() && data.startsWith(toFunctionSelector(quoterExactOutAbi[0])) && world.quoterOut) {
    const params = decodeFunctionData({ abi: quoterExactOutAbi, data }).args[0]
    seen.amounts.push(params.exactAmount)
    const answer = world.quoterOut(params.exactAmount, params.zeroForOne)
    if ('revert' in answer) return answer
    return { data: encodeFunctionResult({ abi: quoterExactOutAbi, functionName: 'quoteExactOutputSingle', result: [answer.in, 250_000n] }) }
  }
  if (target === POOL_MANAGER.toLowerCase() && world.slot0) {
    decodeFunctionData({ abi: poolManagerAbi, data })
    const { sqrtPriceX96, tick } = world.slot0()
    const word = sqrtPriceX96 | (BigInt.asUintN(24, BigInt(tick)) << 160n) | (3000n << 208n)
    return { data: numberToHex(word, { size: 32 }) }
  }
  if (target === QUOTER.toLowerCase()) {
    const params = decodeFunctionData({ abi: quoterAbi, data }).args![0] as { zeroForOne: boolean; exactAmount: bigint }
    seen.amounts.push(params.exactAmount)
    const answer = world.quoter(params.exactAmount, params.zeroForOne)
    if ('revert' in answer) return answer
    return { data: encodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInputSingle', result: [answer.out, 250_000n] }) }
  }
  if (target === HOOK.toLowerCase()) return { data: strategies() }
  if (target === MULTICALL3) {
    const calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as
      readonly { target: string; callData: Hex }[]
    const results = calls.map((c) => {
      const r = ethCall(world, c.target, c.callData, seen)
      return 'data' in r ? { success: true, returnData: r.data } : { success: false, returnData: r.revert }
    })
    return { data: encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results }) }
  }
  throw new Error(`unknown call to ${to}`)
}

export function answer(world: World, head: bigint, method: string, params: unknown[], log: Seen[] = []): Answer {
  const seen: Seen = { method, amounts: [] }
  log.push(seen)
  if (method === 'eth_blockNumber') return { result: numberToHex(head) }
  if (method === 'eth_chainId') return { result: '0x82' }
  if (method === 'eth_maxPriorityFeePerGas') return { result: numberToHex(1_000_000n) }
  if (method === 'eth_getBlockByNumber')
    return { result: { number: params[0], timestamp: numberToHex(1_797_900_000n), baseFeePerGas: numberToHex(500_000n) } }
  if (method === 'eth_simulateV1') {
    const [{ blockStateCalls: [{ calls }] }, tag] = params as [{ blockStateCalls: [{ calls: SimCall[] }] }, Hex]
    seen.block = BigInt(tag)
    return { result: [{ calls: simulate(world, calls, seen) }] }
  }
  if (method !== 'eth_call') throw new Error(`unknown method ${method}`)
  const [call, tag] = params as [{ to: string; data: Hex }, Hex]
  seen.to = call.to.toLowerCase()
  seen.block = BigInt(tag)
  // A node has no state for a block it has not seen.
  if (seen.block > head) return { error: { code: -32000, message: 'header not found' } }
  const r = ethCall(world, call.to, call.data, seen)
  return 'data' in r ? { result: r.data } : { error: { code: 3, message: 'execution reverted', data: r.revert } }
}
