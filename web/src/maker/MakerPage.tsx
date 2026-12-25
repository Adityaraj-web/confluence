// /maker: the maker's rules, what it can fill now, its fills, its two prices and its books. It draws the store's state,
// which holds the last read of the maker; until one comes, what only the chain can say is not shown.
import { useState, useSyncExternalStore } from 'react'
import Frame, { Paths } from '../activity/Frame.tsx'
import { shortAddress } from '../activity/address.ts'
import type { Source } from '../activity/ActivityPage.tsx'
import { TOKENS } from '../chain/constants.ts'
import type { Recorded } from '../log/row.ts'
import Ruler from '../swap/Ruler.tsx'
import { limits, reach, REACH, type Fill } from './channel.ts'
import { makerView, PLACES, readMaker } from './model.ts'

const PHONE = '(max-width: 700px)'
const usePhone = () => useSyncExternalStore(
  (changed) => {
    const query = matchMedia(PHONE)
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  },
  () => matchMedia(PHONE).matches,
)

const Water = ({ fraction, dry }: { fraction: number; dry: boolean }) => (
  <svg viewBox={`0 0 ${REACH.width} ${REACH.height}`} preserveAspectRatio="none" aria-hidden="true" data-dry={dry || undefined}>
    <Paths paths={reach(fraction, dry)} />
  </svg>
)

function Channel({ fills, band }: { fills: readonly Fill[]; band: number }) {
  const drawn = limits(fills, band, usePhone())
  return (
    <svg className="chan" viewBox={`0 0 ${drawn.width} ${drawn.height}`} role="group" aria-label="Each fill’s price against the limit">
      <Paths paths={drawn.paths} />
      <g fontFamily="Overpass" fontSize={drawn.font} fill="#3C5655">
        {drawn.texts.map((t) => <text key={`${t.x} ${t.y}`} x={t.x} y={t.y} textAnchor={t.anchor}>{t.text}</text>)}
      </g>
      {drawn.crosses.map((c) => (
        <path key={`${c.x}`} role="img" aria-label="A swap the maker missed: outside its limit" data-missed=""
          d={`M${c.x - 7} ${c.y - 7}l14 14m0 -14l-14 14`} stroke="#B93A22" strokeWidth="3.4" fill="none" />
      ))}
      {drawn.dots.map((d) => (
        <a key={`${d.x}`} href={d.href} aria-label={d.label}>
          <circle cx={d.x} cy={d.y} r={d.r} fill="#F8F6EA" stroke="#0B2B2C" strokeWidth="2.4" />
        </a>
      ))}
    </svg>
  )
}

export default function MakerPage({ source, record, search }: { source: Source; record: Recorded; search: string }) {
  const state = useSyncExternalStore(source.subscribe, source.get)
  const [choice, setChoice] = useState(() => readMaker(search))
  const v = makerView(state, record, state.maker, choice)
  const silent = v.silence && <p className="live bad" role="status">{v.silence}</p>
  const none = v.address === null
  const sameWhy = v.take?.out && v.take.sides[0]!.why === v.take.sides[1]!.why ? v.take.sides[0]!.why : null

  return (
    <Frame at="maker">
      <main id="maker">
        <div className="top">
          <div>
            <h1>The maker’s side</h1>
            <p className="who num">
              <span>
                <span className="berths" aria-hidden="true">
                  {Array.from({ length: PLACES }, (_, i) => <i key={i} className={i < v.places ? 'on' : undefined} />)}
                </span>
                {v.places} of {PLACES} places taken
              </span>
              {!none && <><a href={`https://uniscan.xyz/address/${v.address}`}>{shortAddress(v.address!)}</a><span>{v.since}</span></>}
            </p>
            {v.picks.length > 0 && (
              <div className="pick" role="group" aria-label="Makers">
                {v.picks.map((p) => (
                  <button type="button" key={p.maker} aria-pressed={p.chosen} onClick={() => setChoice(p.maker.toLowerCase())}>
                    {shortAddress(p.maker)}
                  </button>
                ))}
              </div>
            )}
            {v.line && <p className="live bad" role="status">{v.line}</p>}
          </div>
          {/* With no maker the block stays, empty, and holds its place. */}
          <dl className="sums num">
            {!none && (
              <>
                <div><dt>fills</dt><dd>{v.count}</dd></div>
                <div>
                  <dt>earned in fees</dt>
                  <dd>{v.fees![0]}<small>{TOKENS[0].symbol}</small> + {v.fees![1]}<small>{TOKENS[1].symbol}</small></dd>
                </div>
              </>
            )}
          </dl>
        </div>
        <div className="two">
          <div className="left">
            {none ? (
              <section>
                <h2>No maker right now</h2>
                <p className="why">The pool fills every swap by itself.</p>
                <div className="take none"><div><Water fraction={0.94} dry /></div></div>
                {silent}
              </section>
            ) : (
              <>
                <section>
                  <h2>{v.take?.out ? 'It can’t fill right now' : 'The most it can take in one swap'}</h2>
                  {v.take && (
                    <>
                      <div className="take num">
                        {v.take.sides.map((side, i) => (
                          <div key={TOKENS[i]!.symbol}>
                            <p className="most">{side.shown}<small>{TOKENS[i]!.symbol}</small></p>
                            <Water fraction={side.fraction} dry={side.why !== ''} />
                            {side.why && !sameWhy && <p className="why">{side.why}</p>}
                          </div>
                        ))}
                      </div>
                      {sameWhy && <p className="why">{sameWhy}</p>}
                      {v.take.pay && <p className="stamp"><a href={`/swap?pay=${v.take.pay}&amount=1000`}><b>Try a swap of 1,000</b></a></p>}
                    </>
                  )}
                  {silent || (!v.take && <p className="stamp">Reading the maker…</p>)}
                </section>
                <section>
                  <h2>Every fill, inside its limit</h2>
                  <Channel fills={v.fills} band={v.band} />
                </section>
                {v.books && (
                  <section>
                    <h2>Its books</h2>
                    <table className="books num">
                      <thead><tr><td /><th scope="col">{TOKENS[0].symbol}</th><th scope="col">{TOKENS[1].symbol}</th></tr></thead>
                      <tbody>
                        {v.books.rows.map(([name, a, b]) => (
                          <tr key={name} className={name === 'So it should hold' ? 'now' : name === 'On chain now' ? 'chain' : undefined}>
                            <th scope="row">{name}</th><td>{a}</td><td>{b}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {v.books.verdict && <p className={v.books.verdict.ok ? 'ok' : 'ok bad'}>{v.books.verdict.text}</p>}
                  </section>
                )}
              </>
            )}
          </div>
          <aside className="of-maker" aria-label="Its rules and prices">
            {!none && (
              <section>
                <h2>Its rules</h2>
                <dl className="slip">
                  {v.rules.map(([k, value]) => (
                    <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd className="num">{value}</dd></div>
                  ))}
                </dl>
                <p className="stamp">
                  Fixed when it registered.{v.registration && <> <a href={`https://uniscan.xyz/tx/${v.registration}`}>See it on Uniscan</a></>}
                </p>
              </section>
            )}
            {v.prices && (
              <section>
                <h2>Two prices</h2>
                <Ruler tick={v.prices.pool} rehearsed={null} own={v.prices.own}
                  label={`The pool’s price is ${price(v.prices.pool)}, the maker’s own is ${price(v.prices.own)}.`} />
                <p className="stamp">
                  <b style={{ color: 'var(--silt-ink)' }}>The pool’s</b> above, <b style={{ color: 'var(--jade)' }}>the maker’s</b> below,
                  in {TOKENS[1].symbol} per {TOKENS[0].symbol}.
                </p>
              </section>
            )}
          </aside>
        </div>
      </main>
    </Frame>
  )
}

const price = (tick: number) => (1.0001 ** tick / 1e12).toFixed(3)
