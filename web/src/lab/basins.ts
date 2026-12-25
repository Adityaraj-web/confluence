// The split as water: each venue a basin whose width is k/g and whose floor is its price with its fee, so the area
// under the water is exactly what it takes, and the best split is one level across all of them. The scale up the side
// is 1 / level^2, what the next token in buys. Pure; floats, for drawing only.
import { POOL_KEY, TOKENS } from '../chain/constants.ts'
import { noise } from '../xray/section.ts'
import { MAX_MAKERS, stateOf, tokenIn, tokenOut, type Lab } from './model.ts'
import { MAKER_PARAMS, segments, split as splitOf, type LabState, type Split } from './split.ts'
import { aloneLabel, limitLabel, poolLabel, waterFigures } from './words.ts'

export interface Basin {
  /** -1: the pool. Otherwise the maker's index. */
  who: number
  floor: number
  width: number
  level: number
  /** The level at which it can take no more. */
  lid: number
  amount: number
  cap: number
  atLid: boolean
}

function basin(who: number, x: bigint, y: bigint, feeE9: number, amount: bigint, cap: bigint): Basin {
  const g = 1 - feeE9 / 1e9
  const k = Math.sqrt(g * Number(x) * Number(y))
  const level = (a: bigint) => (Number(x) + g * Number(a)) / k
  return {
    who, floor: level(0n), width: k / g, level: level(amount), lid: level(cap),
    amount: Number(amount), cap: Number(cap), atLid: cap > 0n && amount >= cap,
  }
}

export function basinsOf(state: LabState, split: Split): Basin[] {
  // All of the pool's steps to the position's end are one curve: one basin, lidded at that end.
  const walk = segments(state, 1n << 255n)
  const [first] = walk
  const end = walk.reduce((sum, s) => sum + s.capIn, 0n)
  const pool = first ? [basin(-1, first.x, first.y, POOL_KEY.fee * 1000, split.poolIn, end)] : []
  return [...pool, ...state.makers.map((m, i) => {
    const [x, y] = state.zeroForOne ? [m.x, m.y] : [m.y, m.x]
    return basin(i, x, y, MAKER_PARAMS.feeE9, split.legs[i]!.amountIn, split.caps[i]!)
  })]
}

// ------------------------------------------------------------------------------------------------- the drawing

/** How levels and widths become pixels. Fixed by the state the lab started from, so nothing moves it but "Start
 *  again": levels are measured from that state's price, the top is its pool's end with a margin (D-154), and widths
 *  are measured by its widest basin (D-166). */
export interface Scale {
  base: number
  top: number
  bottom: number
  /** The widest basin's width at the start. */
  width: number
}

const HEADROOM = 1.075

export function scaleOf(start: LabState): Scale {
  const root = Number(start.sqrtPriceX96) / 2 ** 96
  const base = start.zeroForOne ? 1 / root : root
  const basins = basinsOf(start, splitOf(start))
  const rel = (level: number) => level / base - 1
  return {
    base,
    top: rel(basins[0]!.lid) * HEADROOM,
    bottom: Math.min(0, ...basins.map((b) => rel(b.floor) - 0.001)),
    width: Math.max(...basins.map((b) => b.width * base)),
  }
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Text {
  x: number
  y: number
  text: string
  size: number
  fill: string
  box: Box
  /** A ground of its own, where it stands on water or across a basin's bank. */
  ground: { x: number; y: number; w: number; h: number; fill: string } | null
}
export interface Wave { d: string; stroke: string; width: number; dash: string; offset: number }
/** Never above the drawing: no share of a split stands higher than the pool's end. */
export interface Water {
  y: number
  surface: string
  waves: Wave[]
}
export interface Drawn {
  /** 'pool', or the maker's id. */
  key: string
  pool: boolean
  x: number
  w: number
  floorY: number
  banks: string
  water: Water | null
  /** At the level it can take no more; null when that is above the drawing. */
  lid: { d: string; y: number; full: boolean } | null
}
export interface Tank {
  W: number
  H: number
  top: number
  floorY: number
  ticks: { y: number; label: string }[]
  tickX: number
  land: string
  basins: Drawn[]
  labels: Text[]
  figures: Text[]
  /** The one level, drawn across the banks. */
  common: string | null
  alone: string | null
  ghost: { d: string; x: number; y: number } | null
}

const INK = '#0B2B2C', RED = '#B93A22', JADE = '#0B645B', SILT = '#C18E53', SILT_INK = '#7A4E1F', FOAM = '#F8F6EA', LAND = '#E9F0EC'
const DARK = '#24150A'
/** The width of a character against its size, a little generous, for keeping text off text. */
const EM = 0.57

const boxAt = (x: number, y: number, text: string, size: number): Box => {
  const half = (text.length * size * EM) / 2
  return { x0: x - half, y0: y - size * 0.8, x1: x + half, y1: y + size * 0.22 }
}
const touches = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
const n1 = (v: number) => v.toFixed(1)
const path = (points: [number, number][]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${n1(x)} ${n1(y)}`).join('')

/** The drawing's columns, equal, from the axis to the right edge: one a basin, and on a wide screen one more for the
 *  next maker, never over four. Fixed by the width and the number of basins and by nothing in them, so that a control
 *  under a basin stays where it is while it is used (D-166). */
export function columnsOf(basins: number, W: number, phone: boolean) {
  const axis = phone ? 46 : 58
  const count = phone ? basins : Math.min(basins + 1, MAX_MAKERS + 1)
  const width = (W - 6 - axis) / count
  return { count, width, centre: (i: number) => axis + width * (i + 0.5) }
}

export function draw(lab: Lab, split: Split, scale: Scale, { W, H, phone }: { W: number; H: number; phone: boolean }): Tank {
  const axis = phone ? 46 : 58
  const floorY = H - 18
  const top = phone ? 24 : 28
  const gap = phone ? 14 : 26
  const basins = basinsOf(stateOf(lab), split)
  const rel = (level: number) => level / scale.base - 1
  const Y = (level: number) => floorY - ((floorY - top) * (level - scale.bottom)) / (scale.top - scale.bottom)

  // Widths, to one measure for all, so that area is amount: the start's widest takes three quarters of a column's
  // room, and if one would pass its column all are drawn smaller together.
  const columns = columnsOf(basins.length, W, phone)
  const room = columns.width - gap
  const widths = basins.map((b) => b.width * scale.base)
  const measure = Math.min((room * 0.75) / scale.width, room / Math.max(...widths))
  const lanes = widths.map((width, i) => {
    const w = Math.max(3, width * measure)
    return { x: columns.centre(i) - w / 2, w }
  })

  const dry = split.poolOnlyIn < lab.amount && split.legs.some((l) => l.amountIn > 0n)
  const labels: Text[] = []
  /** What text is kept clear of: the lids, the dashed line, and the text already there. */
  const taken: Box[] = []
  const say = (x: number, y: number, text: string, size: number, fill: string) => {
    const half = (text.length * size * EM) / 2
    const cx = Math.min(W - half, Math.max(half, x))
    const label = { x: cx, y, text, size, fill, box: boxAt(cx, y, text, size), ground: null }
    labels.push(label)
    taken.push(label.box)
  }
  const small = phone ? 12.5 : 15

  const higher: { x: number; w: number }[] = []
  const drawn: Drawn[] = basins.map((b, i) => {
    const { x, w } = lanes[i]!
    const pool = b.who < 0
    const seed = pool ? 0 : lab.makers[b.who]!.id
    const yFloor = Math.min(floorY, Math.max(top + 8, Y(rel(b.floor))))
    const full = b.amount > 0 && b.amount >= b.cap * 0.9999

    let water: Water | null = null
    if (b.amount > 0) {
      const y = Y(rel(b.level))
      const waves: Wave[] = []
      for (let line = y + 7, q = 0; line < yFloor - 2; line += phone ? 9 : 10, q++) {
        const points: [number, number][] = []
        for (let z = x + 3; z < x + w - 3; z += 6) points.push([z, Math.min(yFloor - 2, line + noise(z * 0.018 + q * 7 + seed * 31) * 2.6)])
        if (points.length) {
          waves.push({
            d: path(points), stroke: pool ? (q % 2 ? '#ECCB98' : '#82552A') : q % 2 ? '#32A794' : '#063C37',
            width: [2, 1.1, 1.6][q % 3]!, dash: ['64 12 26 15', '38 24 80 14', '96 16 22 20'][(q + seed) % 3]!, offset: q * 17 + seed * 9,
          })
        }
      }
      water = { y, surface: `M${n1(x)} ${n1(y)}H${n1(x + w)}`, waves }
    }

    const lidY = Y(rel(b.lid))
    const lid = lidY < top - 0.5 ? null : { d: `M${n1(x - 5)} ${n1(lidY)}H${n1(x + w + 5)}`, y: lidY, full }
    if (lid) taken.push({ x0: x - 5, y0: lidY - 2.5, x1: x + w + 5, y1: lidY + 2.5 })
    else higher.push({ x, w })

    return { key: pool ? 'pool' : String(seed), pool, x, w, floorY: yFloor, banks: `M${n1(x)} ${n1(top - 2)}V${n1(yFloor)}H${n1(x + w)}V${n1(top - 2)}`, water, lid }
  })

  // The lids' names, where a column has room: nothing else stands in it, however narrow the basin is drawn.
  drawn.forEach((basin) => {
    if (!basin.lid) return
    const text = basin.pool ? poolLabel(phone, dry) : limitLabel(lab.bandBps, false)
    if (text.length * small * EM <= columns.width)
      say(basin.x + basin.w / 2, basin.lid.y - 9, text, small, basin.lid.full ? RED : INK)
  })
  // One name for the lids above the drawing, over the basins they belong to.
  if (higher.length) {
    const [first, last] = [higher[0]!, higher.at(-1)!]
    say((first.x + last.x + last.w) / 2, top - 9, limitLabel(lab.bandBps, true), small, INK)
  }

  // Where all of it would stand in the pool alone.
  let alone: string | null = null
  const [poolBasin, pool] = [basins[0]!, drawn[0]!]
  if (split.poolOnlyIn >= lab.amount && split.legs.some((l) => l.amountIn > 0n)) {
    const y = Y(rel(poolBasin.floor + Number(lab.amount) / poolBasin.width))
    if (y >= top - 0.5) {
      alone = `M${n1(pool.x + 2)} ${n1(y)}H${n1(pool.x + pool.w - 2)}`
      taken.push({ x0: pool.x, y0: y - 1.5, x1: pool.x + pool.w, y1: y + 1.5 })
      // The short form on a phone, whatever its width.
      const name = aloneLabel(phone ? Math.min(columns.width, 149) : columns.width)
      if (name) say(pool.x + pool.w / 2, y < top + 30 ? y + 20 : y - 9, name, small, SILT_INK)
    }
  }

  // A name wider than its basin would be crossed by the basin's sides.
  for (const label of labels) {
    const basin = drawn.find((b) => Math.abs(b.x + b.w / 2 - label.x) < 1)
    const { x0, y0, x1, y1 } = label.box
    if (basin && x1 - x0 > basin.w - 4 && !(basin.water && y1 > basin.water.y))
      label.ground = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, fill: LAND }
  }

  // Each figure rides on its own water where it fits; where it does not, it stands above, or below the surface.
  const words = waterFigures(split, lab)
  const amounts = [words.pool, ...words.makers]
  const figures: Text[] = []
  drawn.forEach((basin, i) => {
    const text = amounts[i]
    const { water } = basin
    if (!text || !water) return
    const { x, w } = basin
    const colour = basin.pool ? SILT : JADE
    const fs = phone ? 15 : 19
    const wide = text.length * fs * EM
    const middle = (water.y + basin.floorY) / 2
    const inside = boxAt(x + w / 2, middle + fs * 0.36, text, fs)
    const ground = (bx: Box, fill: string) => ({ x: bx.x0 - 4, y: bx.y0 - 2, w: bx.x1 - bx.x0 + 8, h: bx.y1 - bx.y0 + 4, fill })
    if (basin.floorY - water.y > fs + 8 && wide + 14 < w && !taken.some((t) => touches(t, inside))) {
      figures.push({ x: x + w / 2, y: middle + fs * 0.36, text, size: fs, fill: basin.pool ? DARK : FOAM, box: inside, ground: ground(inside, colour) })
      taken.push(inside)
      return
    }
    const size = Math.min(fs * 0.88, Math.max(11, (w + gap - 4) / (text.length * EM)))
    const half = (text.length * size * EM) / 2
    const cx = Math.min(W - half - 2, Math.max(half + 2, x + w / 2))
    const step = size + 3
    // Above the water, then higher; failing that, on the water, then lower.
    const above = [0, 1, 2, 3, 4, 5].map((k) => ({ y: water.y - 8 - k * step, on: false }))
    const below = [0, 1, 2, 3, 4, 5].map((k) => ({ y: water.y + size + 6 + k * step, on: true }))
    const clear = [...above, ...below].find(({ y }) => {
      const b = boxAt(cx, y, text, size)
      return b.y0 >= 1 && b.y1 <= H - 1 && !taken.some((t) => touches(t, b))
    }) ?? above[0]!
    const b = boxAt(cx, clear.y, text, size)
    figures.push({
      x: cx, y: clear.y, text, size, box: b,
      fill: clear.on ? (basin.pool ? DARK : FOAM) : basin.pool ? SILT_INK : JADE,
      // Wider than its basin, it would be crossed by the banks.
      ground: clear.on ? ground(b, colour) : b.x1 - b.x0 > w - 4 ? ground(b, LAND) : null,
    })
    taken.push(b)
  })

  // The level the used basins share: the highest of those under their lids.
  const used = basins.filter((b) => b.amount > 0)
  const free = used.filter((b) => !b.atLid)
  const shared = Math.max(...(free.length ? free : used).map((b) => rel(b.level)))
  const common = used.length > 1 && Y(shared) >= top
    ? drawn.slice(1).map((b, j) => `M${n1(drawn[j]!.x + drawn[j]!.w + 2)} ${n1(Y(shared))}H${n1(b.x - 2)}`).join('')
    : null

  // What the next token in buys, up the side: hundredths of the token out.
  const root = Number(lab.sqrtPriceX96) / 2 ** 96
  const price = (lab.zeroForOne ? root * root : 1 / (root * root)) * 10 ** (TOKENS[tokenIn(lab)].decimals - TOKENS[tokenOut(lab)].decimals)
  const startPrice = 1 / (scale.base * scale.base) * 10 ** (TOKENS[tokenIn(lab)].decimals - TOKENS[tokenOut(lab)].decimals)
  const ticks: Tank['ticks'] = []
  for (let q = Math.floor(price * 100 + 1e-6); ticks.length < 9; q--) {
    const level = Math.sqrt(startPrice / (q / 100)) - 1
    if (level >= scale.top - 0.0015) break
    ticks.push({ y: Y(level), label: (q / 100).toFixed(2) })
  }

  const right = W - 6
  const ground: [number, number][] = [[axis - 8, top]]
  for (let q = axis; q <= right + 4; q += 9) ground.push([q, top + noise(q * 0.05) * 1.6])
  const land = `${path(ground)}L${right + 4} ${H}L${axis - 8} ${H}Z`

  // Room for one more, as a dashed basin in the spare column.
  let ghost: Tank['ghost'] = null
  if (lab.makers.length < MAX_MAKERS && !phone) {
    const width = room * 0.75
    const gx = columns.centre(basins.length) - width / 2
    const gy = Y(MAKER_PARAMS.feeE9 / 2e9)
    ghost = { d: `M${n1(gx)} ${top}V${n1(gy)}H${n1(gx + width)}V${top}`, x: gx + width / 2, y: (top + gy) / 2 }
  }

  return { W, H, top, floorY, ticks, tickX: axis, land, basins: drawn, labels, figures, common, alone, ghost }
}

/** A control under each basin, on a wide screen: its column less 20 px. Null where that is too narrow to use, and they
 *  are then set out two to a row. */
export function placeControls(basins: number, W: number): { x: number; w: number }[] | null {
  const columns = columnsOf(basins, W, false)
  const w = columns.width - 20
  if (w < (columns.count === 4 ? 135 : 145)) return null
  return Array.from({ length: basins }, (_, i) => ({ x: columns.centre(i) - w / 2, w }))
}
