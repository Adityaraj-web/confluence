// What the hero shows: the amount typed, the direction, and the numbers on screen (liveStore.ts).
import { useEffect, useState, useSyncExternalStore } from 'react'
import { parseAmount, trimmed } from '../chain/format.ts'
import { createReader } from '../chain/reader.ts'
import { TOKENS } from '../chain/constants.ts'
import { recorded } from '../data/recorded.ts'
import { createLiveStore } from './liveStore.ts'

const START = '1,000'

export function useQuote() {
  const [text, setText] = useState(START)
  const [zeroForOne, setDirection] = useState(true)
  const [store] = useState(() =>
    createLiveStore(createReader(), recorded, { amount: parseAmount(START, TOKENS[0].decimals)!, zeroForOne: true }))
  const shown = useSyncExternalStore(store.subscribe, store.get)
  useEffect(() => store.start(), [store])

  const token = TOKENS[zeroForOne ? 0 : 1]
  const amount = parseAmount(text, token.decimals)

  const enter = (value: string, direction = zeroForOne) => {
    setText(value)
    const wei = parseAmount(value, TOKENS[direction ? 0 : 1].decimals)
    // An empty or unreadable field keeps the last result.
    if (wei !== null) store.ask(wei, direction)
  }

  const flip = () => {
    setDirection(!zeroForOne)
    enter(text, !zeroForOne)
  }

  /** On leaving the field: the amount as the page writes amounts. */
  const tidy = () => {
    if (amount !== null) setText(trimmed(amount, token.decimals, token.decimals))
  }

  return {
    text,
    zeroForOne,
    valid: amount !== null,
    view: shown.view,
    share: shown.share,
    flow: shown.flow,
    sliderEnd: shown.sliderEnd[`${zeroForOne}`],
    enter,
    flip,
    tidy,
    maker: shown.maker,
    source: {
      kind: shown.failed ? (shown.landed ? ('failed' as const) : ('neverLive' as const))
        : shown.live ? ('live' as const) : ('recorded' as const),
      block: shown.block,
      timestamp: recorded.timestamp,
      endpoint: shown.endpoint,
    },
  }
}

export type Quote = ReturnType<typeof useQuote>
