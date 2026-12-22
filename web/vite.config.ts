import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Addresses come from ../deployments/unichain.json, outside the web root.
  server: { fs: { allow: ['..'] } },
})
