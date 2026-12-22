// Runs after `vite build`: the sizes P3-01 allows, and what must never be in a bundle. Exits non-zero otherwise.
// Run: pnpm --dir web build  (or: tsx scripts/budget.ts [outDir])
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { bytesToHex } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'

const JS_GZIP = 170_000
const FONTS = 90_000

const dist = process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url))
const files = readdirSync(dist, { recursive: true, encoding: 'utf8' })
  .map((name) => ({ name, path: `${dist}/${name}` }))
  .filter((f) => statSync(f.path).isFile())

// Anvil's ten public test keys, derived rather than written here.
const keys = Array.from({ length: 10 }, (_, addressIndex) =>
  bytesToHex(mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex })
    .getHdKey().privateKey!).slice(2))
const banned = ['alchemy', '__TRADER_KEY__', 'PRIVATE_KEY', ...keys]

const problems: string[] = []
let js = 0
let fonts = 0
for (const file of files) {
  const bytes = readFileSync(file.path)
  if (file.name.endsWith('.js')) js += gzipSync(bytes).length
  if (file.name.endsWith('.woff2')) fonts += bytes.length
  const text = bytes.toString('latin1').toLowerCase()
  for (const word of banned)
    if (text.includes(word.toLowerCase())) problems.push(`${file.name} contains ${word.length > 20 ? 'an anvil key' : word}`)
}
if (js === 0 || fonts === 0) problems.push(`nothing to measure in ${dist}`)
if (js > JS_GZIP) problems.push(`JavaScript is ${js} B gzip, over ${JS_GZIP}`)
if (fonts > FONTS) problems.push(`fonts are ${fonts} B, over ${FONTS}`)

console.log(`JavaScript ${js} B gzip (limit ${JS_GZIP}), fonts ${fonts} B (limit ${FONTS}), ${files.length} files checked`)
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
