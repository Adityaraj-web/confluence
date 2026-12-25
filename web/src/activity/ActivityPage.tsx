// /activity: three figures, the river of swaps, and the chosen one's slip. It draws the store's state and nothing else.
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { TOKENS } from '../chain/constants.ts'
import { cut } from '../chain/format.ts'
import { filledLegs, type Recorded } from '../log/row.ts'
import type { State } from '../log/store.ts'
import { makerPercent } from '../log/sums.ts'
import { clockTime, liveLine, shortDay, waterFigures } from '../log/words.ts'
import Frame, { Paths } from './Frame.tsx'
import { keyOf, listItems, PAGE, readTx, swapKey, type Item } from './list.ts'
import { at, river, widthOf, type Mark, type Path, type Seg } from './river.ts'
import Slip from './Slip.tsx'

export interface Source {
  get(): State
  subscribe(listener: () => void): () => void
  /** Reads on where the walk stopped. */
  more(): Promise<void>
}

/** How long the river takes to open for a swap that has just arrived, as the reference's. */
const OPEN_MS = 1_100
/** At this width and narrower the slip opens under its row. */
const THIN = '(max-width: 1060px)'
const useThin = () => useSyncExternalStore(
  (changed) => {
    const query = matchMedia(THIN)
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  },
  () => matchMedia(THIN).matches,
)

interface Label { key: string; tone: 'j' | 's'; text: string; left: number; top: number }
interface Drawing { W: number; H: number; paths: Path[]; labels: Label[] }

const usdc = (value: bigint) => Number(value) / 10 ** TOKENS[0].decimals

/** How many makers are registered after the events up to (and, if `through`, at) a place in the chain. */
function registered(events: State['events'], block: bigint, logIndex: number, through: boolean) {
  let count = 0
  for (const e of events) {
    const before = e.block < block || (e.block === block && (through ? e.logIndex <= logIndex : e.logIndex < logIndex))
    if (before) count += e.name === 'MakerRegistered' ? 1 : -1
  }
  return count > 0
}

/** A row's water comes from its swap: its block and log index. The rows that are no event have one each. */
const seedOf = (item: Item) => {
  if (item.kind === 'swap' || item.kind === 'maker') {
    const { block, logIndex } = item.kind === 'swap' ? item.row : item.place
    return Number((block * 31n + BigInt(logIndex)) % 10_007n)
  }
  return { gap: 1, more: 2, source: 3 }[item.kind]
}

/** The river for these rows, measured where the page has put them. `opening`: the row whose water is still coming in,
 *  and how far, 0 to 1. */
function draw(
  wrap: HTMLElement, items: readonly Item[], events: State['events'], opening: { key: string; grown: number } | null,
): Drawing {
  const box = wrap.getBoundingClientRect()
  const svg = wrap.querySelector(':scope > svg')!
  const column = wrap.querySelector<HTMLElement>('.run')
  const W = column?.offsetWidth || 132
  const H = box.height
  const marks: Mark[] = []
  const segs: Seg[] = [...wrap.querySelectorAll(':scope > ol > li')].map((li, k) => {
    const row = li.firstElementChild!.getBoundingClientRect()
    const item = items[k]!
    const seg: Seg = { y: row.top - box.top + row.height / 2, h: row.height, seed: seedOf(item), w: 5, s: 0 }
    if (item.kind === 'swap' || item.kind === 'maker') {
      const { block, logIndex } = item.kind === 'swap' ? item.row : item.place
      seg.above = registered(events, block, logIndex, true)
      seg.below = registered(events, block, logIndex, false)
    }
    if (item.kind === 'maker' && item.what !== 'changes') marks.push({ kind: item.what, seg: k })
    if (item.kind === 'source' || item.kind === 'gap') marks.push({ kind: item.kind, seg: k })
    if (item.kind !== 'swap') return seg
    const { paid, got, zeroForOne, makerIn, legs } = item.row
    const filled = filledLegs(legs)
    seg.w = widthOf(usdc(zeroForOne ? paid : got), W) * (opening?.key === item.key ? opening.grown : 1)
    seg.s = paid === 0n ? 0 : Number((makerIn * 10_000n) / paid) / 10_000
    seg.dry = legs.length > 0 && filled.length === 0 && seg.w > 12
    if (filled.length > 1) {
      let sum = 0n
      seg.splits = filled.slice(0, -1).map((leg) => Number(((sum += leg.amountIn) * 10_000n) / makerIn) / 10_000)
    }
    return seg
  })
  // A break, or the end of what is listed, carries the thin water of its neighbours.
  segs.forEach((seg, k) => {
    if (items[k]!.kind !== 'gap' && items[k]!.kind !== 'more') return
    seg.above = segs[k - 1]?.below
    seg.below = segs[k + 1] ? segs[k + 1]!.above : seg.above
  })
  const { paths, points } = river(segs, marks, W, H)

  // A figure rides on its own water where its whole width fits.
  const left = svg.getBoundingClientRect().left - box.left
  const labels: Label[] = items.flatMap((item, k) => {
    if (item.kind !== 'swap') return []
    const g = segs[k]!
    const p = at(points, g.y)
    const { row } = item
    const decimals = TOKENS[row.zeroForOne ? 0 : 1].decimals
    const dp = W < 200 || (row.paid >= 1000n * 10n ** BigInt(decimals) && row.makerIn === 0n) ? 0 : 2
    const figures = waterFigures(row, dp)
    return ([['j', p.L, p.M, figures.maker], ['s', p.M, p.R, figures.pool]] as const).flatMap(([tone, a, b, text]) =>
      b - a < text.length * (W < 200 ? 8.6 : 10.6) + 10 || /^[0.,]+$/.test(text)
        ? []
        : [{ key: `${item.key} ${tone}`, tone, text, left: left + (a + b) / 2, top: g.y }])
  })
  return { W, H, paths, labels }
}

export default function ActivityPage({ source, record, search }: {
  source: Source
  record: Pick<Recorded, 'opened' | 'times' | 'makers'>
  search: string
}) {
  const state = useSyncExternalStore(source.subscribe, source.get)
  const thin = useThin()
  const [tx] = useState(() => readTx(search))
  const [more, setMore] = useState(PAGE)
  const txKey = useMemo(() => (tx ? keyOf(state.rows, tx) : null), [tx, state.rows])
  // A swap named in the address is listed, however far up the river it is.
  const needed = tx ? state.rows.findIndex((r) => r.tx.toLowerCase() === tx) + 1 : 0
  const shown = Math.max(more, Math.ceil(needed / PAGE) * PAGE)
  const items = useMemo(
    () => listItems(state, { opened: record.opened!, times: record.times ?? {} }, shown), [state, record, shown])
  // The newest swap when the page opened: what arrives later does not move the choice.
  const [newest] = useState(() => items.find((i) => i.kind === 'swap')?.key ?? null)
  const [picked, setPicked] = useState<string | null>(null)
  const chosen = picked ?? txKey ?? (thin ? null : newest)

  const wrap = useRef<HTMLDivElement>(null)
  const [drawing, setDrawing] = useState<Drawing | null>(null)
  const arrived = state.arrived ? swapKey(state.arrived) : null
  /** Since when the river has been opening for the swap that arrived last. Reduced motion: it is simply there. */
  const opened = useRef<{ key: string; since: number } | null>(null)
  useLayoutEffect(() => {
    const element = wrap.current!
    if (arrived && opened.current?.key !== arrived)
      opened.current = { key: arrived, since: matchMedia('(prefers-reduced-motion: reduce)').matches ? -OPEN_MS : performance.now() }
    let frame = 0
    const redraw = () => {
      const at = opened.current
      const t = at ? Math.min(1, (performance.now() - at.since) / OPEN_MS) : 1
      setDrawing(draw(element, items, state.events, at && { key: at.key, grown: 1 - (1 - t) ** 3 }))
      return t
    }
    const step = () => {
      if (redraw() < 1) frame = requestAnimationFrame(step)
    }
    step()
    const sizes = new ResizeObserver(redraw)
    sizes.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
    }
  }, [items, state.events, chosen, thin, arrived])

  const line = liveLine(state)
  const { swaps, gain } = state.totals
  const choice = items.find((i) => i.kind === 'swap' && i.key === chosen)
  const note = (when: number | null, head: ReactNode, subs: string[], day: string | null, alarm = false) => (
    <div className="row small">
      <span className="when">{day && <i>{day}</i>}{when === null ? '' : clockTime(when)}</span>
      <span className="run" />
      <span className="what">
        <b className={alarm ? 'alarm' : undefined}>{head}</b>
        {subs.filter(Boolean).map((sub) => <span key={sub} className="q">{sub}</span>)}
      </span>
    </div>
  )
  let last = ''
  /** The day, on the first row of each. */
  const dayOf = (timestamp: number | null) => {
    if (timestamp === null || shortDay(timestamp) === last) return null
    return (last = shortDay(timestamp))
  }
  return (
    <Frame at="activity">
      <main id="activity">
        <div className="top">
          <div>
            <h1>Every swap so far</h1>
            <p className={line.bad ? 'live num bad' : 'live num'} role="status">{line.text}</p>
          </div>
          <dl className="sums num">
            <div><dt>swaps</dt><dd>{cut(BigInt(swaps), 0, 0)}</dd></div>
            <div><dt>filled by the maker</dt><dd>{makerPercent(state.totals)}%</dd></div>
            <div>
              <dt>better than the pool alone</dt>
              <dd>{cut(gain[0], 6, 2)}<small>{TOKENS[0].symbol}</small> + {cut(gain[1], 18, 2)}<small>{TOKENS[1].symbol}</small></dd>
            </div>
          </dl>
        </div>
        <div className="two">
          <div className="log" ref={wrap}>
            <svg aria-hidden="true" viewBox={drawing ? `0 0 ${drawing.W} ${drawing.H}` : undefined}>
              {drawing && <Paths paths={drawing.paths} />}
            </svg>
            <ol>
              {items.map((item) => (
                <li key={item.key} data-kind={item.kind}
                  className={item.kind === 'swap' ? (item.key === chosen ? 'sel' : undefined) : item.kind === 'source' ? 'src' : 'note'}>
                  {item.kind === 'swap' ? (
                    <>
                      <button type="button" className={usdc(item.row.zeroForOne ? item.row.paid : item.row.got) < 20 ? 'row small' : 'row'}
                        aria-pressed={item.key === chosen} onClick={() => setPicked(item.key)}>
                        <span className="when">{dayOf(item.row.timestamp) && <i>{last}</i>}{clockTime(item.row.timestamp)}</span>
                        <span className="run" />
                        <span className="what"><b>{item.head}</b><span className={item.under.gain ? undefined : 'q'}>{item.under.text}</span></span>
                      </button>
                      {thin && item.key === chosen && (
                        <div className="inrow"><Slip row={item.row} alone={item.alone} makers={record.makers} /></div>
                      )}
                    </>
                  ) : item.kind === 'maker' ? (
                    note(item.timestamp, item.head, [item.sub, item.alarm], dayOf(item.timestamp), item.alarm !== '')
                  ) : item.kind === 'gap' ? (
                    note(null, <button type="button" onClick={() => void source.more()}>Read the swaps between</button>, [], null)
                  ) : item.kind === 'more' ? (
                    note(null, <button type="button" onClick={() => setMore(shown + PAGE)}>Further upstream</button>, [], null)
                  ) : (
                    note(item.timestamp, 'The pool opens', ['Times are UTC.'], dayOf(item.timestamp))
                  )}
                </li>
              ))}
            </ol>
            {drawing?.labels.map((l) => (
              <span key={l.key} className={`lab ${l.tone}`} aria-hidden="true" style={{ left: l.left, top: l.top }}>{l.text}</span>
            ))}
          </div>
          {!thin && (
            <aside className="of-log" aria-label="The chosen swap">
              <div className="slipbox">
                {choice?.kind === 'swap' && <Slip row={choice.row} alone={choice.alone} makers={record.makers} />}
              </div>
            </aside>
          )}
        </div>
      </main>
    </Frame>
  )
}
