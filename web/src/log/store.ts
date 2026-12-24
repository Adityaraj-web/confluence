// The record first, at once; then the walk; then the walk again every 30 s while the tab is shown, and at once when
// it is shown again. Rows appear as they are read. Totals are the record's until what was read reaches it: they never
// mix a part, and they wait for a tick read that failed. On /maker each look also reads the maker.
import { readContract } from 'viem/actions'
import { hookReadAbi } from '../abi/hook.ts'
import type { Options } from '../chain/client.ts'
import { HOOK, POOL_ID } from '../chain/constants.ts'
import type { MakerRead } from '../maker/model.ts'
import { EVERY_MS } from '../page/timing.ts'
import { sameAnchor, type Anchor } from './anchor.ts'
import type { Ev, Recorded, Slot, SwapRow } from './row.ts'
import { totals, type Totals } from './sums.ts'
import { rereadTicks, ticksUnread, walk, type Known, type Step, type WalkResult } from './walk.ts'

export type { Recorded }

export interface State {
  /** Newest first. */
  rows: SwapRow[]
  totals: Totals
  /** The maker events read, the record's and newer, in log order. */
  events: Ev[]
  /** `strategiesOf` as last read; null until then. */
  registry: readonly Slot[] | null
  /** 'capped': the walk stopped after 100 steps, and `more` goes on. */
  phase: 'record' | 'upToDate' | 'noAnswer' | 'capped'
  /** To which block the page is complete. */
  completeTo: { block: bigint; timestamp: number | null }
  /** The oldest row above a part that is not read. */
  gap: bigint | null
  /** Rows newer than the record. */
  found: number
  /** The latest swap that came in while the page was open. */
  arrived: SwapRow | null
  /** The rows of the last time everything down to the record was read: what /maker counts and adds up. */
  whole: SwapRow[]
  /** The last read of the maker that was answered, and whether the latest one was not. */
  maker: MakerRead | null
  makerSilent: boolean
}

export interface StoreOptions extends Options {
  hidden?: () => boolean
  /** Where `visibilitychange` is heard: the document. */
  tab?: EventTarget
  /** /maker's read of the maker, made with each look at the block the walk named; null: the walk named none. */
  maker?: (at: bigint | null) => Promise<MakerRead>
}

/** “Just now” is for a swap this many blocks old at most: a block a second, and a look every 30 s. */
const NOW_BLOCKS = BigInt((3 * EVERY_MS) / 1000)
const isNow = (row: SwapRow, head: bigint | null) => head !== null && head - row.block <= NOW_BLOCKS

const newestFirst = (a: SwapRow, b: SwapRow) => Number(b.block - a.block) || b.logIndex - a.logIndex
const isMaker = (e: Ev) => e.name === 'MakerRegistered' || e.name === 'MakerUnregistered' || e.name === 'MakerEvicted'

export function createLogStore(record: Recorded, {
  hidden = () => document.hidden, tab = globalThis.document, maker: readMaker, ...options
}: StoreOptions = {}) {
  /** The blocks read since the page opened. */
  const read = new Map<bigint, Step>()
  const recordTop = record.rows.reduce((max, r) => (r.block > max ? r.block : max), 0n)
  /** What the hook's slot held at the head, as last read. */
  let top: Anchor | null = null
  let topAt = 0n
  /** The totals of the last time everything down to the record was read. */
  let wholeTotals = totals(record.rows)
  let wholeRows = [...record.rows].sort(newestFirst)
  let maker: MakerRead | null = null
  let makerSilent = false
  /** The first block left unread when the walk stopped after its steps. */
  let capped: Anchor | null = null
  let completeTo: State['completeTo'] = record.readAt
  let registry: readonly Slot[] | null = null
  let registryAt: bigint | null = null
  let looked = false
  let arrived: SwapRow | null = null
  let phase: State['phase'] = 'record'
  let busy = false
  const listeners = new Set<() => void>()

  const inRecord = (next: Anchor) => {
    const held = record.anchors.get(next.block)
    return held !== undefined && sameAnchor(held, next)
  }
  const inRead = (next: Anchor) => {
    const step = read.get(next.block)
    return step && sameAnchor(step.anchor, next) ? step : undefined
  }

  /** The blocks reached from the head, and what is left below them. */
  function chain() {
    const steps: Step[] = []
    let next = top
    while (next && next.block > 0n && !inRecord(next)) {
      const step = inRead(next)
      if (!step) break
      steps.push(step)
      next = step.prev
    }
    const whole = !next || next.block === 0n || inRecord(next)
    return { steps, next, whole }
  }

  function view(): State {
    const { steps, next, whole } = chain()
    // Whole: the chain and the record below where they meet. Not whole: also all that was read further down.
    const below = next ? next.block : null
    const older = whole ? [] : [...read.values()].filter((s) => s.anchor.block < below!)
    const live = [...steps, ...older]
    const held = new Set(live.map((s) => s.anchor.block))
    const fromRecord = record.rows.filter((r) => !held.has(r.block) &&
      (below === null || below === 0n || (whole ? r.block <= below : r.block < below)))
    const rows = [...live.flatMap((s) => s.rows), ...fromRecord].sort(newestFirst)
    const events = [...(record.events ?? []).filter((e) => !held.has(e.block)), ...live.flatMap((s) => s.events)]
      .filter(isMaker)
      .sort((a, b) => Number(a.block - b.block) || a.logIndex - b.logIndex)
    if (whole) wholeRows = rows
    return {
      rows,
      totals: whole && !live.some((s) => s.rows.some(ticksUnread)) ? (wholeTotals = totals(rows)) : wholeTotals,
      events,
      registry,
      phase,
      // A silence names the day too. It follows from the record's block and time: Unichain makes a block a second.
      completeTo: phase !== 'noAnswer' || completeTo.timestamp !== null ? completeTo
        : { ...completeTo, timestamp: record.readAt.timestamp + Number(completeTo.block - record.readAt.block) },
      gap: whole ? null : (steps.at(-1)?.anchor.block ?? null),
      found: rows.filter((r) => r.block > recordTop).length,
      arrived,
      whole: wholeRows,
      maker,
      makerSilent,
    }
  }

  let state = view()
  const publish = () => {
    state = view()
    for (const listener of listeners) listener()
  }

  const known: Known = (next) => (inRecord(next) ? 'met' : (inRead(next)?.prev ?? null))
  const highest = () => [...read.keys()].reduce((max, b) => (b > max ? b : max), recordTop)

  /** The newest block listed when this look began. */
  let listedTo = 0n

  /** A walk from the head names it with its first block, so that rows show at once. */
  function keep(step: Step, head: bigint | null, fromHead: boolean) {
    if (fromHead && step.anchor.block > highest()) top = step.anchor
    read.set(step.anchor.block, step)
    // Still reading: a break between these and what is below is drawn only if the walk stops there.
    if (fromHead && !capped) phase = 'record'
    // A swap that arrived is marked as it is first listed, so that it is never drawn whole before it opens.
    const newest = step.rows.reduce((a, b) => (b.logIndex > a.logIndex ? b : a))
    if (fromHead && looked && isNow(newest, head) && newest.block > listedTo && newest.block > (arrived?.block ?? 0n))
      arrived = newest
    publish()
  }

  /** After a walk: the head it named, where it stopped and how complete the page is. */
  function settle(result: WalkResult, fromHead: boolean, before: readonly SwapRow[]) {
    // An endpoint behind what is already held takes nothing away. A block the chain no longer has is not reached
    // from a later head, so it leaves the page.
    if (fromHead && result.head && result.at! >= highest()) {
      top = result.head
      topAt = result.at!
    }
    if (result.end === 'met' || result.end === 'start') capped = null
    else if (result.end !== 'failed' || !fromHead) capped = result.rest
    const { whole } = chain()
    phase = result.end === 'failed' ? 'noAnswer' : whole ? 'upToDate' : 'capped'
    if (phase === 'upToDate' && topAt > completeTo.block) completeTo = { block: topAt, timestamp: null }
    publish()
    const newest = state.rows[0]
    if (looked && newest && isNow(newest, result.at) && newest.block > (before[0]?.block ?? 0n)) {
      arrived = newest
      publish()
    } else if (arrived && fromHead && phase === 'upToDate') {
      // “Just now” lasts until a look finds nothing new.
      arrived = null
      publish()
    }
    if (phase === 'upToDate') looked = true
  }

  async function readRegistry({ client, at }: WalkResult) {
    const newest = state.rows[0]?.block ?? 0n
    if (!client || at === null || (registry !== null && registryAt === newest)) return
    try {
      registry = await readContract(client, {
        address: HOOK, abi: hookReadAbi, functionName: 'strategiesOf', args: [POOL_ID], blockNumber: at,
      }) as readonly Slot[]
      registryAt = newest
      publish()
    } catch {
      // Asked again after the next walk.
    }
  }

  /** The read holds the registry too, so the page does not ask for it on its own. */
  async function lookAtMaker(at: bigint | null) {
    try {
      const read = await readMaker!(at)
      // An endpoint that is behind takes nothing away.
      if (!maker || read.block >= maker.block) {
        maker = read
        registry = read.registry
      }
      makerSilent = false
    } catch {
      makerSilent = true
    }
    publish()
  }

  /** A tick read that failed is asked again at each later look. */
  async function askAgain(blocks: readonly bigint[]) {
    for (const block of blocks) {
      const step = read.get(block)
      if (!step?.rows.some(ticksUnread)) continue
      const clean = await rereadTicks(block, options)
      if (clean === null) continue
      read.set(block, { ...step, rows: step.rows.map((r) => (ticksUnread(r) ? { ...r, clean } : r)) })
      publish()
    }
  }

  async function run(job: () => Promise<void>) {
    if (busy) return
    busy = true
    try {
      await job()
    } finally {
      busy = false
    }
  }

  const poll = () => run(async () => {
    const before = state.rows
    listedTo = before[0]?.block ?? 0n
    const stopAt = capped
    // Those that failed at an earlier look: this look's own are left to the next one.
    const unread = [...read.values()].filter((s) => s.rows.some(ticksUnread)).map((s) => s.anchor.block)
    const result = await walk({
      ...options,
      mustMeet: record.anchors.size > 0,
      known: (next) => (stopAt && next.block === stopAt.block && !inRecord(next) ? 'stop' : known(next)),
      onBlock: (step, head) => keep(step, head, true),
    })
    settle(result, true, before)
    await askAgain(unread)
    await (readMaker ? lookAtMaker(result.at) : readRegistry(result))
  })

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    poll,
    /** Goes on where the walk stopped. A break left by a look that failed higher up is read from the head again. */
    more: () => (capped && chain().next?.block === capped.block ? run(async () => {
      const before = state.rows
      const mustMeet = record.anchors.size > 0
      const onBlock = (step: Step) => keep(step, null, false)
      settle(await walk({ ...options, mustMeet, known, onBlock, from: capped! }), false, before)
    }) : poll()),
    start() {
      const look = () => void (hidden() || poll())
      let timer: ReturnType<typeof setInterval>
      const begin = () => {
        look()
        timer = setInterval(look, EVERY_MS)
      }
      const shown = () => {
        if (hidden()) return
        clearInterval(timer)
        begin()
      }
      tab?.addEventListener('visibilitychange', shown)
      begin()
      return () => {
        tab?.removeEventListener('visibilitychange', shown)
        clearInterval(timer)
      }
    },
  }
}
