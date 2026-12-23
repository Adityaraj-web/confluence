// The swap page's quote: what was asked, the latest answer, and when the chain is read. No React here.
// An answer to anything but the latest request is dropped; a failed read leaves the numbers and marks them; a hidden
// tab reads nothing.
import { sliderEnd } from '../chain/quote.ts'
import type { Ask, SwapRead, SwapReader } from '../chain/swapReader.ts'
import { EVERY_MS, REST_MS } from '../page/timing.ts'

export interface Answer extends SwapRead { ask: Ask }
export interface SwapShown {
  answer: Answer | null
  failed: boolean
  /** A read is waited for: the numbers are not yet for what is in the field. */
  waiting: boolean
  /** The largest ladder step that fills, per direction, once an amount was too big. */
  end: { true?: bigint; false?: bigint }
}

export interface StoreOptions { rest?: number; every?: number; visible?: () => boolean }

const sameAsk = (a: Ask | null, b: Ask | null) =>
  a === b || (!!a && !!b && a.amount === b.amount && a.mode === b.mode && a.zeroForOne === b.zeroForOne)

export function createSwapStore(reader: SwapReader, options: StoreOptions = {}, first: Answer | null = null) {
  const { rest = REST_MS, every = EVERY_MS, visible = () => !document.hidden } = options
  let wanted: Ask | null = first?.ask ?? null
  let shown: SwapShown = { answer: first, failed: false, waiting: false, end: {} }
  let request = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()

  const publish = (next: Partial<SwapShown>) => {
    shown = { ...shown, ...next }
    listeners.forEach((l) => l())
  }

  const schedule = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(() => void read(), ms)
  }

  async function loadEnd(zeroForOne: boolean) {
    if (shown.end[`${zeroForOne}`] !== undefined) return
    const ladder = await reader.ladder(zeroForOne).catch(() => null)
    if (ladder) publish({ end: { ...shown.end, [`${zeroForOne}`]: sliderEnd(ladder.rungs) } })
  }

  async function read() {
    clearTimeout(timer)
    const ask = wanted
    if (!ask || !visible()) return
    const mine = ++request
    try {
      const answer = await reader.quote(ask)
      if (mine !== request) return
      // The plan ran out of gas inside the call (PlanSkip.GAS): a failed read.
      if (answer.lens.planCode === 6) publish({ failed: true, waiting: false })
      else publish({ answer: { ...answer, ask }, failed: false, waiting: false })
      if (ask.mode === 'in' && !answer.quoter.ok) void loadEnd(ask.zeroForOne)
    } catch {
      if (mine !== request) return
      publish({ failed: true, waiting: false })
    }
    schedule(every)
  }

  return {
    get: () => shown,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** What the visitor is looking at; null for an empty or unreadable field, which keeps the last answer. */
    ask(ask: Ask | null) {
      if (sameAsk(ask, wanted)) return
      wanted = ask
      request++ // whatever is on its way is old now
      publish({ waiting: ask !== null && !sameAsk(ask, shown.answer?.ask ?? null) })
      if (ask) schedule(rest)
      else clearTimeout(timer)
    },
    /** Reads now: on arrival and when the tab is shown again. */
    refresh: () => void read(),
    /** After a press that stopped: what is on screen may be why, so Swap waits for the next answer. */
    reread() {
      publish({ waiting: true })
      void read()
    },
    stop() {
      request++
      clearTimeout(timer)
    },
  }
}
export type SwapStore = ReturnType<typeof createSwapStore>
