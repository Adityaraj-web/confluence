// What the hero's numbers are, and when the chain is read. No React here.
//
// - A ladder step shows its number at once; the quote of the resting amount (250 ms) replaces it.
// - An answer to anything but the latest request is dropped.
// - While the page is visible the amount is read again every 30 s. If that differs from the ladder, both ladders are
//   read again. A hidden tab reads nothing.
// - A failed read leaves the numbers in place and marks them.
import type { ChainReader, LegQuote, LensQuote, QuoterResult, Strategy } from '../chain/reader.ts'
import { TOKENS } from '../chain/constants.ts'
import { makerShare, sliderEnd, toView, type QuoteView } from '../chain/quote.ts'
import { flowFactor } from '../river/geometry.ts'
import { EVERY_MS, REST_MS } from './timing.ts'

export { EVERY_MS, REST_MS }

type Way = 'true' | 'false'
const way = (zeroForOne: boolean) => `${zeroForOne}` as Way

export interface Rung { amount: bigint; lens: LensQuote }
export interface Recorded {
  block: bigint
  strategies: Strategy[]
  quotes: { [w in Way]: Rung & { quoter: QuoterResult } }
  ladders: { [w in Way]: Rung[] }
}

interface Ladder { block: bigint; live: boolean; rungs: Rung[] }

/** The numbers on screen and where they come from. */
interface Answer extends Rung {
  zeroForOne: boolean
  quoter?: QuoterResult
  block: bigint
  live: boolean
  /** A quote of its own, with V4Quoter; not a ladder step. */
  own: boolean
}

export interface Shown {
  view: QuoteView
  block: bigint
  live: boolean
  /** The last read failed: these are the numbers from before. */
  failed: boolean
  /** A live read has answered at least once on this visit. */
  landed: boolean
  /** The endpoint that answered last. */
  endpoint: string | null
  /** The river's last shape: a quote with no split leaves it as it was. */
  share: number
  flow: number
  sliderEnd: { [w in Way]: bigint }
  /** For the gauge: the block's opening tick, the maker's limits and its leg of this quote. */
  maker: { snapTick: number; strategy: Strategy; leg: LegQuote | null }
}

/** The Lens's plan ran out of gas inside the call (PlanSkip.GAS): a failed read. */
const unreadable = (lens: LensQuote) => lens.planCode === 6

const same = (a: LensQuote, b: LensQuote) =>
  a.totalIn === b.totalIn && a.totalOut === b.totalOut && a.poolOnlyIn === b.poolOnlyIn &&
  a.poolOnlyOut === b.poolOnlyOut && a.legs.length === b.legs.length &&
  a.legs.every((l, i) => l.status === b.legs[i]!.status && l.amountOut === b.legs[i]!.amountOut)

/** The ladder step closest to an amount. */
const nearest = (rungs: Rung[], amount: bigint) => {
  const gap = (r: Rung) => (r.amount > amount ? r.amount - amount : amount - r.amount)
  return rungs.reduce((best, r) => (gap(r) < gap(best) ? r : best))
}

export function createLiveStore(reader: ChainReader, record: Recorded, start: { amount: bigint; zeroForOne: boolean }) {
  const recorded = (w: Way): Ladder => ({ block: record.block, live: false, rungs: record.ladders[w] })
  const ladders = { true: recorded('true'), false: recorded('false') }
  let wanted = start
  const exact = record.quotes[way(start.zeroForOne)]
  let answer: Answer = { ...exact, zeroForOne: start.zeroForOne, block: record.block, live: false, own: true }
  let failed = false
  let landed = false
  let endpoint: string | null = null
  /** As last read; the record's until then, and after the last maker leaves. */
  let strategies = record.strategies
  let shape = { share: 0, flow: 1 }

  /** Numbers the latest request; an answer with an older number is dropped. */
  let request = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading = false
  let running = false
  const listeners = new Set<() => void>()

  const derive = (): Shown => {
    const end = { true: sliderEnd(ladders.true.rungs), false: sliderEnd(ladders.false.rungs) }
    const { amount, zeroForOne, lens, quoter } = answer
    const view = toView({ amount, zeroForOne, lens, quoter, tryAtMost: end[way(zeroForOne)] })!
    const share = makerShare(view)
    if (share !== null) {
      const unit = 10n ** BigInt(TOKENS[zeroForOne ? 0 : 1].decimals - 2)
      shape = { share, flow: flowFactor(Number(amount / unit) / 100) }
    }
    const leg = view.kind === 'normal' || view.kind === 'poolDry' ? lens.legs.find((l) => l.status === 0)! : null
    const strategy = strategies.find((s) => s.strategyHash === leg?.strategyHash) ?? strategies[0]!
    const maker = { snapTick: lens.snapTick, strategy, leg }
    return { view, block: answer.block, live: answer.live, failed, landed, endpoint, sliderEnd: end, maker, ...shape }
  }

  let shown = derive()
  const publish = () => {
    shown = derive()
    listeners.forEach((l) => l())
  }

  const show = (next: Answer) => {
    if (!unreadable(next.lens)) answer = next
  }

  /** The number already held for an amount: a ladder step, or the record's own quote while its ladder is in use. */
  const held = (amount: bigint, zeroForOne: boolean): Answer | null => {
    const w = way(zeroForOne)
    const ladder = ladders[w]
    const rest = { zeroForOne, block: ladder.block, live: ladder.live }
    if (!ladder.live && record.quotes[w].amount === amount) return { ...record.quotes[w], ...rest, own: true }
    const rung = ladder.rungs.find((r) => r.amount === amount)
    return rung ? { ...rung, ...rest, own: false } : null
  }

  async function loadLadders() {
    // Not in a hidden tab, even for an answer that arrives there; the next visible read finds the difference again.
    if (loading || document.hidden) return
    loading = true
    try {
      const [forth, back] = await Promise.all([reader.ladder(true), reader.ladder(false)])
      landed = true
      ladders.true = { block: forth.block, live: true, rungs: forth.rungs }
      ladders.false = { block: back.block, live: true, rungs: back.rungs }
      // A step shown from the old ladder takes the new one's number; a quote of its own is newer than both.
      const step = held(wanted.amount, wanted.zeroForOne)
      const isWanted = answer.amount === wanted.amount && answer.zeroForOne === wanted.zeroForOne
      if (step && !(isWanted && answer.own && answer.live)) show(step)
      publish()
    } catch {
      // The ladder in use stays; the next 30 s read tries again.
    } finally {
      loading = false
    }
  }

  const schedule = (ms: number, again: boolean) => {
    clearTimeout(timer)
    if (running && !document.hidden) timer = setTimeout(() => void read(again), ms)
  }

  /** Reads the wanted amount. `again`: a repeat of a read, which also checks the ladder. */
  async function read(again: boolean) {
    clearTimeout(timer)
    const mine = ++request
    const { amount, zeroForOne } = wanted
    if (again && !ladders.true.live) void loadLadders()
    try {
      const q = await reader.quote(amount, zeroForOne)
      if (mine !== request) return
      endpoint = q.url
      if (q.strategies.length) strategies = q.strategies
      failed = unreadable(q.lens)
      landed ||= !failed
      show({ amount, zeroForOne, lens: q.lens, quoter: q.quoter, block: q.block, live: true, own: true })
      publish()
      const ladder = ladders[way(zeroForOne)]
      if (!failed && ladder.live) {
        const step = ladder.rungs.find((r) => r.amount === amount)
        if (step) {
          if (!same(step.lens, q.lens)) void loadLadders()
        } else if (again) {
          // Off the ladder there is nothing to compare with, so the closest step is read as well.
          const near = nearest(ladder.rungs, amount)
          // A look that fails says nothing about the quote on screen, which just arrived; the next one looks again.
          const check = await reader.quote(near.amount, zeroForOne).catch(() => null)
          if (mine !== request) return
          if (check && !same(near.lens, check.lens)) void loadLadders()
        }
      }
    } catch {
      if (mine !== request) return
      failed = true
      publish()
    }
    schedule(EVERY_MS, true)
  }

  const onVisibility = () => {
    if (document.hidden) return clearTimeout(timer)
    void read(true)
  }

  return {
    get: () => shown,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** The amount the visitor is looking at. */
    ask(amount: bigint, zeroForOne: boolean) {
      if (amount === wanted.amount && zeroForOne === wanted.zeroForOne) return
      wanted = { amount, zeroForOne }
      request++ // whatever is on its way is old now
      const step = held(amount, zeroForOne)
      if (step) {
        show(step)
        publish()
      }
      schedule(REST_MS, false)
    },
    /** Starts reading, after the first paint. Returns the way to stop. */
    start() {
      running = true
      document.addEventListener('visibilitychange', onVisibility)
      if (!document.hidden) {
        void read(false)
        void loadLadders()
      }
      return () => {
        running = false
        request++
        clearTimeout(timer)
        document.removeEventListener('visibilitychange', onVisibility)
      }
    },
  }
}
