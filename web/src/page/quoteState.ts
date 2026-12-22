// What the hero shows: the amount typed, the direction, and the quote on screen. On recorded data for now; the live
// reads replace `shown` with the same shapes.
import { useState } from 'react'
import { parseAmount, trimmed } from '../chain/format.ts'
import { TOKENS } from '../chain/constants.ts'
import { makerShare, sliderEnd, toView, type QuoteView } from '../chain/quote.ts'
import { recorded } from '../data/recorded.ts'
import { flowFactor } from '../river/geometry.ts'

const START = '1,000'

/** The recorded quote for an amount, if the record has one: the two 1,000 quotes and the ladder's steps. */
function recordedView(amount: bigint, zeroForOne: boolean): QuoteView | null {
  const way = `${zeroForOne}` as const
  const tryAtMost = sliderEnd(recorded.ladders[way])
  const exact = recorded.quotes[way]
  if (exact.amount === amount) return toView({ amount, zeroForOne, lens: exact.lens, quoter: exact.quoter, tryAtMost })
  const rung = recorded.ladders[way].find((r) => r.amount === amount)
  return rung ? toView({ amount, zeroForOne, lens: rung.lens, tryAtMost }) : null
}

export function useQuote() {
  const [text, setText] = useState(START)
  const [zeroForOne, setDirection] = useState(true)
  const [view, setView] = useState<QuoteView>(() => recordedView(1_000_000_000n, true)!)
  // The river keeps its last shape when a quote has no split to show.
  const [share, setShare] = useState(() => makerShare(view)!)

  const token = TOKENS[zeroForOne ? 0 : 1]
  const amount = parseAmount(text, token.decimals)

  const show = (next: QuoteView | null) => {
    if (!next) return
    setView(next)
    setShare((last) => makerShare(next) ?? last)
  }

  const enter = (value: string, direction = zeroForOne) => {
    setText(value)
    const wei = parseAmount(value, TOKENS[direction ? 0 : 1].decimals)
    if (wei !== null) show(recordedView(wei, direction))
  }

  const flip = () => {
    setDirection(!zeroForOne)
    enter(text, !zeroForOne)
  }

  /** On leaving the field: the amount as the page writes amounts. */
  const tidy = () => {
    if (amount !== null) setText(trimmed(amount, token.decimals, token.decimals))
  }

  const quoted = Number(view.amount / 10n ** BigInt(TOKENS[view.zeroForOne ? 0 : 1].decimals - 2)) / 100

  return {
    text,
    zeroForOne,
    valid: amount !== null,
    view,
    share,
    flow: flowFactor(quoted),
    sliderEnd: sliderEnd(recorded.ladders[`${zeroForOne}`]),
    enter,
    flip,
    tidy,
    source: { block: recorded.block, timestamp: recorded.timestamp },
  }
}

export type Quote = ReturnType<typeof useQuote>
