import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Frame from '../activity/Frame.tsx'
import { loadRecord } from '../activity/load.ts'
import { load, pickTx } from './load.ts'
import XrayPage, { type Ask } from './XrayPage.tsx'
import './xray.css'

const root = createRoot(document.getElementById('root')!)
/** The page's frame, while there is no record to choose a swap from. */
const bare = (words: string, loading = false, bad = false) => root.render(
  <Frame at="xray">
    <main className={loading ? 'loading' : undefined}><div className="top"><div><h1>Inside one swap</h1><p className={bad ? 'live bad' : 'live'} role="status">{words}</p></div></div></main>
  </Frame>,
)

bare('Reading the record…', true)
loadRecord().then((record) => {
  const tx = pickTx(location.search, record.rows)
  if (!tx) return bare('No swap yet.')
  const recorded = record.rows.filter((r) => r.tx.toLowerCase() === tx)
  const ask: Ask = (from, onAsking) => load(tx, record, { from, onAsking })
  root.render(<StrictMode><XrayPage tx={tx} recorded={recorded} ask={ask} /></StrictMode>)
}, () => bare('The record didn’t load. Reload the page.', false, true))
