// The short reach's shape: docs/design/p3-02-swap.html's `layout()` and `bed()`, as pure functions. Positions are in
// CSS pixels of the box; the channels are in the shader's units, of which the box is always 540 tall.
// test/swapReach.test.ts runs the reference's own code against this.
export const UNITS = 540
/** A channel under this share is dry. */
const DRY = 0.004

export interface ReachInput {
  w: number
  h: number
  /** The maker's share of what goes in, 0 to 1. */
  share: number
  /** Total width, from the amount. */
  flow: number
  /** The Reverse button's width. */
  flip: number
  /** The two labels' widths: maker, pool. */
  tags: [number, number]
}

export interface Tag { x: number; y: number; onWater: boolean }
export interface Reach {
  K: number
  W: number
  /** Centre, the channels' half width at flow 1, and the island's half gap. */
  x: number
  hw: number
  g: number
  /** The island's start and end. */
  a: number
  b: number
  dry: boolean
  /** The middle of each channel. */
  jx: number
  sx: number
  /** Maker out: the pool's half width and its gap round the island. */
  hd: number
  gd: number
  edge: number
  btn: number
  flip: { x: number; y: number }
  tags: [Tag, Tag]
}

export function reachLayout({ w, h, share, flow, flip, tags }: ReachInput): Reach {
  const K = h / UNITS
  const W = w / K
  const x = W * 0.5
  const hw0 = Math.min(w * (w < 420 ? 0.285 : 0.235), 136) / K
  const g = Math.min(w * 0.15, 80) / K
  const a = 6
  const b = UNITS - 6
  const dry = share < DRY
  const hw = hw0 * flow
  const mid = hw * (2 * share - 1)
  const y = UNITS * 0.5
  const hd = hw * 0.7
  const gd = g * (w < 420 ? 1.75 : 1.4)
  const edge = x - hd - gd
  const btn = flip / 2 / K + 14
  // Out: the pool's channel alone goes round the island; the maker's lies dry on the other side.
  const jx = dry ? (edge + edge + 2 * gd - 2 * btn) / 2 : x + hw * (share - 1) - g
  const sx = dry ? x + gd : x + hw * share + g

  // A label needs its whole width on its own water; if not, it stands on the land beside it, in ink.
  const tag = (at: number, half: number, way: number, width: number): Tag => {
    const need = width / 2 + 3
    const fits = half * K >= need
    return { x: (fits ? at : at + way * (half + (need + 12) / K)) * K, y: y * K, onWater: fits && !dry }
  }
  return {
    K, W, x, hw: hw0, g, a, b, dry, jx, sx, hd, gd, edge, btn,
    flip: { x: (dry ? edge + 2 * gd - btn : x + mid) * K, y: y * K },
    tags: [tag(jx, dry ? 1e3 : hw * share, -1, tags[0]), tag(sx, dry ? 1e3 : hw * (1 - share), 1, tags[1])],
  }
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
export const bend = (y: number): number => smooth(6, 270, y) * (1 - smooth(270, 534, y))
export const path = (points: number[][]): string =>
  `M${points.map((p) => p.map((n) => n.toFixed(1)).join()).join('L')}Z`

/** The maker's dry bed, hatched; empty while it has water. */
export function bedPoints({ dry, gd, x, hd, btn }: Reach): string {
  if (!dry) return ''
  const left: number[][] = []
  const right: number[][] = []
  for (let y = 0; y <= UNITS; y += 10) {
    const q = gd * bend(y)
    const from = x - hd - q - 10 + Math.sin(y * 0.05) * 5
    const to = Math.min(from + 2 * gd - 2 * btn, x - hd + q - 14) + Math.sin(y * 0.043 + 2) * 5
    if (to > from + 4) {
      left.push([from, y])
      right.unshift([to, y])
    }
  }
  return left.length ? path(left.concat(right)) : ''
}

/** Without WebGL: the two channels as flat shapes from the same geometry. */
export function flatPaths(r: Reach, share: number, flow: number): { maker: string; pool: string } {
  const hw = r.hw * flow
  const mid = hw * (2 * share - 1)
  const A: number[][] = []
  const B: number[][] = []
  const C: number[][] = []
  const D: number[][] = []
  for (let y = 0; y <= UNITS; y += 10) {
    if (r.dry) {
      const c = r.x + r.gd * bend(y)
      C.push([c - r.hd, y])
      D.unshift([c + r.hd, y])
    } else {
      const q = r.g * smooth(r.a, r.a + 260, y) * (1 - smooth(r.b - 260, r.b, y))
      A.push([r.x - hw - q, y])
      B.unshift([r.x + mid - q, y])
      C.push([r.x + mid + q, y])
      D.unshift([r.x + hw + q, y])
    }
  }
  return { maker: !r.dry && share > 0 ? path(A.concat(B)) : '', pool: path(C.concat(D)) }
}
