// The maker's limits as a survey staff: the price the block opened at, the band either side of it as BandGuardV2
// computes it, and a marker at the quote's fill price net of the maker's fee. The marker can be dragged to try a
// price; that moves the river and nothing else.
import { useEffect, useRef, useState } from 'react'
import { TOKENS } from '../chain/constants.ts'
import { cut } from '../chain/format.ts'
import { awayBps, bandAt, execPrice, netOfFee, priceAt, shownPrice, trialInside } from '../chain/guard.ts'
import { at, type Geometry } from '../river/geometry.ts'
import type { Quote } from './quoteState.ts'
import type { Trial } from './trial.ts'

const INK = '#0B2B2C'
const FOAM = '#F8F6EA'
const JADE = '#0B645B'
const ROUTE = '#B93A22'

/** The staff's drawing: the band is 104 units either side of the middle, the scale 1.8 bands. */
const MIDDLE = 220
const BAND_HEIGHT = 104

const MAKER_OUT = 'The maker is out. The pool fills the swap.'

interface Props {
  quote: Quote
  geo: Geometry | null
  trial: Trial
  onTrial: (bps: Trial) => void
}

export default function Guard({ quote, geo, trial, onTrial }: Props) {
  const section = useRef<HTMLElement>(null)
  const [staff, setStaff] = useState<{ left: number; top: number }>()
  const { snapTick, strategy: { bandBps, feeE9 }, leg } = quote.maker

  // The staff stands on the maker's side of the river. On a phone the stylesheet puts it in the text's column.
  useEffect(() => {
    if (!geo || geo.small) return
    const box = section.current!.getBoundingClientRect()
    const channel = at(geo, box.top + scrollY + box.height * 0.52)
    // Kept inside the window where the channel runs close to its edge (the staff is 250 wide, centred on `left`).
    setStaff({ left: Math.max(133, channel.x - 35), top: box.height * 0.52 })
  }, [geo])

  // Leaving the section ends the trial.
  const end = useRef(onTrial)
  useEffect(() => {
    end.current = onTrial
  })
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry!.isIntersecting) end.current(null)
    })
    observer.observe(section.current!)
    return () => observer.disconnect()
  }, [])

  const band = bandAt(snapTick, bandBps)
  const fill = leg && execPrice(band, quote.view.zeroForOne, netOfFee(leg.amountIn, feeE9), leg.amountOut)
  const filled = fill === null ? null : awayBps(band, fill)
  const bps = trial ?? filled
  const refused = trial !== null && !trialInside(trial, bandBps)
  // Cut, not rounded.
  const percent = bps === null ? '' : (Math.floor(Math.abs(bps)) / 100).toFixed(2)
  const price = (units: bigint) => cut(units, 4, 4)
  /** The marker's price: the one tried, or the quote's own fill. */
  const marked = trial !== null ? priceAt(band, trial) : fill !== null && shownPrice(band, fill)

  // Out for drift, funds or a fill that would fail: no price inside the limit changes that.
  const { view } = quote
  const out = view.kind === 'pastWalk' || (view.kind === 'makerOut' && view.reason !== 'band')
  const said = refused
    ? `${percent}% away: refused. The pool fills it alone.`
    : out ? MAKER_OUT : `${percent}% away: the maker fills it.`

  let verdict = ''
  if (trial !== null) verdict = said
  else if (filled !== null) verdict = `Your quote is ${said}`
  else if (view.kind === 'makerOut' || view.kind === 'pastWalk') verdict = MAKER_OUT

  const scale = (bandBps * 18) / 10
  const y = (away: number) => MIDDLE - (away / bandBps) * BAND_HEIGHT
  const markerAt = bps === null ? null : y(Math.max(-scale, Math.min(scale, bps)))

  return (
    <section id="guard" data-river="left" data-wide="" ref={section}>
      <div className="right">
        <h2>The maker sets the limits</h2>
        <p className="big">No fill more than {bandBps / 100}% from the price the block opened at.</p>
        <p className="verdict" id="verdict" aria-live="polite">{verdict}</p>
        <p className="src">Drag the marker to try a price. In {TOKENS[1].symbol} per {TOKENS[0].symbol}.</p>
      </div>
      <div className="staff" style={staff}>
        <input type="range" id="try" min={-scale / 100} max={scale / 100} step={0.1}
          value={bps === null ? 0 : bps / 100}
          aria-label="Fill price, percent away from the block’s opening price"
          aria-valuetext={marked === false ? verdict : `${price(marked)} ${TOKENS[1].symbol} per ${TOKENS[0].symbol}, ${said}`}
          onChange={(e) => onTrial(Math.round(Number(e.target.value) * 100))} />
        <div id="staff">
          <svg viewBox="0 0 250 440" width="250" height="440" aria-hidden="true">
            <rect x="84" y="20" width="142" height="400" rx="3" fill={FOAM} />
            <rect x="84" y="20" width="10" height={y(bandBps) - 20} fill={ROUTE} />
            <rect x="84" y={y(-bandBps)} width="10" height={420 - y(-bandBps)} fill={ROUTE} />
            <rect x="84" y={y(bandBps)} width="10" height={2 * BAND_HEIGHT} fill={JADE} />
            {Array.from({ length: 37 }, (_, i) => i - 18).map((i) => {
              const long = i % 5 === 0
              return (
                <rect key={i} x="96" y={y((i * bandBps) / 10) - (long ? 1.75 : 1)} width={long ? 30 : 16}
                  height={long ? 3.5 : 2} fill={INK} />
              )
            })}
            {[bandBps, 0, -bandBps].map((away) => (
              <text key={away} x="148" y={y(away) + 6} fontSize="17" fontWeight="650" fill={INK}>{price(priceAt(band, away))}</text>
            ))}
            {markerAt !== null && (
              <g transform={`translate(0 ${markerAt.toFixed(1)})`}>
                <path d="M84 0L64 -17H0V17H64Z" fill={refused ? ROUTE : INK} />
                <text x="10" y="6" fontSize="17" fontWeight="650" fill={FOAM}>drag</text>
              </g>
            )}
          </svg>
        </div>
      </div>
    </section>
  )
}
