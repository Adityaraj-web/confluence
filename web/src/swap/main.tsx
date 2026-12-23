import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import SwapPage from './SwapPage.tsx'
import './swap.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SwapPage />
  </StrictMode>,
)
