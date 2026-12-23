// The two labels on the water: what goes in to each side. The maker's part is cut to 2 decimals and the pool's is the
// rest, so the two add up to the amount shown above.
import { cut, parseAmount } from '../chain/format.ts'

/** `total` is the pay field's text; `maker` is in token units. */
export function parts(total: string, maker: bigint, decimals: number): { maker: string; pool: string } {
  const shown = parseAmount(total, decimals) ?? 0n
  const step = 10n ** BigInt(Math.max(0, decimals - 2))
  const cutMaker = (maker / step) * step
  const rest = shown > cutMaker ? shown - cutMaker : 0n
  const typed = total.split('.')[1]?.length ?? 0
  return { maker: cut(cutMaker, decimals, 2), pool: cut(rest, decimals, Math.min(decimals, Math.max(2, typed))) }
}
