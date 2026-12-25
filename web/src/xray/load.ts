// Where /xray's swap comes from (P3-04). A recorded swap: its committed trace, and the chain is not asked. Any other:
// its receipt and its block's logs from an endpoint that does not replay, and the replay from drpc, which is asked for
// nothing else (D-137, D-150). A replay is shown only if it is believed (D-138). Nothing of the trader's address is
// kept (D-142).
import { createClient, http, numberToHex } from 'viem'
import { readTx } from '../activity/list.ts'
import { HOOK, POOL_ID, POOL_MANAGER, RECEIPT_ENDPOINTS, TIMEOUT_MS, TRACE_ENDPOINT } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'
import { eventsOf, swapRows, type Recorded, type RawLog as BlockLog, type SwapRow } from '../log/row.ts'
import { debtsOf } from './debts.ts'
import { believe, isPoolSwap, readTrace, scrubber, scrubLogs, trim, type RawCall, type RawLog, type Trace } from './trace.ts'

export interface Shown {
  tx: Hex
  /** The transaction's swaps of this pool; one, unless it made several. */
  rows: SwapRow[]
  /** Whether any maker had registered by then. */
  hadMaker: boolean
  recorded: boolean
}
export type Loaded =
  | (Shown & { kind: 'replayed'; trace: Trace })
  /** drpc did not answer, or its replay was not believed: the figures only. */
  | (Shown & { kind: 'silent' | 'doubted' })
  /** No endpoint answered; none has a receipt; the transaction has no swap of this pool. */
  | { kind: 'unreached' | 'absent' | 'other'; tx: Hex }

export interface Options {
  fetchFn?: typeof fetch
  /** Where the site's own files are; '' in a page. */
  base?: string
  timeout?: number
  /** Which receipt endpoint is asked first, so that asking again starts at another. */
  from?: number
  /** The swap's row is known and the replay is still awaited. */
  onAsking?(rows: SwapRow[]): void
}

/** `?tx=`, or without one the newest recorded swap with a maker's part. */
export function pickTx(search: string, rows: readonly SwapRow[]): Hex | null {
  return (readTx(search) as Hex | null) ?? [...rows].reverse().find((r) => r.makerIn > 0n)?.tx ?? rows.at(-1)?.tx ?? null
}

export async function load(tx: Hex, record: Recorded, { fetchFn = fetch, base = '', timeout = TIMEOUT_MS, from = 0, onAsking }: Options = {}): Promise<Loaded> {
  const recorded = record.rows.filter((r) => r.tx.toLowerCase() === tx)
  const shown = (rows: SwapRow[]): Shown => ({
    tx, rows, recorded: recorded.length > 0,
    hadMaker: record.events?.some((e) => e.name === 'MakerRegistered' && e.block <= rows[0]!.block) ?? true,
  })
  if (recorded.length > 0) {
    const trace = await committed(`${base}/traces/${tx}.json`, fetchFn, timeout)
    if (trace) return { kind: 'replayed', trace, ...shown(recorded) }
  }

  const ask = (url: string, method: string, params: unknown[]) =>
    createClient({ transport: http(url, { retryCount: 0, timeout, fetchFn }) }).request({ method, params } as never) as Promise<unknown>
  const replay = ask(TRACE_ENDPOINT, 'debug_traceTransaction', [tx, { tracer: 'callTracer', tracerConfig: { withLog: true } }])
    .then((raw) => raw as RawCall | null, () => null)

  const start = from % RECEIPT_ENDPOINTS.length
  const endpoints = [...RECEIPT_ENDPOINTS.slice(start), ...RECEIPT_ENDPOINTS.slice(0, start)]
  /** The first answer that `read` takes. Null: an endpoint answered that there is none. Throws: none answered. */
  async function first<T>(method: string, params: unknown[], read: (answer: unknown) => T | null): Promise<T | null> {
    let failure: unknown
    let none = false
    for (const url of endpoints) {
      try {
        const answer = await ask(url, method, params)
        const value = answer === null ? null : read(answer)
        if (value !== null) return value
        none = true
      } catch (error) {
        failure = error
      }
    }
    if (none) return null
    throw failure
  }

  let receipt: { blockNumber: Hex; logs: RawLog[] } | null
  try {
    receipt = await first('eth_getTransactionReceipt', [tx], (answer) => answer as { blockNumber: Hex; logs: RawLog[] })
  } catch {
    return { kind: 'unreached', tx }
  }
  if (!receipt) return { kind: 'absent', tx }
  if (!receipt.logs.some(isPoolSwap)) return { kind: 'other', tx }

  // The figures and the time, from the block's logs: only a block's first swap writes the anchor they need.
  const block = numberToHex(BigInt(receipt.blockNumber))
  let rows: SwapRow[] | null
  try {
    rows = await first(
      'eth_getLogs', [{ address: [HOOK, POOL_MANAGER], topics: [null, [POOL_ID]], fromBlock: block, toBlock: block }],
      (answer) => {
        const mine = swapRows(eventsOf(answer as BlockLog[])).filter((r) => r.tx.toLowerCase() === tx)
        return mine.length > 0 ? mine : null
      })
  } catch {
    rows = null
  }
  if (!rows) return { kind: 'unreached', tx }
  onAsking?.(rows)

  const raw = await replay
  if (!raw) return { kind: 'silent', ...shown(rows) }
  try {
    const scrub = scrubber(raw)
    const trace = readTrace(trim(raw, scrub))
    if (!believe(trace, debtsOf(trace), scrubLogs(receipt.logs, scrub))) return { kind: 'replayed', trace, ...shown(rows) }
  } catch {
    // Not a trace at all.
  }
  return { kind: 'doubted', ...shown(rows) }
}

/** The committed trace; null if it did not load, or does not stand on its own. It was compared with its receipt when
 *  it was saved. */
async function committed(url: string, fetchFn: typeof fetch, timeout: number): Promise<Trace | null> {
  try {
    const answer = await fetchFn(url, { signal: AbortSignal.timeout(timeout) })
    if (!answer.ok) return null
    const trace = readTrace((await answer.json()) as RawCall)
    return believe(trace, debtsOf(trace)) ? null : trace
  } catch {
    return null
  }
}
