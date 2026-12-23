// bigint only. Amounts are cut, never rounded up.

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** `value` (in units of 10^-decimals, not negative) with exactly `places` decimals, the rest cut off. */
export function cut(value: bigint, decimals: number, places: number): string {
  const scaled =
    places >= decimals ? value * 10n ** BigInt(places - decimals) : value / 10n ** BigInt(decimals - places)
  const digits = scaled.toString().padStart(places + 1, '0')
  const whole = group(digits.slice(0, digits.length - places))
  return places === 0 ? whole : `${whole}.${digits.slice(-places)}`
}

/** `cut` with trailing zeros removed: "2,000", "1,234.5". */
export function trimmed(value: bigint, decimals: number, places: number): string {
  const full = cut(value, decimals, places)
  return full.includes('.') ? full.replace(/\.?0+$/, '') : full
}

// Fifteen whole digits of an 18-decimal token still fit the quoter's uint128.
const AMOUNT = /^(\d{0,15})(?:\.(\d*))?$/

/** The amount in token units, or null for empty, zero, not a number, or absurdly long input. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const m = AMOUNT.exec(text.replace(/[,\s]/g, ''))
  if (!m) return null
  const [, whole = '', fraction = ''] = m
  const units = BigInt(whole || '0') * 10n ** BigInt(decimals) +
    BigInt(fraction.slice(0, decimals).padEnd(decimals, '0') || '0')
  return units === 0n ? null : units
}

/** `cut`, but a remainder rounds the last digit shown up: what is paid is never understated. */
export function cutUp(value: bigint, decimals: number, places: number): string {
  if (places >= decimals) return cut(value, decimals, places)
  const step = 10n ** BigInt(decimals - places)
  return cut(((value + step - 1n) / step) * step, decimals, places)
}
