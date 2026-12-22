// The only shapes that leave the chain layer. reader.ts decodes; quote.ts decides what the page shows.
export type Hex = `0x${string}`

export interface LegQuote { maker: Hex; strategyHash: Hex; amountIn: bigint; amountOut: bigint; status: number }

/** ConfluenceLens.Breakdown, without `gainBps`: it is never shown, so it is never decoded. */
export interface LensQuote {
  totalIn: bigint
  totalOut: bigint
  poolIn: bigint
  poolOut: bigint
  poolOnlyIn: bigint
  poolOnlyOut: bigint
  poolExact: boolean
  poolOnlyExact: boolean
  snapTick: number
  planCode: number
  legs: LegQuote[]
}

export type QuoterResult = { ok: true; amountOut: bigint } | { ok: false; reason: 'notEnoughLiquidity' }

export function decodeLens(data: Hex): LensQuote {
  throw new Error(`not built: decodeLens ${data.length}`)
}

export function decodeQuoterRevert(data: Hex): QuoterResult {
  throw new Error(`not built: decodeQuoterRevert ${data.length}`)
}
