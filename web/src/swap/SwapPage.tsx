// The swap page's state: what was last typed, the live quote, the wallet and what it was asked to do, the rehearsal and
// whether the water is still.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { trimmed } from '../chain/format.ts'
import { atOneBlock } from '../chain/client.ts'
import { FAUCET, TOKENS } from '../chain/constants.ts'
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
import { createFlow } from './flow.ts'
import { createWallets } from './wallet.ts'
import { EVERY_MS } from '../page/timing.ts'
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

const clock = () => BigInt(Math.floor(Date.now() / 1000))

/** Two columns (swap.css breaks at 1140) and at most 800 px high: the line under the button is below the fold. */
const LOW = matchMedia('(min-width: 1141px) and (max-height: 800px)')
const lowChanged = (changed: () => void) => {
  LOW.addEventListener('change', changed)
  return () => LOW.removeEventListener('change', changed)
}

/** A browser that refuses storage loses only the memory of a reload. */
function storageOf(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return window[kind]
  } catch {
    return null
  }
}

/** The one press flow and the wallets it talks to. */
function createSession() {
  const flow = createFlow({
    read: atOneBlock(), faucet: FAUCET, storage: storageOf('sessionStorage'), clock,
    sleep: (ms) => new Promise<void>((done) => setTimeout(done, ms)),
  })
  const wallets = createWallets({
    target: window, storage: storageOf('localStorage'),
    connected: (provider, owner) => void flow.connect(provider, owner),
    changed: (owner) => flow.walletChanged(owner),
    disconnected: () => flow.disconnect(),
  })
  return { flow, wallets }
}

export default function SwapPage() {
  const [typed, setTyped] = useState<{ zeroForOne: boolean; mode: Mode; text: string }>(
    { zeroForOne: start.zeroForOne, mode: 'in', text: start.text })
  const [first] = useState(recordedAnswer)
  const [store] = useState(() => createSwapStore(createSwapReader(), {}, first))
  const quote = useSyncExternalStore(store.subscribe, store.get)
  const [{ flow, wallets }] = useState(createSession)
  const sent = useSyncExternalStore(flow.subscribe, flow.get)
  const wallet = useSyncExternalStore(wallets.subscribe, wallets.get)
  const [rehearsals] = useState(() => {
    const run = createRehearser()
    // A connected wallet is rehearsed as itself.
    return createRehearsals((ask) => run(ask, flow.get().owner ?? undefined))
  })
  const rehearsal = useSyncExternalStore(rehearsals.subscribe, rehearsals.get)
  const { still, paused, toggle } = useStill()
  const [stats, setStats] = useState<RiverStats | null>(null)

  const { zeroForOne, mode, text } = typed
  const low = useSyncExternalStore(lowChanged, () => LOW.matches)
  // Ticks only while something is waited for.
  const [now, setNow] = useState(clock)
  const waitingFor = sent.pending !== null
  useEffect(() => {
    if (!waitingFor) return
    const tick = setInterval(() => setNow(clock()), 1000)
    return () => clearInterval(tick)
  }, [waitingFor])

  useEffect(() => wallets.start(), [wallets])
  // The wallet's balances age as the quote does.
  useEffect(() => {
    const again = setInterval(() => (document.hidden ? undefined : void flow.refresh()), EVERY_MS)
    return () => clearInterval(again)
  }, [flow])

  // After a claim the form turns to the token received.
  const [claimSeen, setClaimSeen] = useState<string | null>(null)
  if (sent.claimed && sent.claimed.hash !== claimSeen) {
    setClaimSeen(sent.claimed.hash)
    const token = TOKENS[sent.claimed.token]
    const has = mode === 'in' ? askOf(zeroForOne, mode, text)?.amount : undefined
    setTyped({
      zeroForOne: sent.claimed.token === 0, mode: 'in',
      // What was typed stays if the claim covers it.
      text: has !== undefined && sent.claimed.token === (zeroForOne ? 0 : 1) && has <= sent.claimed.amount
        ? text : trimmed(sent.claimed.amount, token.decimals, 0),
    })
  }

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
    flow.changed(ask)
  }, [store, rehearsals, flow, zeroForOne, mode, text])

  // What a receipt changed, the quote reads again.
  const landed = sent.outcome?.hash ?? sent.claimed?.hash ?? (sent.last?.kind === 'replaced' ? 'replaced' : undefined)
  useEffect(() => {
    if (landed) store.refresh()
  }, [store, landed])

  // A press that stopped before sending, or failed: the quote is read again before Swap can be pressed.
  useEffect(() => {
    if (sent.last?.kind === 'moved' || sent.last?.kind === 'failed') store.reread()
  }, [store, sent.last])

  // The first answer about what was asked is live once it did not come from the record.
  const recordedAt = quote.answer === first && first ? recorded.timestamp : null

  // What the wallet was asked for comes before the last rehearsal.
  const shown = sent.pending || sent.last || sent.outcome ? sent : rehearsal
  const m = model({
    ...typed, quote, recordedAt, low, account: sent.account,
    wallet: wallet.owner && wallet.chainId !== null ? { chainId: wallet.chainId, account: wallet.owner } : null,
    pending: shown.pending, last: shown.last, outcome: shown.outcome, now, hash: sent.hash,
    choices: wallet.choosing ? wallet.found : null,
    noWallet: wallet.none
      ? matchMedia('(pointer: coarse)').matches ? 'Open this page in your wallet app.' : 'No wallet in this browser.'
      : null,
  })
  // The buttons that call these are only live when the quote on screen is for what is typed.
  const rehearse = () => {
    const ask = askOf(zeroForOne, mode, text)
    if (!ask || m.step.waiting) return
    flow.clear()
    // The rehearsal reads its own block; the screen catches up with it.
    void rehearsals.press(ask).then(store.refresh)
  }
  const press = () => {
    const ask = askOf(zeroForOne, mode, text)
    if (m.step.waiting) return
    if (m.step.step === 'rehearse') return rehearse()
    if (m.step.step === 'switch') return void wallets.switchChain()
    rehearsals.changed(null)
    if (m.step.step === 'claim') void flow.claim()
    if (m.step.step === 'approve') void flow.approve(zeroForOne)
    if (m.step.step === 'swap' && ask && quote.answer?.quoter.ok) void flow.swap(ask, quote.answer.quoter.amount, quote.answer.lens.legs.some((l) => l.status === 0))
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
          onStep: press,
          onAlt: m.step.alt === 'rehearse' ? rehearse : () => void wallets.connect(),
          onConnect: () => (wallet.owner ? wallets.disconnect() : void wallets.connect()),
          onChoose: (rdns) => void wallets.open(rdns),
          onUseAll: () => {
            const holding = sent.account?.tokens[zeroForOne ? 0 : 1]
            const pay = TOKENS[zeroForOne ? 0 : 1]
            if (holding) setTyped({ zeroForOne, mode: 'in', text: trimmed(holding.balance, pay.decimals, pay.decimals) })
          },
          onPause: toggle,
        }}
      />
      {debug && sent.limit !== null && <p className="limit">G sent to the wallet: {sent.limit.toLocaleString('en-US')}</p>}
      {debug && <Debug stats={stats} block={quote.answer?.block ?? 0n} endpoint={quote.answer?.url || 'none (recorded data)'} />}
    </>
  )
}
