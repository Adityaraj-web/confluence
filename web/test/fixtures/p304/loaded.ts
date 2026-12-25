// What /xray draws, made from the traces: the seven recorded swaps with the frozen record's rows, and the simulated
// swaps with rows read from their own logs. For the unit tests and the gallery page.
import type { Hex } from '../../../src/chain/reader.ts'
import { eventsOf, swapRows, type SwapRow } from '../../../src/log/row.ts'
import { readTrace, type RawCall, type Trace } from '../../../src/xray/trace.ts'

/** A simulated swap has no block of its own: it is given one, and the logs their places in it. */
export function rowsOf(trace: Trace, block: bigint, tx: Hex): SwapRow[] {
  return swapRows(eventsOf(trace.logs.map((log, i) => ({
    ...log, blockNumber: `0x${block.toString(16)}` as Hex, transactionHash: tx, logIndex: `0x${i.toString(16)}` as Hex,
  }))))
}

/** The made-up transaction each simulated swap is shown under, and the block of the swap whose state they start from. */
export const SIMULATED_BLOCK = 67_400_031n
export const SIMULATED_TX: Record<'three' | 'refused' | 'refused-out' | 'last-refused', Hex> = {
  three: `0x${'31'.repeat(32)}`, refused: `0x${'32'.repeat(32)}`,
  'refused-out': `0x${'33'.repeat(32)}`, 'last-refused': `0x${'34'.repeat(32)}`,
}

export const simulated = (name: keyof typeof SIMULATED_TX, raw: RawCall) => {
  const trace = readTrace(raw)
  return { trace, rows: rowsOf(trace, SIMULATED_BLOCK, SIMULATED_TX[name]) }
}
