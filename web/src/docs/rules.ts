// The three small drawings under the map, from docs/design/p3-05-docs.html. Pure: a size in, shapes out.
import type { Path } from '../activity/river.ts'
import { band, FOAM, INK, JADE, JADE_DEEP, JADE_LIGHT, SILT, SILT_DEEP, SILT_LIGHT, strokes, wobble } from './chart.ts'

const STAKE = '#B93A22'

export interface Water { d: string; fill: string; strokes: Path[]; clip: string }
export interface Words { x: number; y: number; text: string; size: number; fill: string; middle?: boolean }
export interface Drawing { under: Path[]; water: Water[]; over: Path[]; words: Words[] }

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const flat = (y: number) => () => y

/** A basin with water to the level `level`. */
function basin(x: number, w: number, top: number, floor: number, level: number, fill: string, deep: string, light: string, seed: number) {
  const inside = (s: Path): Path => ({ ...s, d: s.d.replace(/([ML])([\d.]+)/g, (_, c: string, v: string) => `${c}${(Number(v) + x + 4).toFixed(1)}`) })
  return {
    water: {
      d: `M${x} ${level}H${x + w}V${floor}H${x}Z`, fill, clip: `M${x} ${level}H${x + w}V${floor}H${x}Z`,
      strokes: strokes(w - 16, flat(level + 7), flat(floor - 7), deep, light, seed, 0.62).map(inside),
    } satisfies Water,
    wall: { d: `M${x} ${top}V${floor}H${x + w}V${top}`, stroke: INK, width: 2.5 } satisfies Path,
  }
}

/** Two basins filled to one level: the best split leaves the maker and the pool at the same price. */
export function level(W: number, H: number): Drawing {
  const w = Math.min(W, 420)
  const at = H * 0.42
  const maker = basin(w * 0.1, w * 0.42, 18, H - 14, at, JADE, JADE_DEEP, JADE_LIGHT, 3)
  const pool = basin(w * 0.64, w * 0.27, 18, H - 38, at, SILT, SILT_DEEP, SILT_LIGHT, 5)
  return {
    under: [{ d: `M0 ${at}H${w}`, stroke: INK, width: 2, dash: '4 5' }],
    water: [maker.water, pool.water], over: [maker.wall, pool.wall], words: [],
  }
}

/** A surveyor's staff: within 2% of the open a fill is taken, further it is refused. */
export function limits(W: number, H: number): Drawing {
  const w = Math.min(W, 420)
  const middle = H / 2
  const band2 = 52
  const x = w * 0.1
  const box = (bx: number, y: number, bw: number, h: number, fill: string): Path => ({ d: `M${bx} ${y}h${bw}v${h}h${-bw}Z`, fill })
  const under: Path[] = [
    box(x, 4, 92, H - 8, FOAM),
    box(x, 4, 8, middle - band2 - 4, STAKE),
    box(x, middle - band2, 8, 2 * band2, JADE),
    box(x, middle + band2, 8, H - middle - band2 - 4, STAKE),
  ]
  for (let i = -8; i <= 8; i++)
    under.push({ d: `M${x + 14} ${middle + i * 10.4}h${i % 5 ? 14 : 26}`, stroke: INK, width: i % 5 ? 1.6 : 2.8 })
  const words: Words[] = ([['+2%', middle - band2], ['open', middle], ['−2%', middle + band2]] as const)
    .map(([text, y]) => ({ x: x + 46, y: y + 5, text, size: 15, fill: INK }))
  for (const [y, fill, text, filled] of [[middle - 14, JADE, 'filled', true], [middle + band2 + 22, STAKE, 'refused', false]] as const) {
    under.push({ d: `M${x - 2} ${y}l-13 -9v18z`, fill })
    under.push({ d: `M${x + 100} ${y}h${w * 0.2}`, stroke: fill, width: filled ? 14 : 9, dash: filled ? undefined : '7 6' })
    words.push({ x: x + 112 + w * 0.2, y: y + 6, text, size: 17, fill })
  }
  return { under, water: [], over: [], words }
}

/** The maker's water stopped by a wall, and the pool's widening to take its part. */
export function behind(W: number, H: number): Drawing {
  const w = Math.min(W, 420)
  const cut = w * 0.46
  const jadeTop = (x: number) => H * 0.2 + wobble(x, 6) * 0.7
  const jadeBottom = (x: number) => H * 0.2 + 44 + wobble(x, 8) * 0.5
  const grown = (x: number) => smooth(cut * 0.55, cut * 1.35, x) * 42
  const siltTop = (x: number) => H * 0.2 + 44 + 34 - grown(x) * 0.55 + wobble(x, 9) * 0.6
  const siltBottom = (x: number) => H * 0.2 + 44 + 34 + 38 + grown(x) * 0.45 + wobble(x, 5) * 0.7
  const jade = band(cut - 6, jadeTop, jadeBottom)
  const silt = band(w, siltTop, siltBottom)
  return {
    under: [],
    water: [
      { d: jade, fill: JADE, clip: jade, strokes: strokes(cut - 40, jadeTop, jadeBottom, JADE_DEEP, JADE_LIGHT, 4, 0.6) },
      { d: silt, fill: SILT, clip: silt, strokes: strokes(w - 40, siltTop, siltBottom, SILT_DEEP, SILT_LIGHT, 9, 0.7) },
    ],
    over: [{ d: `M${cut} ${H * 0.2 - 12}V${H * 0.2 + 56}`, stroke: INK, width: 7 }],
    words: [],
  }
}
