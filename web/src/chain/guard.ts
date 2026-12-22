// BandGuardV2._checkBand in bigint. Prices are token1 per token0; on screen mMUMB per mUSDC in units of 0.0001.

export interface Band { shift: bigint; ref: bigint; allowed: bigint }

export function sqrtPriceAtTick(tick: number): bigint {
  throw new Error(`not built: sqrtPriceAtTick ${tick}`)
}

export function bandAt(snapTick: number, bandBps: number): Band {
  throw new Error(`not built: bandAt ${snapTick} ${bandBps}`)
}

/** What the guard sees of a gross input: net of the maker's fee (D-15). */
export function netOfFee(amountIn: bigint, feeE9: number): bigint {
  throw new Error(`not built: netOfFee ${amountIn} ${feeE9}`)
}

export function execPrice(band: Band, zeroForOne: boolean, netIn: bigint, out: bigint): bigint {
  throw new Error(`not built: execPrice ${band.shift} ${zeroForOne} ${netIn} ${out}`)
}

/** Signed distance of a fill's price from the centre, in bps. */
export function awayBps(band: Band, exec: bigint): number {
  throw new Error(`not built: awayBps ${band.shift} ${exec}`)
}

/** The price `bps` away from the centre, cut towards the centre, in 0.0001 mMUMB per mUSDC. */
export function priceAt(band: Band, bps: number): bigint {
  throw new Error(`not built: priceAt ${band.shift} ${bps}`)
}

/** Whether a trial price `bps` away from the centre fills: the marker's switch point. */
export function trialInside(bps: number, bandBps: number): boolean {
  throw new Error(`not built: trialInside ${bps} ${bandBps}`)
}
