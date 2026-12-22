import { useState } from 'react'

/** A trial price, in bps from the block's opening price; null while the marker shows the quote's own. */
export type Trial = number | null

/** The trial ends when the amount or the direction changes. */
export function useTrial(key: string) {
  const [state, setState] = useState<{ key: string; bps: Trial }>({ key, bps: null })
  if (state.key !== key) setState({ key, bps: null })
  return [state.key === key ? state.bps : null, (bps: Trial) => setState({ key, bps })] as const
}
