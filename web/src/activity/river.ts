// The record's river: rows' boxes in, paths out. One shape, engraved and still, drawn as the design reference does,
// except that each row's roughness, bend and engraving come from its swap and are measured from its own middle. So a
// row keeps its shape on every visit, and changes only where it joins a neighbour that changed: not when a swap
// arrives, when older rows load, or when a slip opens.

/** One row, top to bottom. */
export interface Seg {
  /** The row's middle and height, in the column's coordinates. */
  y: number
  h: number
  /** From the swap itself, so that its water is its own. */
  seed: number
  /** The water's full width at the middle. */
  w: number
  /** The maker's share of what was paid, 0 to 1. */
  s: number
  /** A maker was registered and filled nothing: a dry bed on its side. */
  dry?: boolean
  /** A maker is registered above, and below, this row: the thin water between is half jade. */
  above?: boolean
  below?: boolean
  /** More than one leg: where the jade divides, as parts of the jade. */
  splits?: number[]
}
export interface Mark { kind: 'joins' | 'leaves' | 'source' | 'gap'; seg: number }
export interface Path {
  d: string
  fill?: string
  stroke?: string
  width?: number
  opacity?: number
  dash?: string
  offset?: number
  round?: boolean
  part?: 'silt' | 'jade' | 'dry'
  /** For engraving: the row it belongs to. */
  row?: number
}
/** A slice of the water: its two banks and the seam between the maker's part and the pool's. */
export interface Point { y: number; L: number; R: number; M: number }

export const DRY = 'url(#dry)'
const LAND = '#E9F0EC'
const INK = '#0B2B2C'
const JADE = '#0B645B'
const SILT = '#C18E53'
const FOAM = '#F8F6EA'
/** Half the height a share's label takes across its row's middle, in px. */
const LABEL = 13
/** A maker's stream meets the river this far above a row's middle where it joins, and below it where it leaves. */
const MEETS = 14
const STEP = 3

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453
  return s - Math.floor(s)
}
export const noise = (x: number) => {
  const i = Math.floor(x)
  const f = x - i
  const u = f * f * (3 - 2 * f)
  return (hash(i) * (1 - u) + hash(i + 1) * u) * 2 - 1
}
export const line = (points: readonly (readonly [number, number])[]) =>
  points.length ? `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}` : ''

/** The width of a swap's water: the square root of its mUSDC side, capped at the column. */
export const widthOf = (size: number, column: number) => Math.min(column * 0.86, 6 + column * 0.64 * Math.sqrt(size / 1000))

/** The slice nearest a height. */
export const at = <T extends { y: number }>(points: readonly T[], y: number): T =>
  points.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a))

export function river(segs: readonly Seg[], marks: readonly Mark[], W: number, H: number) {
  const thread = W < 200 ? 7 : 10
  const cx = W / 2
  const sway = Math.min(20, W * 0.07)
  const middle = (k: number) => {
    const g = segs[k]!
    return cx + (g.dry ? W * 0.15 : hash(g.seed * 1.7 + 3) > 0.5 ? sway : -sway)
  }
  const within = (x: number) => Math.min(W, Math.max(0, x))
  /** How much the contour lines draw in where the water is thin. Where two rows join, both draw in by this. */
  const drawnIn = 0.45 + thread / 150

  // Each row is sampled from its own middle and roughened from its own seed, from the join above it to the join below:
  // there the water is the thread both rows agree on, with no roughness left.
  const slices = segs.map((g, k) => {
    const from = (k ? segs[k - 1]!.y + segs[k - 1]!.h / 2 : 0) - g.y
    const to = (k === segs.length - 1 ? H : g.y + g.h / 2) - g.y
    const heights = [from]
    for (let v = Math.ceil(from / STEP) * STEP; v < to; v += STEP) if (v > from) heights.push(v)
    heights.push(to)
    const seed = g.seed * 13.37
    // The thin water is half jade while the maker is there: from where its stream arrives, or up to where it turns off.
    const met = marks.find((m) => m.seg === k)?.kind
    const turn = met === 'joins' ? -MEETS : met === 'leaves' ? MEETS : 0
    return heights.map((v) => {
      const t = Math.abs(v) / (g.h / 2)
      const b = 1 - smooth(0.16, 1, t)
      const w = thread + (Math.max(g.w, thread) - thread) * b
      // Every join sits on the column's middle, and so do the river's two ends: a row's bend is its own, whatever is
      // beside it, and the thin water always meanders. The bend runs the whole half row, so no join has a kink.
      const x = middle(k) + (cx - middle(k)) * smooth(0, 1, t)
      const share = g.s > 0 ? g.s : 0
      const thin = (v < turn ? g.above : g.below) ? 0.5 : 0
      const sh = share ? thin + (share - thin) * smooth(0, 0.5, b) : g.w <= thread ? thin : thin * (1 - smooth(0, 0.2, b))
      const rough = Math.min(1, b * 1.6) * Math.min(1, g.w / 70)
      const e1 = (noise(v * 0.045 + seed) * 5 + noise(v * 0.17 + seed + 40) * 2) * rough
      const e2 = (noise(v * 0.05 + seed + 90) * 5 + noise(v * 0.19 + seed + 140) * 2) * rough
      // The seam runs true at a swap's middle, so the width there is the maker's share.
      const e3 = (noise(v * 0.06 + seed + 200) * 7 + noise(v * 0.2 + seed + 300) * 2) * rough *
        (sh > 0 && sh < 1 ? smooth(0, 0.3, t) : 0)
      const L = within(x - w / 2 + e1)
      const R = Math.max(L, within(x + w / 2 + e2))
      return { y: g.y + v, v, t, b, L, R, M: Math.max(L, Math.min(R, L + (R - L) * sh + e3)) }
    })
  })
  const points = slices.flat()

  const paths: Path[] = []
  const banks = (from: (p: Point) => number, to: (p: Point) => number) =>
    `${line(points.map((p) => [from(p), p.y] as const).concat(points.map((p) => [to(p), p.y] as const).reverse()))}Z`
  // Contour lines on the land, as on the home page.
  for (const [d, opacity] of [[7, 0.2], [15, 0.15], [25, 0.11], [37, 0.075], [51, 0.045]] as const) {
    const side = (sign: -1 | 1) => slices.flatMap((slice, k) => slice.map((p) => {
      const g = segs[k]!
      const out = d * (0.35 + 0.65 * p.b) * (drawnIn + (Math.min(1, 0.45 + g.w / 150) - drawnIn) * p.b)
      const wander = noise(p.v * 0.03 + d + g.seed * 13.37 + (sign > 0 ? 50 : 0)) * d * 0.12 * (1 - smooth(0.6, 1, p.t))
      return [(sign < 0 ? p.L : p.R) + sign * (out + wander), p.y] as const
    }))
    paths.push({ d: line(side(-1)) + line(side(1)), stroke: INK, opacity, width: 1 })
  }
  // A maker who is out leaves a dry bed on its side.
  segs.forEach((g, k) => {
    if (!g.dry) return
    const bed = slices[k]!.filter((p) => p.b > 0.15)
    const peak = Math.max(0, Math.min(g.w * 0.62, cx + W * 0.15 - g.w / 2 - 20))
    const far = bed.map((p) => [Math.max(0, p.L - 9 - peak * p.b + noise(p.v * 0.08 + g.seed * 13.37) * 4), p.y] as const)
    const near = bed.map((p) => [Math.max(0, p.L - 7), p.y] as const).reverse()
    paths.push({ d: `${line([...far, ...near])}Z`, fill: DRY, part: 'dry' })
  })
  if (points.length) {
    paths.push({ d: banks((p) => p.L, (p) => p.R), fill: SILT, part: 'silt' })
    paths.push({ d: banks((p) => p.L, (p) => p.M), fill: JADE, part: 'jade' })
  }

  /** A line through the slices where it is shown, broken where it is not. */
  const through = <T extends Point>(slice: readonly T[], x: (p: T) => number, shown: (p: T) => boolean) => {
    let d = ''
    let on = false
    for (const p of slice) {
      if (!shown(p)) {
        on = false
        continue
      }
      d += `${on ? 'L' : 'M'}${x(p).toFixed(1)} ${p.y.toFixed(1)}`
      on = true
    }
    return d
  }
  // The engraving, row by row: lines that follow the banks, then the foam seam where the two waters meet and where the
  // maker's jade divides between two makers.
  slices.forEach((slice, row) => {
    const g = segs[row]!
    const seed = g.seed * 13.37
    const lines = (from: (p: Point) => number, to: (p: Point) => number, n: number, dark: string, light: string, group: number) => {
      for (let j = 0; j < n; j++) {
        const f = (j + 0.5) / n
        const x = (p: (typeof slice)[number]) => {
          const a = from(p)
          return a + (to(p) - a) * Math.min(0.96, Math.max(0.04, f + noise(p.v * 0.011 + j * 7 + group + seed) * 0.1))
        }
        const d = through(slice, x, (p) => to(p) - from(p) >= 11)
        if (d) paths.push({
          d, row, stroke: j % 2 ? light : dark, width: [2.4, 1.1, 1.6, 2, 1.2][j % 5]!, opacity: j % 2 ? 0.62 : 0.55, round: true,
          dash: ['64 12 26 15', '38 24 80 14', '96 16 22 20', '52 18', '70 11 31 28'][(j + group) % 5]!,
          offset: j * 17 + group * 5 + (g.seed % 89),
        })
      }
    }
    lines((p) => p.L, (p) => p.M, 9, '#063C37', '#32A794', 1)
    lines((p) => p.M, (p) => p.R, 8, '#82552A', '#ECCB98', 3)
    const foam = (d: string) => d && paths.push({ d, row, stroke: FOAM, width: 1.8, opacity: 0.85, dash: '22 6 9 5' })
    foam(through(slice, (p) => p.M, (p) => p.M - p.L > 8 && p.R - p.M > 8))
    // The line between two makers stops short of the number written across their water, at the row's middle.
    for (const part of g.splits ?? [])
      foam(through(slice, (p) => p.L + (p.M - p.L) * part, (p) => p.M - p.L > 16 && Math.abs(p.v) >= LABEL))
  })

  // Marks: a maker's stream from the side, the source, a break where swaps are not read.
  for (const { kind, seg } of marks) {
    const g = segs[seg]
    if (!g || !points.length) continue
    const p = at(points, g.y)
    if (kind === 'joins' || kind === 'leaves') {
      const s = kind === 'joins' ? 1 : -1
      // The bank where the stream meets it: the river has bent by then.
      const bank = at(points, g.y - s * MEETS).L
      paths.push({
        d: `M-6 ${g.y + s * 30}C${W * 0.2} ${g.y + s * 32} ${W * 0.34} ${g.y + s * 4} ${bank + 2} ${g.y - s * MEETS}`,
        stroke: kind === 'joins' ? JADE : DRY, width: kind === 'joins' ? 9 : 11, round: true,
      })
      if (kind === 'joins') paths.push({
        d: `M-2 ${g.y + s * 29}C${W * 0.2} ${g.y + s * 31} ${W * 0.34} ${g.y + s * 4} ${bank} ${g.y - s * (MEETS - 1)}`,
        stroke: '#32A794', width: 1.6, dash: '22 9 8 12',
      })
    } else if (kind === 'source') {
      const x = p.L + 2.5
      paths.push({ d: `M0 ${g.y + 7}H${W}V${H + 7}H0Z`, fill: LAND })
      const ring = (r: number) => `M${x - r} ${g.y + 4}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
      paths.push({ d: ring(7), fill: SILT })
      paths.push({ d: ring(14), stroke: INK, opacity: 0.35, width: 1 })
      paths.push({ d: ring(22), stroke: INK, opacity: 0.2, width: 1 })
    } else {
      const torn = (y: number) => `M${W / 2 - 20} ${y}l10 5l10 -7l10 8l12 -6`
      paths.push({ d: `M0 ${g.y - 15}H${W}V${g.y + 15}H0Z`, fill: LAND })
      paths.push({ d: torn(g.y - 15) + torn(g.y + 15), stroke: '#3C5655', width: 1.6 })
    }
  }
  return { paths, points: points.map(({ y, L, R, M }) => ({ y, L, R, M })) }
}
