// The pool's price between the two ends of its one position. /swap, /activity and /maker draw it, so it takes the
// position from constants and not from the record of quotes (D-110).
import { CENTRE_SQRT_PRICE, POSITION, TOKENS } from '../chain/constants.ts'

const { lower: LOW, upper: HIGH } = POSITION
const CENTRE = Math.round((2 * Math.log(CENTRE_SQRT_PRICE / 2 ** 96)) / Math.log(1.0001))
/** Display only: mMUMB per mUSDC at a tick (18 and 6 decimals). */
const price = (tick: number) => (1.0001 ** tick / 1e12).toFixed(3)
const x = (tick: number) => 16 + ((Math.min(HIGH, Math.max(LOW, tick)) - LOW) / (HIGH - LOW)) * 428
const ticks = Array.from({ length: (HIGH - LOW) / 60 + 1 }, (_, i) => LOW + i * 60)

const Pin = ({ tick, faint }: { tick: number; faint?: boolean }) => (
  <path data-pin={faint ? 'rehearsed' : 'now'} d={`M${x(tick)} 34l-8-13v-17h16v17z`} fill="#7A4E1F" opacity={faint ? 0.38 : 1} />
)

export default function Ruler({ tick, rehearsed, own = null, label }: {
  tick: number | null
  /** The faint pin: where the price was, or where a rehearsal would leave it. */
  rehearsed: number | null
  /** A second price, pinned below the ruler. */
  own?: number | null
  label?: string
}) {
  const said = label ?? `The pool’s price${tick === null ? '' : ` is ${price(tick)} ${TOKENS[1].symbol} per ${TOKENS[0].symbol}`}. ` +
    `It runs dry at ${price(LOW)} and at ${price(HIGH)}.` +
    (rehearsed === null ? '' : ` The rehearsal would leave it at ${price(rehearsed)}.`)
  const below = own === null ? 0 : 32
  return (
    <svg className="ruler" viewBox={`0 0 460 ${104 + below}`} role="img" aria-label={said}>
      <rect x="6" y="30" width="448" height="26" rx="2" fill="#F8F6EA" />
      <rect x="6" y="52" width="448" height="4" fill="#C18E53" />
      <rect x={x(CENTRE) - 1.5} y="30" width="3" height="26" fill="#0B2B2C" />
      {ticks.map((t) => {
        const tall = (t - LOW) % 300 === 0
        return <rect key={t} x={x(t) - 1} y={tall ? 34 : 42} width="2" height={tall ? 18 : 10} fill="#0B2B2C" />
      })}
      {rehearsed !== null && <Pin tick={rehearsed} faint />}
      {tick !== null && <Pin tick={tick} />}
      {own !== null && <path data-pin="own" d={`M${x(own)} 57l-8 13v17h16v-17z`} fill="#0B645B" />}
      <g fontSize="15" fill="#3C5655" fontFamily="Overpass">
        <text x="6" y={76 + below}>{price(LOW)}</text>
        <text x="6" y={95 + below}>no {TOKENS[1].symbol} left</text>
        <text x={x(CENTRE)} y={76 + below} textAnchor="middle">{price(CENTRE)}</text>
        <text x="454" y={76 + below} textAnchor="end">{price(HIGH)}</text>
        <text x="454" y={95 + below} textAnchor="end">no {TOKENS[0].symbol} left</text>
      </g>
    </svg>
  )
}
