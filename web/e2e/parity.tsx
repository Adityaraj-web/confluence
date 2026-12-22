// Our River laid around empty boxes placed exactly where the reference page's are, so both canvases are drawn from
// the same layout. e2e/parity.ts sets `window.parity` before this runs, then compares the two pictures.
import { createRoot } from 'react-dom/client'
import type { Boxes, Rect } from '../src/river/geometry.ts'
import River from '../src/river/River.tsx'

declare global {
  interface Window { parity: { boxes: Boxes; share: number; flow: number } }
}

const { boxes, share, flow } = window.parity
const at = (r: Rect) => ({ left: r.left, top: r.top, width: r.width, height: r.height })

createRoot(document.getElementById('root')!).render(
  <>
    <River share={share} flow={flow} still onLayout={() => {}} />
    <main style={{ height: boxes.height }}>
      <section className="hero" data-river="" style={at(boxes.hero)} />
      <div className="hero"><div className="run" style={{ position: 'absolute', ...at(boxes.run) }} /></div>
      {boxes.sections.map((s, i) => s.kind === 'scene' ? (
        <section key={i} data-river="scene"><div className="box" id="scene" style={at(s.box)} /></section>
      ) : (
        <section key={i} data-river={s.kind} data-wide={s.wide ? '' : undefined}>
          <div className={`box ${s.kind}`} style={at(s.box)} />
        </section>
      ))}
    </main>
    <footer style={at(boxes.footer)} />
    <div id="tj" /><div id="ts" />
  </>,
)
