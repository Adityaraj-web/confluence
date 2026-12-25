// A callTracer trace in; its calls with their places out, and whether to believe it. Pure. One call, one place, in
// the order the calls were made: the drawing's width is order, not gas (D-139).
import { toEventSelector } from 'viem'
import deployments from '../../../deployments/unichain.json' with { type: 'json' }
import { AQUA, GUARD, HOOK, LENS, PERMIT2, POOL_ID, POOL_MANAGER, ROUTER, TOKENS, UNIVERSAL_ROUTER } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'
import type { Debts } from './debts.ts'
import { FUNCTIONS } from './names.ts'

export interface RawLog { address: Hex; topics: Hex[]; data: Hex }
export interface RawCall {
  type: string
  from: Hex
  to?: Hex
  input: Hex
  output?: Hex
  gasUsed: Hex
  error?: string
  /** `position`: how many calls the frame had made when it wrote the log. */
  logs?: (RawLog & { position?: Hex })[]
  calls?: RawCall[]
}

export interface Call {
  type: string
  from: Hex
  to: Hex
  selector: Hex
  input: Hex
  output: Hex
  /** With the calls inside it, before the refund at the end of the transaction. */
  gas: bigint
  /** Less the calls inside it. */
  ownGas: bigint
  depth: number
  parent: Call | null
  calls: Call[]
  /** Its own place, and the last place inside it. */
  place: number
  end: number
  /** The first of the four places of the pool's own swap, which makes no call. */
  pool?: number
  /** It, or a call around it, failed: nothing it did stands. */
  undone: boolean
  error?: string
}

export interface Trace {
  /** In the order they were made; the first is the transaction's own. */
  calls: Call[]
  places: number
  /** What a receipt holds: the logs of the calls that stand, in order. */
  logs: RawLog[]
}

/** The places the pool's own swap gets after its last inner call. */
export const POOL_PLACES = 4

const selectorOf = (name: string) => Object.entries(FUNCTIONS).find(([, signature]) => signature.startsWith(`${name}(`))![0] as Hex
export const UNLOCK = selectorOf('unlock')
export const PM_SWAP = Object.entries(FUNCTIONS).find(([, s]) => s.startsWith('swap(') && s.includes('int24'))![0] as Hex

const lower = (hex: string | undefined) => (hex ?? '0x').toLowerCase() as Hex

export function readTrace(root: RawCall): Trace {
  const calls: Call[] = []
  const logs: RawLog[] = []
  let places = 0
  const visit = (raw: RawCall, parent: Call | null, undone: boolean): Call => {
    const call: Call = {
      type: raw.type, from: lower(raw.from), to: lower(raw.to), selector: lower(raw.input).slice(0, 10) as Hex,
      input: lower(raw.input), output: lower(raw.output), gas: BigInt(raw.gasUsed), ownGas: BigInt(raw.gasUsed),
      depth: parent ? parent.depth + 1 : 0, parent, calls: [], place: places, end: places,
      undone: undone || raw.error !== undefined, ...(raw.error !== undefined && { error: raw.error }),
    }
    places++
    calls.push(call)
    const inner = raw.calls ?? []
    const written = (at: number) => {
      if (call.undone) return
      for (const log of raw.logs ?? [])
        if (Number(log.position ?? '0x0') === at)
          logs.push({ address: lower(log.address), topics: log.topics.map(lower), data: lower(log.data) })
    }
    inner.forEach((child, i) => {
      written(i)
      const made = visit(child, call, call.undone)
      call.calls.push(made)
      call.ownGas -= made.gas
    })
    written(inner.length)
    if (call.to === lower(POOL_MANAGER) && call.selector === PM_SWAP && !call.undone) {
      call.pool = places
      places += POOL_PLACES
    }
    call.end = places - 1
    return call
  }
  visit(root, null, false)
  return { calls, places, logs }
}

/** What stands in a trace where a trader's address was (D-106): the word "trader". */
export const TRADER_MARK: Hex = '0x0000000000000000000000000000747261646572'

/** The split planners the hook calls (D-35, D-36). Read here and not in constants.ts, where a property read of the
 *  file would stay in every page's bundle. */
const { splitter, splitterOut } = deployments.contracts
export const SPLITTERS: string[] = [splitter.address, splitterOut.address].map((a) => a.toLowerCase())

const KNOWN = new Set([HOOK, LENS, GUARD, ...SPLITTERS, POOL_MANAGER, AQUA, ROUTER, UNIVERSAL_ROUTER, PERMIT2,
  ...TOKENS.map((t) => t.address)].map((a) => a.toLowerCase()))
const TAKE = '0x0b0d9c09'
const ECRECOVER = 1n

/** Replaces, in any hex of one transaction, its traders' addresses with the marker and its permit's signature with
 *  zeros, which would give the address back (D-148). The traders: the sender, and whoever the pool paid out to that is
 *  not one of the contracts (a smart account is not its transaction's sender). */
export function scrubber(root: RawCall): (hex: Hex) => Hex {
  const traders = new Set([lower(root.from)])
  const secrets = new Set<string>()
  const visit = (c: RawCall) => {
    const input = lower(c.input)
    if (lower(c.to) === lower(POOL_MANAGER) && input.startsWith(TAKE)) traders.add(`0x${input.slice(10 + 64 + 24, 10 + 128)}` as Hex)
    // ecrecover takes hash, v, r, s.
    if (c.to && BigInt(c.to) === ECRECOVER)
      for (const word of [input.slice(2 + 128, 2 + 192), input.slice(2 + 192, 2 + 256)])
        if (/[1-9a-f]/.test(word)) secrets.add(word)
    c.calls?.forEach(visit)
  }
  visit(root)
  const mark = TRADER_MARK.slice(2)
  return (hex) => {
    let out: string = lower(hex)
    for (const who of traders) if (!KNOWN.has(who) && who !== TRADER_MARK) out = out.replaceAll(who.slice(2), mark)
    for (const word of secrets) out = out.replaceAll(word, '0'.repeat(word.length))
    return out as Hex
  }
}

export const scrubLogs = (logs: readonly RawLog[], scrub: (hex: Hex) => Hex): RawLog[] =>
  logs.map((l) => ({ address: lower(l.address), topics: l.topics.map(scrub), data: scrub(l.data) }))

/** What is kept of a trace, with the traders' addresses gone. */
export function trim(root: RawCall, scrub = scrubber(root)): RawCall {
  const visit = (c: RawCall): RawCall => ({
    type: c.type, from: scrub(c.from), ...(c.to !== undefined && { to: scrub(c.to) }), input: scrub(c.input),
    ...(c.output !== undefined && { output: scrub(c.output) }), gasUsed: c.gasUsed,
    ...(c.error !== undefined && { error: c.error }),
    ...(c.logs && { logs: c.logs.map((l) => ({ address: lower(l.address), topics: l.topics.map(scrub), data: scrub(l.data), ...(l.position !== undefined && { position: l.position }) })) }),
    ...(c.calls && { calls: c.calls.map(visit) }),
  })
  return visit(root)
}

export type Doubt = 'logs' | 'swap' | 'debts' | 'exttload'

const SWAPPED = toEventSelector('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)')

/** The PoolManager's `Swap` of this pool. */
export const isPoolSwap = (log: RawLog) => log.address.toLowerCase() === POOL_MANAGER.toLowerCase()
  && log.topics[0]?.toLowerCase() === SWAPPED && log.topics[1]?.toLowerCase() === POOL_ID.toLowerCase()

/** Null: believed. `receipt` is the transaction's logs from another endpoint (D-138), scrubbed as the trace was; a
 *  committed trace was compared with them when it was saved. */
export function believe(trace: Trace, debts: Debts, receipt?: readonly RawLog[]): Doubt | null {
  if (receipt) {
    const word = (l: RawLog) => [l.address, ...l.topics, '', l.data].join().toLowerCase()
    if (receipt.length !== trace.logs.length || receipt.some((l, i) => word(l) !== word(trace.logs[i]!))) return 'logs'
  }
  if (!trace.logs.some(isPoolSwap)) return 'swap'
  if (debts.open.length > 0) return 'debts'
  if (debts.checks.some((c) => c.said !== c.worked)) return 'exttload'
  return null
}
