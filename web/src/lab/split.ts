// The exact-input split, ported from the contracts: the pool's segments (PoolVenue.sol, one position), each maker's
// caps (MakerVenue.sol, the guard's band), the closed-form solve (SplitMath.sol) and the splitter's own rules
// (ConfluenceSplitter.sol: drop, solve once more, three legs, 0.5% at least, never worse). Pure, bigint throughout.
// The contracts are the authority: `run.ts` has them confirm every answer (D-140).
import { POOL_KEY } from '../chain/constants.ts'
import { bandAt, sqrtPriceAtTick, type Band } from '../chain/guard.ts'
import { amount0, amount1, divUp, mulDiv, mulDivUp, ONE, priceFromInput, stops } from '../log/alone.ts'

export interface Maker {
  /** What it holds: mUSDC and mMUMB. */
  x: bigint
  y: bigint
}
export interface LabState {
  zeroForOne: boolean
  /** Exact input. */
  amount: bigint
  sqrtPriceX96: bigint
  liquidity: bigint
  /** One limit for every maker (D-141). */
  bandBps: number
  makers: Maker[]
}

/** The rules of a lab maker: the live maker's. */
export const MAKER_PARAMS = { feeE9: 3_000_000, driftTicks: 300, exclusive: true, salt: 0n }
/** The PoolManager's balance of each token in the lab: other pools' deposits make it large on a real one. */
export const PM_BALANCE = [10n ** 12n, 10n ** 24n] as const

/** LegStatus, as ConfluenceSplitter.sol numbers it. 1, 6, 7 and 9 cannot come out of this port. */
export const STATUS = { filled: 0, band: 2, drift: 3, underfunded: 4, minLeg: 5, notBetter: 8 } as const

export interface Leg { amountIn: bigint; amountOut: bigint; status: number }
export interface Split {
  /** One per maker, in the makers' order. */
  legs: Leg[]
  paid: bigint
  got: bigint
  poolIn: bigint
  poolOut: bigint
  poolOnlyIn: bigint
  poolOnlyOut: bigint
  sqrtPriceAfter: bigint
  /** The largest input each maker would take; 0 for one that takes none. */
  caps: bigint[]
  /** Legs were dropped again after the second solve, so the rest do not share one level. */
  secondDrop: boolean
}

const FEE = POOL_KEY.fee
const E9 = 1_000_000_000n
const Q = 1n << 64n
const Q96 = 1n << 96n
const MAX_AMOUNT = (1n << 128n) - 1n
const MAX_UINT = (1n << 256n) - 1n
const MIN_SQRT_PRICE = 4295128739n
const MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342n
const MAX_LEGS = 3
const MIN_LEG_BPS = 50n

const min = (a: bigint, b: bigint) => (a < b ? a : b)

/** The tick of a price: the highest whose price is not above it (TickMath). */
export function tickAt(sqrtPriceX96: bigint): number {
  let [low, high] = [-887_272, 887_272]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (sqrtPriceAtTick(middle) <= sqrtPriceX96) low = middle
    else high = middle - 1
  }
  return low
}

// ------------------------------------------------------------------------------------------------- the pool

export interface Segment { start: bigint; end: bigint; x: bigint; y: bigint; capIn: bigint; capOut: bigint }

/** The pool's steps from `from` to the position's end, until they cover `amount` (PoolVenue.readTo). */
export function segments({ sqrtPriceX96, liquidity, zeroForOne }: LabState, amount: bigint): Segment[] {
  const fee = BigInt(FEE)
  const out: Segment[] = []
  let start = sqrtPriceX96
  let covered = 0n
  for (const end of stops(sqrtPriceX96, zeroForOne)) {
    if (covered >= amount) break
    const [low, high] = [liquidity << 96n, liquidity]
    const netIn = zeroForOne ? amount0(end, start, liquidity, true) : amount1(start, end, liquidity, true)
    const capOut = zeroForOne ? amount1(end, start, liquidity, false) : amount0(start, end, liquidity, false)
    const x = zeroForOne ? low / start : (high * start) / Q96
    const y = zeroForOne ? (high * start) / Q96 : low / start
    const capIn = mulDivUp(netIn, ONE, ONE - fee)
    out.push({ start, end, x, y, capIn, capOut })
    covered += capIn
    start = end
  }
  return out
}

/** What the pool gives for `amount` over its segments, as v4 computes it (PoolVenue.quoteExactIn). */
function poolQuote(state: LabState, walk: Segment[], amount: bigint) {
  const { liquidity, zeroForOne } = state
  const fee = BigInt(FEE)
  let left = amount
  let out = 0n
  let price = state.sqrtPriceX96
  for (const s of walk) {
    if (left <= 0n) break
    if (left >= s.capIn) {
      out += s.capOut
      left -= s.capIn
      price = s.end
    } else {
      price = priceFromInput(s.start, liquidity, mulDiv(left, ONE - fee, ONE), zeroForOne)
      out += zeroForOne ? amount1(price, s.start, liquidity, false) : amount0(s.start, price, liquidity, false)
      left = 0n
    }
  }
  return { out, used: amount - left, price }
}

// ------------------------------------------------------------------------------------------------- the makers

const quote = (m: { x: bigint; y: bigint; feeE9: bigint }, amount: bigint) => {
  // Fee rounded up, then XYC rounded down, as SwapVM does it.
  const net = amount - divUp(amount * m.feeE9, E9)
  return net === 0n ? 0n : (net * m.y) / (m.x + net)
}

/** Whether the curve's starting price is inside the band (MakerVenue._startInBand). */
function startInBand(band: Band, zeroForOne: boolean, x: bigint, y: bigint) {
  const one = 1n << band.shift
  const [low, high] = [band.ref - band.allowed, band.ref + band.allowed]
  return zeroForOne ? low * x <= y * one && y * one <= high * x : x * one <= high * y && low * y <= x * one
}

/** The smallest and largest net input the guard passes (MakerVenue._bandRange); null when there is none. */
function bandRange(band: Band, zeroForOne: boolean, x: bigint, y: bigint): [bigint, bigint] | null {
  const one = 1n << band.shift
  const [num, den] = zeroForOne ? [band.ref - band.allowed, one] : [one, band.ref + band.allowed + 1n]
  const ok = (n: bigint) => mulDivUp(num, n, den) + 1n <= (n * y) / (x + n)
  const cx = mulDivUp(num, x, den)
  if (cx >= y || y - cx <= 1n) return null
  const low = 4n * divUp(x, y - cx - 1n) + 2n
  let high = MAX_AMOUNT
  if (num !== 0n) {
    const w = (y * den) / num
    if (w < x + MAX_AMOUNT) {
      if (w <= x) return null
      const root = w - x
      const margin = 4n * mulDivUp(w, w, y * root) + 2n
      if (margin >= root) return null
      high = root - margin
    }
  }
  if (low > high || high > MAX_AMOUNT) return null
  return ok(low) && ok(high) ? [low, high] : null
}

/** A maker's status and caps for this direction (MakerVenue.caps): `outCap` is what it can actually give. */
function caps(x: bigint, y: bigint, feeE9: bigint, outCap: bigint, pm: bigint, snapTick: number, zeroForOne: boolean, bandBps: number) {
  const none = (status: number) => ({ status, capMin: 0n, capIn: 0n })
  if (x === 0n || y === 0n || outCap === 0n || pm === 0n) return none(STATUS.underfunded)
  const band = bandAt(snapTick, bandBps)
  if (!startInBand(band, zeroForOne, x, y)) return none(STATUS.band)
  const range = bandRange(band, zeroForOne, x, y)
  if (!range) return none(STATUS.band)
  const grossMax = (n: bigint) => min(divUp((n + 1n) * E9, E9 - feeE9) - 1n, MAX_AMOUNT)
  const capMin = divUp(range[0] * E9, E9 - feeE9)
  let givable = MAX_AMOUNT
  if (outCap + 1n < y) givable = grossMax(min(divUp((outCap + 1n) * x, y - outCap - 1n) - 1n, MAX_AMOUNT))
  const other = min(min(givable, pm), MAX_AMOUNT)
  const capIn = min(grossMax(range[1]), other)
  if (capIn < capMin) return none(other < capMin ? STATUS.underfunded : STATUS.band)
  return { status: STATUS.filled as number, capMin, capIn }
}

// ------------------------------------------------------------------------------------------------- the solve

export interface Venue { x: bigint; y: bigint; feeE9: bigint; cap: bigint }

function isqrt(n: bigint): bigint {
  if (n < 2n) return n
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1)
  for (;;) {
    const next = (x + n / x) >> 1n
    if (next >= x) return x
    x = next
  }
}

/** The best split of `amount` across constant-product venues with caps (SplitMath._solve, exact input). Index 0 takes
 *  what the rounding leaves. */
export function solve(venues: readonly Venue[], amount: bigint): bigint[] {
  const out = venues.map(() => 0n)
  if (venues.length === 0 || amount === 0n) return out
  const g: bigint[] = []
  const k: bigint[] = []
  // Usable venues, best starting rate first; equal rates keep their order.
  const order: number[] = []
  venues.forEach((v, i) => {
    if (v.x === 0n || v.y === 0n || v.feeE9 >= E9) return
    g[i] = E9 - v.feeE9
    k[i] = isqrt(g[i]! * E9 * v.x * v.y)
    let at = order.length
    while (at > 0) {
      const j = order[at - 1]!
      if (g[i]! * v.y * venues[j]!.x <= g[j]! * venues[j]!.y * v.x) break
      order[at] = j
      at--
    }
    order[at] = i
  })
  const pinned: boolean[] = []
  const alloc = venues.map(() => 0n)
  let remaining = amount
  for (let pass = 0; pass < venues.length; pass++) {
    const free = order.filter((i) => !pinned[i])
    let s1 = 0n
    let s2 = 0n
    const chosen: number[] = []
    for (const i of free) {
      const t1 = s1 + (venues[i]!.x * E9 * Q) / g[i]!
      const t2 = s2 + divUp(k[i]! * E9 * Q, g[i]!)
      if (((k[i]! << 64n) * ((remaining << 64n) + t1)) / t2 <= venues[i]!.x << 64n) break
      s1 = t1
      s2 = t2
      chosen.push(i)
    }
    if (chosen.length === 0) break
    const part = venues.map(() => 0n)
    if (chosen.length === 1) part[chosen[0]!] = remaining
    else {
      for (const i of chosen) {
        const u = ((k[i]! << 64n) * ((remaining << 64n) + s1)) / s2
        const xq = venues[i]!.x << 64n
        if (u > xq) part[i] = ((u - xq) * E9) / (g[i]! << 64n)
      }
    }
    let over = false
    for (const i of free) {
      if (part[i]! <= venues[i]!.cap) continue
      over = true
      const taken = min(venues[i]!.cap, remaining)
      alloc[i] = taken
      pinned[i] = true
      remaining -= taken
    }
    if (!over) {
      for (const i of free) alloc[i] = part[i]!
      break
    }
  }
  let sum = 0n
  for (let i = 1; i < venues.length; i++) {
    out[i] = min(alloc[i]!, amount - sum)
    sum += out[i]!
  }
  out[0] = amount - sum
  return out
}

/** The pool's segments one at a time with the makers, until the pool's share ends inside one (SplitMath
 *  _solvePiecewise). `[0]` is the pool's whole input. */
export function piecewise(pool: Venue[], makers: Venue[], amount: bigint): bigint[] {
  if (pool.length === 0) return solve([{ x: 0n, y: 0n, feeE9: 0n, cap: MAX_UINT }, ...makers], amount)
  let prefix = 0n
  let remaining = amount
  for (let i = 0; ; i++) {
    const segment = pool[i]!
    const last = i === pool.length - 1
    const parts = solve([{ ...segment, cap: last ? segment.cap : MAX_UINT }, ...makers], remaining)
    if (last || parts[0]! < segment.cap) return [prefix + parts[0]!, ...parts.slice(1)]
    prefix += segment.cap
    remaining -= segment.cap
  }
}

// ------------------------------------------------------------------------------------------------- the splitter

/** ConfluenceSplitter.planExactIn, then what the pool does with its share. The anchor is at rest (the snapshot is the
 *  tick of the price and the EMA equals it) unless `emaTickX` says otherwise. */
export function split(state: LabState, emaTickX?: bigint): Split {
  const { zeroForOne, amount, bandBps } = state
  const snapTick = tickAt(state.sqrtPriceX96)
  const gap = (BigInt(snapTick) << 16n) - (emaTickX ?? BigInt(snapTick) << 16n)
  const drifted = (gap < 0n ? -gap : gap) > BigInt(MAKER_PARAMS.driftTicks) << 16n
  const walk = segments(state, amount)
  const walked = walk.reduce((sum, s) => sum + s.capIn, 0n)
  // Past the position the walk finds nothing, and the real one stops at its bound.
  const truncated = walked < amount
  const pm = PM_BALANCE[zeroForOne ? 0 : 1]
  const feeE9 = BigInt(MAKER_PARAMS.feeE9)
  const makers = state.makers.map((m) => {
    const [x, y] = zeroForOne ? [m.x, m.y] : [m.y, m.x]
    const own = drifted ? { status: STATUS.drift as number, capMin: 0n, capIn: 0n }
      : caps(x, y, feeE9, y, pm, snapTick, zeroForOne, bandBps)
    return { x, y, feeE9, ...own }
  })
  const status = makers.map((m) => m.status)
  const live = makers.map((m) => m.status === STATUS.filled)
  const tooSmall = (share: bigint, capMin: bigint) => share === 0n || share < capMin || share * 10_000n < amount * MIN_LEG_BPS

  const pool: Venue[] = walk.map((s) => ({ x: s.x, y: s.y, feeE9: BigInt(FEE) * 1000n, cap: s.capIn }))
  if (truncated && pool.length > 0) pool[pool.length - 1]!.cap = MAX_UINT

  // Solve, drop, solve again once.
  let parts: bigint[] = []
  let index: number[] = []
  let secondDrop = false
  for (let solved = 0; solved < 2; solved++) {
    index = makers.map((_, i) => i).filter((i) => live[i])
    parts = piecewise(pool, index.map((i) => ({ x: makers[i]!.x, y: makers[i]!.y, feeE9, cap: makers[i]!.capIn })), amount)
    let dropped = false
    let kept = 0
    index.forEach((i, j) => {
      if (tooSmall(parts[j + 1]!, makers[i]!.capMin)) {
        live[i] = false
        status[i] = STATUS.minLeg
        dropped = true
      } else kept++
    })
    for (; kept > MAX_LEGS; kept--) {
      let worst = MAX_UINT
      let at = 0
      index.forEach((i, j) => {
        if (live[i] && parts[j + 1]! < worst) [worst, at] = [parts[j + 1]!, i]
      })
      live[at] = false
      status[at] = STATUS.minLeg
      dropped = true
    }
    if (!dropped) break
    secondDrop = solved === 1
  }

  // The legs, largest first, each within what is left of the PoolManager's balance.
  const legs: Leg[] = makers.map(() => ({ amountIn: 0n, amountOut: 0n, status: 0 }))
  let left = pm as bigint
  let sum = 0n
  for (;;) {
    let best = 0n
    let at = -1
    index.forEach((i, j) => {
      if (live[i] && legs[i]!.amountIn === 0n && parts[j + 1]! > best) [best, at] = [parts[j + 1]!, i]
    })
    if (at < 0) break
    live[at] = false
    const share = min(best, left)
    if (tooSmall(share, makers[at]!.capMin)) {
      status[at] = STATUS.minLeg
      continue
    }
    legs[at] = { amountIn: share, amountOut: quote(makers[at]!, share), status: 0 }
    status[at] = STATUS.filled
    left -= share
    sum += share
  }

  // Never worse than the pool alone, or no maker's part at all.
  let share = amount - sum
  const alone = poolQuote(state, walk, amount)
  let own = poolQuote(state, walk, share)
  if (sum > 0n) {
    let better = !(truncated && share > walked)
    if (better) {
      let tail = 0n
      const end = walk.at(-1)?.end
      if (truncated && alone.used < amount && end !== undefined) {
        const rest = divUp((amount - alone.used) * (ONE - BigInt(FEE)), ONE)
        tail = zeroForOne ? mulDivUp(mulDivUp(rest, end, Q96), end, Q96) : mulDivUp(mulDivUp(rest, Q96, end), Q96, end)
      }
      better = own.out + legs.reduce((t, l) => t + l.amountOut, 0n) >= alone.out + tail
    }
    if (!better) {
      legs.forEach((leg, i) => {
        if (leg.amountIn === 0n) return
        status[i] = STATUS.notBetter
        leg.amountIn = 0n
        leg.amountOut = 0n
      })
      share = amount
      own = alone
    }
  }
  legs.forEach((leg, i) => void (leg.status = status[i]!))
  // A pool that runs out walks on, through nothing, to the swap's price limit.
  const limit = zeroForOne ? MIN_SQRT_PRICE + 1n : MAX_SQRT_PRICE - 1n
  return {
    legs,
    paid: own.used + legs.reduce((t, l) => t + l.amountIn, 0n),
    got: own.out + legs.reduce((t, l) => t + l.amountOut, 0n),
    poolIn: own.used, poolOut: own.out, poolOnlyIn: alone.used, poolOnlyOut: alone.out,
    sqrtPriceAfter: own.used < share ? limit : own.price,
    caps: makers.map((m) => m.capIn),
    secondDrop,
  }
}
