// Which rehearsal is under way and what the last one said. No React here. A result belongs to the amount it was run
// for: an answer that comes after that amount changed is dropped.
import type { Ask } from '../chain/swapReader.ts'
import type { Outcome } from './model.ts'
import { WHY_SENTENCE } from './receipt.ts'
import type { Rehearsal } from './rehearse.ts'
import type { Last, Pending } from './steps.ts'

export interface Rehearsals { pending: Pending | null; last: Last | null; outcome: Outcome | null }

const NONE: Rehearsals = { pending: null, last: null, outcome: null }
const sameAsk = (a: Ask | null, b: Ask | null) =>
  a === b || (!!a && !!b && a.amount === b.amount && a.mode === b.mode && a.zeroForOne === b.zeroForOne)

const failed = (sentence: string): Rehearsals => ({ ...NONE, last: { kind: 'failed', sentence } })

function said(r: Rehearsal): Rehearsals {
  const at = r.block.toLocaleString('en-US')
  if (r.kind === 'done') return { pending: null, last: { kind: 'rehearsed', baseFee: r.baseFee, tip: r.tip }, outcome: r.outcome }
  if (r.kind === 'unfillable') return failed(`At block ${at} the pool and the maker can’t fill that. Nothing was sent.`)
  return failed(`The rehearsal failed at block ${at}. ${WHY_SENTENCE[r.why]} Nothing was sent.`)
}

export function createRehearsals(run: (ask: Ask) => Promise<Rehearsal>, now = () => BigInt(Math.floor(Date.now() / 1000))) {
  let about: Ask | null = null
  let shown: Rehearsals = NONE
  let request = 0
  const listeners = new Set<() => void>()

  const publish = (next: Rehearsals) => {
    shown = next
    listeners.forEach((l) => l())
  }

  return {
    get: () => shown,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** What is typed now. Anything else than what the last rehearsal was about drops it. */
    changed(ask: Ask | null) {
      if (sameAsk(ask, about)) return
      about = ask
      request++
      if (shown !== NONE) publish(NONE)
    },
    async press(ask: Ask) {
      if (shown.pending) return
      about = ask
      const mine = ++request
      publish({ ...NONE, pending: { kind: 'rehearsal', phase: 'running', since: now() } })
      const next = await run(ask).then(said,
        () => failed('Unichain didn’t answer, so nothing was rehearsed. Nothing was sent.'))
      if (mine === request) publish(next)
    },
  }
}
