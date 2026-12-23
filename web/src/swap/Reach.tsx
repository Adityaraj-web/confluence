// The short river between the two amounts: the site's shader, on a reach that goes round an island. The layout is
// reachLayout.ts. While a rehearsal or a swap is under way the water runs faster; that is the only progress animation.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { gpuName, setup } from '../river/gl.ts'
import { Pace, easeFactor, lockedRatio } from '../river/pace.ts'
import type { RiverStats } from '../river/River.tsx'
import { bedPoints, flatPaths, reachLayout, UNITS, type Reach as Shape } from './reachLayout.ts'

/** As the reference's clock, so a still frame is the reference's frame. */
const CLOCK = 14
const BUSY_SPEED = 7

interface Props {
  /** The maker's share of what goes in, 0 to 1. */
  share: number
  flow: number
  makerOut: boolean
  /** The two labels' amounts; null hides them. */
  maker: string | null
  pool: string | null
  busy: boolean
  still: boolean
  /** The wallet is open: the direction can't be turned. */
  locked?: boolean
  onFlip: () => void
  onStats?: (stats: RiverStats) => void
}

export default function Reach({ share, flow, makerOut, maker, pool, busy, still, locked, onFlip, onStats }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const flip = useRef<HTMLButtonElement>(null)
  const tagJ = useRef<HTMLDivElement>(null)
  const tagS = useRef<HTMLDivElement>(null)
  const [shape, setShape] = useState<Shape | null>(null)
  const [flat, setFlat] = useState(false)
  const target = useRef({ share, flow, still, busy, shape, onStats })
  const redraw = useRef(() => {})

  const measure = useCallback(() => {
    const el = box.current
    if (!el || !el.clientWidth) return
    setShape(reachLayout({
      w: el.clientWidth, h: el.clientHeight, share, flow, flip: flip.current!.offsetWidth,
      tags: [tagJ.current!.offsetWidth, tagS.current!.offsetWidth],
    }))
  }, [share, flow])

  // The labels' widths are only known once their text is in the document.
  useLayoutEffect(measure, [measure, maker, pool, makerOut])
  useEffect(() => {
    void document.fonts.ready.then(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [measure])

  useEffect(() => {
    target.current = { share, flow, still, busy, shape, onStats }
    redraw.current()
  }, [share, flow, still, busy, shape, onStats])

  useEffect(() => {
    const cv = canvas.current!
    const gl = cv.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' })
    const program = { uniforms: gl && setup(gl), request: 0 }
    if (!gl || !program.uniforms) {
      setFlat(true)
      target.current.onStats?.({ medianMs: 0, drawnPerSecond: 0, ratio: 0, settled: true, locked: false, gpu: 'none', webgl: false })
      return
    }
    const gpu = gpuName(gl)
    const pace = new Pace(devicePixelRatio || 1, lockedRatio(location.search))
    const view = { share: target.current.share, flow: target.current.flow }
    const loop = { clock: CLOCK, speed: 1, dirty: true, last: 0, lost: false }
    const report = () => target.current.onStats?.({
      medianMs: pace.medianMs, drawnPerSecond: pace.drawnPerSecond, ratio: pace.ratio, settled: pace.settled, locked: pace.locked, gpu, webgl: true,
    })

    const draw = (g: Shape) => {
      const w = g.W * g.K
      const h = UNITS * g.K
      const cw = Math.round(w * pace.ratio)
      const ch = Math.round(h * pace.ratio)
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw
        cv.height = ch
      }
      gl.viewport(0, 0, cw, ch)
      const dry = view.share < 0.004 && g.dry
      const half = dry ? g.hd : g.hw * view.flow
      const points = new Float32Array(48)
      points.set([-400, g.x, half, UNITS + 400, g.x, half])
      const u = program.uniforms!
      gl.uniform2f(u.uRes, g.W, UNITS)
      gl.uniform1f(u.uDpr, cw / g.W)
      gl.uniform1f(u.uTop, 0)
      gl.uniform1f(u.uTime, loop.clock)
      gl.uniform1f(u.uShare, view.share < 0.003 ? 0 : view.share)
      gl.uniform1f(u.uY0, -3000)
      gl.uniform1f(u.uSea, 1e6)
      gl.uniform3fv(u.uP, points)
      gl.uniform1i(u.uN, 2)
      gl.uniform4f(u.uTrib, 1, 1, 1, 1)
      gl.uniform3f(u.uPtr, 0, 0, 0)
      gl.uniform3fv(u.uCalm, [g.jx, UNITS * 0.5, 130, g.sx, UNITS * 0.5, 130])
      gl.uniform3f(u.uIsle, g.a, g.b, dry ? g.gd : g.g)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      cv.dataset.drawn = String(Number(cv.dataset.drawn ?? 0) + 1)
    }

    const frame = (now: number) => {
      program.request = requestAnimationFrame(frame)
      const g = target.current.shape
      if (!g || loop.lost || document.hidden) return
      if (target.current.still || pace.stopped) {
        loop.last = 0
        pace.rest()
        if (!loop.dirty) return
        view.share = target.current.share
        view.flow = target.current.flow
      } else {
        const tick = pace.tick(now)
        if (tick.judged) report()
        if (!tick.draw) return
        const dt = loop.last ? Math.min(0.05, (now - loop.last) / 1000) : 0
        loop.last = now
        loop.speed += ((target.current.busy ? BUSY_SPEED : 1) - loop.speed) * (1 - Math.exp(-dt * 3))
        loop.clock += dt * loop.speed
        const k = easeFactor(dt)
        view.share += (target.current.share - view.share) * k
        view.flow += (target.current.flow - view.flow) * k
      }
      loop.dirty = false
      draw(g)
    }

    const invalidate = () => { loop.dirty = true }
    const onVisibility = () => { loop.last = 0; pace.rest(); invalidate() }
    const onLost = (e: Event) => { e.preventDefault(); loop.lost = true; setFlat(true) }
    const onRestored = () => { program.uniforms = setup(gl); loop.lost = !program.uniforms; setFlat(loop.lost); invalidate() }
    redraw.current = invalidate
    document.addEventListener('visibilitychange', onVisibility)
    cv.addEventListener('webglcontextlost', onLost)
    cv.addEventListener('webglcontextrestored', onRestored)
    report()
    program.request = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(program.request)
      redraw.current = () => {}
      document.removeEventListener('visibilitychange', onVisibility)
      cv.removeEventListener('webglcontextlost', onLost)
      cv.removeEventListener('webglcontextrestored', onRestored)
    }
  }, [])

  const paths = flat && shape ? flatPaths(shape, share, flow) : null
  const tag = (i: 0 | 1, side: 'j' | 's') => {
    const at = shape?.tags[i]
    return {
      className: `tag ${at?.onWater ? side : 'dry'}`,
      style: at ? { left: at.x, top: at.y } : { visibility: 'hidden' as const },
    }
  }

  return (
    <div className="reach" id="reach" ref={box}>
      {paths && (
        <svg className="flat" viewBox={`0 0 ${shape!.W} ${UNITS}`} preserveAspectRatio="none" aria-hidden="true">
          {paths.maker && <path data-water="jade" d={paths.maker} fill="#0B645B" />}
          <path data-water="silt" d={paths.pool} fill="#C18E53" />
        </svg>
      )}
      <canvas id="water" ref={canvas} aria-hidden="true" style={flat ? { display: 'none' } : undefined} />
      <svg id="bed" aria-hidden="true" viewBox={shape ? `0 0 ${shape.W} ${UNITS}` : undefined} preserveAspectRatio="none">
        <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="10" height="10" fill="#D9DAC7" />
          <rect width="3" height="10" fill="#A58A63" />
        </pattern>
        {shape?.dry && <path data-bed="" fill="url(#hatch)" d={bedPoints(shape)} />}
      </svg>
      <div id="tj" ref={tagJ} {...tag(0, 'j')}>
        {makerOut ? <i>the maker<br />is out</i> : maker !== null && <><b>{maker}</b><i>to a maker</i></>}
      </div>
      <div id="ts" ref={tagS} {...tag(1, 's')}>
        {pool !== null && <><b>{pool}</b><i>to the pool</i></>}
      </div>
      <button type="button" id="flip" ref={flip} aria-label="Reverse direction" onClick={onFlip} disabled={locked}
        style={shape ? { left: shape.flip.x, top: shape.flip.y } : { left: '50%', top: '50%' }}>
        Reverse
      </button>
    </div>
  )
}
