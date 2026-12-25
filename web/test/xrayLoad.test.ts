// Where /xray's swap comes from: the committed trace, or the receipt and the replay. The node here is a stand-in that
// answers from the committed trace and receipt of the 24 December swap, under another transaction's name for the live
// path.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { POOL_ID, RECEIPT_ENDPOINTS, TRACE_ENDPOINT } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { load, pickTx } from '../src/xray/load.ts'
import { TRADER_MARK, type RawLog } from '../src/xray/trace.ts'
import { frozenRecord } from './fixtures/frozen.ts'

const json = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
const RECORDED = frozenRecord.rows.find((r) => r.tx.startsWith('0xbd479a51'))!
const TRACE = readFileSync(new URL(`../public/traces/${RECORDED.tx}.json`, import.meta.url), 'utf8')
const LOGS = json<Record<string, RawLog[]>>('./fixtures/p304/receipts.json')[RECORDED.tx]!
/** A swap the record does not hold, which is the recorded one under another name. */
const NEW: Hex = `0x${'ab'.repeat(32)}`

type Answer = unknown | Error
interface Script {
  receipt?: (url: string) => Answer
  logs?: (url: string) => Answer
  trace?: () => Answer
  file?: () => string | null
}
const receiptOf = (logs: RawLog[] = LOGS) => ({ status: '0x1', blockNumber: `0x${RECORDED.block.toString(16)}`, logs })
const blockLogs = (logs: RawLog[] = LOGS) => logs.map((l, i) => ({
  ...l, blockNumber: `0x${RECORDED.block.toString(16)}`, transactionHash: NEW, logIndex: `0x${i.toString(16)}`,
}))

function node(script: Script = {}) {
  const asked: { url: string; method: string }[] = []
  const answers: Required<Omit<Script, 'file'>> = {
    receipt: () => receiptOf(), logs: () => blockLogs(), trace: () => JSON.parse(TRACE), ...script,
  }
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/traces/')) {
      asked.push({ url, method: 'file' })
      const file = script.file ? script.file() : url.endsWith(`${RECORDED.tx}.json`) ? TRACE : null
      return new Response(file ?? 'not found', { status: file === null ? 404 : 200 })
    }
    const body = JSON.parse(String(init!.body ?? await (input as Request).text())) as { id: number; method: string }
    asked.push({ url: url.replace(/\/$/, ''), method: body.method })
    const found = body.method === 'eth_getTransactionReceipt' ? answers.receipt(url)
      : body.method === 'eth_getLogs' ? answers.logs(url) : answers.trace()
    const answer = found instanceof Error ? { error: { code: -32000, message: found.message } } : { result: found }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...answer }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { asked, fetchFn }
}
const run = (tx: Hex, script?: Script, more = {}) => {
  const stand = node(script)
  return load(tx, frozenRecord, { fetchFn: stand.fetchFn, base: 'http://site', ...more }).then((got) => ({ got, asked: stand.asked }))
}
const silent = () => new Error('not now')

describe('pickTx', () => {
  it('the transaction named, else the newest recorded swap with a maker’s part', () => {
    const newest = [...frozenRecord.rows].reverse().find((r) => r.makerIn > 0n)!.tx
    assert.equal(pickTx(`?tx=${NEW.toUpperCase().replace('0X', '0x')}`, frozenRecord.rows), NEW)
    for (const search of ['', '?tx=nonsense', `?tx=${NEW}ff`]) assert.equal(pickTx(search, frozenRecord.rows), newest, search)
  })
})

describe('load', () => {
  it('a recorded swap comes from its committed trace, and the chain is not asked', async () => {
    const { got, asked } = await run(RECORDED.tx)
    assert.equal(got.kind, 'replayed')
    assert.ok(got.kind === 'replayed' && got.recorded && got.rows[0]!.tx === RECORDED.tx)
    assert.deepEqual(asked.map((a) => a.method), ['file'])
  })
  it('a swap that is not recorded: receipt and logs from one endpoint, the replay from drpc alone', async () => {
    const { got, asked } = await run(NEW)
    assert.ok(got.kind === 'replayed' && !got.recorded)
    assert.deepEqual([got.rows[0]!.paid, got.rows[0]!.got, got.rows[0]!.timestamp], [RECORDED.paid, RECORDED.got, RECORDED.timestamp])
    for (const a of asked) {
      assert.equal(a.url === TRACE_ENDPOINT, a.method === 'debug_traceTransaction', `${a.method} at ${a.url}`)
      if (a.url !== TRACE_ENDPOINT) assert.equal(a.url, RECEIPT_ENDPOINTS[0])
    }
  })
  it('a recorded swap whose trace did not load is asked like any other', async () => {
    const { got, asked } = await run(RECORDED.tx, { file: () => null, logs: () => blockLogs().map((l) => ({ ...l, transactionHash: RECORDED.tx })) })
    assert.equal(got.kind, 'replayed')
    assert.ok(asked.some((a) => a.url === TRACE_ENDPOINT))
  })
  it('the trader’s address is gone from what is drawn', async () => {
    const who = `0x${'9'.repeat(40)}`
    const named = <T>(v: T) => JSON.parse(JSON.stringify(v).replaceAll(TRADER_MARK.slice(2), who.slice(2))) as T
    const { got } = await run(NEW, { trace: () => named(JSON.parse(TRACE)), receipt: () => receiptOf(named(LOGS)), logs: () => blockLogs(named(LOGS)) })
    assert.ok(got.kind === 'replayed')
    const drawn = JSON.stringify(got.trace.calls.map((c) => [c.from, c.to, c.input, c.output])) + JSON.stringify(got.trace.logs)
    assert.ok(!drawn.includes(who.slice(2)), 'the trader is in the page')
  })
  it('drpc silent: the figures, no replay', async () => {
    const { got } = await run(NEW, { trace: silent })
    assert.ok(got.kind === 'silent' && got.rows[0]!.got === RECORDED.got)
  })
  it('a replay that does not match the receipt is not shown', async () => {
    // One log fewer in the receipt than in the replay.
    const { got } = await run(NEW, { receipt: () => receiptOf(LOGS.slice(0, -1)) })
    assert.equal(got.kind, 'doubted')
    assert.equal('trace' in got, false)
  })
  it('one receipt endpoint silent passes to the next; all silent: Unichain did not answer, and no replay', async () => {
    const second = await run(NEW, { receipt: (url) => (url.startsWith(RECEIPT_ENDPOINTS[0]!) ? silent() : receiptOf()) })
    assert.equal(second.got.kind, 'replayed')
    for (const script of [{ receipt: silent }, { logs: silent }]) {
      const { got, asked } = await run(NEW, script)
      assert.equal(got.kind, 'unreached')
      assert.ok(asked.every((a) => a.url === TRACE_ENDPOINT ? a.method === 'debug_traceTransaction' : true))
    }
  })
  it('asking again starts at the next receipt endpoint', async () => {
    const { asked } = await run(NEW, {}, { from: 1 })
    assert.equal(asked.find((a) => a.method === 'eth_getTransactionReceipt')!.url, RECEIPT_ENDPOINTS[1])
  })
  it('no receipt anywhere; a transaction with no swap of this pool', async () => {
    const { got, asked } = await run(NEW, { receipt: () => null })
    assert.equal(got.kind, 'absent')
    assert.equal(asked.filter((a) => a.method === 'eth_getTransactionReceipt').length, RECEIPT_ENDPOINTS.length)
    const elsewhere = LOGS.map((l) => (l.topics[1]?.toLowerCase() === POOL_ID.toLowerCase() ? { ...l, topics: [l.topics[0]!, `0x${'77'.repeat(32)}` as Hex, ...l.topics.slice(2)] } : l))
    assert.equal((await run(NEW, { receipt: () => receiptOf(elsewhere) })).got.kind, 'other')
  })
  it('the row is told as soon as it is known, before the replay', async () => {
    const told: bigint[] = []
    await run(NEW, { trace: silent }, { onAsking: (rows: { got: bigint }[]) => told.push(rows[0]!.got) })
    assert.deepEqual(told, [RECORDED.got])
  })
})
