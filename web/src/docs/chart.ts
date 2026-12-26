// The map on /docs: one swap as water, from docs/design/p3-05-docs.html. Pure: a width in, shapes out. The maker's
// water is jade, the pool's is silt, and their widths are the swap's split.
import type { Path } from '../activity/river.ts'

export const INK = '#0B2B2C'
export const FOAM = '#F8F6EA'
export const LAND = '#E9F0EC'
export const JADE = '#0B645B'
export const SILT = '#C18E53'
const LINE = '#B9C8C2'
export const JADE_DEEP = '#084840'
export const JADE_LIGHT = '#2E9080'
export const SILT_DEEP = '#8A5C2B'
export const SILT_LIGHT = '#E3BD88'

type Line = (x: number) => number

const one = (v: number) => v.toFixed(1)
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
/** The roughness of a bank. */
export const wobble = (x: number, seed: number) =>
  Math.sin(x * 0.019 + seed) * 2.6 + Math.sin(x * 0.047 + seed * 2.3) * 1.7 + Math.sin(x * 0.113 + seed * 4.1) * 0.9
/** The same sequence each time, so that a drawing is the same each time. */
function sequence(seed: number) {
  let at = seed
  return () => (at = (at * 1664525 + 1013904223) >>> 0) / 4294967296
}

/** What lies between two banks, from a little left of 0 to a little right of the width. */
export function band(W: number, top: Line, bottom: Line): string {
  let d = ''
  for (let x = -6; x <= W + 6; x += 4) d += `${x === -6 ? 'M' : 'L'}${x} ${one(top(x))}`
  for (let x = W + 6; x >= -6; x -= 4) d += `L${x} ${one(bottom(x))}`
  return `${d}Z`
}

/** The engraver's strokes along a water, between its banks. */
export function strokes(W: number, top: Line, bottom: Line, deep: string, light: string, seed: number, k: number): Path[] {
  const next = sequence(seed)
  const out: Path[] = []
  for (let i = 0; i < W / (9 * k + 3); i++) {
    const x = next() * W
    const f = 0.1 + next() * 0.8
    const length = (26 + next() * 90) * k
    let d = ''
    for (let s = 0; s <= length; s += 6) d += `${s ? 'L' : 'M'}${one(x + s)} ${one(top(x + s) + (bottom(x + s) - top(x + s)) * f)}`
    const stroke = next() < 0.62 ? deep : light
    const width = Number(one((1 + next() * 2.2) * Math.max(0.6, k)))
    out.push({ d, stroke, width, opacity: Number(one(0.45 + next() * 0.4)), round: true })
  }
  return out
}

export interface Geo {
  W: number
  H: number
  phone: boolean
  /** The banks: the maker's (jade) above, the pool's (silt) below. */
  jadeTop: Line
  jadeBottom: Line
  siltTop: Line
  siltBottom: Line
  /** Where the two waters run as one. */
  seam: Line
  /** 0 where they run as one, 1 where the island between them is fully open. */
  open: Line
}

/** `share` is the maker's part of the swap, 0 to 1. */
export function geo(W: number, phone: boolean, share: number): Geo {
  const H = phone ? 210 : 404
  const k = phone ? 0.46 : 1
  const whole = 145 * k
  const jade = whole * share
  const silt = whole - jade
  const middle = H * (phone ? 0.5 : 0.545)
  const from = W * (phone ? 0.2 : 0.235)
  const to = W * (phone ? 0.8 : 0.775)
  const spread = phone ? 46 : 74
  const open = (x: number) => smooth(from, from + W * 0.13, x) * (1 - smooth(to - W * 0.13, to, x))
  const seam = (x: number) => middle + Math.sin((x / W) * Math.PI * 2 - 0.4) * (phone ? 5 : 14) + (jade - silt) / 2
  const rough = (x: number, seed: number) => (open(x) ? wobble(x, seed) * open(x) : 0)
  return {
    W, H, phone, seam, open,
    jadeTop: (x) => seam(x) - open(x) * spread * 0.92 - jade + wobble(x, 1),
    jadeBottom: (x) => seam(x) - open(x) * spread * 0.92 + rough(x, 2),
    siltTop: (x) => seam(x) + open(x) * spread + rough(x, 3),
    siltBottom: (x) => seam(x) + open(x) * spread + silt + wobble(x, 4),
  }
}

export interface Chart {
  /** The depth lines on the land around the water. */
  rings: Path[]
  jade: { d: string; strokes: Path[] }
  silt: { d: string; strokes: Path[] }
  /** The guard, across the maker's water. */
  gate: Path
}

export function chart(g: Geo): Chart {
  const { W, phone } = g
  const jade = band(W, g.jadeTop, g.jadeBottom)
  const silt = band(W, g.siltTop, g.siltBottom)
  const rings: Path[] = []
  for (let i = phone ? 5 : 8; i >= 1; i--) {
    const d = i * (phone ? 7 : 11) + i * i * (phone ? 0.7 : 1.1)
    for (const [colour, width] of [[LINE, 2 * d + 1.5], [LAND, 2 * d - 1.1]] as const)
      rings.push({ d: jade + silt, fill: colour, stroke: colour, width: Number(one(width)) })
  }
  const x = W * (phone ? 0.4 : 0.44)
  const k = phone ? 0.46 : 1
  return {
    rings,
    jade: { d: jade, strokes: strokes(W, g.jadeTop, g.jadeBottom, JADE_DEEP, JADE_LIGHT, 7, k) },
    silt: { d: silt, strokes: strokes(W, g.siltTop, g.siltBottom, SILT_DEEP, SILT_LIGHT, 11, k) },
    gate: {
      d: `M${one(x)} ${one(g.jadeTop(x) - 3)}V${one(g.jadeBottom(x) + 3)}`, stroke: FOAM,
      width: phone ? 3 : 5, dash: phone ? '5 4' : '9 6',
    },
  }
}

export interface Size { w: number; h: number }
/** A stop on the wide map: the middle of its label, the label's top, and the bank its post reaches. */
export interface Spot { x: number; y: number; foot: number; below: boolean }

/** Across the map, and above or below the water. */
const STOPS = [[0.085, false], [0.235, false], [0.44, false], [0.575, false], [0.51, true], [0.915, false]] as const
/** Between two labels side by side, and between a label and the water. */
const APART = 8
const CLEAR = 6

/** The lowest value of a line across a span: the highest the bank reaches under a label. */
function highest(line: Line, from: number, to: number) {
  let y = Math.min(line(from), line(to))
  for (let x = from; x < to; x += 2) y = Math.min(y, line(x))
  return y
}

/** Where the six labels stand. `sizes` are the labels' own, as the browser laid them out. */
export function spots(g: Geo, sizes: readonly Size[]): Spot[] {
  const xs = STOPS.map(([f]) => g.W * f)
  // The labels above the water are pushed apart where their faces make them touch.
  const above = STOPS.flatMap(([, below], i) => (below ? [] : [i]))
  for (let n = 1; n < above.length; n++) {
    const [a, b] = [above[n - 1]!, above[n]!]
    const short = (xs[a]! + (sizes[a]?.w ?? 0) / 2 + APART) - (xs[b]! - (sizes[b]?.w ?? 0) / 2)
    if (short <= 0) continue
    xs[a]! -= short / 2
    xs[b]! += short / 2
  }
  return STOPS.map(([, below], i) => {
    const x = xs[i]!
    const { w, h } = sizes[i] ?? { w: 0, h: 40 }
    if (below) {
      const bank = g.siltBottom(x)
      let lowest = bank
      for (let at = x - w / 2; at <= x + w / 2; at += 2) lowest = Math.max(lowest, g.siltBottom(at))
      return { x, y: Math.max(bank + 16, lowest + CLEAR), foot: bank, below }
    }
    const bank = g.jadeTop(x)
    const clear = highest(g.jadeTop, x - w / 2, x + w / 2) - h - CLEAR
    return { x, y: Math.max(0, Math.min(bank - 66, clear)), foot: bank, below }
  })
}

/** The numbered discs on the narrow map: on the whole river, on the maker's water or on the pool's. */
export function discs(g: Geo): { x: number; y: number }[] {
  const water = { both: [g.jadeTop, g.siltBottom], jade: [g.jadeTop, g.jadeBottom], silt: [g.siltTop, g.siltBottom] } as const
  return ([[0.06, 'both'], [0.2, 'both'], [0.4, 'jade'], [0.56, 'jade'], [0.56, 'silt'], [0.94, 'both']] as const).map(([f, on]) => {
    const x = g.W * f
    const [top, bottom] = water[on]
    return { x, y: (top(x) + bottom(x)) / 2 }
  })
}
