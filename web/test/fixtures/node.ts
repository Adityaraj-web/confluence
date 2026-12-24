// A scripted chain for the walk and the scan: swaps in, RPC answers out, with the faults a test asks for.
import {
  decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, numberToHex, parseAbiParameters,
  toFunctionSelector,
} from 'viem'
import { aquaAbi } from '../../src/abi/aqua.ts'
import { hookEventsAbi, hookReadAbi } from '../../src/abi/hook.ts'
import { lensAbi } from '../../src/abi/lens.ts'
import { extsloadManyAbi, poolSwapAbi } from '../../src/abi/poolLog.ts'
import { HOOK, POOL_ID, POOL_MANAGER, POSITION, STRATEGY, TOKENS, UNIVERSAL_ROUTER } from '../../src/chain/constants.ts'
import type { Hex } from '../../src/chain/reader.ts'

export const URLS = ['http://a.test', 'http://b.test', 'http://c.test']

/** One swap block. `swaps` is how many swaps it holds; `lone` which of them the hook did not report. */
export interface Block { block: number; swaps?: number; snapTick?: number; leg?: boolean; lone?: number[]; time?: number }

export const OTHER_POOL = `0x${'77'.repeat(32)}` as Hex

const timeOf = (block: number) => 1_790_000_000 + block
const stampOf = (b: Block) => b.time ?? timeOf(b.block)
const tickIn = (b: Block) => b.snapTick ?? 276_200
const emaIn = (b: Block) => BigInt(tickIn(b)) << 16n

export function wordOf(b: Block | undefined): Hex {
  if (!b) return numberToHex(0n, { size: 32 })
  const v = BigInt(stampOf(b)) | (BigInt(b.block) << 40n) | (BigInt(tickIn(b)) << 104n) | (emaIn(b) << 128n)
  return numberToHex(v, { size: 32 })
}

/** Swap `i` of a block has a transaction of its own; `AnchorUpdated` is in the first one's. */
export const txOf = (block: number, i = 0) => numberToHex(BigInt(block * 100 + i), { size: 32 })

const logger = (block: number, first: number) => {
  let logIndex = first
  return (address: Hex, topics: unknown, data: Hex, tx: Hex) => ({
    address, topics: topics as Hex[], data, blockNumber: numberToHex(block), transactionHash: tx,
    logIndex: numberToHex(logIndex++),
  })
}

/** The raw logs of a swap block, as eth_getLogs answers them. */
export function logsOf(b: Block, pool: Hex = POOL_ID, first = 0) {
  const log = logger(b.block, first)
  const logs = [log(HOOK, encodeEventTopics({ abi: hookEventsAbi, eventName: 'AnchorUpdated', args: { poolId: pool } }),
    encodeAbiParameters(parseAbiParameters('int24, int56, uint40'), [tickIn(b), emaIn(b), stampOf(b)]), txOf(b.block))]
  for (let i = 0; i < (b.swaps ?? 1); i++) {
    const lone = b.lone?.includes(i)
    const legs = b.leg === false || lone ? [] : [{ strategyHash: STRATEGY, amountIn: 550_000_000n, amountOut: 546_000_000_000_000_000_000n, status: 0 }]
    if (!lone) {
      const swap = hookEventsAbi.find((e) => e.name === 'ConfluenceSwap')!
      logs.push(log(HOOK, encodeEventTopics({ abi: hookEventsAbi, eventName: 'ConfluenceSwap', args: { poolId: pool } }),
        encodeAbiParameters(swap.inputs.filter((p) => !('indexed' in p && p.indexed)), [
          true, true, -1_000_000_000n, tickIn(b), tickIn(b), 78796722992729812567148784896901478n, POSITION.liquidity, 3000, legs,
        ] as never), txOf(b.block, i)))
    }
    logs.push(log(POOL_MANAGER, encodeEventTopics({ abi: poolSwapAbi, eventName: 'Swap', args: { id: pool, sender: UNIVERSAL_ROUTER } }),
      encodeAbiParameters(parseAbiParameters('int128, int128, uint160, uint128, int24, uint24'), [
        legs.length ? -450_000_000n : -1_000_000_000n, 445_000_000_000_000_000_000n, 78500000000000000000000000000000000n,
        POSITION.liquidity, 276_100, 3000,
      ]), txOf(b.block, i)))
  }
  return logs
}

/** Another pool on the same hook: a swap, and a maker registering. */
export function otherPool(block: number, first = 100) {
  const swaps = logsOf({ block }, OTHER_POOL, first)
  const registered = hookEventsAbi.find((e) => e.name === 'MakerRegistered')!
  const maker = `0x${'88'.repeat(20)}` as Hex
  const log = logger(block, first + swaps.length)
  return [...swaps, log(HOOK,
    encodeEventTopics({ abi: hookEventsAbi, eventName: 'MakerRegistered', args: { poolId: OTHER_POOL, maker } }),
    encodeAbiParameters(registered.inputs.filter((p) => !('indexed' in p && p.indexed)), [
      `0x${'99'.repeat(32)}`, { feeE9: 1, bandBps: 1, driftTicks: 1, exclusive: true, salt: 0n }, 1n,
    ] as never), txOf(block))]
}

type Log = ReturnType<typeof logsOf>[number]
type Filter = { address?: Hex | Hex[]; topics?: (Hex | Hex[] | null)[]; fromBlock: Hex; toBlock: Hex }

/** As a node applies an eth_getLogs filter. */
function matches(log: Log, { address, topics = [] }: Filter) {
  const among = (want: Hex | Hex[], have?: Hex) => [want].flat().some((w) => w.toLowerCase() === have?.toLowerCase())
  return (!address || among(address, log.address)) && topics.every((want, i) => !want || among(want, log.topics[i]))
}

export class Node {
  blocks: Block[]
  head: number
  /** What the slot held before the first of these blocks: the record's last word, for a chain that goes on from it. */
  base: Hex = wordOf(undefined)
  down = new Set<string>()
  /** Endpoints that answer no log for these blocks. */
  missing = new Map<string, Set<number>>()
  /** Endpoints that answer an empty slot at these blocks, as one without the old state might. */
  empty = new Map<string, Set<number>>()
  /** Endpoints whose word at any block is this one. */
  stuck = new Map<string, Hex>()
  /** Endpoints that are this many blocks behind. */
  behind = new Map<string, number>()
  /** The two bitmap words. By default only the position's two ends are set. */
  ticks: [bigint, bigint] = [1n << BigInt(4595 - 17 * 256), 1n << BigInt(4615 - 18 * 256)]
  ticksFail = false
  /** Each happens once, to the first request of its method (and block, if one is named). */
  faults: { method: string; block?: number; fault: 'slow' | 'drop' | 'garbled' | 'rpcError' | 'limited' | 'wrongLogs' | number }[] = []
  /** Logs on the chain that are not this pool's swaps. */
  extra: Log[] = []
  registered: { maker: Hex; strategyHash: Hex; params: { feeE9: number; bandBps: number; driftTicks: number; exclusive: boolean; salt: bigint } }[] = []
  /** What the maker's read finds: the most each way takes in and why not, its two Aqua balances, slot0's price. */
  takes: { in: [bigint, bigint]; status: [number, number] } = { in: [2_067_928_057n, 1_985_548_014_975_465_827_004n], status: [0, 0] }
  balances: [bigint, bigint] = [100_687_398_974n, 99_322_958_256_601_375_204_856n]
  price = 78796722992729812567148784896901478n
  /** Every `eth_call` of the maker's read is refused. */
  makerFails = false
  log: { url: string; method: string; block?: number; params?: unknown[] }[] = []

  constructor(blocks: Block[], head = Math.max(0, ...blocks.map((b) => b.block)) + 10) {
    this.blocks = [...blocks].sort((a, b) => a.block - b.block)
    this.head = head
  }

  latest(at: number) {
    return this.blocks.findLast((b) => b.block <= at)
  }

  /** Every log from block `from` to block `to`, in order. */
  private logs(from: number, to: number) {
    const own = this.blocks.filter((b) => b.block >= from && b.block <= to).flatMap((b) => logsOf(b))
    const extra = this.extra.filter((l) => Number(l.blockNumber) >= from && Number(l.blockNumber) <= to)
    return [...own, ...extra].sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || Number(a.logIndex) - Number(b.logIndex))
  }

  count(method: string) {
    return this.log.filter((r) => r.method === method).length
  }

  private answer(url: string, method: string, params: unknown[]): unknown {
    if (method === 'eth_blockNumber') return numberToHex(this.head - (this.behind.get(url) ?? 0))
    if (method === 'eth_getStorageAt') {
      const at = Number(params[2] as Hex)
      if (this.empty.get(url)?.has(at)) return wordOf(undefined)
      const latest = this.latest(at)
      return this.stuck.get(url) ?? (latest ? wordOf(latest) : this.base)
    }
    if (method === 'eth_getLogs') {
      const filter = params[0] as Filter
      const [from, to] = [Number(filter.fromBlock), Number(filter.toBlock)]
      if (from === to && this.missing.get(url)?.has(from)) return []
      return this.logs(from, to).filter((l) => matches(l, filter))
    }
    if (method === 'eth_getTransactionReceipt') {
      const logs = this.logs(0, this.head).filter((l) => l.transactionHash === params[0])
      return { transactionHash: params[0], blockNumber: logs[0]!.blockNumber, status: '0x1', logs }
    }
    if (method === 'eth_getBlockByNumber') {
      const at = params[0] === 'latest' ? this.head : Number(params[0] as Hex)
      return { number: numberToHex(at), timestamp: numberToHex(timeOf(at)), transactions: [] }
    }
    if (method === 'eth_call') {
      const { data } = params[0] as { data: Hex }
      if (data.startsWith(toFunctionSelector('extsload(bytes32[])'))) {
        const { args } = decodeFunctionData({ abi: extsloadManyAbi, data })
        const slots = args[0] as Hex[]
        // One slot is slot0, for the maker's read; two are the bitmap words.
        if (slots.length === 1) {
          if (this.makerFails) throw new Error('no state')
          return encodeFunctionResult({ abi: extsloadManyAbi, functionName: 'extsload', result: [numberToHex(this.price, { size: 32 })] })
        }
        if (this.ticksFail) throw new Error('no state')
        const words = slots.map((_, i) => numberToHex(this.ticks[i] ?? 0n, { size: 32 }))
        return encodeFunctionResult({ abi: extsloadManyAbi, functionName: 'extsload', result: words })
      }
      if (data.startsWith(toFunctionSelector('rawBalances(address,address,bytes32,address)'))) {
        const { args } = decodeFunctionData({ abi: aquaAbi, data })
        const token = args[3].toLowerCase() === TOKENS[0].address.toLowerCase() ? 0 : 1
        return encodeFunctionResult({ abi: aquaAbi, functionName: 'rawBalances', result: [this.balances[token], 2] })
      }
      if (data.startsWith(toFunctionSelector('makerLimits((address,address,uint24,int24,address))'))) {
        if (this.makerFails) throw new Error('no state')
        const side = (i: 0 | 1) => ({ statusIn: this.takes.status[i], minIn: 0n, maxIn: this.takes.in[i], statusOut: 0, minOut: 0n, maxOut: 0n })
        return encodeFunctionResult({ abi: lensAbi, functionName: 'makerLimits', result: this.registered.map((s) =>
          ({ maker: s.maker, strategyHash: s.strategyHash, zeroForOne: side(0), oneForZero: side(1) })) })
      }
      return encodeFunctionResult({ abi: hookReadAbi, functionName: 'strategiesOf', result: this.registered })
    }
    throw new Error(`the node has no ${method}`)
  }

  fetchFn: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input).replace(/\/$/, '')
    if (this.down.has(url)) return new Response('down', { status: 502 })
    const { id, method, params } = JSON.parse(String(init!.body))
    this.log.push({ url, method, params })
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
