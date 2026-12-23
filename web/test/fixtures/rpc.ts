// A scripted JSON-RPC node for the reader's tests and the browser tests. It decodes each call with the real ABIs and
// fails on anything it was not told about, so a new read can't pass unnoticed.
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, numberToHex, toFunctionSelector } from 'viem'
import { erc20Abi } from '../../src/abi/erc20.ts'
import { faucetAbi } from '../../src/abi/faucet.ts'
import { permit2Abi } from '../../src/abi/permit2.ts'
import { hookReadAbi } from '../../src/abi/hook.ts'
import { lensAbi } from '../../src/abi/lens.ts'
import { erc20WriteAbi } from '../../src/abi/erc20Write.ts'
import { quoterAbi } from '../../src/abi/quoter.ts'
import { quoterExactOutAbi } from '../../src/abi/quoterOut.ts'
import { poolManagerAbi } from '../../src/abi/poolManager.ts'
import { HOOK, LENS, PERMIT2, POOL_MANAGER, QUOTER, TOKENS, UNIVERSAL_ROUTER } from '../../src/chain/constants.ts'
import type { Hex } from '../../src/chain/reader.ts'
import { HASH, MAKER } from './lens.ts'

const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11'
/** Where the scripted faucet stands. No deployments file has one yet. */
export const TEST_FAUCET: Hex = '0xfafafafafafafafafafafafafafafafafafafafa'
export const BLOCK_TIME = 1_797_900_000n

/** What a connected wallet's reads find. The tests change it as the chain would change. */
export interface WalletState {
  eth: bigint
  balance: [bigint, bigint]
  toPermit2: [bigint, bigint]
  toRouter: [Permitted, Permitted]
  faucet: { next: 0 | 1; claimableAt: bigint; stock: bigint; claimRevert?: Hex }
  /** `eth_estimateGas` of the router's call. */
  estimate?(data: Hex): bigint | { revert: Hex }
  receipts: Record<string, unknown>
  /** The account's mined transactions so far, and what a node holds of one by its hash. */
  nonce: number
  txs: Record<string, { nonce: Hex }>
}
export interface Permitted { amount: bigint; expiration: number; nonce: number }

const NONE: Permitted = { amount: 0n, expiration: 0, nonce: 0 }
export const walletState = (over: Partial<WalletState> = {}): WalletState => ({
  eth: 10n ** 16n, balance: [0n, 0n], toPermit2: [0n, 0n], toRouter: [NONE, NONE],
  faucet: { next: 1, claimableAt: 0n, stock: 1_000_000n * 10n ** 18n }, receipts: {}, nonce: 7, txs: {}, ...over,
})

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
  wallet?(): WalletState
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

/** The token, Permit2 and faucet calls of a connected wallet. */
function walletCall(w: WalletState, target: string, data: Hex): { data: Hex } | { revert: Hex } | null {
  const token = TOKENS.findIndex((t) => t.address.toLowerCase() === target) as -1 | 0 | 1
  if (token >= 0) {
    const i = token as 0 | 1
    const call = decodeFunctionData({ abi: [...erc20Abi, ...erc20WriteAbi], data })
    if (call.functionName === 'balanceOf') {
      const mine = call.args![0].toLowerCase() === TEST_FAUCET ? (w.faucet.next === i ? w.faucet.stock : 0n) : w.balance[i]
      return { data: encodeFunctionResult({ abi: erc20Abi, functionName: 'balanceOf', result: mine }) }
    }
    if (call.functionName === 'allowance')
      return { data: encodeFunctionResult({ abi: erc20Abi, functionName: 'allowance', result: w.toPermit2[i] }) }
    return { data: numberToHex(1n, { size: 32 }) }
  }
  if (target === PERMIT2.toLowerCase()) {
    const [, asked] = decodeFunctionData({ abi: permit2Abi, data }).args as [Hex, Hex, Hex]
    const p = w.toRouter[asked.toLowerCase() === TOKENS[0].address.toLowerCase() ? 0 : 1]
    return { data: encodeFunctionResult({ abi: permit2Abi, functionName: 'allowance', result: p }) }
  }
  if (target === TEST_FAUCET) {
    const { functionName } = decodeFunctionData({ abi: faucetAbi, data })
    const next = [TOKENS[w.faucet.next].address, 1000n * 10n ** BigInt(TOKENS[w.faucet.next].decimals)] as const
    if (functionName === 'claimableAt')
      return { data: encodeFunctionResult({ abi: faucetAbi, functionName, result: w.faucet.claimableAt }) }
    if (functionName === 'claim' && w.faucet.claimRevert) return { revert: w.faucet.claimRevert }
    return { data: encodeFunctionResult({ abi: faucetAbi, functionName: 'next', result: next }) }
  }
  return null
}

function ethCall(world: World, to: string, data: Hex, seen: Seen): { data: Hex } | { revert: Hex } {
  const target = to.toLowerCase()
  if (world.wallet) {
    const r = walletCall(world.wallet(), target, data)
    if (r) return r
    if (target === UNIVERSAL_ROUTER.toLowerCase()) {
      const s = world.swap!(data, '')
      return 'revert' in s ? s : { data: '0x' }
    }
  }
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
    return { result: { number: params[0], timestamp: numberToHex(BLOCK_TIME), baseFeePerGas: numberToHex(500_000n) } }
  if (method === 'eth_getBalance') return { result: numberToHex(world.wallet!().eth) }
  if (method === 'eth_getTransactionReceipt') return { result: world.wallet!().receipts[params[0] as string] ?? null }
  if (method === 'eth_getTransactionByHash') return { result: world.wallet!().txs[params[0] as string] ?? null }
  if (method === 'eth_getTransactionCount') {
    const tag = params[1] as string
    // A node has no state for a block it has not seen.
    if (tag !== 'pending' && BigInt(tag) > head) return { error: { code: -32000, message: 'header not found' } }
    return { result: numberToHex(world.wallet!().nonce) }
  }
  if (method === 'eth_estimateGas') {
    const [tx, tag] = params as [{ data: Hex }, Hex]
    seen.block = BigInt(tag)
    const r = world.wallet!().estimate!(tx.data)
    return typeof r === 'bigint' ? { result: numberToHex(r) } : { error: { code: 3, message: 'execution reverted', data: r.revert } }
  }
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
