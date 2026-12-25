// "Follow it": a lead line runs from left to right, 0.13 s a place, and calls and debts appear as it passes. It moves
// one line and sets opacity on the drawing that is already there; nothing is drawn again. With reduced motion there is
// no line: the steps come one by one, 1.2 s each.
//
// What a run changes, React never sets: a style's opacity and a transform. So ending a run leaves the drawing as the
// last render made it, whether it ended by itself, by a choice or by a new size.
import { useEffect, useState, type RefObject } from 'react'
import { stepHolding, type Drawing } from './section.ts'
import type { Step, StepId } from './steps.ts'

const PLACE_MS = 130
const STEP_MS = 1_200
/** Places past the end, so the last debt is seen to close before the run is over. */
const TAIL = 6
const DIM = '0.2'

export function useFollow(svg: RefObject<SVGSVGElement | null>, drawing: Drawing | null, steps: readonly Step[], still: boolean) {
  /** The drawing the run began on: a drawing of another size is not being followed. */
  const [run, setRun] = useState<Drawing | null>(null)
  /** The step the line is in; with reduced motion, the step being shown. */
  const [at, setAt] = useState<StepId | null>(null)
  const on = run !== null && run === drawing

  const stop = () => setRun(null)
  const start = () => {
    setAt(still ? steps[0]?.id ?? null : null)
    setRun(drawing)
  }

  useEffect(() => {
    if (!on) return
    if (still) {
      const left = steps.slice(1)
      const timer = setInterval(() => {
        const step = left.shift()
        if (step) setAt(step.id)
        else setRun(null)
      }, STEP_MS)
      return () => clearInterval(timer)
    }
    const bed = svg.current
    if (!bed) return
    const places = Math.round(drawing.W / drawing.U)
    const marked = [...bed.querySelectorAll<SVGGElement>('[data-at]')]
    const line = bed.querySelector<SVGGElement>('[data-lead]')!
    const clip = bed.querySelector<SVGRectElement>('[data-clip]')!
    const zero = bed.querySelector<SVGCircleElement>('[data-zero]')
    const move = (t: number) => {
      const here = Math.max(0, Math.min(places, t))
      for (const g of marked) g.style.opacity = Number(g.dataset.at) < here ? '' : DIM
      line.setAttribute('transform', `translate(${here * drawing.U} 0)`)
      line.style.opacity = here < places ? '1' : '0'
      clip.setAttribute('transform', `scale(${here / places} 1)`)
      if (zero) zero.style.opacity = here < places ? '0' : ''
      if (steps.length) setAt(stepHolding(steps, Math.floor(here)))
    }
    const t0 = performance.now()
    const pending = { frame: 0 }
    const tick = (now: number) => {
      const t = (now - t0) / PLACE_MS
      if (t >= places + TAIL) return setRun(null)
      move(t)
      pending.frame = requestAnimationFrame(tick)
    }
    pending.frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(pending.frame)
      for (const g of marked) g.style.opacity = ''
      line.style.opacity = ''
      line.removeAttribute('transform')
      clip.removeAttribute('transform')
      if (zero) zero.style.opacity = ''
    }
  }, [on, still, drawing, steps, svg])

  return { on, at: on ? at : null, start, stop }
}
