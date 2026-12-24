// A scripted chain for the walk: swaps in, the four RPC answers out, with the faults a test asks for.
import {
  decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, numberToHex, parseAbiParameters,
  toFunctionSelector,
} from 'viem'
import { hookEventsAbi, hookReadAbi } from '../../src/abi/hook.ts'
import { extsloadManyAbi, poolSwapAbi } from '../../src/abi/poolLog.ts'
import { HOOK, POOL_ID, POOL_MANAGER, POSITION, STRATEGY, UNIVERSAL_ROUTER } from '../../src/chain/constants.ts'
import type { Hex } from '../../src/chain/reader.ts'

export const URLS = ['http://a.test', 'http://b.test', 'http://c.test']

/** One swap block. `swaps` is how many swaps it holds; every other field has a default from the block. */
export interface Block { block: number; swaps?: number; snapTick?: number; leg?: boolean }

const timeOf = (block: number) => 1_790_000_000 + block
const tickIn = (b: Block) => b.snapTick ?? 276_200
const emaIn = (b: Block) => BigInt(tickIn(b)) << 16n

export function wordOf(b: Block | undefined): Hex {
  if (!b) return numberToHex(0n, { size: 32 })
  const v = BigInt(timeOf(b.block)) | (BigInt(b.block) << 40n) | (BigInt(tickIn(b)) << 104n) | (emaIn(b) << 128n)
  return numberToHex(v, { size: 32 })
}

/** The raw logs of a swap block, as eth_getLogs answers them. */
export function logsOf(b: Block) {
  const tx = numberToHex(BigInt(b.block), { size: 32 })
  let logIndex = 0
  const log = (address: Hex, topics: unknown, data: Hex) => ({
    address, topics: topics as Hex[], data, blockNumber: numberToHex(b.block), transactionHash: tx,
    logIndex: numberToHex(logIndex++),
  })
  const logs = [log(HOOK, encodeEventTopics({ abi: hookEventsAbi, eventName: 'AnchorUpdated', args: { poolId: POOL_ID } }),
    encodeAbiParameters(parseAbiParameters('int24, int56, uint40'), [tickIn(b), emaIn(b), timeOf(b.block)]))]
  for (let i = 0; i < (b.swaps ?? 1); i++) {
    const legs = b.leg === false ? [] : [{ strategyHash: STRATEGY, amountIn: 550_000_000n, amountOut: 546_000_000_000_000_000_000n, status: 0 }]
    const swap = hookEventsAbi.find((e) => e.name === 'ConfluenceSwap')!
    logs.push(log(HOOK, encodeEventTopics({ abi: hookEventsAbi, eventName: 'ConfluenceSwap', args: { poolId: POOL_ID } }),
      encodeAbiParameters(swap.inputs.filter((p) => !('indexed' in p && p.indexed)), [
        true, true, -1_000_000_000n, tickIn(b), tickIn(b), 78796722992729812567148784896901478n, POSITION.liquidity, 3000, legs,
      ] as never)))
    logs.push(log(POOL_MANAGER, encodeEventTopics({ abi: poolSwapAbi, eventName: 'Swap', args: { id: POOL_ID, sender: UNIVERSAL_ROUTER } }),
      encodeAbiParameters(parseAbiParameters('int128, int128, uint160, uint128, int24, uint24'), [
        legs.length ? -450_000_000n : -1_000_000_000n, 445_000_000_000_000_000_000n, 78500000000000000000000000000000000n,
        POSITION.liquidity, 276_100, 3000,
      ])))
  }
  return logs
}

export class Node {
  blocks: Block[]
  head: number
  down = new Set<string>()
  /** Endpoints that answer no log for these blocks. */
  missing = new Map<string, Set<number>>()
  /** Endpoints whose word at any block is this one. */
  stuck = new Map<string, Hex>()
  /** Endpoints that are this many blocks behind. */
  behind = new Map<string, number>()
  /** The two bitmap words. By default only the position's two ends are set. */
  ticks: [bigint, bigint] = [1n << BigInt(4595 - 17 * 256), 1n << BigInt(4615 - 18 * 256)]
  ticksFail = false
  /** Each happens once, to the first request of its method (and block, if one is named). */
  faults: { method: string; block?: number; fault: 'slow' | 'drop' | 'garbled' | 'rpcError' | 'limited' | 'wrongLogs' | number }[] = []
  registered: { maker: Hex; strategyHash: Hex; params: { feeE9: number; bandBps: number; driftTicks: number; exclusive: boolean; salt: bigint } }[] = []
  log: { url: string; method: string; block?: number }[] = []

  constructor(blocks: Block[], head = Math.max(0, ...blocks.map((b) => b.block)) + 10) {
    this.blocks = [...blocks].sort((a, b) => a.block - b.block)
    this.head = head
  }

  latest(at: number) {
    return this.blocks.findLast((b) => b.block <= at)
  }

  count(method: string) {
    return this.log.filter((r) => r.method === method).length
  }

  private answer(url: string, method: string, params: unknown[]): unknown {
    if (method === 'eth_blockNumber') return numberToHex(this.head - (this.behind.get(url) ?? 0))
    if (method === 'eth_getStorageAt') {
      const at = Number(params[2] as Hex)
      return this.stuck.get(url) ?? wordOf(this.latest(at))
    }
    if (method === 'eth_getLogs') {
      const at = Number((params[0] as { fromBlock: Hex }).fromBlock)
      const found = this.blocks.find((b) => b.block === at)
      return found && !this.missing.get(url)?.has(at) ? logsOf(found) : []
    }
    if (method === 'eth_call') {
      const { data } = params[0] as { data: Hex }
      if (data.startsWith(toFunctionSelector('extsload(bytes32[])'))) {
        if (this.ticksFail) throw new Error('no state')
        const { args } = decodeFunctionData({ abi: extsloadManyAbi, data })
        const words = (args[0] as Hex[]).map((_, i) => numberToHex(this.ticks[i] ?? 0n, { size: 32 }))
        return encodeFunctionResult({ abi: extsloadManyAbi, functionName: 'extsload', result: words })
      }
      return encodeFunctionResult({ abi: hookReadAbi, functionName: 'strategiesOf', result: this.registered })
    }
    throw new Error(`the node has no ${method}`)
  }

  fetchFn: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input).replace(/\/$/, '')
    if (this.down.has(url)) return new Response('down', { status: 502 })
    const { id, method, params } = JSON.parse(String(init!.body))
    this.log.push({ url, method })
    const headers = { 'content-type': 'application/json' }
    const json = (body: object) => new Response(JSON.stringify({ jsonrpc: '2.0', id, ...body }), { headers })
    const at = method === 'eth_getStorageAt' ? Number(params[2])
      : method === 'eth_getLogs' ? Number(params[0].fromBlock) : method === 'eth_call' ? Number(params[1]) : undefined
    // Recorded before any fault, so that a faulted request is counted against its block too.
    this.log.at(-1)!.block = at
    const i = this.faults.findIndex((f) => f.method === method && (f.block === undefined || f.block === at))
    const fault = i < 0 ? undefined : this.faults.splice(i, 1)[0]!.fault
    // As fetch does, a slow request rejects when its caller gives up on it.
    if (fault === 'slow') await new Promise<void>((done, fail) => {
      const timer = setTimeout(done, 200)
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        fail(new DOMException('This operation was aborted', 'AbortError'))
      })
    })
    if (fault === 'drop') throw new TypeError('fetch failed')
    if (fault === 'garbled') return new Response('{"jsonrpc":', { headers })
    if (fault === 'rpcError') return json({ error: { code: -32000, message: 'missing trie node' } })
    if (typeof fault === 'number') return new Response('no', { status: fault })
    // Tenderly's answer when it limits: a 429 with a JSON-RPC error in it, which viem wraps as another class.
    if (fault === 'limited') {
      const body = { jsonrpc: '2.0', id, error: { code: -32005, message: 'rate limit exceeded' } }
      return new Response(JSON.stringify(body), { status: 429, headers })
    }
    if (fault === 'wrongLogs') {
      const found = this.blocks.find((b) => b.block === at)!
      return json({ result: logsOf({ ...found, snapTick: tickIn(found) + 1 }) })
    }
    try {
      return json({ result: this.answer(url, method, params ?? []) })
    } catch (error) {
      return json({ error: { code: -32000, message: (error as Error).message } })
    }
  }
}
