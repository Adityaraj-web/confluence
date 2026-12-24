// Every state of /activity and /maker, drawn by the pages' own views from fixtures: `states-log.html?p=maker&s=Name`.
// `window.arrive()` lands a swap on /activity, as a look would. For the screenshots and the browser tests only; it is in
// no page's build.
import { createRoot } from 'react-dom/client'
import ActivityPage, { type Source } from '../src/activity/ActivityPage.tsx'
import { readRecord, type RecordFile } from '../src/log/row.ts'
import type { State } from '../src/log/store.ts'
import { totals } from '../src/log/sums.ts'
import MakerPage from '../src/maker/MakerPage.tsx'
import { activity, made, maker, type ActivityName, type MakerStateName } from '../test/fixtures/logStates.ts'
// As text: the build's plugin keeps only the two told swaps of history.json.
import history from '../src/data/history.json?raw'

const query = new URLSearchParams(location.search)
const page = query.get('p') === 'maker' ? 'maker' : 'activity'
await (page === 'maker' ? import('../src/maker/maker.css') : import('../src/activity/activity.css'))

const record = readRecord(JSON.parse(history) as RecordFile)
const fixture = page === 'maker'
  ? { ...maker(record, (query.get('s') ?? 'In') as MakerStateName), times: record.times! }
  : activity(record, (query.get('s') ?? 'Up to date') as ActivityName)

let state: State = fixture.state
const listeners = new Set<() => void>()
const source: Source = {
  get: () => state,
  subscribe(listener) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  more: async () => {},
}
Object.assign(window, {
  arrive() {
    const row = made(record.registry[0]!.strategyHash, { at: 1_798_102_500, amount: 250 })
    const rows = [row, ...state.rows]
    state = { ...state, rows, totals: totals(rows), found: state.found + 1, arrived: row }
    for (const listener of listeners) listener()
    return row.tx
  },
})

createRoot(document.getElementById('root')!).render(
  page === 'maker'
    ? <MakerPage source={source} record={record} read={fixture.read} search={location.search} />
    : <ActivityPage source={source} record={{ ...record, times: fixture.times }} search={location.search} />,
)
