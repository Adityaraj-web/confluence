// Runs after `vite build`: the sizes each page is allowed, and what must never be in a bundle. Exits non-zero otherwise.
// Run: pnpm --dir web build  (or: tsx scripts/budget.ts [outDir])
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

/** Per page: its entry and everything it imports, lazy chunks included (D-82). */
const PAGES = {
  'index.html': 146_000, 'swap/index.html': 185_000, 'activity/index.html': 130_000, 'maker/index.html': 130_000,
  'xray/index.html': 130_000, 'lab/index.html': 130_000, 'docs/index.html': 85_000,
}
/** The three pages of the second build (D-136). No wallet code in any. */
const INSIDE = ['xray/index.html', 'lab/index.html', 'docs/index.html']
/** A committed trace, gzipped. One file a swap, asked for by /xray alone, never part of the JavaScript. */
const TRACE = 8_000
const isTrace = (name: string) => /^traces\/0x[0-9a-f]{64}\.json$/.test(name)
const FONTS = 90_000
/** The record of /activity and /maker: its own file, the only one that holds the history's events. Gzipped. */
const RECORD = 60_000
const isRecord = (name: string) => /^assets\/history-[\w-]+\.json$/.test(name)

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
  if (!isRecord(file.name) && unshown.some((mark) => text.includes(mark.toLowerCase()))) problems.push(`${file.name} holds the history’s events`)
}
const records = files.filter((f) => isRecord(f.name))
const record = records.length === 1 ? gzipSync(readFileSync(records[0]!.path)).length : 0
if (records.length !== 1) problems.push(`${records.length} record files; there must be one`)
if (record > RECORD) problems.push(`the record is ${record} B gzip, over ${RECORD}`)

const traces = files.filter((f) => isTrace(f.name))
let largest = 0
for (const file of traces) {
  const bytes = gzipSync(readFileSync(file.path)).length
  largest = Math.max(largest, bytes)
  if (bytes > TRACE) problems.push(`${file.name} is ${bytes} B gzip, over ${TRACE}`)
}
// A trace's first call holds the router's calldata, its deadline and amounts: no JavaScript may hold it.
const calldata = traces.map((f) => (JSON.parse(readFileSync(f.path, 'utf8')) as { input: string }).input.toLowerCase())
for (const file of files.filter((f) => f.name.endsWith('.js'))) {
  const code = readFileSync(file.path, 'utf8').toLowerCase()
  if (calldata.some((input) => code.includes(input.slice(0, 600)))) problems.push(`${file.name} holds a trace`)
}

interface Chunk { file: string; imports?: string[]; dynamicImports?: string[] }
type Manifest = Record<string, Chunk>
const manifests = ['manifest', 'inside'].map((name) => JSON.parse(readFileSync(`${dist}/.vite/${name}.json`, 'utf8')) as Manifest)

/** The JavaScript files a page can load. */
function filesOf(entry: string): string[] {
  // Each build has its own manifest, and a page is in one of them.
  const manifest = manifests.find((m) => m[entry]) ?? {}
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
  // Wallet code only on /swap (D-74), and no WebGL on the record's pages.
  if (page !== 'swap/index.html')
    for (const file of own) {
      const code = readFileSync(`${dist}/${file}`, 'utf8')
      if (code.includes('eth_sendTransaction')) problems.push(`${file}, on ${page}, can send a transaction`)
      if (page !== 'index.html' && /getContext\(.{0,3}webgl/i.test(code)) problems.push(`${file}, on ${page}, draws with WebGL`)
      if (INSIDE.includes(page) && /eth_requestAccounts|eth_signTypedData|wallet_switchEthereumChain/.test(code))
        problems.push(`${file}, on ${page}, holds wallet code`)
    }
  sizes.push(`${page} ${bytes} B (limit ${limit})`)
}
if (keys.length === 0) problems.push('.env.example has no key to look for')
if (fonts === 0) problems.push(`no fonts in ${dist}`)
if (fonts > FONTS) problems.push(`fonts are ${fonts} B, over ${FONTS}`)

console.log(`JavaScript gzip: ${sizes.join(', ')}; record ${record} B (limit ${RECORD}); ${traces.length} traces, largest ${largest} B (limit ${TRACE}); fonts ${fonts} B (limit ${FONTS}); ${files.length} files checked`)
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
