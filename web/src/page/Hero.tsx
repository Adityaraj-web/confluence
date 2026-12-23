import { day } from '../chain/day.ts'
import { cut, parseAmount, trimmed } from '../chain/format.ts'
import { LADDER_STEP, TOKENS } from '../chain/constants.ts'
import { gainLine } from '../chain/status.ts'
import { DRY } from '../river/geometry.ts'
import type { Quote } from './quoteState.ts'

const sentence = (parts: ReturnType<typeof gainLine>) =>
  parts.map((p, i) => (typeof p === 'string' ? p : <b key={i}>{p.b}</b>))

/** Where the numbers on screen come from. */
function sourceLine({ kind, block, timestamp }: Quote['source']): string {
  const at = block.toLocaleString('en-US')
  if (kind === 'failed') return `Unichain didn’t answer. Showing block ${at}.`
  if (kind === 'live') return `Read from the contract on Unichain at block ${at}.`
  const recorded = `Recorded at block ${at} on ${day(timestamp)}.`
  return kind === 'neverLive' ? `Unichain didn’t answer. ${recorded}` : recorded
}

export default function Hero({ quote }: { quote: Quote }) {
  const { view, share } = quote
  const pay = TOKENS[quote.zeroForOne ? 0 : 1]
  const inToken = TOKENS[view.zeroForOne ? 0 : 1]
  const outToken = TOKENS[view.zeroForOne ? 1 : 0]
  const line = gainLine(view, inToken, outToken.decimals)
  const split = view.kind === 'normal' || view.kind === 'poolDry' ? view : null
  const dry = share < DRY

  const unit = 10n ** BigInt(pay.decimals)
  // The amount on screen, which is the last readable one.
  const swapHref = `/swap?pay=${inToken.symbol}&amount=${trimmed(view.amount, inToken.decimals, inToken.decimals).replaceAll(',', '')}`
  // The slider shows the typed amount, held within its ends. In token units: the amount may have a fraction.
  const typed = parseAmount(quote.text, pay.decimals) ?? 0n
  const max = Number(quote.sliderEnd / unit)
  const floor = BigInt(LADDER_STEP) * unit
  const held = typed < floor ? floor : typed > quote.sliderEnd ? quote.sliderEnd : typed
  const value = Number(held) / Number(unit)

  return (
    <section className="hero" data-river="">
      <div className="col">
        <h1>One swap, fed by two waters</h1>
        <p className="lede">
          Confluence is a Uniswap v4 pool that also draws on market makers’ own wallets, through 1inch Aqua.
        </p>
        <form className="quote" onSubmit={(e) => e.preventDefault()}>
          <div className="pay">
            <label htmlFor="amt">If you swap</label>
            <span className="field">
              <input id="amt" inputMode="decimal" autoComplete="off" value={quote.text}
                aria-describedby={quote.valid ? undefined : 'amt-hint'} aria-invalid={!quote.valid}
                onChange={(e) => quote.enter(e.target.value)} onBlur={quote.tidy} />
              <span className="unit">{pay.symbol}</span>
            </span>
            <button type="button" onClick={quote.flip}>Reverse direction</button>
          </div>
          {!quote.valid && <p className="hint" id="amt-hint">Enter an amount</p>}
          <input type="range" id="rng" aria-label="Amount to swap" min={LADDER_STEP} max={max} step={LADDER_STEP}
            value={value} aria-valuetext={`${trimmed(held, pay.decimals, pay.decimals)} ${pay.symbol}`}
            style={{
              '--v': `${((value - LADDER_STEP) / Math.max(LADDER_STEP, max - LADDER_STEP)) * 100}%`,
              '--s': `${(share * 100).toFixed(1)}%`,
            } as React.CSSProperties}
            onChange={(e) => quote.enter(trimmed(BigInt(e.target.value) * unit, pay.decimals, 0))} />
          {view.kind === 'tooBig' ? (
            <p className="get toobig">{sentence(line)}</p>
          ) : (
            <>
              <div className="get">
                <output htmlFor="amt rng">{cut(view.totalOut, outToken.decimals, 4)}</output>
                <span className="unit">{outToken.symbol}</span>
              </div>
              <p className="gain">{sentence(line)}</p>
              <p className="go-swap"><a href={swapHref}>Swap this amount</a></p>
            </>
          )}
          <p className="src">{sourceLine(quote.source)} Test tokens, no value.</p>
        </form>
      </div>
      <div className="run" />
      <div className={dry ? 'tag dry' : 'tag j'} id="tj">
        {dry ? (
          <i>the maker’s stream<br />is dry</i>
        ) : (
          <>
            {split && <b className="num">{cut(split.makerOut, outToken.decimals, 2)}</b>}
            <i>from a maker’s<br />wallet</i>
          </>
        )}
      </div>
      <div className="tag s" id="ts">
        {split && <b className="num">{cut(split.poolOut, outToken.decimals, 2)}</b>}
        {view.kind === 'makerOut' && <b className="num">{cut(view.totalOut, outToken.decimals, 2)}</b>}
        <i>from the pool</i>
      </div>
    </section>
  )
}
