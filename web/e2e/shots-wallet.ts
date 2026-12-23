// Every wallet state of /swap from fixtures (states.html), into screenshots/wallet/ (git-ignored): the first screen at
// 1520x730 and 390x844, and the whole page in full/. Run: pnpm --dir web exec tsx e2e/shots-wallet.ts
import { mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launch } from './browser.ts'
import { STATES, type StateName } from './stateNames.ts'

const SIZES = [{ width: 1520, height: 730 }, { width: 390, height: 844 }]
/** The states that are about no wallet at all. */
const NOT_A_WALLET: StateName[] = ['No wallet', 'Rehearsing', 'Rehearsed', 'Maker out', 'Too much', 'Exact output', 'Past the end']
const states = STATES.filter((s) => !NOT_A_WALLET.includes(s))
const root = fileURLToPath(new URL('..', import.meta.url))
const shots = fileURLToPath(new URL('../screenshots/wallet/', import.meta.url))
rmSync(shots, { recursive: true, force: true })
mkdirSync(`${shots}full/`, { recursive: true })
const server = await createServer({ root, logLevel: 'warn', server: { port: 4176, strictPort: true } })
await server.listen()
const browser = await launch()

for (const size of SIZES) {
  const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => console.log(e.message))
  // tsx names functions with a helper the page does not have.
  await page.addInitScript('globalThis.__name = (f) => f')
  for (const [i, state] of states.entries()) {
    await page.goto(`http://localhost:4176/e2e/states.html?s=${encodeURIComponent(state)}`)
    await page.locator('.go').first().waitFor()
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page.waitForTimeout(1200)
    const file = `${size.width}x${size.height}-${String(i + 1).padStart(2, '0')}-${state.toLowerCase().replaceAll(' ', '-')}.png`
    await page.screenshot({ path: `${shots}${file}` })
    await page.screenshot({ path: `${shots}full/${file}`, fullPage: true })
  }
  await page.close()
}
console.log(`${states.length} states at ${SIZES.length} sizes in ${shots}`)
await browser.close()
await server.close()
