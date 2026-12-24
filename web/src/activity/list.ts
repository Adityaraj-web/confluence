// What the river lists, newest first: swaps, a maker's comings and goings, a part not read, and the source.
import { poolAlone, type Alone } from '../log/alone.ts'
import { registryRows, type Ev, type SwapRow } from '../log/row.ts'
import type { State } from '../log/store.ts'
import { headline, registryWords, underLine } from '../log/words.ts'

export const PAGE = 25

export type Item =
  | { kind: 'swap'; key: string; row: SwapRow; alone: Alone; head: string; under: { text: string; gain: boolean } }
  | {
      kind: 'maker'; key: string; place: { block: bigint; logIndex: number }
      what: 'joins' | 'leaves' | 'changes'; head: string; sub: string; alarm: string; timestamp: number | null
    }
  | { kind: 'gap'; key: 'gap' }
  | { kind: 'more'; key: 'more' }
  | { kind: 'source'; key: 'source'; timestamp: number }

export const swapKey = (row: { tx: string; logIndex: number }) => `${row.tx.toLowerCase()}:${row.logIndex}`

/** `?tx=`: 0x and 64 hex digits, or nothing. */
export function readTx(search: string): string | null {
  const tx = new URLSearchParams(search).get('tx')
  return tx && /^0x[0-9a-fA-F]{64}$/.test(tx) ? tx.toLowerCase() : null
}

/** The first swap of a transaction, if it is listed. */
export function keyOf(rows: readonly SwapRow[], tx: string): string | null {
  const mine = rows.filter((r) => r.tx.toLowerCase() === tx.toLowerCase())
  return mine.length ? swapKey(mine.reduce((a, b) => (b.logIndex < a.logIndex ? b : a))) : null
}

type Ordered = { block: bigint; logIndex: number }
const newer = (a: Ordered, b: Ordered) => Number(b.block - a.block) || b.logIndex - a.logIndex

/** Whether any maker had registered before this swap. */
const hadMaker = (events: readonly Ev[], row: SwapRow) =>
  events.some((e) => e.name === 'MakerRegistered' && newer(e, row) > 0)

/** `times` by block number; `shown` is how many swaps are listed before "Further upstream". */
export function listItems(state: State, { opened, times }: { opened: { timestamp: number }; times: Record<string, number> }, shown: number): Item[] {
  const stamps = { ...times }
  for (const row of state.rows) stamps[String(row.block)] = row.timestamp
  const entries = [
    ...state.rows.map((row) => ({ ...row, row })),
    ...registryRows(state.events, stamps).map((maker) => ({ ...maker, row: null })),
  ].sort(newer)

  const items: Item[] = []
  let swaps = 0
  // While the swaps between are still being read there is no break: it stands where a walk has stopped.
  let gapAt = state.phase === 'record' ? null : state.gap
  for (const entry of entries) {
    if (entry.row && swaps === shown) return [...items, { kind: 'more', key: 'more' }]
    if (gapAt !== null && entry.block < gapAt) {
      items.push({ kind: 'gap', key: 'gap' })
      gapAt = null
    }
    if (entry.row) {
      const { row } = entry
      const alone = poolAlone(row)
      swaps++
      items.push({
        kind: 'swap', key: swapKey(row), row, alone, head: headline(row),
        under: underLine(row, alone, hadMaker(state.events, row)),
      })
    } else {
      const what = entry.what === 'joins' || entry.what === 'back' ? 'joins' : entry.what === 'changes' ? 'changes' : 'leaves'
      items.push({
        kind: 'maker', key: `${entry.tx}:${entry.logIndex}`, place: { block: entry.block, logIndex: entry.logIndex }, what, ...registryWords(entry),
        timestamp: stamps[String(entry.block)] ?? null,
      })
    }
  }
  if (gapAt !== null) items.push({ kind: 'gap', key: 'gap' })
  return [...items, { kind: 'source', key: 'source', timestamp: opened.timestamp }]
}
