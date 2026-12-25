// Where the lab starts. A recorded swap's own state: the pool from its log, the makers' balances from the record up
// to the block before, its amount and direction. Only a swap the port reproduces to the wei (D-152). Pure.
import { POSITION } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'
import { filledLegs, type Recorded, type SwapRow } from '../log/row.ts'
import { books } from '../log/sums.ts'
import { MAKER_PARAMS, split, tickAt, type LabState } from './split.ts'

const MAX_MAKERS = 3

export function fromSwap(record: Recorded, tx: Hex): { state: LabState; row: SwapRow } | null {
  // A transaction with several swaps: the first (D-119).
  const row = record.rows.find((r) => r.tx === tx)
  if (!row?.before || !row.exactIn || row.clean !== true || filledLegs(row.legs).length === 0) return null
  const { sqrtPriceX96, liquidity } = row.before
  if (liquidity !== POSITION.liquidity || tickAt(sqrtPriceX96) !== row.snapTick) return null
  if (row.legs.length > MAX_MAKERS) return null

  const limits = new Set<number>()
  const makers: LabState['makers'] = []
  for (const leg of row.legs) {
    const brought = record.makers?.[leg.strategyHash]
    const joined = record.events?.find((e) => e.name === 'MakerRegistered' && e.args.strategyHash === leg.strategyHash)
    const params = joined?.name === 'MakerRegistered' ? joined.args.params : undefined
    // The lab offers one limit and the live maker's other rules (D-141).
    if (!brought || !params || params.feeE9 !== MAKER_PARAMS.feeE9 || params.driftTicks !== MAKER_PARAMS.driftTicks
      || !params.exclusive) return null
    limits.add(params.bandBps)
    const [x, y] = books(brought.balances, leg.strategyHash, record.rows, row.block - 1n).should
    makers.push({ x, y })
  }
  const [bandBps] = limits
  if (limits.size !== 1 || bandBps === undefined) return null

  const state = { zeroForOne: row.zeroForOne, amount: row.paid, sqrtPriceX96, liquidity, bandBps, makers }
  const s = split(state)
  const same = s.paid === row.paid && s.got === row.got && s.sqrtPriceAfter === row.sqrtPriceAfter
    && s.legs.every((l, i) => l.amountIn === row.legs[i]!.amountIn && l.amountOut === row.legs[i]!.amountOut && l.status === row.legs[i]!.status)
  return same ? { state, row } : null
}
