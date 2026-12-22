// BandGuardV2._checkBand in bigint. Prices are token1 per token0; on screen mMUMB per mUSDC in units of 0.0001.

const BPS = 10_000n
/** 0.0001 mMUMB per mUSDC in raw token1 per token0: 10^(18 - 6 - 4). */
const UNIT = 10n ** 8n
const FEE_ONE = 1_000_000_000n

export interface Band { shift: bigint; ref: bigint; allowed: bigint }

// v4-core TickMath.getSqrtPriceAtTick: the bit of |tick| and its factor in Q128.128.
const STEPS: [number, bigint][] = [
  [0x2, 0xfff97272373d413259a46990580e213an],
  [0x4, 0xfff2e50f5f656932ef12357cf3c7fdccn],
  [0x8, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
  [0x10, 0xffcb9843d60f6159c9db58835c926644n],
  [0x20, 0xff973b41fa98c081472e6896dfb254c0n],
  [0x40, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80, 0xfe5dee046a99a2a811c461f1969c3053n],
  [0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
  [0x200, 0xf987a7253ac413176f2b074cf7815e54n],
  [0x400, 0xf3392b0822b70005940c7a398e4b70f3n],
  [0x800, 0xe7159475a2c29b7443b29c7fa6e889d9n],
  [0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5n],
  [0x4000, 0x70d869a156d2a1b890bb3df62baf32f7n],
  [0x8000, 0x31be135f97d08fd981231505542fcfa6n],
  [0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
  [0x20000, 0x5d6af8dedb81196699c329225ee604n],
  [0x40000, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000, 0x48a170391f7dc42444e8fa2n],
]

export function sqrtPriceAtTick(tick: number): bigint {
  const abs = Math.abs(tick)
  let price = abs & 1 ? 0xfffcb933bd6fad37aa2d162d1a594001n : 1n << 128n
  for (const [bit, factor] of STEPS) if (abs & bit) price = (price * factor) >> 128n
  if (tick > 0) price = ((1n << 256n) - 1n) / price
  return (price + (1n << 32n) - 1n) >> 32n
}

export function bandAt(snapTick: number, bandBps: number): Band {
  const sqrt = sqrtPriceAtTick(snapTick)
  const wide = sqrt < 1n << 127n
  const ref = wide ? sqrt * sqrt : (sqrt * sqrt) >> 96n
  return { shift: wide ? 192n : 96n, ref, allowed: (ref * BigInt(bandBps)) / BPS }
}

/** What the guard sees of a gross input: net of the maker's fee (D-15). */
export function netOfFee(amountIn: bigint, feeE9: number): bigint {
  return amountIn - (amountIn * BigInt(feeE9) + FEE_ONE - 1n) / FEE_ONE
}

export function execPrice(band: Band, zeroForOne: boolean, netIn: bigint, out: bigint): bigint {
  const [num, den] = zeroForOne ? [out, netIn] : [netIn, out]
  return (num << band.shift) / den
}

/** A fill's price in 0.0001 mMUMB per mUSDC, cut. */
export const shownPrice = (band: Band, exec: bigint): bigint => exec / (UNIT << band.shift)

/** Signed distance of a fill's price from the centre, in bps. */
export function awayBps(band: Band, exec: bigint): number {
  return Number(((exec - band.ref) * 1_000_000n) / band.ref) / 100
}

/** The price `bps` away from the centre, cut towards the centre, in 0.0001 mMUMB per mUSDC. */
export function priceAt(band: Band, bps: number): bigint {
  const unit = UNIT << band.shift
  const move = (band.ref * BigInt(Math.abs(bps))) / BPS
  // Below the centre, towards the centre is up.
  return bps < 0 ? (band.ref - move + unit - 1n) / unit : (band.ref + move) / unit
}

/** Whether a trial price `bps` away from the centre fills: the marker's switch point. */
export function trialInside(bps: number, bandBps: number): boolean {
  return Math.abs(bps) <= bandBps
}
