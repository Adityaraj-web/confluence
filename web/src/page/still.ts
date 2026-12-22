// Reduced motion, or "Pause the water": both mean one still frame per change.
import { useState, useSyncExternalStore } from 'react'

const KEY = 'confluence.paused'
const motion = () => matchMedia('(prefers-reduced-motion: reduce)')

const stored = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false // storage blocked: the choice lasts for the visit
  }
}

export function useStill() {
  const [paused, setPaused] = useState(stored)
  const reduced = useSyncExternalStore(
    (changed) => {
      const query = motion()
      query.addEventListener('change', changed)
      return () => query.removeEventListener('change', changed)
    },
    () => motion().matches,
  )
  const toggle = () => {
    setPaused(!paused)
    try {
      localStorage.setItem(KEY, paused ? '0' : '1')
    } catch {
      // as above
    }
  }
  return { still: paused || reduced, paused, toggle }
}
