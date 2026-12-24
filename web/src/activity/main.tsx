import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createLogStore } from '../log/store.ts'
import ActivityPage from './ActivityPage.tsx'
import Frame from './Frame.tsx'
import { loadRecord } from './load.ts'
import './activity.css'

const root = createRoot(document.getElementById('root')!)
/** The page's frame, while there is no record to draw. */
const bare = (words: string) => root.render(
  <Frame at="activity">
    <main><div className="top"><div><h1>Every swap so far</h1><p className="live" role="status">{words}</p></div></div></main>
  </Frame>,
)

bare('Reading the record…')
loadRecord().then((record) => {
  const store = createLogStore(record)
  root.render(
    <StrictMode>
      <ActivityPage source={store} record={record} search={location.search} />
    </StrictMode>,
  )
  store.start()
}, () => bare('The record didn’t load. Reload the page.'))
