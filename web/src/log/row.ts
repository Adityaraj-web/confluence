// A block's logs in, rows out. The committed record goes through the same function as the chain's logs.
import { decodeEventLog, toEventSelector } from 'viem'
import { hookEventsAbi } from '../abi/hook.ts'
import { poolSwapAbi } from '../abi/poolLog.ts'
import { HOOK, POOL_ID, POOL_MANAGER } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'
import type { Anchor } from './anchor.ts'

export interface RawLog {
  address: Hex
  topics: Hex[]
  data: Hex
  blockNumber: Hex
  transactionHash: Hex
  logIndex: Hex
}

export interface Leg { strategyHash: Hex; amountIn: bigint; amountOut: bigint; status: number }
export interface Params { feeE9: number; bandBps: number; driftTicks: number; exclusive: boolean; salt: bigint }

export type MakerName = 'MakerRegistered' | 'MakerUnregistered' | 'MakerEvicted'

export type Ev = { block: bigint; logIndex: number; tx: Hex } & (
  | { name: 'AnchorUpdated'; args: { snapTick: number; emaTickX: bigint; timestamp: number } }
  | {
      name: 'ConfluenceSwap'
      args: {
        zeroForOne: boolean; exactIn: boolean; amountSpecified: bigint
        sqrtPriceX96: bigint; liquidity: bigint; swapFee: number; legs: readonly Leg[]
      }
    }
  /** The PoolManager's: the pool's part only, negative where the swapper pays. */
  | { name: 'Swap'; args: { amount0: bigint; amount1: bigint; sqrtPriceX96: bigint } }
  | { name: MakerName; args: { maker: Hex; strategyHash: Hex; params?: Params; reason?: number } }
)

export interface SwapRow {
  block: bigint
  logIndex: number
  tx: Hex
  timestamp: number
  zeroForOne: boolean
  exactIn: boolean
  /** The pool's part plus the filled legs. */
  paid: bigint
  got: bigint
  poolIn: bigint
  poolOut: bigint
  makerIn: bigint
  makerOut: bigint
  legs: readonly Leg[]
  /** The pool as the hook saw it. Null: the pool filled a swap the hook did not report. */
  before: { sqrtPriceX96: bigint; liquidity: bigint; fee: number } | null
  sqrtPriceAfter: bigint
  filledInFull: boolean
  /** No tick besides the position's two ends is initialized between them. Null: not known. */
  clean: boolean | null
  /** The tick the block opened at, which a maker’s limit is measured from. */
  snapTick: number
}

export const filledLegs = (legs: readonly Leg[]) => legs.filter((l) => l.status === 0 && l.amountIn > 0n)

const SWAP = toEventSelector(poolSwapAbi[0])

/** This pool's events: the hook's, and the PoolManager's `Swap`. In log order. */
export function eventsOf(logs: readonly RawLog[]): Ev[] {
  const events: Ev[] = []
  for (const log of logs) {
    if (log.topics[1]?.toLowerCase() !== POOL_ID.toLowerCase()) continue
    const from = log.address.toLowerCase()
    const at = { block: BigInt(log.blockNumber), logIndex: Number(log.logIndex), tx: log.transactionHash }
    const topics = log.topics as [Hex, ...Hex[]]
    if (from === HOOK.toLowerCase()) {
      const { eventName, args } = decodeEventLog({ abi: hookEventsAbi, data: log.data, topics, strict: true })
      events.push({ ...at, name: eventName, args } as unknown as Ev)
    } else if (from === POOL_MANAGER.toLowerCase() && topics[0] === SWAP) {
      const { args } = decodeEventLog({ abi: poolSwapAbi, data: log.data, topics, strict: true })
      events.push({ ...at, name: 'Swap', args })
    }
  }
  return events.sort((a, b) => Number(a.block - b.block) || a.logIndex - b.logIndex)
}

/** A record entry of this pool: the hook serves any pool, and its events name the pool first. */
export const ofThisPool = (entry: { args: unknown }) =>
  (entry.args as { poolId?: string }).poolId?.toLowerCase() === POOL_ID.toLowerCase()

/** `events` in log order. Every `ConfluenceSwap` must be followed by the PoolManager's `Swap` in its transaction. */
export function swapRows(events: readonly Ev[]): SwapRow[] {
  const anchors = new Map<bigint, { timestamp: number; snapTick: number }>()
  for (const e of events) if (e.name === 'AnchorUpdated') anchors.set(e.block, e.args)

  const rows: SwapRow[] = []
  let open: Extract<Ev, { name: 'ConfluenceSwap' }> | null = null
  const unpaired = (e: Ev): never => {
    throw new Error(`${e.tx}: a ConfluenceSwap with no Swap after it`)
  }
  for (const e of events) {
    if (e.name === 'ConfluenceSwap') {
      if (open) unpaired(open)
      open = e
    } else if (e.name === 'Swap') {
      if (open && open.tx !== e.tx) unpaired(open)
      rows.push(row(open, e, anchors))
      open = null
    }
  }
  if (open) unpaired(open)
  return rows
}

function row(
  hook: Extract<Ev, { name: 'ConfluenceSwap' }> | null,
  pool: Extract<Ev, { name: 'Swap' }>,
  anchors: Map<bigint, { timestamp: number; snapTick: number }>,
): SwapRow {
  const anchor = anchors.get(pool.block)
  if (!anchor) throw new Error(`block ${pool.block}: no AnchorUpdated`)
  const { timestamp, snapTick } = anchor
  const { amount0, amount1 } = pool.args
  const zeroForOne = hook ? hook.args.zeroForOne : amount0 < 0n
  const poolIn = -(zeroForOne ? amount0 : amount1)
  const poolOut = zeroForOne ? amount1 : amount0
  const legs = hook?.args.legs ?? []
  const filled = filledLegs(legs)
  const makerIn = filled.reduce((sum, l) => sum + l.amountIn, 0n)
  const makerOut = filled.reduce((sum, l) => sum + l.amountOut, 0n)
  const paid = poolIn + makerIn
  const got = poolOut + makerOut
  const at = hook ?? pool
  const exactIn = hook?.args.exactIn ?? true
  const asked = hook?.args.amountSpecified
  return {
    block: at.block, logIndex: at.logIndex, tx: at.tx, timestamp, snapTick, zeroForOne, exactIn,
    paid, got, poolIn, poolOut, makerIn, makerOut, legs,
    before: hook ? { sqrtPriceX96: hook.args.sqrtPriceX96, liquidity: hook.args.liquidity, fee: hook.args.swapFee } : null,
    sqrtPriceAfter: pool.args.sqrtPriceX96,
    filledInFull: asked === undefined || (exactIn ? paid === -asked : got === asked),
    clean: null,
  }
}

export interface RegistryRow {
  what: 'joins' | 'back' | 'leaves' | 'changes' | 'evicted'
  /** The second eviction, or the second change of rules, of this maker within a day (D-48). */
  again: boolean
  block: bigint
  logIndex: number
  tx: Hex
  maker: Hex
  strategyHash: Hex
  reason?: number
  params?: Params
}

const DAY = 86_400

/** `events` in log order; `times` by block number. */
export function registryRows(events: readonly Ev[], times: Record<string, number>): RegistryRow[] {
  const makers = events.filter((e): e is Extract<Ev, { name: MakerName }> =>
    e.name === 'MakerRegistered' || e.name === 'MakerUnregistered' || e.name === 'MakerEvicted')
  const rows: RegistryRow[] = []
  const seen = new Set<string>()
  const last = new Map<string, number>()
  const used = new Set<Ev>()
  for (const e of makers) {
    if (used.has(e)) continue
    const maker = e.args.maker.toLowerCase()
    // Out and in again in one transaction is one change of rules.
    const replaced = e.name === 'MakerUnregistered'
      ? makers.find((o) => o.name === 'MakerRegistered' && o.tx === e.tx && o.args.maker.toLowerCase() === maker)
      : undefined
    if (replaced) used.add(replaced)
    const what = replaced ? 'changes'
      : e.name === 'MakerRegistered' ? (seen.has(maker) ? 'back' : 'joins')
      : e.name === 'MakerUnregistered' ? 'leaves' : 'evicted'
    seen.add(maker)
    let again = false
    const time = times[String(e.block)]
    if ((what === 'evicted' || what === 'changes') && time !== undefined) {
      const before = last.get(`${what} ${maker}`)
      again = before !== undefined && time - before <= DAY
      last.set(`${what} ${maker}`, time)
    }
    const { args } = replaced ?? e
    rows.push({
      what, again, block: e.block, logIndex: e.logIndex, tx: e.tx, maker: e.args.maker,
      strategyHash: args.strategyHash, reason: e.args.reason, params: args.params,
    })
  }
  return rows
}

/** src/data/history.json. */
export interface RecordFile {
  readAt: { block: number; timestamp: number }
  events: {
    name: string; block: number; logIndex: number; tx: string; args: unknown
    pool?: { amount0: string; amount1: string; sqrtPriceX96: string; clean?: boolean }
  }[]
  makers: Record<string, { maker: string; block: number; balances: string[] }>
  registry: { maker: string; strategyHash: string; params: unknown }[]
  times: Record<string, number>
  opened: { block: number; timestamp: number }
}

export interface Slot { maker: Hex; strategyHash: Hex; params: Params }

export interface Recorded {
  readAt: { block: bigint; timestamp: number }
  /** In log order. */
  rows: SwapRow[]
  /** By block: what the hook's slot held after that block's swaps. */
  anchors: Map<bigint, Anchor>
  registry: readonly Slot[]
  events?: Ev[]
  times?: Record<string, number>
  makers?: Record<string, { maker: Hex; block: bigint; balances: [bigint, bigint] }>
  opened?: { block: bigint; timestamp: number }
}

type Args = Record<string, string & number & boolean>

const toParams = (p: Args): Params =>
  ({ feeE9: p.feeE9!, bandBps: p.bandBps!, driftTicks: p.driftTicks!, exclusive: p.exclusive!, salt: BigInt(p.salt!) })

export function readRecord(file: RecordFile) {
  const events: Ev[] = []
  const anchors = new Map<bigint, Anchor>()
  const clean = new Map<string, boolean>()
  for (const e of file.events.filter(ofThisPool)) {
    const at = { block: BigInt(e.block), logIndex: e.logIndex, tx: e.tx as Hex }
    const a = e.args as Args
    if (e.name === 'AnchorUpdated') {
      const args = { snapTick: a.snapTick!, emaTickX: BigInt(a.emaTickX!), timestamp: a.timestamp! }
      events.push({ ...at, name: 'AnchorUpdated', args })
      anchors.set(at.block, { block: at.block, ...args })
    } else if (e.name === 'Swap') {
      // A swap the hook did not report.
      events.push({ ...at, name: 'Swap', args: {
        amount0: BigInt(a.amount0!), amount1: BigInt(a.amount1!), sqrtPriceX96: BigInt(a.sqrtPriceX96!),
      } })
    } else if (e.name === 'ConfluenceSwap') {
      const legs = (e.args as { legs: Args[] }).legs.map((l) => ({
        strategyHash: l.strategyHash as string as Hex,
        amountIn: BigInt(l.amountIn!), amountOut: BigInt(l.amountOut!), status: l.status!,
      }))
      events.push({ ...at, name: 'ConfluenceSwap', args: {
        zeroForOne: a.zeroForOne!, exactIn: a.exactIn!, amountSpecified: BigInt(a.amountSpecified!),
        sqrtPriceX96: BigInt(a.sqrtPriceX96!), liquidity: BigInt(a.liquidity!), swapFee: a.swapFee!, legs,
      } })
      const pool = e.pool!
      events.push({ ...at, name: 'Swap', args: {
        amount0: BigInt(pool.amount0), amount1: BigInt(pool.amount1), sqrtPriceX96: BigInt(pool.sqrtPriceX96),
      } })
      if (pool.clean !== undefined) clean.set(`${e.tx} ${e.logIndex}`, pool.clean)
    } else {
      const params = (e.args as { params?: Args }).params
      events.push({ ...at, name: e.name as MakerName, args: {
        maker: a.maker as string as Hex, strategyHash: a.strategyHash as string as Hex,
        ...(params && { params: toParams(params) }), ...(a.reason !== undefined && { reason: a.reason }),
      } })
    }
  }
  const rows = swapRows(events).map((r) => ({ ...r, clean: clean.get(`${r.tx} ${r.logIndex}`) ?? null }))
  return {
    readAt: { block: BigInt(file.readAt.block), timestamp: file.readAt.timestamp },
    rows, anchors, events, times: file.times,
    registry: file.registry.map((s) => ({
      maker: s.maker as Hex, strategyHash: s.strategyHash as Hex, params: toParams(s.params as Args),
    })),
    makers: Object.fromEntries(Object.entries(file.makers).map(([hash, m]) => [hash, {
      maker: m.maker as Hex, block: BigInt(m.block), balances: [BigInt(m.balances[0]!), BigInt(m.balances[1]!)] as [bigint, bigint],
    }])),
    opened: { block: BigInt(file.opened.block), timestamp: file.opened.timestamp },
  } satisfies Recorded
}
