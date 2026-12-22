// The two waters: one canvas in the document, a viewport tall plus 160 px above and below, moved with the frame it is
// drawn in (a fixed canvas would trail the text while scrolling). geometry.ts decides where everything is.
import { useEffect, useRef, useState } from 'react'
import FlatRiver from './FlatRiver.tsx'
import { controlPoints, labels, layout, MAX_POINTS, type Geometry } from './geometry.ts'
import { measure } from './measure.ts'
import { capFrame, easeFactor, lockedRatio, Pace } from './pace.ts'
import { WATER_FRAG } from './water.frag.ts'

const PAD = 160
/** The shader's clock starts here, as the reference's does, so a still frame is the reference's frame. */
const CLOCK = 14

export interface RiverStats { medianMs: number; drawnPerSecond: number; ratio: number; settled: boolean; locked: boolean; gpu: string; webgl: boolean }

interface Props {
  /** The maker's share of the output, 0 to 1. */
  share: number
  /** Total width, from the amount. */
  flow: number
  /** Reduced motion or "Pause the water": one still frame per change. */
  still: boolean
  onStats?: (stats: RiverStats) => void
  /** Each new layout, for what else stands on the river: the scene's plates and the gauge. */
  onLayout: (geo: Geometry) => void
}

const UNIFORMS = ['uRes', 'uDpr', 'uTop', 'uTime', 'uShare', 'uY0', 'uSea', 'uP', 'uN', 'uTrib', 'uPtr', 'uCalm', 'uIsle'] as const

function setup(gl: WebGLRenderingContext) {
  gl.getExtension('OES_standard_derivatives')
  const program = gl.createProgram()!
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, source)
    gl.compileShader(s)
    gl.attachShader(program, s)
  }
  shader(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}')
  shader(gl.FRAGMENT_SHADER, `#extension GL_OES_standard_derivatives : enable\n${WATER_FRAG}`)
  gl.bindAttribLocation(program, 0, 'a')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  return Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(program, n)])) as
    Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
}

const gpuName = (gl: WebGLRenderingContext): string => {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
}

export default function River({ share, flow, still, onStats, onLayout }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [geo, setGeo] = useState<Geometry | null>(null)
  const [flat, setFlat] = useState(false)
  // What the loop reads: the latest props, without restarting it.
  const target = useRef({ share, flow, still, onStats })
  const redraw = useRef(() => {})

  useEffect(() => {
    target.current = { share, flow, still, onStats }
    redraw.current()
  }, [share, flow, still, onStats])

  // Layout: whenever the page's size or its fonts change.
  useEffect(() => {
    const relayout = () => setGeo(layout(measure()))
    relayout()
    void document.fonts.ready.then(relayout)
    const observer = new ResizeObserver(relayout)
    observer.observe(document.querySelector('main')!)
    addEventListener('resize', relayout)
    return () => {
      observer.disconnect()
      removeEventListener('resize', relayout)
    }
  }, [])

  // The labels follow the river.
  useEffect(() => {
    if (!geo) return
    const hero = document.querySelector('.hero')!
    const top = hero.getBoundingClientRect().top + scrollY
    const place = labels(geo, share, flow)
    for (const [id, p] of [['#tj', place.maker], ['#ts', place.pool]] as const) {
      const tag = document.querySelector<HTMLElement>(id)!
      tag.style.left = `${p.x}px`
      tag.style.top = `${p.y - top}px`
    }
    redraw.current()
  }, [geo, share, flow])

  const geometry = useRef(geo)
  useEffect(() => {
    geometry.current = geo
    redraw.current()
    if (geo) onLayout(geo)
  }, [geo, onLayout])

  useEffect(() => {
    const cv = canvas.current!
    const gl = cv.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' })
    // Rebuilt after a lost context.
    const program = { uniforms: gl && setup(gl), request: 0 }
    if (!gl || !program.uniforms) {
      setFlat(true)
      target.current.onStats?.({ medianMs: 0, drawnPerSecond: 0, ratio: 0, settled: true, locked: false, gpu: 'none', webgl: false })
      return
    }
    const gpu = gpuName(gl)
    const pace = new Pace(devicePixelRatio || 1, lockedRatio(location.search))
    const view = { share: target.current.share, flow: target.current.flow }
    const pointer: [number, number, number] = [0, 0, 0]
    const aim: [number, number, number] = [0, 0, 0]
    const loop = { clock: CLOCK, dirty: true, due: 0, last: 0, lost: false }

    const report = () => target.current.onStats?.({
      medianMs: pace.medianMs, drawnPerSecond: pace.drawnPerSecond, ratio: pace.ratio, settled: pace.settled, locked: pace.locked, gpu, webgl: true,
    })

    const draw = (g: Geometry) => {
      const vh = innerHeight
      const height = Math.min(vh + 2 * PAD, g.height)
      const top = Math.round(Math.max(0, Math.min(g.height - height, scrollY - PAD)))
      const cw = Math.round(g.width * pace.ratio)
      const ch = Math.round(height * pace.ratio)
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw
        cv.height = ch
      }
      cv.style.height = `${height}px`
      cv.style.transform = `translateY(${top}px)`
      gl.viewport(0, 0, cw, ch)
      const points = controlPoints(g, view.flow)
      const u = program.uniforms!
      const uP = new Float32Array(MAX_POINTS * 3)
      uP.set(points.flat())
      const c = labels(g, target.current.share, target.current.flow).calm
      gl.uniform2f(u.uRes, g.width, height)
      gl.uniform1f(u.uDpr, pace.ratio)
      gl.uniform1f(u.uTop, top)
      gl.uniform1f(u.uTime, loop.clock)
      gl.uniform1f(u.uShare, view.share < 0.003 ? 0 : view.share)
      gl.uniform1f(u.uY0, g.y0)
      gl.uniform1f(u.uSea, g.sea)
      gl.uniform3fv(u.uP, uP)
      gl.uniform1i(u.uN, points.length)
      gl.uniform4f(u.uTrib, ...g.trib)
      gl.uniform3f(u.uPtr, ...pointer)
      gl.uniform3fv(u.uCalm, c)
      gl.uniform3f(u.uIsle, g.island.a, g.island.b, g.island.g)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      cv.dataset.drawn = String(Number(cv.dataset.drawn ?? 0) + 1)
    }

    const frame = (now: number) => {
      program.request = requestAnimationFrame(frame)
      const g = geometry.current
      if (!g || loop.lost || document.hidden) return
      const quiet = target.current.still || pace.stopped
      if (quiet) {
        loop.last = 0
        if (!loop.dirty) return
        view.share = target.current.share
        view.flow = target.current.flow
      } else {
        const slot = capFrame(now, loop.due)
        loop.due = slot.next
        if (!slot.draw) return
        const dt = loop.last ? Math.min(0.05, (now - loop.last) / 1000) : 0
        if (loop.last && pace.sample(now - loop.last)) report()
        loop.last = now
        loop.clock += dt
        const k = easeFactor(dt)
        view.share += (target.current.share - view.share) * k
        view.flow += (target.current.flow - view.flow) * k
        for (let i = 0; i < 3; i++) pointer[i]! += (aim[i]! - pointer[i]!) * (i < 2 ? k : k * 0.5)
        aim[2] *= 0.985
      }
      loop.dirty = false
      draw(g)
    }

    const invalidate = () => { loop.dirty = true }
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      aim[0] = e.clientX
      aim[1] = e.clientY + scrollY
      aim[2] = 1
    }
    const onVisibility = () => { loop.last = 0; loop.due = 0; invalidate() }
    const onLost = (e: Event) => { e.preventDefault(); loop.lost = true; setFlat(true) }
    const onRestored = () => { program.uniforms = setup(gl); loop.lost = !program.uniforms; setFlat(loop.lost); invalidate() }

    redraw.current = invalidate
    addEventListener('scroll', invalidate, { passive: true })
    addEventListener('pointermove', onPointer, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    cv.addEventListener('webglcontextlost', onLost)
    cv.addEventListener('webglcontextrestored', onRestored)
    report()
    program.request = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(program.request)
      redraw.current = () => {}
      removeEventListener('scroll', invalidate)
      removeEventListener('pointermove', onPointer)
      document.removeEventListener('visibilitychange', onVisibility)
      cv.removeEventListener('webglcontextlost', onLost)
      cv.removeEventListener('webglcontextrestored', onRestored)
    }
  }, [])

  return (
    <>
      <canvas id="water" ref={canvas} aria-hidden="true" style={flat ? { display: 'none' } : undefined} />
      {flat && geo && <FlatRiver geo={geo} share={share} flow={flow} />}
    </>
  )
}

