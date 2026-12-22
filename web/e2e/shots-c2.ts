// Checkpoint screenshots of the quote's states, into screenshots/ (git-ignored). Normal, runs dry, too big and a
// 1 mUSDC maker-out are read from Unichain; the maker outside its price limit needs the mocked chain; offline has
// every request blocked. Run after `pnpm build`: pnpm --dir web exec tsx e2e/shots-c2.ts
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { launch } from './browser.ts'
import { Chain, out } from './chain.ts'

const SIZES = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]
const STATES = [
  { name: 'normal', type: null },
  { name: 'runs-dry', type: '2000' },
  { name: 'too-big', type: '5000' },
  { name: 'maker-out-live-1', type: '1' },
  { name: 'maker-out-band-mocked', type: '1112', mock: () => new Chain((t) => (t === 1112 ? out(2, 1_112_000_000n) : {})) },
  { name: 'offline', type: null, blocked: true },
]
const root = fileURLToPath(new URL('..', import.meta.url))
const out_ = fileURLToPath(new URL('../screenshots/', import.meta.url))
mkdirSync(out_, { recursive: true })
const server = await preview({ root, logLevel: 'warn', preview: { port: 4179, strictPort: true } })
const browser = await launch()
for (const state of STATES) {
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
    page.on('pageerror', (e) => console.log(`${state.name}: ${e.message}`))
    if (state.blocked) await page.route((u) => u.hostname !== 'localhost', (r) => r.abort())
    if (state.mock) await state.mock().attach(page)
    await page.goto('http://localhost:4179/?debug')
    const source = page.locator('.quote .src')
    const settled = state.blocked ? 'didn’t answer' : 'Read from the contract'
    await source.filter({ hasText: settled }).waitFor({ timeout: 30_000 })
    if (state.type !== null) {
      await page.locator('#amt').fill(state.type)
      await page.waitForTimeout(3_000)
    }
    const text = (await page.locator('.quote').innerText()).replace(/\n+/g, ' | ')
    await page.locator('.debug').evaluate((e) => e.remove())
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${out_}c2-${state.name}-${size.width}x${size.height}.png` })
    if (size.width === 1440) console.log(`${state.name}: ${text}`)
    await page.close()
  }
}
await browser.close()
server.httpServer.close()
