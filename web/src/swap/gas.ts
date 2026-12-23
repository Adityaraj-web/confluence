// Gas limits and what gas costs. Pure.

/** D-55: the estimate of the call as sent, or the hook's floor plus the pool's share, whichever is larger. */
export function gasLimit(estBounded: bigint, estUnbounded: bigint, minHookGas: bigint): bigint {
  const floor = minHookGas + estUnbounded
  return estBounded > floor ? estBounded : floor
}

/** For a rehearsal that has no estimate: an address with no tokens can't be estimated (D-79). */
export function rehearsalGas(minHookGas: bigint): bigint {
  const floor = minHookGas + 500_000n
  return floor > 3_000_000n ? floor : 3_000_000n
}

const PLENTY = 10n ** 13n // 0.00001 ETH

/** Under this a wallet can't pay for a swap: 3,000,000 gas at twice the base fee plus the tip (D-78). */
export const noEthBelow = (baseFee: bigint, tip: bigint): bigint => 3_000_000n * (2n * baseFee + tip)

/** The "is plenty" figure: 0.00001 ETH, or the threshold rounded up to one digit when it is higher. */
export function plentyWei(baseFee: bigint, tip: bigint): bigint {
  const need = noEthBelow(baseFee, tip)
  if (need <= PLENTY) return PLENTY
  const unit = 10n ** BigInt(need.toString().length - 1)
  return ((need + unit - 1n) / unit) * unit
}

/** A swap with one maker leg uses about 450,000 gas. */
export const gasCost = (baseFee: bigint, tip: bigint): bigint => 450_000n * (baseFee + tip)
