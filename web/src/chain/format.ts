// bigint only. Amounts are cut, never rounded up.

export function cut(value: bigint, decimals: number, places: number): string {
  throw new Error(`not built: cut ${value} ${decimals} ${places}`)
}

/** `cut` with trailing zeros removed: "2,000", "1,234.5". */
export function trimmed(value: bigint, decimals: number, places: number): string {
  throw new Error(`not built: trimmed ${value} ${decimals} ${places}`)
}

/** The amount in token units, or null for empty, zero, not a number, or absurdly long input. */
export function parseAmount(text: string, decimals: number): bigint | null {
  throw new Error(`not built: parseAmount ${text} ${decimals}`)
}
