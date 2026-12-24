// The record's river: rows' boxes in, paths out. One shape, engraved and still, drawn as the design reference does,
// except that its noise and its bends are counted from the source upward, so that a swap arriving at the top leaves the
// older water as it was. All of it is seeded: a row keeps its shape on every visit.

/** One row, top to bottom. */
export interface Seg {
  /** The row's middle and height, in the column's coordinates. */
  y: number
  h: number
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
}
/** A slice of the water: its two banks and the seam between the maker's part and the pool's. */
export interface Point { y: number; L: number; R: number; M: number }

export const DRY = 'url(#dry)'
const LAND = '#E9F0EC'
const INK = '#0B2B2C'
const JADE = '#0B645B'
const SILT = '#C18E53'
const FOAM = '#F8F6EA'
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
  const middle = (k: number) => cx + (segs[k]?.dry ? W * 0.15 : (segs.length - 1 - k) % 2 ? sway : -sway)
  const within = (x: number) => Math.min(W, Math.max(0, x))

  const points: (Point & { u: number; b: number; k: number })[] = []
  for (let u = 0; segs.length > 0 && u <= H; u += STEP) {
    const y = H - u
    let k = segs.findIndex((g) => y < g.y + g.h / 2)
    if (k < 0) k = segs.length - 1
    const g = segs[k]!
    const t = Math.abs(y - g.y) / (g.h / 2)
    const b = 1 - smooth(0.16, 1, t)
    const w = thread + (Math.max(g.w, thread) - thread) * b
    const up = y < g.y
    const next = k + (up ? -1 : 1)
    const x = segs[next] ? middle(k) + (middle(next) - middle(k)) * 0.5 * smooth(0, 1, t) : middle(k)
    const share = g.s > 0 ? g.s : 0
    const thin = (up ? g.above : g.below) ? 0.5 : 0
    const sh = share ? thin + (share - thin) * smooth(0, 0.5, b) : g.w <= thread ? thin : thin * (1 - smooth(0, 0.2, b))
    const rough = Math.min(1, b * 1.6) * Math.min(1, g.w / 70)
    const e1 = (noise(u * 0.045) * 5 + noise(u * 0.17 + 40) * 2) * rough
    const e2 = (noise(u * 0.05 + 90) * 5 + noise(u * 0.19 + 140) * 2) * rough
    // The seam runs true at a swap's middle, so the width there is the maker's share.
    const e3 = (noise(u * 0.06 + 200) * 7 + noise(u * 0.2 + 300) * 2) * rough * (sh > 0 && sh < 1 ? smooth(0, 0.3, t) : 0)
    const L = within(x - w / 2 + e1)
    const R = Math.max(L, within(x + w / 2 + e2))
    points.push({ y, u, L, R, M: Math.max(L, Math.min(R, L + (R - L) * sh + e3)), b, k })
  }
  points.reverse()

  const paths: Path[] = []
  const banks = (from: (p: Point) => number, to: (p: Point) => number) =>
    `${line(points.map((p) => [from(p), p.y] as const).concat(points.map((p) => [to(p), p.y] as const).reverse()))}Z`
  // Contour lines on the land, as on the home page.
  for (const [d, opacity] of [[7, 0.2], [15, 0.15], [25, 0.11], [37, 0.075], [51, 0.045]] as const) {
    const out = points.map((p) => d * (0.35 + 0.65 * p.b) * Math.min(1, 0.45 + segs[p.k]!.w / 150))
    paths.push({
      d: line(points.map((p, i) => [p.L - out[i]! - noise(p.u * 0.03 + d) * d * 0.12, p.y] as const)) +
        line(points.map((p, i) => [p.R + out[i]! + noise(p.u * 0.03 + d + 50) * d * 0.12, p.y] as const)),
      stroke: INK, opacity, width: 1,
    })
  }
  // A maker who is out leaves a dry bed on its side.
  segs.forEach((g, k) => {
    if (!g.dry) return
    const bed = points.filter((p) => p.k === k && p.b > 0.15)
    const peak = Math.max(0, Math.min(g.w * 0.62, cx + W * 0.15 - g.w / 2 - 20))
    const far = bed.map((p) => [Math.max(0, p.L - 9 - peak * p.b + noise(p.u * 0.08) * 4), p.y] as const)
    const near = bed.map((p) => [Math.max(0, p.L - 7), p.y] as const).reverse()
    paths.push({ d: `${line([...far, ...near])}Z`, fill: DRY, part: 'dry' })
  })
  if (points.length) {
    paths.push({ d: banks((p) => p.L, (p) => p.R), fill: SILT, part: 'silt' })
    paths.push({ d: banks((p) => p.L, (p) => p.M), fill: JADE, part: 'jade' })
  }

  // The engraving: lines that follow the banks.
  const lines = (from: (p: Point) => number, to: (p: Point) => number, n: number, dark: string, light: string, seed: number) => {
    for (let j = 0; j < n; j++) {
      const f = (j + 0.5) / n
      let d = ''
      let on = false
      for (const p of points) {
        const a = from(p)
        const w = to(p) - a
        if (w < 11) {
          on = false
          continue
        }
        const x = a + w * Math.min(0.96, Math.max(0.04, f + noise(p.u * 0.011 + j * 7 + seed) * 0.1))
        d += `${on ? 'L' : 'M'}${x.toFixed(1)} ${p.y}`
        on = true
      }
      if (d) paths.push({
        d, stroke: j % 2 ? light : dark, width: [2.4, 1.1, 1.6, 2, 1.2][j % 5]!, opacity: j % 2 ? 0.62 : 0.55, round: true,
        dash: ['64 12 26 15', '38 24 80 14', '96 16 22 20', '52 18', '70 11 31 28'][(j + seed) % 5]!,
        offset: j * 17 + seed * 5,
      })
    }
  }
  lines((p) => p.L, (p) => p.M, 9, '#063C37', '#32A794', 1)
  lines((p) => p.M, (p) => p.R, 8, '#82552A', '#ECCB98', 3)
  // The foam seam where the two meet, and where the maker's jade divides between two makers.
  const seam = (x: (p: Point & { k: number }) => number, shown: (p: Point & { k: number }) => boolean) => {
    let d = ''
    let on = false
    for (const p of points) {
      if (!shown(p)) {
        on = false
        continue
      }
      d += `${on ? 'L' : 'M'}${x(p).toFixed(1)} ${p.y}`
      on = true
    }
    if (d) paths.push({ d, stroke: FOAM, width: 1.8, opacity: 0.85, dash: '22 6 9 5' })
  }
  seam((p) => p.M, (p) => p.M - p.L > 8 && p.R - p.M > 8)
  segs.forEach((g, k) => {
    for (const part of g.splits ?? [])
      seam((p) => p.L + (p.M - p.L) * part, (p) => p.k === k && p.M - p.L > 16)
  })

  // Marks: a maker's stream from the side, the source, a break where swaps are not read.
  for (const { kind, seg } of marks) {
    const g = segs[seg]
    if (!g || !points.length) continue
    const p = at(points, g.y)
    if (kind === 'joins' || kind === 'leaves') {
      const s = kind === 'joins' ? 1 : -1
      paths.push({
        d: `M-6 ${g.y + s * 30}C${W * 0.2} ${g.y + s * 32} ${W * 0.34} ${g.y + s * 4} ${p.L + 2} ${g.y - s * 14}`,
        stroke: kind === 'joins' ? JADE : DRY, width: kind === 'joins' ? 9 : 11, round: true,
      })
      if (kind === 'joins') paths.push({
        d: `M-2 ${g.y + s * 29}C${W * 0.2} ${g.y + s * 31} ${W * 0.34} ${g.y + s * 4} ${p.L} ${g.y - s * 13}`,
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
