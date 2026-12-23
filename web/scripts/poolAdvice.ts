// How to put the demo pool back (spec finding 6, plan section 6). Pure: chain readings in, at most one swap out.
const Q96 = 1n << 96n
/** The pool's fee, 0.30%, in millionths. */
const FEE = 3_000n
/** The maker's status codes this can act on: filled, out for its band, out for drift. */
const IN = 0
const BAND = 2
const DRIFT = 3
/** Close enough to the centre to leave alone. */
const NEAR_TICKS = 300
/** The EMA's half-life, seconds (V2-11). */
const HALF_LIFE = 60

export interface PoolState {
  sqrtPriceX96: bigint
  tick: number
  /** The pool's liquidity in range now. */
  active: bigint
  /** The recorded demo position. */
  position: { liquidity: bigint; lower: number; upper: number }
  /** The maker's two Aqua balances, raw: its own price is their ratio. */
  maker: { usdc: bigint; mumb: bigint }
  /** The maker's status, 0 when it fills in either direction. */
  status: number
  bandBps: number
  driftTicks: number
  /** |snapshot - EMA|, in ticks. */
  gapTicks: number
  centreTick: number
}

export type Advice =
  | { kind: 'fine' }
  /** A swap of `amount` of the token paid ends at the maker's price. */
  | { kind: 'repair'; zeroForOne: boolean; amount: bigint }
  /** The pool must take `poolShare` of the token paid to end at the centre; the maker takes part of any swap on top. */
  | { kind: 'recentre'; zeroForOne: boolean; poolShare: bigint }
  | { kind: 'wait'; seconds: number }
  | { kind: 'unknown'; why: string }

const up = (a: bigint, b: bigint) => (a + b - 1n) / b
const withFee = (net: bigint) => up(net * 1_000_000n, 1_000_000n - FEE)

function isqrt(n: bigint): bigint {
  let x = n
  let y = (x + 1n) / 2n
  while (y < x) [x, y] = [y, (y + n / y) / 2n]
  return x
}

/** sqrt(1.0001^tick) x 2^96, by squaring in 256-bit fixed point. */
export function sqrtAtTick(tick: number): bigint {
  const one = 1n << 256n
  let power = one
  let base = (10_001n * one) / 10_000n
  for (let n = Math.abs(tick); n > 0; n >>= 1) {
    if (n & 1) power = (power * base) >> 256n
    base = (base * base) >> 256n
  }
  if (tick < 0) power = (one * one) / power
  return isqrt(power >> 64n)
}

/** The gross input that moves liquidity `L` from price `from` to price `to`, fee included. */
function inputBetween(L: bigint, from: bigint, to: bigint): { zeroForOne: boolean; amount: bigint } {
  // Upwards the pool takes token1 (mMUMB), downwards token0 (mUSDC).
  if (to >= from) return { zeroForOne: false, amount: withFee(up(L * (to - from), Q96)) }
  return { zeroForOne: true, amount: withFee(up(L * Q96 * (from - to), from * to)) }
}

export function advise(s: PoolState): Advice {
  const { liquidity, lower, upper } = s.position
  if (s.active !== 0n && s.active !== liquidity)
    return { kind: 'unknown', why: `the pool’s active liquidity is ${s.active}, neither the recorded ${liquidity} nor 0` }
  if (![IN, BAND, DRIFT].includes(s.status)) return { kind: 'unknown', why: `the maker’s status is ${s.status}` }

  // Whether the band is the trouble is decided by the two prices, not by the code: at the floor it reads 3.
  const maker = isqrt((s.maker.mumb * Q96 * Q96) / s.maker.usdc)
  const ratio = (s.sqrtPriceX96 * s.sqrtPriceX96 * 10_000n) / (maker * maker)
  const band = BigInt(s.bandBps)
  if (ratio < 10_000n - band || ratio > 10_000n + band) {
    // Outside the position there is no liquidity to move through.
    const min = sqrtAtTick(lower)
    const max = sqrtAtTick(upper)
    const from = s.sqrtPriceX96 < min ? min : s.sqrtPriceX96 > max ? max : s.sqrtPriceX96
    return { kind: 'repair', ...inputBetween(liquidity, from, maker) }
  }
  if (s.status === DRIFT)
    return { kind: 'wait', seconds: Math.max(1, Math.ceil(HALF_LIFE * Math.log2(s.gapTicks / s.driftTicks))) }
  if (s.status === BAND) return { kind: 'unknown', why: 'the maker is out for its band, yet its price is inside it' }
  if (Math.abs(s.tick - s.centreTick) <= NEAR_TICKS) return { kind: 'fine' }
  const { zeroForOne, amount } = inputBetween(liquidity, s.sqrtPriceX96, sqrtAtTick(s.centreTick))
  return { kind: 'recentre', zeroForOne, poolShare: amount }
}

/** The smallest total whose pool share reaches `share`, given what the pool takes of a total. */
export async function totalFor(share: bigint, poolIn: (total: bigint) => Promise<bigint>): Promise<bigint> {
  let low = share - 1n // the pool never takes more than the total
  let high = share
  for (let i = 0; (await poolIn(high)) < share; i++) {
    if (i === 20) throw new Error('no total gives the pool that share')
    low = high
    high *= 2n
  }
  while (high - low > 1n) {
    const mid = (low + high) / 2n
    if ((await poolIn(mid)) < share) low = mid
    else high = mid
  }
  return high
}
