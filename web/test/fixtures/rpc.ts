// A scripted JSON-RPC node for the reader's tests and the browser tests. It decodes each call with the real ABIs and
// fails on anything it was not told about, so a new read can't pass unnoticed.
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, numberToHex } from 'viem'
import { hookReadAbi } from '../../src/abi/hook.ts'
import { lensAbi } from '../../src/abi/lens.ts'
import { quoterAbi } from '../../src/abi/quoter.ts'
import { HOOK, LENS, QUOTER } from '../../src/chain/constants.ts'
import type { Hex } from '../../src/chain/reader.ts'
import { HASH, MAKER } from './lens.ts'

const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11'

export interface World {
  /** Encoded Lens answer for an exact-input amount. */
  lens(amount: bigint, zeroForOne: boolean): Hex
  quoter(amount: bigint, zeroForOne: boolean): { out: bigint } | { revert: Hex }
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
    seen.amounts.push(-specified)
    return { data: world.lens(-specified, zeroForOne) }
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
  if (method !== 'eth_call') throw new Error(`unknown method ${method}`)
  const [call, tag] = params as [{ to: string; data: Hex }, Hex]
  seen.to = call.to.toLowerCase()
  seen.block = BigInt(tag)
  // A node has no state for a block it has not seen.
  if (seen.block > head) return { error: { code: -32000, message: 'header not found' } }
  const r = ethCall(world, call.to, call.data, seen)
  return 'data' in r ? { result: r.data } : { error: { code: 3, message: 'execution reverted', data: r.revert } }
}
