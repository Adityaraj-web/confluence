// Every state of /xray as the page is given it: what it knows at once, and what the loader tells. For the gallery page
// and its browser tests.
import type { Hex } from '../../../src/chain/reader.ts'
import type { SwapRow } from '../../../src/log/row.ts'
import type { Loaded } from '../../../src/xray/load.ts'
import { readTrace, type RawCall, type Trace } from '../../../src/xray/trace.ts'
import { simulated, SIMULATED_TX } from './loaded.ts'

/** Recorded swaps by the start of their hash. */
export const RECORDED = {
  Recorded: '0xbd479a51', 'Exact output': '0xf2f1518a', 'mMUMB in': '0xf2181a61', 'No maker': '0x4847292f',
} as const
export const MADE = {
  'Three makers': 'three', Refused: 'refused', 'Refused, exact output': 'refused-out', 'Some refused': 'last-refused',
} as const
export const WAITING = ['Reading', 'Looking', 'Asking'] as const
export const FAILED = { Silent: 'silent', Doubted: 'doubted', Unreached: 'unreached', Absent: 'absent', Other: 'other' } as const
export const ODD = ['No steps', 'Too many calls'] as const

export type StateName = keyof typeof RECORDED | keyof typeof MADE | (typeof WAITING)[number] | keyof typeof FAILED | (typeof ODD)[number]
export const STATES: StateName[] = [
  ...(Object.keys(RECORDED) as (keyof typeof RECORDED)[]), ...(Object.keys(MADE) as (keyof typeof MADE)[]),
  ...WAITING, ...(Object.keys(FAILED) as (keyof typeof FAILED)[]), ...ODD,
]

export interface Given {
  tx: Hex
  /** The committed record's rows of this transaction. */
  recorded: SwapRow[]
  /** What the loader answers with; null: it never does. */
  answer: Loaded | null
  /** What it tells while the replay is awaited. */
  asking?: SwapRow[]
}

export const rowOf = (rows: readonly SwapRow[], start: string) => rows.find((r) => r.tx.startsWith(start))!

/** `raws`: a committed or simulated trace by its file's name. `record`: the frozen record's swaps, which the browser
 *  and node read in their own ways. */
export function given(name: StateName, raws: (file: string) => RawCall, record: readonly SwapRow[]): Given {
  const row = rowOf(record, name in RECORDED ? RECORDED[name as keyof typeof RECORDED] : RECORDED.Recorded)
  const shown = { tx: row.tx as Hex, rows: [row], hadMaker: true, recorded: true }
  const replayed = (trace: Trace, more: Partial<typeof shown> = {}): Given => {
    const all = { ...shown, ...more }
    return { tx: all.tx, recorded: all.recorded ? all.rows : [], answer: { kind: 'replayed', trace, ...all } }
  }
  const committed = () => readTrace(raws(row.tx))

  if (name in MADE) {
    const which = MADE[name as keyof typeof MADE]
    const { trace, rows } = simulated(which, raws(which))
    return replayed(trace, { tx: SIMULATED_TX[which], rows, recorded: false })
  }
  if (name === 'Reading') return { tx: shown.tx, recorded: shown.rows, answer: null }
  if (name === 'Looking') return { tx: shown.tx, recorded: [], answer: null }
  if (name === 'Asking') return { tx: shown.tx, recorded: [], answer: null, asking: shown.rows }
  if (name in FAILED) {
    const kind = FAILED[name as keyof typeof FAILED]
    const known = kind === 'silent' || kind === 'doubted'
    return { tx: shown.tx, recorded: [], answer: known ? { kind, ...shown, recorded: false } : { kind, tx: shown.tx } }
  }
  if (name === 'No steps') {
    // The same calls, entered through a contract that is not Uniswap's router.
    const trace = committed()
    trace.calls[0]!.to = `0x${'5e'.repeat(20)}`
    return replayed(trace)
  }
  if (name === 'Too many calls') {
    const raw = structuredClone(raws(row.tx))
    const leaf = raw.calls!.at(-1)!
    raw.calls!.push(...Array.from({ length: 400 }, () => structuredClone({ ...leaf, calls: [], logs: [] })))
    return replayed(readTrace(raw))
  }
  return replayed(committed(), name === 'No maker' ? { hadMaker: false } : {})
}
