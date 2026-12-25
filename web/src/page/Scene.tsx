// "Follow the 1,000": the 21 December swap riding the river. The plates sit at 52% of the window while their
// channel passes under them. The amounts are the swap's, to the nearest cent here only; an ordered list says the same
// for a screen reader.
import { useEffect, useRef, useState } from 'react'
import { TOKENS } from '../chain/constants.ts'
import { cut, trimmed } from '../chain/format.ts'
import { exactIn } from '../data/demo.ts'
import { at, smooth, type Geometry } from '../river/geometry.ts'

const [MUSDC, MMUMB] = TOKENS

/** The nearest cent. */
const cent = (value: bigint, decimals: number) => cut(value + 10n ** BigInt(decimals - 2) / 2n, decimals, 2)

const paidIn = trimmed(exactIn.amountIn, MUSDC.decimals, 2)
const AMOUNT = {
  in: paidIn,
  toMaker: cent(exactIn.legIn, MUSDC.decimals),
  toPool: cent(exactIn.amountIn - exactIn.legIn, MUSDC.decimals),
  fromMaker: cent(exactIn.legOut, MMUMB.decimals),
  fromPool: cent(exactIn.amountOut - exactIn.legOut, MMUMB.decimals),
  out: cent(exactIn.amountOut, MMUMB.decimals),
}

/** The maker's share of that swap's output: what the river eases to while the scene is on screen. */
export const SCENE_SHARE = Number((exactIn.legOut * 1_000_000n) / exactIn.amountOut) / 1_000_000

const CAPTIONS = [
  [0, 'The trader pays in'],
  [0.24, 'The hook splits it for the best price'],
  [0.52, 'The maker’s guard checks the fill'],
  [0.98, 'One payment comes out'],
] as const

/** The gate's height in the scene. */
const GATE = 0.55

function Plate({ id, className, on, x, top, amount, unit }: {
  id: string; className: string; on: boolean; x: number; top: number; amount: string; unit: string
}) {
  return (
    <div className={className} id={id} style={{ left: x, top, visibility: on ? 'visible' : 'hidden' }}>
      {amount}<small>{unit}</small>
    </div>
  )
}

export default function Scene({ geo, onScreen }: { geo: Geometry | null; onScreen: (on: boolean) => void }) {
  const scene = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ scroll: 0, height: 0, left: 0 })

  useEffect(() => {
    const look = () =>
      setView({ scroll: scrollY, height: innerHeight, left: scene.current!.getBoundingClientRect().left })
    look()
    addEventListener('scroll', look, { passive: true })
    addEventListener('resize', look)
    const observer = new IntersectionObserver(([entry]) => onScreen(entry!.isIntersecting))
    observer.observe(scene.current!)
    return () => {
      removeEventListener('scroll', look)
      removeEventListener('resize', look)
      observer.disconnect()
    }
  }, [geo, onScreen])

  let plates = null
  if (geo) {
    const { a, b, g, top, height } = geo.island
    const y = Math.min(top + height, Math.max(top, view.scroll + view.height * 0.52))
    const c = at(geo, y)
    const gap = g * smooth(a, a + 260, y) * (1 - smooth(b - 260, b, y))
    const split = gap > g * 0.3
    const gate = top + height * GATE
    const paid = y > gate
    const done = y > b - 400
    const channel = at(geo, gate)
    const unit = paid ? MMUMB.symbol : MUSDC.symbol
    const row = y - top
    plates = (
      <>
        {/* On a phone the first stands higher, clear of the plate that waits at the scene's top. */}
        {CAPTIONS.map(([where, text]) => (
          <p className="cap" key={where} style={{ top: where * height - (geo.small ? (where ? 52 : 68) : 16) }}>{text}</p>
        ))}
        <div className="gate" style={{
          top: gate - top,
          left: channel.x + channel.w * (SCENE_SHARE - 1) - g - view.left,
          width: channel.w * SCENE_SHARE * 2,
        }} />
        <Plate id="f0" className="float" on={!split} x={c.x - view.left} top={row}
          amount={done ? AMOUNT.out : AMOUNT.in} unit={done ? MMUMB.symbol : MUSDC.symbol} />
        <Plate id="f1" className="float j" on={split} x={c.x + c.w * (SCENE_SHARE - 1) - gap - view.left} top={row}
          amount={paid ? AMOUNT.fromMaker : AMOUNT.toMaker} unit={unit} />
        <Plate id="f2" className="float s" on={split} x={c.x + c.w * SCENE_SHARE + gap - view.left} top={row}
          amount={paid ? AMOUNT.fromPool : AMOUNT.toPool} unit={unit} />
      </>
    )
  }

  return (
    <section id="inside" data-river="scene">
      <h2>Follow the 1,000</h2>
      <p className="links real">
        <a href={`/xray?tx=${exactIn.tx}`}>See the real one, call by call</a>
        <a href="/lab">Change the numbers</a>
      </p>
      <div className="scene" id="scene" ref={scene} aria-hidden="true">{plates}</div>
      <ol className="sr">
        <li>The trader pays {AMOUNT.in} {MUSDC.symbol}.</li>
        <li>
          The hook sends {AMOUNT.toMaker} {MUSDC.symbol} to the maker and {AMOUNT.toPool} {MUSDC.symbol} to the pool.
        </li>
        <li>The maker’s guard checks the price, and the maker pays {AMOUNT.fromMaker} {MMUMB.symbol} from their wallet.</li>
        <li>The pool pays {AMOUNT.fromPool} {MMUMB.symbol}.</li>
        <li>The trader receives {AMOUNT.out} {MMUMB.symbol}.</li>
      </ol>
    </section>
  )
}
