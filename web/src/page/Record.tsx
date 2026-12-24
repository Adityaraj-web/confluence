import { day } from '../chain/day.ts'
import { TOKENS } from '../chain/constants.ts'
import { cut, trimmed } from '../chain/format.ts'
import { exactIn, exactOut } from '../data/demo.ts'

const [MUSDC, MMUMB] = TOKENS
const scan = (tx: string) => `https://uniscan.xyz/tx/${tx}`

/** Every digit of the three figures, padded so that their points line up. */
const figures = [exactIn.poolOnlyOut, exactIn.amountOut, exactIn.amountOut - exactIn.poolOnlyOut]
  .map((v) => cut(v, MMUMB.decimals, MMUMB.decimals))
const whole = Math.max(...figures.map((f) => f.indexOf('.')))
const [alone, got, more] = figures.map((f) => (
  <>
    {f.indexOf('.') < whole && <span className="pad">{'0'.repeat(whole - f.indexOf('.'))}</span>}
    {f}
  </>
))

export default function Record() {
  return (
    <section id="record" data-river="left">
      <div className="right">
        <h2>It has already run on mainnet</h2>
        <p className="big">
          {trimmed(exactIn.amountIn, MUSDC.decimals, 2)} {MUSDC.symbol} in, on Unichain, {day(exactIn.timestamp)}.
        </p>
        <dl className="digits num">
          <div><dt>The pool alone, from the same state</dt><dd>{alone}</dd></div>
          <div className="hit"><dt>What the swap delivered, in {MMUMB.symbol}</dt><dd>{got}</dd></div>
          <div className="diff"><dt>More for the trader</dt><dd>{more}</dd></div>
        </dl>
        <p className="links">
          <a href={scan(exactIn.tx)}>See it on Uniscan</a>
          <a href={scan(exactOut.tx)}>See the exact-output swap</a>
          <a href="/activity">Every swap since</a>
        </p>
      </div>
    </section>
  )
}
