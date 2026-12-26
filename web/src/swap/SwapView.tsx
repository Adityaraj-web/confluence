// The page as drawn from a Model (model.ts). It reads nothing and keeps no state of its own.
import type { Line } from '../chain/status.ts'
import type { RiverStats } from '../river/River.tsx'
import type { Model } from './model.ts'
import Reach from './Reach.tsx'
import Ruler from './Ruler.tsx'
import { HOW_TO_GET_ETH } from './steps.ts'

export interface Handlers {
  onPay: (text: string) => void
  onGet: (text: string) => void
  onTidy: () => void
  onFlip: () => void
  onStep: () => void
  onAlt: () => void
  onConnect: () => void
  onChoose: (rdns: string) => void
  onUseAll: () => void
  onPause: () => void
}

const REPO = 'https://github.com/Adityaraj-web/confluence'

const sentence = (line: Line) =>
  line.map((p, i) => (typeof p === 'string' ? p : <b key={i}>{p.b}</b>))

/** The one link a step's line can carry is marked in bold by steps.ts. */
const stepLine = (line: Line) =>
  line.map((p, i) => (typeof p === 'string' ? p : <a key={i} href={HOW_TO_GET_ETH}>{p.b}</a>))

const PATH = ['Tokens', 'Approve', 'Swap']

export default function SwapView({ m, still, paused, on, onStats }: {
  m: Model
  still: boolean
  paused: boolean
  on: Handlers
  onStats?: (stats: RiverStats) => void
}) {
  const connected = m.walletLabel.startsWith('0x')
  return (
    <>
      <header>
        <a className="mark" href="/" aria-label="Confluence, home">
          <svg viewBox="0 0 100 100" width="52" height="52" aria-hidden="true">
            <defs><clipPath id="disc"><circle cx="50" cy="50" r="48" /></clipPath></defs>
            <g clipPath="url(#disc)">
              <path d="M0 0H100V100H0Z" fill="#0B645B" />
              <path d="M100 0H50V44C50 58 60 62 56 74C53 84 46 88 48 100H100Z" fill="#C18E53" />
              <path d="M28-2C32 22 47 30 50 50C53 30 66 20 74-2Z" fill="#F8F6EA" />
            </g>
          </svg>
        </a>
        <nav aria-label="Site">
          <a href="/">Home</a>
          <a href="/swap" className="keep" aria-current="page">Swap</a>
          <a href="/activity" className="keep">Activity</a>
          <a href="/maker" className="keep">Maker</a>
          <a href="/lab" className="wide">Lab</a>
          <a href={REPO}>GitHub</a>
        </nav>
        <button type="button" id="wallet" className={connected ? 'on num' : ''} onClick={on.onConnect}
          aria-label={connected ? `Disconnect ${m.walletLabel}` : undefined} title={connected ? 'Disconnect' : undefined}>
          {m.walletLabel}
        </button>
      </header>
      <main>
        <form onSubmit={(e) => e.preventDefault()}>
          <h1>Swap on the live pool</h1>
          <div className="side" id="pay">
            <label htmlFor="a">You pay</label>
            <div className="held">
              {m.held && <>{m.held} <button type="button" onClick={on.onUseAll}>Use all</button></>}
            </div>
            <input id="a" inputMode="decimal" autoComplete="off" value={m.pay.text} aria-invalid={m.pay.invalid} readOnly={m.locked}
              onChange={(e) => on.onPay(e.target.value)} onBlur={on.onTidy} />
            <span className="unit">{m.pay.symbol}</span>
          </div>
          <div className="bank" />
          <Reach {...m.reach} still={still} locked={m.locked} onFlip={on.onFlip} onStats={onStats} />
          <div className="bank" />
          <div className="side" id="get">
            <label htmlFor="b">You get</label>
            <div className="held" />
            <input id="b" inputMode="decimal" autoComplete="off" value={m.get.text} readOnly={m.locked}
              onChange={(e) => on.onGet(e.target.value)} onBlur={on.onTidy} />
            <span className="unit">{m.get.symbol}</span>
          </div>
          <div className="told">
            {/* Kept in place, only unseen: the alert takes its room and the button does not move. */}
            <p className={m.alert.length ? 'gain unseen' : 'gain'} id="gain">{sentence(m.gain)}</p>
            <p className={m.step.bad ? 'alert bad' : 'alert'} role="status">{stepLine(m.alert)}</p>
          </div>
          <div className="act" id="act">
            {m.choices ? (
              <div className="wallets" role="group" aria-label="Choose a wallet">
                {m.choices.map((w) => (
                  <button type="button" className="go" key={w.rdns} onClick={() => on.onChoose(w.rdns)}>{w.name}</button>
                ))}
              </div>
            ) : (
              <>
              <button type="button" className="go" disabled={m.step.disabled && !m.step.waiting}
                aria-disabled={m.step.waiting || undefined} onClick={m.step.waiting ? undefined : on.onStep}>
                {m.step.button}
              </button>
              {m.brief && (
                <p className="brief">
                  {m.brief.text}{' '}
                  {m.brief.link ? <a href={m.brief.link}>See it on Uniscan</a> : <a href="#slip">See the breakdown</a>}
                </p>
              )}
              {m.step.alt && (
                <button type="button" className="alt" onClick={on.onAlt}>
                  {m.step.alt === 'connect' ? 'Connect a wallet' : 'Rehearse'}
                </button>
              )}
              </>
            )}
          </div>
          <ol className="path" aria-label="Steps">
            {m.step.on !== undefined && PATH.map((name, i) => (
              <li key={name} className={i < m.step.on! ? 'done' : i === m.step.on ? 'now' : ''}
                aria-current={i === m.step.on ? 'step' : undefined}>{name}</li>
            ))}
          </ol>
          <p className={m.step.bad ? 'say bad' : 'say'} role="status">
            {stepLine(m.step.line)}
            {m.step.link && <> <a href={m.step.link}>See it on Uniscan</a></>}
          </p>
        </form>
        <aside>
          <section id="slip" aria-live="polite">
            <h2>{m.slip.head}</h2>
            <dl className="slip">
              {m.slip.rows.map((r) => {
                const tone = r.tone === 'maker' ? 'j' : r.tone === 'pool' ? 's' : r.tone === 'sum' ? 'sum' : ''
                return (
                  <div key={r.label} style={{ display: 'contents' }}>
                    <dt>{r.label}</dt>
                    <dd className={`num ${tone}`}>{r.value}</dd>
                  </div>
                )
              })}
            </dl>
            <p className="stamp">
              {m.slip.stamp}
              {m.slip.link && <> <a href={m.slip.link}>See it on Uniscan</a></>}
              {m.slip.activity && <> <a href={m.slip.activity}>See it in Activity</a></>}
            </p>
          </section>
          <section>
            <h2>Where the pool stands</h2>
            <Ruler {...m.ruler} />
            {m.note && <p className="faucet">{m.note}</p>}
          </section>
        </aside>
      </main>
      <footer>
        <b>No outside audit</b>
        <b>Test tokens with no value</b>
        <a href="/docs">Docs</a>
        <a href={`${REPO}/blob/main/docs/THREATS.md`}>Known risks</a>
        <a href="/#checks">Contracts</a>
        <button type="button" id="pause" onClick={on.onPause}>{paused ? 'Let the water run' : 'Pause the water'}</button>
      </footer>
    </>
  )
}
