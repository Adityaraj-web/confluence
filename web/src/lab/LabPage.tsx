// /lab: the pool, the makers and the amount, the best split as the port works it out, and the real contracts' word on
// it. Two answers, never shown as each other (D-140): the drawing and the slip are the browser's, the line under them
// is the contracts'.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import Frame from '../activity/Frame.tsx'
import { TOKENS } from '../chain/constants.ts'
import { cut } from '../chain/format.ts'
import { draw, placeControls, scaleOf, type Tank, type Text } from './basins.ts'
import {
  addMaker, amountText, amountValues, depthValues, holdsOf, limitValues, moved, positionOf, stateOf, stepFrom,
  stockValues, takeOut, tokenIn, tokenOut, typed, valueAt, withAmount, withBand, withDepth, withStock, MAX_MAKERS,
  type Lab, type Start, type Values,
} from './model.ts'
import type { Checked } from './run.ts'
import { split as splitOf, type LabState, type Split } from './split.ts'
import {
  axisLine, checkWords, gainLine, holdsWords, LEDE, makerName, sceneLabel, slipRows, takeOutName, whenLine,
} from './words.ts'

export type Check = (state: LabState, split: Split) => Promise<Checked>

/** The contracts are asked this long after the last change. */
const REST_MS = 600

const useMedia = (query: string) => useSyncExternalStore(
  useCallback((changed: () => void) => {
    const list = matchMedia(query)
    list.addEventListener('change', changed)
    return () => list.removeEventListener('change', changed)
  }, [query]),
  () => matchMedia(query).matches,
)

const useHeight = () => useSyncExternalStore(
  useCallback((changed: () => void) => {
    addEventListener('resize', changed)
    return () => removeEventListener('resize', changed)
  }, []),
  () => innerHeight,
)

/** A slider's keys move it by its own values, one press at a time, whatever its pixels are. */
function keys(values: Values, value: number, to: (value: number) => void) {
  return (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[event.key]
    let next: number
    if (step !== undefined) next = stepFrom(values, value, step > 0 ? 1 : -1, Math.abs(step))
    else if (event.key === 'Home') next = values.min
    else if (event.key === 'End') next = values.max
    else return
    event.preventDefault()
    if (next !== value) to(next)
  }
}

/** A slider over `values`, its thumb at the logarithm of the value. It tells a value only when the visitor moves it.
 *  While the pointer holds the thumb it stays with the pointer; let go, it goes to its value. */
function Slider({ values, value, to, id, label, says, share }: {
  values: Values; value: number; to(value: number): void; id: string; label?: string; says: string; share: string
}) {
  /** Where the pointer has the thumb, while it holds it. */
  const [drag, setDrag] = useState<{ at: number | null } | null>(null)
  const at = drag?.at ?? positionOf(values, value)
  const drop = () => setDrag(null)
  return (
    <input type="range" id={id} min={0} max={1000} value={at} aria-label={label} aria-valuetext={says}
      style={{ ['--v' as string]: `${at / 10}%`, ['--s' as string]: share }}
      onPointerDown={() => setDrag({ at: null })}
      onPointerUp={drop} onPointerCancel={drop} onLostPointerCapture={drop} onBlur={drop}
      onChange={(e) => {
        const place = Number(e.target.value)
        setDrag((held) => held && { at: place })
        const next = valueAt(values, place)
        if (next !== value) to(next)
      }}
      onKeyDown={keys(values, value, to)} />
  )
}

const Words = ({ t, weight }: { t: Text; weight: number }) => (
  <>
    {t.ground && <rect x={t.ground.x} y={t.ground.y} width={t.ground.w} height={t.ground.h} fill={t.ground.fill} />}
    <text x={t.x} y={t.y} textAnchor="middle" fontSize={t.size} fontWeight={weight} fill={t.fill}>{t.text}</text>
  </>
)

/** The drawing: what basins.ts worked out, as it is. */
function Basins({ tank, phone, label }: { tank: Tank; phone: boolean; label: string }) {
  const { W, H, top } = tank
  return (
    <svg id="tank" role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} style={{ height: H }}>
      <defs>
        <pattern id="rock" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="9" height="9" fill="#DDE5DB" />
          <rect width="1.3" height="9" fill="#A9B7A8" />
        </pattern>
      </defs>
      <path d={tank.land} fill="url(#rock)" />
      <g fontSize={phone ? 12.5 : 14.5} fill="#3C5655">
        {tank.ticks.map((t) => (
          <g key={t.label}>
            <path d={`M${tank.tickX - 14} ${t.y}h6`} stroke="#0B2B2C" strokeWidth={1.4} />
            <text x={tank.tickX - 19} y={t.y + 5} textAnchor="end">{t.label}</text>
          </g>
        ))}
      </g>
      {tank.basins.map((b) => (
        <g key={b.key} data-lane={b.pool ? 'pool' : 'maker'}>
          <rect x={b.x} y={top - 2} width={b.w} height={b.floorY - top + 2} fill="#E9F0EC" />
          {b.water ? (
            <>
              <rect data-water x={b.x} y={b.water.y} width={b.w} height={b.floorY - b.water.y} fill={b.pool ? '#C18E53' : '#0B645B'} />
              {b.water.waves.map((w, i) => (
                <path key={i} d={w.d} fill="none" stroke={w.stroke} strokeOpacity={0.6} strokeWidth={w.width} strokeDasharray={w.dash} strokeDashoffset={w.offset} />
              ))}
              <path d={b.water.surface} stroke="#F8F6EA" strokeWidth={2.4} />
            </>
          ) : <rect x={b.x} y={b.floorY - 9} width={b.w} height={9} fill="url(#dry)" />}
          <path d={b.banks} fill="none" stroke="#0B2B2C" strokeWidth={2} />
          {b.lid && <path data-lid d={b.lid.d} stroke={b.lid.full ? '#B93A22' : '#0B2B2C'} strokeWidth={5} />}
        </g>
      ))}
      {tank.common && <path d={tank.common} stroke="#0B2B2C" strokeWidth={1.6} strokeDasharray="4 4" />}
      {tank.alone && <path data-alone d={tank.alone} stroke="#7A4E1F" strokeWidth={2.4} strokeDasharray="10 6" />}
      {tank.ghost && <path d={tank.ghost.d} fill="#E9F0EC" fillOpacity={0.55} stroke="#0B2B2C" strokeWidth={1.6} strokeDasharray="7 6" />}
      {tank.labels.map((t) => <g key={`${t.text} ${t.x}`} data-label><Words t={t} weight={650} /></g>)}
      {tank.figures.map((t, i) => <g key={i} data-figure><Words t={t} weight={700} /></g>)}
    </svg>
  )
}

/** `initial`: what it shows first, where that is not where it opened; the test gallery's alone. */
export default function LabPage({ start, check, initial = start.lab }: { start: Start; check: Check; initial?: Lab }) {
  /** What the visitor has set, and how many times it has changed: an answer is for one count only. */
  const [held, setHeld] = useState({ lab: initial, version: 0 })
  const { lab, version } = held
  /** What is being typed, while it is. */
  const [draft, setDraft] = useState<string | null>(null)
  const change = (next: Lab) => setHeld((was) => ({ lab: next, version: was.version + 1 }))
  const fromControl = (next: Lab) => {
    setDraft(null)
    change(next)
  }

  const split = useMemo(() => splitOf(stateOf(lab)), [lab])
  const holds = useMemo(() => holdsOf(lab), [lab])
  const opened = useMemo(() => holdsOf(start.lab), [start])
  const scale = useMemo(() => scaleOf(stateOf(start.lab)), [start])

  const [answer, setAnswer] = useState<{ version: number; checked: Checked } | null>(null)
  useEffect(() => {
    let current = true
    const hear = (checked: Checked) => {
      if (current) setAnswer({ version, checked })
    }
    const wait = setTimeout(() => void check(stateOf(lab), split).then(hear, () => hear({ kind: 'silent' })), REST_MS)
    return () => {
      current = false
      clearTimeout(wait)
    }
  }, [check, lab, split, version])

  const [from, to] = [TOKENS[tokenIn(lab)], TOKENS[tokenOut(lab)]]
  // Typed and put back as it was is nothing typed: a recorded amount the slider cannot show is not to be clamped.
  const read = draft === null || draft === amountText(lab) ? null : typed(draft, lab)
  /** Something is typed that the figures do not yet show: no answer stands under it. */
  const waiting = draft !== null && draft !== amountText(lab) && !read?.inRange
  const said = waiting ? null : checkWords(answer?.version === version ? answer.checked : null, split, lab)
  const commit = () => {
    setDraft(null)
    if (read && read.amount !== lab.amount) change(withAmount(lab, read.amount))
  }

  const phone = useMedia('(max-width: 700px)')
  const screen = useHeight()
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  useLayoutEffect(() => {
    const element = box.current!
    setW(element.clientWidth)
    const sizes = new ResizeObserver(() => setW(element.clientWidth))
    sizes.observe(element)
    return () => sizes.disconnect()
  }, [])
  const H = phone ? 300 : Math.round(Math.min(420, Math.max(330, screen * 0.47)))
  const tank = useMemo(() => (W > 0 ? draw(lab, split, scale, { W, H, phone }) : null), [lab, split, scale, W, H, phone])

  const makers = lab.makers.length
  const placed = tank && !phone ? placeControls(makers + 1, W) : null
  /** A narrow control has no room for the token's name. */
  const brief = placed !== null && placed[0]!.w < 220
  const place = (i: number) => (placed?.[i] ? { left: placed[i].x, width: placed[i].w } : undefined)

  // Where the focus goes once a basin has come or gone.
  const next = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (next.current) document.getElementById(next.current)?.focus()
    next.current = null
  }, [lab])
  const remove = (i: number) => {
    const rest = lab.makers.filter((_, j) => j !== i)
    const near = rest[i] ?? rest[i - 1]
    next.current = near ? `stock-${near.id}` : 'addm'
    fromControl(takeOut(lab, lab.makers[i]!.id))
  }
  const add = () => {
    const more = addMaker(lab, start.lab)
    next.current = `stock-${more.makers.at(-1)!.id}`
    fromControl(more)
  }

  const amount = Number(lab.amount) / 10 ** from.decimals
  const gain = gainLine(split, lab)
  const text = draft ?? amountText(lab)
  const makerShare = split.paid === 0n ? 0 : Number(((split.paid - split.poolIn) * 1000n) / split.paid) / 10
  const depths = depthValues(opened.pool)

  return (
    <Frame at="lab">
      <main id="lab">
        <div className="top">
          <div>
            <h1>Pour a swap in</h1>
            <p className="live">
              {LEDE}{' '}
              {moved(lab, start.lab) ? (
                <button type="button" className="again-link" onClick={() => {
                  fromControl(start.lab)
                  next.current = 'ramt'
                }}>Start again</button>
              ) : whenLine(start.timestamp)}
            </p>
          </div>
        </div>
        <div className="two">
          <div className="ask">
            <label className="q" htmlFor="lamt">You pay</label>
            <div className="pay">
              <input id="lamt" inputMode="decimal" autoComplete="off" value={text} style={{ ['--n' as string]: text.length }}
                onChange={(e) => {
                  setDraft(e.target.value)
                  const typing = typed(e.target.value, lab)
                  if (typing?.inRange && typing.amount !== lab.amount) change(withAmount(lab, typing.amount))
                }}
                onKeyDown={(e) => e.key === 'Enter' && commit()} onBlur={commit} />
              <span>{from.symbol}</span>
            </div>
            <Slider id="ramt" label="Amount to swap" values={amountValues} value={amount} share={`${makerShare}%`}
              says={`${amountText(lab)} ${from.symbol}`}
              to={(n) => fromControl(withAmount(lab, BigInt(n) * 10n ** BigInt(from.decimals)))} />
            <p className="q youget">You get</p>
            <p className="got num" id="lgot">{cut(split.got, to.decimals, 4)}<small>{to.symbol}</small></p>
            <p className="gain" id="lgain" aria-live="polite">
              {gain.before}{gain.bold && <b className={gain.tone}>{gain.bold}</b>}{gain.after}
            </p>
          </div>
          <div className="tankside">
            <p className="axis">{axisLine(lab.zeroForOne)}</p>
            <div className="tankbox" ref={box}>
              {tank && <Basins tank={tank} phone={phone} label={sceneLabel(makers)} />}
              {tank && makers < MAX_MAKERS && (
                <button type="button" id="addm" onClick={add}
                  style={tank.ghost ? { left: tank.ghost.x, top: tank.ghost.y } : undefined}>Add a maker</button>
              )}
            </div>
            <div id="basins" className={placed ? 'ctls placed' : 'ctls'}>
              <div className="ctl s" style={place(0)}>
                <label htmlFor="depth"><b>The pool</b> <span className="num">{holdsWords(holds.pool, lab.zeroForOne, brief)}</span></label>
                <Slider id="depth" values={depths} value={holds.pool} share="0%" says={`${holdsWords(holds.pool, lab.zeroForOne, false)} to give`}
                  to={(n) => fromControl(withDepth(lab, start.lab, n))} />
              </div>
              {lab.makers.map((maker, i) => {
                const stock = holds.makers[i]!
                const base = Number(lab.zeroForOne ? maker.base.y : maker.base.x) / 10 ** to.decimals
                return (
                  <div className="ctl j" key={maker.id} style={place(i + 1)}>
                    <label htmlFor={`stock-${maker.id}`}><b>{makerName(i, makers)}</b> <span className="num">{holdsWords(stock, lab.zeroForOne, brief)}</span></label>
                    <Slider id={`stock-${maker.id}`} values={stockValues(base)} value={stock} share="100%"
                      says={`${holdsWords(stock, lab.zeroForOne, false)} to give`}
                      to={(n) => fromControl(withStock(lab, maker.id, n))} />
                    <button type="button" className="off" aria-label={takeOutName(i, makers)} onClick={() => remove(i)}>Take out</button>
                  </div>
                )
              })}
            </div>
          </div>
          <div className="rest">
            <dl className="slip" id="lslip">
              {slipRows(split, lab).map((r) => (
                <div key={r.k} style={{ display: 'contents' }}><dt>{r.k}</dt><dd className={`num ${r.c}`}>{r.v}</dd></div>
              ))}
            </dl>
            {makers > 0 && (
              <div id="lim" className="ctl j lim">
                <label htmlFor="rlim"><b>Each maker’s limit</b> <span className="num">{lab.bandBps / 100}%</span></label>
                <input type="range" id="rlim" min={1} max={10} value={lab.bandBps / 50} aria-valuetext={`${lab.bandBps / 100}%`}
                  style={{ ['--v' as string]: `${((Math.round(lab.bandBps / 50) - 1) / 9) * 100}%`, ['--s' as string]: '100%' }}
                  onChange={(e) => fromControl(withBand(lab, Number(e.target.value) * 50))}
                  onKeyDown={keys(limitValues, lab.bandBps, (n) => fromControl(withBand(lab, n)))} />
              </div>
            )}
            <p className={said?.tone ? `chk ${said.tone}` : 'chk'} id="lcheck" role="status">
              <b>{said?.head}</b><span className="num">{said?.under}</span>
            </p>
          </div>
        </div>
      </main>
    </Frame>
  )
}
