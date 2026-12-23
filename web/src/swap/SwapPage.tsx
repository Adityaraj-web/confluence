// The swap page's state: what was last typed, the live quote, the rehearsal and whether the water is still. The wallet
// is C3: until then its buttons are drawn and do nothing.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { trimmed } from '../chain/format.ts'
import { TOKENS } from '../chain/constants.ts'
import { createSwapReader } from '../chain/swapReader.ts'
import { recorded } from '../data/recorded.ts'
import Debug from '../page/Debug.tsx'
import { useStill } from '../page/still.ts'
import type { RiverStats } from '../river/River.tsx'
import { askOf, model } from './model.ts'
import { parseQuery } from './query.ts'
import { createSwapStore, type Answer } from './quoteStore.ts'
import { createRehearser } from './rehearse.ts'
import { createRehearsals } from './rehearsals.ts'
import type { Mode } from './calls.ts'
import SwapView from './SwapView.tsx'

const debug = new URLSearchParams(location.search).has('debug')
const start = parseQuery(location.search)
const startAsk = askOf(start.zeroForOne, 'in', start.text)

/** The record's quote, shown until the first live one, when it is for what was asked. */
function recordedAnswer(): Answer | null {
  const record = recorded.quotes[`${start.zeroForOne}`]
  if (!startAsk || record.amount !== startAsk.amount || !record.quoter.ok) return null
  return {
    ask: startAsk, block: recorded.block, url: '', lens: { ...record.lens, minHookGas: 0n },
    quoter: { ok: true, amount: record.quoter.amountOut }, sqrtPriceX96: 0n, tick: record.lens.snapTick,
    // No fee is recorded, so no gas row.
    baseFee: 0n, tip: 0n,
  }
}

export default function SwapPage() {
  const [typed, setTyped] = useState<{ zeroForOne: boolean; mode: Mode; text: string }>(
    { zeroForOne: start.zeroForOne, mode: 'in', text: start.text })
  const [first] = useState(recordedAnswer)
  const [store] = useState(() => createSwapStore(createSwapReader(), {}, first))
  const quote = useSyncExternalStore(store.subscribe, store.get)
  const [rehearsals] = useState(() => createRehearsals(createRehearser()))
  const rehearsal = useSyncExternalStore(rehearsals.subscribe, rehearsals.get)
  const { still, paused, toggle } = useStill()
  const [stats, setStats] = useState<RiverStats | null>(null)

  const { zeroForOne, mode, text } = typed
  // Only a wallet's state depends on the time; C3 makes it tick.
  const [now] = useState(() => BigInt(Math.floor(Date.now() / 1000)))

  useEffect(() => {
    const onVisibility = () => (document.hidden ? undefined : store.refresh())
    document.addEventListener('visibilitychange', onVisibility)
    store.refresh()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      store.stop()
    }
  }, [store])

  useEffect(() => {
    const ask = askOf(zeroForOne, mode, text)
    store.ask(ask)
    rehearsals.changed(ask)
  }, [store, rehearsals, zeroForOne, mode, text])

  // The first answer about what was asked is live once it did not come from the record.
  const recordedAt = quote.answer === first && first ? recorded.timestamp : null

  const m = model({
    ...typed, quote, recordedAt, wallet: null, account: null, ...rehearsal, now,
  })
  // The buttons that call this are only live when the quote on screen is for what is typed.
  const rehearse = () => {
    const ask = askOf(zeroForOne, mode, text)
    // The rehearsal reads its own block; the screen catches up with it.
    if (ask && !m.step.waiting) void rehearsals.press(ask).then(store.refresh)
  }
  /** The token of the last typed field. */
  const token = TOKENS[(mode === 'in') === zeroForOne ? 0 : 1]

  return (
    <>
      <SwapView
        m={m}
        still={still}
        paused={paused}
        onStats={debug ? setStats : undefined}
        on={{
          onPay: (value) => setTyped({ zeroForOne, mode: 'in', text: value }),
          onGet: (value) => setTyped({ zeroForOne, mode: 'out', text: value }),
          // On leaving a field: the amount as the page writes amounts.
          onTidy: () => {
            const ask = askOf(zeroForOne, mode, text)
            if (ask) setTyped({ zeroForOne, mode, text: trimmed(ask.amount, token.decimals, token.decimals) })
          },
          // The last one typed keeps its value.
          onFlip: () => setTyped({ zeroForOne: !zeroForOne, mode, text }),
          onStep: m.step.step === 'rehearse' ? rehearse : () => {},
          onAlt: m.step.alt === 'rehearse' ? rehearse : () => {},
          onConnect: () => {},
          onUseAll: () => {},
          onPause: toggle,
        }}
      />
      {debug && <Debug stats={stats} block={quote.answer?.block ?? 0n} endpoint={quote.answer?.url || 'none (recorded data)'} />}
    </>
  )
}
