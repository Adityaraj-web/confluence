// The X-ray's drawing as shapes (the reference's `section`). Pure. Across: one call, one place, in the order made.
// Down: one row for each call inside another. Under them, on the same scale, what is owed to the pool. Every shape's
// noise is seeded by its call's index, so a shape does not change when the list around it does.
import { AQUA, GUARD, HOOK, POOL_MANAGER, ROUTER, TOKENS, UNIVERSAL_ROUTER } from '../chain/constants.ts'
import { short } from '../log/words.ts'
import type { Debts, Move } from './debts.ts'
import { FUNCTIONS } from './names.ts'
import type { Step, StepId } from './steps.ts'
import { SPLITTERS, type Call, type Trace } from './trace.ts'

export type Tone = 'token' | 'pool' | 'hook' | 'plan' | 'maker' | 'road'
const INK = '#0B2B2C'
const FOAM = '#F8F6EA'
export const FILL: Record<Tone | 'refused' | 'read', string> = {
  token: FOAM, pool: '#C18E53', hook: INK, plan: '#4C6867', maker: '#0B645B', road: '#D9DAC7', refused: '#B93A22', read: '#E9F0EC',
}
const PEN: Record<Tone, string> = { token: INK, pool: '#24150A', hook: FOAM, plan: FOAM, maker: FOAM, road: INK }
/** The engraved lines on the wide blocks. */
const HATCH: Record<Tone, string> = { pool: '#82552A', hook: '#4D7473', plan: '#8FA6A4', maker: '#32A794', road: '#A6A98F', token: INK }

export interface Rect { x: number; y: number; w: number; h: number }
export interface Line { d: string; stroke: string; width: number; dash: string; offset: number }
export interface Label { x: number; y: number; size: number; text: string; color: string; back: Rect }
export interface Block {
  /** The call's index in the trace, and its first place. */
  i: number
  place: number
  rect: Rect
  fill: string
  /** The line round a token's block; a read's is faint. */
  edge: { width: number; opacity: number } | null
  lines: Line[]
  label: Label | null
}
export interface Debt {
  who: 'hook' | 'trader'
  /** The first and the first-after place it stands for. */
  from: number
  to: number
  rect: Rect
  color: string
  lines: Line[]
  label: Label | null
}
export interface Drawing {
  W: number
  H: number
  /** The width of one place. */
  U: number
  contours: { d: string; opacity: number }[]
  blocks: Block[]
  /** The pool's own swap, which makes no call. */
  pool: { place: number; rect: Rect; dash: string } | null
  debts: Debt[]
  /** The line of zero, and the line's lowest point while it is followed. */
  mid: number
  low: number
  /** Whether "Owed to the pool" has room at the left. */
  words: boolean
  wordSize: number
  /** Every debt is at zero at the end. */
  zero: boolean
}

export const noise = (x: number) => {
  const at = (n: number) => {
    const s = Math.sin(n * 127.1 + 11.7) * 43758.5453
    return s - Math.floor(s)
  }
  const i = Math.floor(x)
  const f = x - i
  const u = f * f * (3 - 2 * f)
  return (at(i) * (1 - u) + at(i + 1) * u) * 2 - 1
}
const path = (points: readonly (readonly [number, number])[]) =>
  points.length ? `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}` : ''

const lower = (a: string) => a.toLowerCase()
const ADDRESSES = {
  pool: lower(POOL_MANAGER), hook: lower(HOOK), router: lower(ROUTER), universal: lower(UNIVERSAL_ROUTER),
  aqua: lower(AQUA), guard: lower(GUARD), tokens: TOKENS.map((t) => lower(t.address)),
}
export const nameOf = (call: Call) => FUNCTIONS[call.selector]?.split('(')[0] ?? ''

function toneOf(call: Call): Tone {
  if (ADDRESSES.tokens.includes(call.to)) return 'token'
  if (call.to === ADDRESSES.pool) return 'pool'
  if (call.to === ADDRESSES.hook) return 'hook'
  if (SPLITTERS.includes(call.to)) return 'plan'
  return call.to === ADDRESSES.router || call.to === ADDRESSES.aqua || call.to === ADDRESSES.guard ? 'maker' : 'road'
}

/** What is written on a block that has the room. */
function writtenOn(call: Call): string {
  const name = nameOf(call)
  if (!call.parent) return call.to === ADDRESSES.universal ? 'Universal Router' : ''
  if (call.to === ADDRESSES.pool) return name === 'swap' || name === 'unlock' ? 'PoolManager' : name === 'take' ? 'take' : ''
  if (call.to === ADDRESSES.hook) return name === 'beforeSwap' ? 'The hook' : ''
  if (SPLITTERS.includes(call.to)) return 'The splitter plans'
  if (call.to === ADDRESSES.router) return '1inch router'
  if (call.to === ADDRESSES.aqua) return name === 'pull' || name === 'push' ? 'Aqua' : ''
  return name === 'unlockCallback' && call.to === ADDRESSES.universal ? 'Universal Router' : ''
}

/** How many rows are under each place. */
function depths(trace: Trace): number[] {
  const deep = new Array<number>(trace.places).fill(0)
  for (const call of trace.calls)
    for (let at = call.place; at <= call.end; at++) deep[at] = Math.max(deep[at]!, call.depth + 1)
  return deep
}

/** The land under the bed: four contour lines that follow how deep the calls go, never above them. */
function contoursOf(deep: readonly number[], W: number, U: number, RH: number, top: number) {
  return ([[8, 0.24], [18, 0.17], [30, 0.12], [44, 0.08]] as const).map(([under, opacity], n) => {
    const reach = (2 + n * 2) * U * 1.4
    const points: [number, number][] = []
    for (let x = -2; x <= W + 2; x += 4) {
      let sum = 0
      let weight = 0
      for (let q = -reach; q <= reach; q += 6) {
        const k = 1 - Math.abs(q) / (reach + 1)
        sum += (deep[Math.floor((x + q) / U)] ?? 0) * k
        weight += k
      }
      let y = top + (sum / weight) * RH + under * 0.8 + noise(x * 0.02 + n * 9) * under * 0.14
      for (let at = Math.floor((x - 5) / U); at <= Math.floor((x + 5) / U); at++)
        if (at >= 0 && at < deep.length) y = Math.max(y, top + deep[at]! * RH + under * 0.62)
      points.push([x, y])
    }
    return { d: path(points), opacity }
  })
}

/** A label on a fill, if its whole width fits in `room`. */
function labelOf(text: string, x: number, y: number, h: number, size: number, room: number, color: string): Label | null {
  if (!text || text.length * size * 0.56 + 14 >= room) return null
  return { x: x + 8, y: y + h / 2 + size * 0.36, size, text, color, back: { x: x + 5, y: y + 3, w: text.length * size * 0.57 + 8, h: h - 6 } }
}

/** One debt between two changes of it. */
interface Owed { who: Debt['who']; token: string; owes: bigint; from: number; to: number }

/** Each account's debt in each token, from the call that changed it to the next that did. */
function owedOver(trace: Trace, moves: readonly Move[]): Owed[] {
  const open = new Map<string, Owed>()
  const all: Owed[] = []
  for (const move of moves) {
    const key = `${move.who} ${move.token}`
    const before = open.get(key)
    if (before) before.to = move.place + 1
    open.delete(key)
    if (move.owes === 0n) continue
    const owed: Owed = {
      who: move.who === ADDRESSES.hook ? 'hook' : 'trader', token: move.token, owes: move.owes, from: move.place + 1, to: trace.places,
    }
    open.set(key, owed)
    all.push(owed)
  }
  return all.filter((d) => d.to > d.from)
}

export function section(trace: Trace, debts: Debts, { W, phone, low }: { W: number; phone: boolean; low: boolean }): Drawing {
  const RH = phone ? 22 : low ? 23 : 27
  const top = 2
  const U = W / trace.places
  const X = (place: number) => place * U
  const deep = depths(trace)
  const bedHeight = top + deep.reduce((a, b) => Math.max(a, b), 0) * RH
  const gap = phone ? 0.4 : 0.9
  const size = phone ? 12 : 14.5

  const blocks: Block[] = trace.calls.map((call, i) => {
    const tone = toneOf(call)
    const read = call.type === 'STATICCALL'
    const y = top + call.depth * RH
    const w = X(call.end + 1) - X(call.place)
    const fill = call.error !== undefined ? FILL.refused : read && tone === 'token' ? FILL.read : FILL[tone]
    const lines: Line[] = []
    if (w > U * 3)
      for (let j = 0; j < 2; j++) {
        const at = y + RH * (0.3 + 0.4 * j)
        const points: [number, number][] = []
        for (let x = X(call.place) + 5; x < X(call.end + 1) - 5; x += 6) points.push([x, at + noise(x * 0.02 + i + j * 5) * 2])
        lines.push({ d: path(points), stroke: HATCH[tone], width: j ? 1 : 1.5, dash: ['34 11 14 22', '19 27 52 14'][j]!, offset: i * 13 })
      }
    return {
      i, place: call.place, fill, lines,
      rect: { x: X(call.place) + gap / 2, y, w: Math.max(1, w - gap), h: RH - 1.2 },
      edge: tone === 'token' && call.error === undefined ? { width: read ? 0.8 : 1.4, opacity: read ? 0.45 : 1 } : null,
      label: labelOf(writtenOn(call), X(call.place), y, RH - 1, size, w, call.error !== undefined ? FOAM : PEN[tone]),
    }
  })

  const swap = trace.calls.find((c) => c.pool !== undefined)
  const pool = swap ? (() => {
    const y = top + (swap.depth + 1) * RH
    const [a, b] = [X(swap.pool!), X(swap.end + 1)]
    return {
      place: swap.pool!,
      rect: { x: a + 1, y, w: b - a - 2, h: RH - 1.2 },
      dash: `M${(a + 5).toFixed(1)} ${y + 9}h${Math.max(0, b - a - 12).toFixed(1)}M${(a + 9).toFixed(1)} ${y + 17}h${Math.max(0, b - a - 22).toFixed(1)}`,
    }
  })() : null

  // The tide. Each token on a scale of its own: the most of it anyone owes is the full height.
  const height = phone ? 88 : low ? 84 : 104
  const tideTop = bedHeight + (phone ? 46 : low ? 36 : 44)
  const mid = tideTop + height / 2
  const reach = height / 2 - 3
  const owed = owedOver(trace, debts.moves)
  const most = new Map<string, bigint>()
  for (const d of owed) {
    const size_ = d.owes < 0n ? -d.owes : d.owes
    if (size_ > (most.get(d.token) ?? 0n)) most.set(d.token, size_)
  }
  const drawn: Debt[] = owed.map((d) => {
    const owes = d.owes < 0n
    const amount = owes ? -d.owes : d.owes
    const h = Math.max(3, (Number((amount * 10_000n) / most.get(d.token)!) / 10_000) * reach)
    const [x0, x1] = [X(d.from), X(d.to)]
    const y = owes ? mid : mid - h
    const color = d.who === 'hook' ? FILL.maker : '#3C5655'
    const lines: Line[] = []
    for (let at = y + 6, j = 0; at < y + h - 3 && x1 - x0 > 6; at += 8, j++)
      lines.push({
        d: `M${(x0 + 3).toFixed(1)} ${at.toFixed(1)}H${(x1 - 3).toFixed(1)}`, stroke: d.who === 'hook' ? '#32A794' : '#8FA6A4',
        width: j % 2 ? 1 : 1.7, dash: ['26 9 12 15', '14 11 38 9'][j % 2]!, offset: j * 11,
      })
    const token = TOKENS.find((t) => lower(t.address) === d.token)
    const fs = phone ? 12 : 15
    // What the trader owes is rounded up, as everything paid is.
    const text = token ? `${owes ? '−' : '+'}${short(amount, token.decimals, owes && d.who === 'trader')} ${token.symbol}` : ''
    const label = h > fs + 6 ? labelOf(text, x0, y + h / 2 - (fs + 8) / 2, fs + 8, fs, x1 - x0 + 2, FOAM) : null
    return { who: d.who, from: d.from, to: d.to, rect: { x: x0, y, w: x1 - x0, h }, color, lines, label }
  })

  const first = drawn.length ? Math.min(...drawn.map((d) => d.rect.x)) : W
  return {
    W, U, H: tideTop + height + 6, contours: contoursOf(deep, W, U, RH, top), blocks, pool, debts: drawn,
    mid, low: tideTop + height - 6, words: first - 12 > 150, wordSize: phone ? 13 : 15, zero: debts.open.length === 0,
  }
}

/** Which blocks a chosen step keeps lit; -1 is the pool's own places. Nothing chosen: all of them. */
export function litBy(step: Step | null, trace: Trace): (i: number) => boolean {
  if (!step) return () => true
  return (i) => {
    if (i < 0) return step.id === 'pool'
    const call = trace.calls[i]!
    if (step.id === 'pool' && call.pool !== undefined) return true
    return step.stretches.some(([a, b]) => call.place >= a && call.place <= b)
  }
}

/** Which debts a chosen step keeps lit: those standing during one of its stretches. */
export const debtsLit = (step: Step | null) => (debt: Debt) =>
  !step || step.stretches.some(([a, b]) => debt.from <= b && debt.to > a)

/** The step a place belongs to; past the end, the last. */
export function stepHolding(steps: readonly Step[], place: number): StepId {
  const held = steps.find((s) => s.stretches.some(([a, b]) => place >= a && place <= b))
  return (held ?? steps.at(-1)!).id
}

/** Where each step's button starts: centred over `wants`, pushed apart left to right, then back from the right edge.
 *  Where they do not all fit, the first stands in the page's margin, as in the reference. */
export function spread(wants: readonly number[], widths: readonly number[], W: number, gap = 4): number[] {
  const lefts: number[] = []
  let edge = 0
  wants.forEach((want, i) => {
    lefts[i] = Math.max(edge, want - widths[i]! / 2)
    edge = lefts[i]! + widths[i]! + gap
  })
  let right = W
  for (let i = lefts.length - 1; i >= 0; i--) {
    lefts[i] = Math.min(lefts[i]!, right - widths[i]!)
    right = lefts[i]! - gap
  }
  return lefts
}

/** The empty bed while a node is asked, on a 1200 by 250 field. */
export const waiting = [0.3, 0.2, 0.14, 0.08].map((opacity, n) => ({
  opacity,
  d: path(Array.from({ length: 61 }, (_, i) => [i * 20, 30 + n * 16 + 150 * Math.exp(-(((i - 24) / 16) ** 2)) + noise(i * 0.3 + n * 9) * 6])),
}))
