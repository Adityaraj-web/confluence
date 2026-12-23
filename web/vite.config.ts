import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Connect, type Plugin } from 'vite'

/** `/swap` is `swap/index.html`. Without this, Vite's dev server and preview answer it with the home page;
 *  on Vercel the same is a rewrite in vercel.json. */
function swapPath(): Plugin {
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    req.url = req.url?.replace(/^\/swap\/?(?=\?|$)/, '/swap/index.html')
    next()
  }
  return {
    name: 'swap-path',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  }
}

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), swapPath()],
  // Two pages and no router (D-74): no fallback to the home page for unknown paths.
  appType: 'mpa',
  // The manifest is what scripts/budget.ts counts each page's files from.
  build: { manifest: true, rollupOptions: { input: { home: page('index.html'), swap: page('swap/index.html') } } },
  // Addresses come from ../deployments/unichain.json, outside the web root.
  server: { fs: { allow: ['..'] } },
})
