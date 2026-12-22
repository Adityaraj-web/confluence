// Checkpoint screenshots: our built page beside the reference, at the three sizes, into screenshots/ (git-ignored).
// Run after `pnpm build`: pnpm --dir web exec tsx e2e/shots.ts c1
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { launch, REFERENCE } from './browser.ts'

const SIZES = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]
const tag = process.argv[2] ?? 'shot'
const root = fileURLToPath(new URL('..', import.meta.url))
const out = fileURLToPath(new URL('../screenshots/', import.meta.url))
mkdirSync(out, { recursive: true })

const server = await preview({ root, logLevel: 'warn', preview: { port: 4175, strictPort: true } })
const browser = await launch()
for (const size of SIZES) {
  const name = `${size.width}x${size.height}`
  const images: string[] = []
  for (const [who, url] of [['reference', `${REFERENCE}?still`], ['build', 'http://localhost:4175/']] as const) {
    const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`${who} ${name}: ${m.text()}`) })
    page.on('pageerror', (e) => console.log(`${who} ${name}: ${e.message}`))
    await page.goto(url)
    await page.evaluate('document.fonts.ready')
    await page.waitForTimeout(600)
    images.push((await page.screenshot({ path: `${out}${tag}-${name}-${who}.png` })).toString('base64'))
    await page.close()
  }
  // Side by side: the reference on the left.
  const page = await browser.newPage({ viewport: { width: size.width * 2 + 16, height: size.height } })
  await page.setContent(`<body style="margin:0;background:#000;display:flex;gap:16px">${
    images.map((i) => `<img width="${size.width}" height="${size.height}" src="data:image/png;base64,${i}">`).join('')}</body>`)
  await page.screenshot({ path: `${out}${tag}-${name}-side-by-side.png` })
  await page.close()
}
const debug = await browser.newPage({ viewport: SIZES[0] })
await debug.goto('http://localhost:4175/?debug')
await debug.waitForTimeout(4000)
await debug.screenshot({ path: `${out}${tag}-debug.png` })
console.log(await debug.locator('.debug').innerText())
await browser.close()
server.httpServer.close()
