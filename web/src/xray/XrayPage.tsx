// /xray: one swap, call by call. The page draws what the loader gave it and nothing else.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import Frame from '../activity/Frame.tsx'
import { cut } from '../chain/format.ts'
import type { Hex } from '../chain/reader.ts'
import { filledLegs, type SwapRow } from '../log/row.ts'
import { debtsOf } from './debts.ts'
import { useFollow } from './follow.ts'
import type { Loaded } from './load.ts'
import { GUARD_ERRORS } from './names.ts'
import Section from './Section.tsx'
import { litBy, nameOf, section, spread, waiting } from './section.ts'
import { stepsOf, type Step, type StepId, type Swap } from './steps.ts'
import type { Call } from './trace.ts'
import {
  callsSummary, failedLine, headingOf, NO_STEPS, slipOf, stepName, sublineOf, tell, TOO_MANY, waitingLine, whoOf,
} from './words.ts'

/** Past this many calls a drawing says nothing: the figures only. */
const MOST_CALLS = 400

/** Asks for the swap; `from` counts the asks, and `onAsking` tells its row before the replay is in. */
export type Ask = (from: number, onAsking: (rows: SwapRow[]) => void) => Promise<Loaded>

const useMedia = (query: string) => useSyncExternalStore(
  useCallback((changed: () => void) => {
    const list = matchMedia(query)
    list.addEventListener('change', changed)
    return () => list.removeEventListener('change', changed)
  }, [query]),
  () => matchMedia(query).matches,
)

const Uniscan = ({ tx }: { tx: Hex }) => <a href={`https://uniscan.xyz/tx/${tx}`}>See it on Uniscan</a>

function Slip({ row }: { row: SwapRow }) {
  return (
    <dl className="slip">
      {slipOf(row).map(({ k, v, c }) => (
        <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd className={`num ${c}`}>{v}</dd></div>
      ))}
    </dl>
  )
}

/** While there is nothing to draw: the empty bed. */
const Empty = () => (
  <svg className="wait" viewBox="0 0 1200 250" preserveAspectRatio="none" aria-hidden="true">
    {waiting.map((w, n) => <path key={n} d={w.d} fill="none" stroke="#0B2B2C" strokeOpacity={w.opacity} vectorEffect="non-scaling-stroke" />)}
  </svg>
)

export default function XrayPage({ tx, recorded, ask }: { tx: Hex; recorded: SwapRow[]; ask: Ask }) {
  const [asked, setAsked] = useState(0)
  /** What the ask numbered `n` has told so far; an earlier ask's answer is not shown under a later one. */
  const [answer, setAnswer] = useState<{ n: number; asking?: SwapRow[]; loaded?: Loaded }>({ n: 0 })
  useEffect(() => {
    let current = true
    const hear = (heard: { asking?: SwapRow[]; loaded?: Loaded }) => {
      if (current) setAnswer((was) => ({ ...(was.n === asked ? was : {}), n: asked, ...heard }))
    }
    ask(asked, (asking) => hear({ asking })).then(
      (loaded) => hear({ loaded }), () => hear({ loaded: { kind: 'unreached', tx } }))
    return () => {
      current = false
    }
  }, [ask, asked, tx])
  const loaded = (answer.n === asked && answer.loaded) || null
  const asking = (answer.n === asked && answer.asking) || null

  const rows = loaded && 'rows' in loaded ? loaded.rows : asking ?? recorded
  const [row] = rows
  const trace = loaded?.kind === 'replayed' ? loaded.trace : null
  const sums = trace && {
    calls: trace.calls.length, deep: 1 + trace.calls.reduce((d, c) => Math.max(d, c.depth), 0), gas: trace.calls[0]!.gas,
  }

  let line: ReactNode
  let bad = false
  if (!loaded) line = waitingLine(rows, asking ? 'asking' : recorded.length ? 'reading' : 'looking')
  else if (loaded.kind === 'replayed') line = <>{sublineOf(rows)} <Uniscan tx={tx} /></>
  else {
    bad = true
    line = failedLine(rows, loaded.kind)
  }

  return (
    <Frame at="xray">
      <main id="xray">
        <div className="top">
          <div>
            <h1>{headingOf(rows)}</h1>
            <p className={bad ? 'live num bad' : 'live num'} role="status">{line}</p>
          </div>
          {sums && (
            <dl className="sums num">
              <div><dt>calls</dt><dd>{cut(BigInt(sums.calls), 0, 0)}</dd></div>
              <div><dt>deep</dt><dd>{sums.deep}</dd></div>
              <div><dt>gas</dt><dd>{cut(sums.gas, 0, 0)}</dd></div>
            </dl>
          )}
        </div>
        {!loaded ? <Empty />
          : loaded.kind === 'replayed' ? <Replay key={asked} loaded={loaded} />
          : (
            <>
              {'rows' in loaded && row && <div id="xslip" className="card"><Slip row={row} /></div>}
              <p className="again">
                {loaded.kind !== 'other' && <button type="button" onClick={() => setAsked((n) => n + 1)}>Ask again</button>}
                <Uniscan tx={tx} />
                {(loaded.kind === 'other' || loaded.kind === 'absent') && <a href="/activity">See every swap</a>}
              </p>
            </>
          )}
      </main>
    </Frame>
  )
}

function Replay({ loaded }: { loaded: Extract<Loaded, { kind: 'replayed' }> }) {
  const { trace, rows, hadMaker, tx } = loaded
  const debts = useMemo(() => debtsOf(trace), [trace])
  const drawn = trace.calls.length <= MOST_CALLS
  const swap = useMemo(() => (drawn && rows.length === 1 ? stepsOf(trace) : null), [drawn, rows, trace])
  const steps = swap?.steps ?? NONE

  const phone = useMedia('(max-width: 700px)')
  const short = useMedia('(max-height: 799px)')
  const low = !phone && short
  const still = useMedia('(prefers-reduced-motion: reduce)')

  const cutBox = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  useLayoutEffect(() => {
    const element = cutBox.current
    if (!element) return
    setW(element.clientWidth)
    const sizes = new ResizeObserver(() => setW(element.clientWidth))
    sizes.observe(element)
    return () => sizes.disconnect()
  }, [])
  const drawing = useMemo(() => (W > 0 ? section(trace, debts, { W, phone, low }) : null), [trace, debts, W, phone, low])

  const [chosen, setChosen] = useState<StepId | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const follow = useFollow(svg, drawing, steps, still)
  const current = follow.on ? follow.at : chosen
  const step = steps.find((s) => s.id === current) ?? null
  // While the line runs, the drawing dims by the line and not by the step it is in.
  const dimmed = follow.on && !still ? null : step
  const lit = useMemo(() => litBy(dimmed, trace), [dimmed, trace])

  const choose = (id: StepId) => {
    follow.stop()
    setChosen((was) => (was === id && !follow.on ? null : id))
  }
  const row = rows.length === 1 ? rows[0]! : null
  const card = swap && step ? <StepCard step={step} swap={swap} rows={rows} hadMaker={hadMaker} /> : null
  const calls = step
    ? trace.calls.filter((c) => step.stretches.some(([a, b]) => c.place >= a && c.place <= b))
    : trace.calls
  const label = `${trace.calls.length} calls, ${1 + trace.calls.reduce((d, c) => Math.max(d, c.depth), 0)} deep.`
    + (debts.open.length ? '' : ' Every debt to the pool ends at zero.')

  return (
    <div id="xbody">
      {drawn && (
        <div className="cut" ref={cutBox} style={{ ['--bed' as string]: `${drawing?.H ?? 0}px` }}>
          {swap && drawing && (
            <Steps steps={steps} swap={swap} U={drawing.U} W={W} phone={phone} current={current} choose={choose} card={card} />
          )}
          {drawing && <Section drawing={drawing} step={dimmed} lit={lit} label={label} svg={svg} />}
        </div>
      )}
      <div className="under2">
        <div id="xcard" className="card" aria-live="polite">
          {phone && swap ? null : card ?? (
            <>
              {row && <Slip row={row} />}
              {!swap && <p className="stamp">{drawn ? NO_STEPS : TOO_MANY}</p>}
            </>
          )}
        </div>
        <div className="side">
          <p className="acts">
            {drawn && (swap || !still) && (
              <button type="button" id="go" onClick={() => {
                setChosen(null)
                if (follow.on) follow.stop()
                else follow.start()
              }}>{follow.on ? 'Stop' : 'Follow it'}</button>
            )}
            {loaded.recorded && row && row.exactIn && filledLegs(row.legs).length > 0 && (
              <a href={`/lab?tx=${tx}`} id="tolab"><b>Change it in the lab</b></a>
            )}
          </p>
          {drawn && <Calls calls={calls} inStep={step ? calls.length : null} all={trace.calls.length} />}
        </div>
      </div>
    </div>
  )
}

const NONE: Step[] = []

function StepCard({ step, swap, rows, hadMaker }: { step: Step; swap: Swap; rows: SwapRow[]; hadMaker: boolean }) {
  const { head, under } = tell(step.id, swap, { rows, hadMaker })
  return (
    <>
      <h2 className={head.length > 42 ? 'long' : undefined}>{head}</h2>
      <p>{under}</p>
      {step.gas > 0n && <p className="stamp num">{cut(step.gas, 0, 0)} gas</p>}
    </>
  )
}

/** The seven steps: on a wide screen each stands over its place in the section, on a phone they are a list under it. */
function Steps({ steps, swap, U, W, phone, current, choose, card }: {
  steps: Step[]; swap: Swap; U: number; W: number; phone: boolean; current: StepId | null; choose(id: StepId): void; card: ReactNode
}) {
  const list = useRef<HTMLOListElement>(null)
  const [lefts, setLefts] = useState<{ x: number; w: number }[]>([])
  /** The middle of each step's first stretch. */
  const wants = useMemo(() => steps.map((s) => ((s.stretches[0]![0] + s.stretches[0]![1] + 1) / 2) * U), [steps, U])
  useLayoutEffect(() => {
    if (phone) return
    const place = () => {
      const widths = [...list.current!.querySelectorAll('button')].map((b) => b.offsetWidth)
      const at = spread(wants, widths, W)
      setLefts(at.map((x, i) => ({ x, w: widths[i]! })))
    }
    place()
    // The widths are the face's: measured again when it has loaded.
    void document.fonts.ready.then(() => list.current && place())
  }, [wants, W, phone])

  return (
    <>
      <ol className="steps" ref={list}>
        {steps.map((s, n) => (
          <li key={s.id}>
            <button type="button" data-step={s.id} aria-pressed={s.id === current} onClick={() => choose(s.id)}
              style={lefts[n] && !phone ? { left: lefts[n].x } : undefined}>
              <i>{n + 1}</i> <span>{stepName(s.id, swap)}</span>
            </button>
            {phone && <div className="under card" aria-live="polite">{s.id === current && card}</div>}
          </li>
        ))}
      </ol>
      {!phone && (
        <svg className="leads" viewBox={`0 0 ${W} 26`} aria-hidden="true">
          {lefts.length === steps.length && steps.map((s, n) => {
            const hot = s.id === current
            const cx = lefts[n]!.x + lefts[n]!.w / 2
            return s.stretches.map(([a, b], i) => {
              const [l, z] = [a * U + 2, (b + 1) * U - 2]
              return (
                <g key={`${s.id} ${i}`} fill="none" stroke="#0B2B2C" strokeWidth={hot ? 3 : 1.4}>
                  <path d={`M${l} 25v-6H${z}v6`} />
                  {i === 0 && <path d={`M${cx} 0V7L${(l + z) / 2} 13V19`} />}
                </g>
              )
            })
          })}
        </svg>
      )}
    </>
  )
}

/** Every call, in order, indented by its depth. */
function Calls({ calls, inStep, all }: { calls: Call[]; inStep: number | null; all: number }) {
  return (
    <details id="xcalls">
      <summary>{callsSummary(all, inStep)}</summary>
      <ol className="num">
        {calls.map((c) => {
          const name = nameOf(c)
          const read = c.type === 'STATICCALL' && !name.startsWith('plan')
          return (
            <li key={c.place} className={c.error !== undefined ? 'no' : read ? 'rd' : undefined} style={{ ['--d' as string]: c.depth }}>
              <span>{whoOf(c)} <b>{name || (BigInt(c.to) < 0x10000n ? '' : c.selector)}</b>{c.error !== undefined && (GUARD_ERRORS[c.output.slice(0, 10)] ? ' refused' : ' failed')}</span>
              <i>{cut(c.gas, 0, 0)}</i>
            </li>
          )
        })}
      </ol>
      <p className="stamp">Gas of each call with the calls inside it, before the refund at the end.</p>
    </details>
  )
}
