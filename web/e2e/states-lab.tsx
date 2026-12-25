// Every state of /lab, drawn by the page's own view from fixtures: `states-lab.html?s=Name`. For the screenshots and
// the browser tests only; it is in no page's build.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import LabPage from '../src/lab/LabPage.tsx'
import type { RecordFile } from '../src/log/row.ts'
import '../src/lab/lab.css'
import history from '../test/fixtures/history-c4.json?raw'
import { given, type StateName } from '../test/fixtures/p304/lab-states.ts'

const name = (new URLSearchParams(location.search).get('s') ?? 'Opening day') as StateName
const { start, initial, check } = given(name, JSON.parse(history) as RecordFile)

createRoot(document.getElementById('root')!).render(
  <StrictMode><LabPage start={start} initial={initial} check={check} /></StrictMode>,
)
