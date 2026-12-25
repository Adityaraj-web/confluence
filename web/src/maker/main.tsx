import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Frame from '../activity/Frame.tsx'
import { loadRecord } from '../activity/load.ts'
import { createLogStore } from '../log/store.ts'
import { createMakerReader } from './makerReader.ts'
import MakerPage from './MakerPage.tsx'
import './maker.css'

const root = createRoot(document.getElementById('root')!)
/** The page's frame, while there is no record to draw. */
const bare = (words: string) => root.render(
  <Frame at="maker">
    <main><div className="top"><div><h1>The maker’s side</h1><p className="who" role="status">{words}</p></div></div></main>
  </Frame>,
)

bare('Reading the record…')
loadRecord().then((record) => {
  const store = createLogStore(record, { maker: createMakerReader() })
  root.render(
    <StrictMode>
      <MakerPage source={store} record={record} search={location.search} />
    </StrictMode>,
  )
  store.start()
}, () => bare('The record didn’t load. Reload the page.'))
