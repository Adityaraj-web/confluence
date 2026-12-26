import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Frame from '../activity/Frame.tsx'
import DocsPage from './DocsPage.tsx'
import './docs.css'

createRoot(document.getElementById('root')!).render(<StrictMode><Frame at="docs"><DocsPage /></Frame></StrictMode>)
