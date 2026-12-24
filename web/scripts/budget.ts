// Runs after `vite build`: the sizes each page is allowed, and what must never be in a bundle. Exits non-zero otherwise.
// Run: pnpm --dir web build  (or: tsx scripts/budget.ts [outDir])
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

/** Per page: its entry and everything it imports, lazy chunks included (D-82). */
const PAGES = { 'index.html': 146_000, 'swap/index.html': 185_000 }
const FONTS = 90_000

const dist = process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url))
const files = readdirSync(dist, { recursive: true, encoding: 'utf8' })
  .map((name) => ({ name, path: `${dist}/${name}` }))
  .filter((f) => statSync(f.path).isFile())

// The repo's test keys (anvil's public ones), read from the one committed file that may hold them.
const keys = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8')
  .match(/(?<==0x)[0-9a-fA-F]{64}/g) ?? []
const banned = ['alchemy', '__TRADER_KEY__', 'PRIVATE_KEY', ...keys]

// A faucet in the bundle must be the recorded one: a test build with its own never passes for the real one.
const deployments = JSON.parse(readFileSync(new URL('../../deployments/unichain.json', import.meta.url), 'utf8')) as {
  demo: { faucet?: { address: string } }
}
const testFaucets = ['0xfafafafafafafafafafafafafafafafafafafafa'].filter((a) => a !== deployments.demo.faucet?.address)

// Only `demo` of the history goes into a page (D-97): the record grows with every swap, the page must not.
const history = JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as {
  schema: string
  events: { tx: string }[]
  demo: Record<string, { tx: string }>
}
const recorded = readFileSync(new URL('../../deployments/unichain.json', import.meta.url), 'utf8')
const shown = new Set(Object.values(history.demo).map((s) => s.tx))
const unshown = [history.schema, ...history.events.map((e) => e.tx).filter((tx) => !shown.has(tx) && !recorded.includes(tx))]

const problems: string[] = []
let fonts = 0
for (const file of files) {
  const bytes = readFileSync(file.path)
  if (file.name.endsWith('.woff2')) fonts += bytes.length
  const text = bytes.toString('latin1').toLowerCase()
  for (const word of banned)
    if (text.includes(word.toLowerCase())) problems.push(`${file.name} contains ${word.length > 20 ? 'an anvil key' : word}`)
  for (const address of testFaucets)
    if (text.includes(address)) problems.push(`${file.name} holds a test faucet’s address`)
  // viem's offchain lookup is left out of every bundle (D-108); this is the selector of its `OffchainLookup` error.
  if (text.includes('0x556f1830')) problems.push(`${file.name} holds viem’s offchain lookup`)
  if (unshown.some((mark) => text.includes(mark.toLowerCase()))) problems.push(`${file.name} holds the history’s events`)
}

interface Chunk { file: string; imports?: string[]; dynamicImports?: string[] }
const manifest = JSON.parse(readFileSync(`${dist}/.vite/manifest.json`, 'utf8')) as Record<string, Chunk>

/** The JavaScript files a page can load. */
function filesOf(entry: string): string[] {
  const seen = new Set<string>()
  const queue = [entry]
  while (queue.length) {
    const key = queue.pop()!
    if (seen.has(key)) continue
    seen.add(key)
    const chunk = manifest[key]
    if (!chunk) {
      problems.push(`the manifest has no ${key}`)
      continue
    }
    queue.push(...(chunk.imports ?? []), ...(chunk.dynamicImports ?? []))
  }
  return [...seen].flatMap((key) => (manifest[key]?.file.endsWith('.js') ? [manifest[key].file] : []))
}

const sizes: string[] = []
for (const [page, limit] of Object.entries(PAGES)) {
  const own = filesOf(page)
  const bytes = own.reduce((sum, file) => sum + gzipSync(readFileSync(`${dist}/${file}`)).length, 0)
  if (bytes === 0) problems.push(`nothing to measure for ${page}`)
  if (bytes > limit) problems.push(`${page}: JavaScript is ${bytes} B gzip, over ${limit}`)
  // No wallet code on the home page (D-74).
  if (page === 'index.html')
    for (const file of own)
      if (readFileSync(`${dist}/${file}`, 'utf8').includes('eth_sendTransaction')) problems.push(`${file}, on the home page, can send a transaction`)
  sizes.push(`${page} ${bytes} B (limit ${limit})`)
}
if (keys.length === 0) problems.push('.env.example has no key to look for')
if (fonts === 0) problems.push(`no fonts in ${dist}`)
if (fonts > FONTS) problems.push(`fonts are ${fonts} B, over ${FONTS}`)

console.log(`JavaScript gzip: ${sizes.join(', ')}; fonts ${fonts} B (limit ${FONTS}); ${files.length} files checked`)
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
