// Saves the trace of a recorded swap to public/traces/<tx>.json: replayed by drpc, compared with the receipt from
// another endpoint, trimmed, the trader's address replaced (D-137, D-142, D-148). Read-only: nothing is signed or sent.
// Run: pnpm --dir web run traces          (the swaps of the record that have none)
//      pnpm --dir web run traces --all    (every one again)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { RECEIPT_ENDPOINTS, TRACE_ENDPOINT } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { readRecord, type RecordFile } from '../src/log/row.ts'
import { debtsOf } from '../src/xray/debts.ts'
import { believe, readTrace, scrubber, scrubLogs, trim, type RawCall, type RawLog } from '../src/xray/trace.ts'

const folder = new URL('../public/traces/', import.meta.url)
export const traceFile = (tx: string) => new URL(`${tx}.json`, folder)

async function ask(url: string, method: string, params: unknown[]) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000),
  })
  const answer = await response.json() as { result?: unknown; error?: { message: string } }
  if (answer.error || !answer.result) throw new Error(`${new URL(url).host} ${method}: ${answer.error?.message ?? 'nothing'}`)
  return answer.result
}

/** The receipt's logs, from the first endpoint that has them. Never the one that replays. */
export async function receiptLogs(tx: Hex): Promise<RawLog[]> {
  let failure: unknown
  for (const url of RECEIPT_ENDPOINTS) {
    try {
      return ((await ask(url, 'eth_getTransactionReceipt', [tx])) as { logs: RawLog[] }).logs
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

export const replay = (tx: Hex) =>
  ask(TRACE_ENDPOINT, 'debug_traceTransaction', [tx, { tracer: 'callTracer', tracerConfig: { withLog: true } }]) as Promise<RawCall>

/** The trimmed trace and receipt logs of one swap; throws if the replay is not believed. */
export async function traced(tx: Hex) {
  const [raw, logs] = await Promise.all([replay(tx), receiptLogs(tx)])
  const scrub = scrubber(raw)
  const trace = trim(raw, scrub)
  const receipt = scrubLogs(logs, scrub)
  const read = readTrace(trace)
  const doubt = believe(read, debtsOf(read), receipt)
  if (doubt) throw new Error(`the replay is not believed: ${doubt}`)
  return { trace, receipt }
}

/** Writes each trace; returns the transactions left without one. */
export async function saveTraces(txs: readonly Hex[]): Promise<Hex[]> {
  mkdirSync(folder, { recursive: true })
  const left: Hex[] = []
  for (const tx of txs) {
    try {
      writeFileSync(traceFile(tx), JSON.stringify((await traced(tx)).trace) + '\n')
      console.log(`wrote public/traces/${tx}.json`)
    } catch (error) {
      console.log(`no trace for ${tx}: ${(error as Error).message}`)
      left.push(tx)
    }
  }
  return left
}

/** The swaps of the record: one trace a transaction. */
export const recordedSwaps = () => [...new Set(readRecord(
  JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as RecordFile,
).rows.map((r) => r.tx))]

if (import.meta.url === pathToFileURL(process.argv[1]!).href) {
  const all = process.argv.includes('--all')
  const left = await saveTraces(recordedSwaps().filter((tx) => all || !existsSync(traceFile(tx))))
  if (left.length > 0) process.exit(1)
}
