// Every state of /xray, drawn by the page's own view from fixtures: `states-xray.html?s=Name`. For the screenshots and
// the browser tests only; it is in no page's build.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { readRecord, type RecordFile } from '../src/log/row.ts'
import XrayPage, { type Ask } from '../src/xray/XrayPage.tsx'
import type { RawCall } from '../src/xray/trace.ts'
import '../src/xray/xray.css'
import history from '../test/fixtures/history-c4.json?raw'
import { given, RECORDED, rowOf, type StateName } from '../test/fixtures/p304/states.ts'

const made = import.meta.glob<RawCall>(
  ['../test/fixtures/p304/three.json', '../test/fixtures/p304/refused.json', '../test/fixtures/p304/refused-out.json', '../test/fixtures/p304/last-refused.json'],
  { eager: true, import: 'default' })
const name = (new URLSearchParams(location.search).get('s') ?? 'Recorded') as StateName
const { rows } = readRecord(JSON.parse(history) as RecordFile)
// The committed traces are the site's own files: fetched, as the page fetches them.
const committed = new Map<string, RawCall>()
for (const start of Object.values(RECORDED)) {
  const { tx } = rowOf(rows, start)
  committed.set(tx, (await (await fetch(`/traces/${tx}.json`)).json()) as RawCall)
}
const raw = (file: string): RawCall => structuredClone(committed.get(file) ?? made[`../test/fixtures/p304/${file}.json`]!)

const state = given(name, raw, rows)
const ask: Ask = (_, onAsking) => {
  if (state.asking) onAsking(state.asking)
  return state.answer ? Promise.resolve(state.answer) : new Promise(() => {})
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><XrayPage tx={state.tx} recorded={state.recorded} ask={ask} /></StrictMode>,
)
