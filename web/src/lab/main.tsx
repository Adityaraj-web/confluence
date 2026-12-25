import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Frame from '../activity/Frame.tsx'
import { readTx } from '../activity/list.ts'
import { loadRecord } from '../activity/load.ts'
import type { Hex } from '../chain/reader.ts'
import LabPage, { type Check } from './LabPage.tsx'
import { opening, startFrom, type Start } from './model.ts'
import { check } from './run.ts'
import './lab.css'

const root = createRoot(document.getElementById('root')!)
const ask: Check = (state, split) => check(state, split)
const show = (start: Start) => root.render(<StrictMode><LabPage start={start} check={ask} /></StrictMode>)

// Only `?tx=` needs the record: without it the lab opens on the pool as it opened, with nothing to fetch.
const tx = readTx(location.search) as Hex | null
if (!tx) show(opening())
else {
  root.render(
    <Frame at="lab">
      <main id="lab" className="loading"><div className="top"><div><h1>Pour a swap in</h1><p className="live" role="status">Reading the record…</p></div></div></main>
    </Frame>,
  )
  // A swap the record does not hold, or that the lab cannot give to the wei, opens on the opening state (D-152).
  loadRecord().then((record) => show(startFrom(record, tx) ?? opening()), () => show(opening()))
}
