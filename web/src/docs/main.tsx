import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Frame from '../activity/Frame.tsx'
import '../activity/activity.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode><Frame at="docs"><main id="docs"><h1>How one swap works</h1></main></Frame></StrictMode>,
)
