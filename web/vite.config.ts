import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Connect, type Plugin } from 'vite'

/** `/swap` is `swap/index.html`, and /activity, /maker, /xray, /lab and /docs the same. Without this, Vite's dev server and
 *  preview answer them with the home page; on Vercel the same are rewrites in vercel.json. */
function pagePaths(): Plugin {
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    req.url = req.url?.replace(/^\/(swap|activity|maker|xray|lab|docs)\/?(?=\?|$)/, '/$1/index.html')
    next()
  }
  return {
    name: 'page-paths',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  }
}

/** Tests only: build against another deployments file, one with a faucet in it (D-86). `scripts/budget.ts` fails a
 *  build that holds a faucet the real file does not record. */
function deploymentsFrom(path: string): Plugin {
  return {
    name: 'deployments-from',
    enforce: 'pre',
    resolveId: (source) => (source.endsWith('deployments/unichain.json') ? path : null),
  }
}
const otherDeployments = process.env.CONFLUENCE_DEPLOYMENTS

/** history.json is the committed record of the hook's events and grows with every swap. The pages use only `demo`, the
 *  two swaps they tell about, so that is all a build takes (D-97). */
const historyDemoOnly: Plugin = {
  name: 'history-demo-only',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('src/data/history.json')) return null
    return { code: JSON.stringify({ demo: (JSON.parse(code) as { demo: unknown }).demo }), map: null }
  },
}

/** Two parts of deployments/unichain.json that no page reads, and that no page may carry: the setup transactions and the
 *  constructor arguments. A build whose JavaScript still names one of them fails, so code that needs one cannot ship
 *  without it. `other` is the file a test build reads in its place. */
function trimmedDeployments(other?: string): Plugin {
  const unused = ['setupTxs', 'constructorArgs']
  return {
    name: 'trimmed-deployments',
    enforce: 'pre',
    transform(code, id) {
      if (id !== other && !id.endsWith('deployments/unichain.json')) return null
      return { code: JSON.stringify(JSON.parse(code, (key, value) => (unused.includes(key) ? undefined : value))), map: null }
    },
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        const named = file.type === 'chunk' && unused.find((name) => file.code.includes(name))
        if (named) this.error(`${file.fileName} names ${named}, which is left out of deployments/unichain.json`)
      }
    },
  }
}

/** viem's offchain lookup (CCIP read) is left out of every bundle: none of our contracts use it (D-108). The stub's
 *  signature is not hex, so no revert data ever matches it; scripts/budget.ts fails a build that holds the real one. */
function noOffchainLookup(): Plugin {
  const stub = '\0no-offchain-lookup'
  const unused = "() => { throw new Error('offchain lookup is left out') }"
  return {
    name: 'no-offchain-lookup',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.endsWith('ccip.js')) return null
      const found = await this.resolve(source, importer, { ...options, skipSelf: true })
      return found?.id.endsWith('/viem/_esm/utils/ccip.js') ? stub : null
    },
    load: (id) => id !== stub ? null : [
      "export const offchainLookupSignature = 'none'",
      'export const offchainLookupAbiItem = undefined',
      `export const offchainLookup = ${unused}`,
      `export const ccipRequest = ${unused}`,
    ].join('\n'),
  }
}

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const FIRST = {
  home: page('index.html'), swap: page('swap/index.html'), activity: page('activity/index.html'), maker: page('maker/index.html'),
}
/** /xray, /lab and /docs are built apart (`vite build --mode inside`), into the same folder: in one build the shared chunks
 *  are cut differently, and /activity and /maker pass their limits with no change to either (D-136). */
const INSIDE = { xray: page('xray/index.html'), lab: page('lab/index.html'), docs: page('docs/index.html') }

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => ({
  plugins: [
    react(), tailwindcss(), pagePaths(), historyDemoOnly, trimmedDeployments(otherDeployments), noOffchainLookup(),
    ...(otherDeployments ? [deploymentsFrom(otherDeployments)] : []),
  ],
  // Seven pages and no router (D-74): no fallback to the home page for unknown paths.
  appType: 'mpa',
  // The manifest is what scripts/budget.ts counts each page's files from.
  build: {
    ...(mode === 'inside' ? { emptyOutDir: false, manifest: '.vite/inside.json' } : { manifest: true }),
    // The dev server serves every page; a build takes its own set.
    rollupOptions: { input: command === 'serve' ? { ...FIRST, ...INSIDE } : mode === 'inside' ? INSIDE : FIRST },
  },
  // Addresses come from ../deployments/unichain.json, outside the web root.
  server: { fs: { allow: ['..'] } },
}))
