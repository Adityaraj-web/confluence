// /docs, from docs/design/p3-05-docs.html: one swap drawn as water with its six stops, the three rules, three ways in,
// and what to know first. It asks the network for nothing.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Paths } from '../activity/Frame.tsx'
import { behind, level, limits, type Drawing } from './rules.ts'
import { chart, discs, FOAM, geo, INK, JADE, LAND, SILT, spots, type Geo, type Size } from './chart.ts'
import { COMMAND } from './quote.ts'
import { SHARE, STOPS, WATER, type Link } from './stops.ts'

const REPO = 'https://github.com/Adityaraj-web/confluence'
const file = (path: string) => `${REPO}/blob/main/${path}`

const useMedia = (query: string) => useSyncExternalStore(
  useCallback((changed: () => void) => {
    const list = matchMedia(query)
    list.addEventListener('change', changed)
    return () => list.removeEventListener('change', changed)
  }, [query]),
  () => matchMedia(query).matches,
)

/** An element's size, read again when the window or the page's faces change it. */
function useSize<T extends Element>() {
  const [size, setSize] = useState({ W: 0, H: 0 })
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const element = ref.current!
    const read = () => setSize({ W: element.clientWidth, H: element.clientHeight })
    const watch = new ResizeObserver(read)
    watch.observe(element)
    read()
    return () => watch.disconnect()
  }, [])
  return [ref, size] as const
}

/** "Copy": the whole text to the clipboard, "Copied" for a moment. If the clipboard refuses, `refused` shows it. */
function Copy({ text, label, refused }: { text: string; label: string; refused: () => void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const back = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(back)
  }, [copied])
  return (
    <button type="button" className="copy" aria-label={copied ? undefined : label}
      onClick={() => { Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => setCopied(true), refused) }}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

const select = (element: Element) => getSelection()!.selectAllChildren(element)

function Address({ link }: { link: Link }) {
  const [whole, setWhole] = useState(false)
  const shown = useRef<HTMLAnchorElement>(null)
  useEffect(() => { if (whole) select(shown.current!) }, [whole])
  return (
    <div className={whole ? 'whole' : undefined}>
      <dt>{link.name}</dt>
      <dd><a ref={shown} href={link.href}>{whole ? link.value : link.short}</a></dd>
      <dd><Copy text={link.value} label={`Copy the address of ${link.name}`} refused={() => setWhole(true)} /></dd>
    </div>
  )
}

function Card({ on, live }: { on: number; live: boolean }) {
  const stop = STOPS[on]!
  return (
    <div id="stop" className="stop" aria-live={live ? 'polite' : undefined}>
      <div><h2>{stop.heading}</h2><p>{stop.text}</p></div>
      <dl className="adr">{stop.links.map((link) => <Address key={link.value} link={link} />)}</dl>
    </div>
  )
}

/** A figure written on the water, with its token under it. */
function Figure({ x, y, value, unit, fill }: { x: number; y: number; value: string; unit: string; fill: string }) {
  return (
    <text x={x.toFixed(1)} y={(y - 1).toFixed(1)} textAnchor="middle" fontSize="22" fontWeight="700" fill={fill}>
      {value}<tspan x={x.toFixed(1)} dy="18" fontSize="15" fontWeight="500">{unit}</tspan>
    </text>
  )
}

function River({ g, on }: { g: Geo; on: number }) {
  const { W, H } = g
  const shapes = chart(g)
  const water = (name: 'jade' | 'silt', fill: string) => (
    <>
      <path data-water={name} d={shapes[name].d} fill={fill} />
      <clipPath id={`in-${name}`}><path d={shapes[name].d} /></clipPath>
      <g fill="none" strokeLinecap="round" clipPath={`url(#in-${name})`}><Paths paths={shapes[name].strokes} /></g>
    </>
  )
  const middle = (top: (x: number) => number, bottom: (x: number) => number, x: number) => (top(x) + bottom(x)) / 2
  const [from, to] = [W * 0.392, W * 0.625]
  return (
    <>
      <defs><clipPath id="bed"><rect width={W} height={H} /></clipPath></defs>
      <g clipPath="url(#bed)">
        <g strokeLinejoin="round"><Paths paths={shapes.rings} /></g>
        {water('jade', JADE)}
        {water('silt', SILT)}
        <Paths paths={[shapes.gate]} />
      </g>
      {!g.phone && (
        <>
          <Figure x={from} y={middle(g.jadeTop, g.jadeBottom, from)} value={WATER.makerIn} unit="mUSDC" fill={FOAM} />
          <Figure x={to} y={middle(g.jadeTop, g.jadeBottom, to)} value={WATER.makerOut} unit="mMUMB" fill={FOAM} />
          <Figure x={from} y={middle(g.siltTop, g.siltBottom, from)} value={WATER.poolIn} unit="mUSDC" fill="#24150A" />
          <Figure x={to} y={middle(g.siltTop, g.siltBottom, to)} value={WATER.poolOut} unit="mMUMB" fill="#24150A" />
          {([[0.085, WATER.paid, 'mUSDC'], [0.915, WATER.got, 'mMUMB']] as const).map(([f, value, unit]) => {
            const x = W * f
            const y = g.seam(x) - 8
            return (
              <g key={unit}>
                <rect x={(x - 52).toFixed(1)} y={(y - 29).toFixed(1)} width="104" height="58" rx="3" fill={FOAM} />
                <path d={`M${(x - 52).toFixed(1)} ${(y + 29).toFixed(1)}h104`} stroke={INK} strokeWidth="5" />
                <Figure x={x} y={y - 3} value={value} unit={unit} fill={INK} />
              </g>
            )
          })}
        </>
      )}
      {g.phone && discs(g).map((p, i) => (
        <g key={i} data-disc={i}>
          <circle cx={p.x.toFixed(1)} cy={p.y.toFixed(1)} r="12" fill={i === on ? FOAM : INK} stroke={i === on ? INK : FOAM} strokeWidth="2" />
          <text x={p.x.toFixed(1)} y={(p.y + 5).toFixed(1)} textAnchor="middle" fontSize="13.5" fontWeight="700" fill={i === on ? INK : FOAM}>{i + 1}</text>
        </g>
      ))}
    </>
  )
}

/** The six stops and the chosen one's words: on the map above 1060 px, a list under it up to there. */
function Map() {
  const [on, setOn] = useState(1)
  const narrow = useMedia('(max-width: 1060px)')
  const [box, { W }] = useSize<HTMLDivElement>()
  const list = useRef<HTMLOListElement>(null)
  const [sizes, setSizes] = useState<Size[]>([])
  const g = W > 0 ? geo(W, narrow, SHARE) : null
  // The labels' own sizes, once their faces are in.
  const measure = useCallback(() => {
    const next = [...list.current!.querySelectorAll<HTMLElement>('button[data-i]')].map((b) => ({ w: b.offsetWidth, h: b.offsetHeight }))
    setSizes((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
  }, [])
  useLayoutEffect(measure)
  useEffect(() => {
    document.fonts.ready.then(measure)
    document.fonts.addEventListener('loadingdone', measure)
    return () => document.fonts.removeEventListener('loadingdone', measure)
  }, [measure])
  const at = g && !narrow ? spots(g, sizes) : null
  const place = (i: number): CSSProperties | undefined => at ? { left: at[i]!.x.toFixed(1) + 'px', top: at[i]!.y.toFixed(1) + 'px' } : undefined
  // The stop under the water reaches past the drawing: the map is as tall as its lowest stop, clear of the words below.
  const bottom = at ? Math.ceil(Math.max(...at.map((p, i) => p.y + (sizes[i]?.h ?? 40)))) : undefined
  return (
    <>
      <div className="chart" ref={box} style={{ minHeight: bottom }}>
        <svg id="map" role="img" viewBox={g ? `0 0 ${g.W} ${g.H}` : undefined} style={{ height: narrow ? 210 : 404 }}
          aria-label="The swap of 21 December as a chart: 1,000 mUSDC divides between a maker’s wallet and the pool, and comes out as one payment of 991.55 mMUMB.">
          {g && <River g={g} on={on} />}
          {at?.map((p, i) => (
            <g key={i}>
              <path d={`M${p.x.toFixed(1)} ${(p.below ? p.y : p.y + (sizes[i]?.h ?? 40) - 2).toFixed(1)}V${p.foot.toFixed(1)}`} stroke={INK} strokeWidth="1.5" />
              <circle cx={p.x.toFixed(1)} cy={p.foot.toFixed(1)} r="4.5" fill={INK} stroke={LAND} strokeWidth="2" />
            </g>
          ))}
        </svg>
        <ol className="stops" ref={list}>
          {STOPS.map((stop, i) => (
            <li key={stop.name}>
              <button type="button" data-i={i} aria-pressed={i === on} style={place(i)} onClick={() => setOn(i)}>
                <i>{i + 1}</i>{stop.name}
              </button>
              {narrow && i === on && <Card key={on} on={on} live={false} />}
            </li>
          ))}
        </ol>
      </div>
      {!narrow && <Card on={on} live />}
    </>
  )
}

/** One of the three small drawings, at the width it is given. */
function Sketch({ draw, name }: { draw: (W: number, H: number) => Drawing; name: string }) {
  const [ref, { W, H }] = useSize<SVGSVGElement>()
  const d = W > 0 ? draw(W, H) : null
  return (
    <svg ref={ref} className="sketch" aria-hidden="true" viewBox={d ? `0 0 ${W} ${H}` : undefined}>
      {d && (
        <>
          <Paths paths={d.under} />
          {d.water.map((w, i) => (
            <g key={i}>
              <path d={w.d} fill={w.fill} />
              <clipPath id={`${name}-${i}`}><path d={w.clip} /></clipPath>
              <g fill="none" strokeLinecap="round" clipPath={`url(#${name}-${i})`}><Paths paths={w.strokes} /></g>
            </g>
          ))}
          <Paths paths={d.over} />
          {d.words.map((w) => <text key={w.text} x={w.x} y={w.y} fontSize={w.size} fontWeight="650" fill={w.fill}>{w.text}</text>)}
        </>
      )}
    </svg>
  )
}

const RULES = [
  {
    name: 'level', draw: level, heading: 'One level',
    text: 'The best split leaves the maker and the pool at the same price, until one reaches its limit.',
    link: 'Change the numbers in the lab', href: '/lab',
  },
  {
    name: 'limits', draw: limits, heading: 'The maker sets the limits',
    text: 'A fill too far from the block’s opening price is refused. After a sudden move, the maker waits.',
    link: 'See the maker’s limits now', href: '/maker',
  },
  {
    name: 'behind', draw: behind, heading: 'The pool stands behind',
    text: 'If a maker can’t fill, the pool takes that part too.',
    link: 'Every swap, and who filled it', href: '/activity',
  },
]
const KNOWN = [
  'No outside audit',
  'Test tokens with no value',
  'No owner: nobody can change, pause or repair the contracts',
  'No fee-on-transfer tokens',
  'A rival can push a small maker out for a block',
  'A swap too big for the pool can lose the maker’s part and stop short',
]
const REST = [
  ['Architecture', file('docs/ARCHITECTURE.md')],
  ['Gas, measured', file('docs/GAS.md')],
  ['Every decision, and why', file('docs/DECISIONS.md')],
  ['What ran, with receipts', `${REPO}/tree/main/docs/evidence`],
] as const

function Code() {
  const shown = useRef<HTMLPreElement>(null)
  return (
    <section>
      <h2>Call it from code</h2>
      <pre tabIndex={0} id="code" ref={shown}>{COMMAND}</pre>
      <p className="under more">
        <span>The quote includes the maker. Nothing extra to send.</span>
        <Copy text={COMMAND} label="Copy the command" refused={() => select(shown.current!)} />
      </p>
      <p className="more">
        Set the gas limit yourself: a plain estimate can leave the maker out.{' '}
        <a href={file('docs/GAS.md#5-your-gas-limit-do-not-use-eth_estimategas-alone-integrators-wallets-the-phase-3-ui')}>The gas rule</a>
      </p>
    </section>
  )
}

export default function DocsPage() {
  return (
    <main id="docs">
      <h1>How one swap works</h1>
      <Map />
      <div className="rules">
        {RULES.map((rule) => (
          <section key={rule.name}>
            <Sketch draw={rule.draw} name={rule.name} />
            <h2>{rule.heading}</h2>
            <p>{rule.text}</p>
            <p><a href={rule.href}>{rule.link}</a></p>
          </section>
        ))}
      </div>
      <div className="ways">
        <section>
          <h2>Try a swap</h2>
          <ol>
            <li><b>Rehearse it</b>No wallet. Nothing is sent.</li>
            <li><b>Get test tokens</b>1,000 a day, free. You need a little ETH on Unichain for gas.</li>
            <li><b>Swap, then look inside</b>Every swap opens call by call.</li>
          </ol>
          <p className="more"><a className="go" href="/swap">Open the swap page</a></p>
        </section>
        <Code />
        <section>
          <h2>Be a maker</h2>
          <ol>
            <li><b>Keep your tokens</b>They stay in your wallet until a fill.</li>
            <li><b>Ship a strategy to 1inch Aqua</b>Your fee, your limit, how long you wait.</li>
            <li><b>Register it with the hook</b>Six makers to a pool, three to a swap. There is no page for this yet.</li>
          </ol>
          <p className="more"><a className="go" href={file('contracts/script/DemoV2.s.sol')}>How it is done in the demo</a></p>
        </section>
      </div>
      <div className="end">
        <section>
          <h2>What to know first</h2>
          <ul>{KNOWN.map((line) => <li key={line}>{line}</li>)}</ul>
          <p className="more"><a href={file('docs/THREATS.md')}><b>Every known risk</b></a></p>
        </section>
        <section>
          <h2>The rest is on GitHub</h2>
          <ul>{REST.map(([name, href]) => <li key={name}><a href={href}>{name}</a></li>)}</ul>
        </section>
      </div>
    </main>
  )
}
