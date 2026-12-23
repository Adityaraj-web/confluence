// C1's screenshots, into screenshots/swap/ (git-ignored), at the spec's four sizes: the page on live Unichain quotes
// in both modes, and every state from fixtures (states.html). Run: pnpm --dir web exec tsx e2e/shots-swap.ts
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launch } from './browser.ts'
import { STATES } from './stateNames.ts'

const SIZES = [{ width: 1520, height: 730 }, { width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]
const root = fileURLToPath(new URL('..', import.meta.url))
const shots = fileURLToPath(new URL('../screenshots/swap/', import.meta.url))
mkdirSync(shots, { recursive: true })
const server = await createServer({ root, logLevel: 'warn', server: { port: 4176, strictPort: true } })
await server.listen()
const browser = await launch()

for (const size of SIZES) {
  const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => console.log(e.message))
  // tsx names functions with a helper the page does not have.
  await page.addInitScript('globalThis.__name = (f) => f')
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page.waitForTimeout(1500)
    const file = `${size.width}x${size.height}-${name.toLowerCase().replaceAll(' ', '-')}.png`
    await page.screenshot({ path: `${shots}${file}`, fullPage: true })
    console.log(file)
  }
  const live = async (name: string, then?: () => Promise<void>) => {
    await page.goto('http://localhost:4176/swap')
    await page.locator('.stamp').filter({ hasText: 'Read from the contract' }).waitFor({ timeout: 30_000 })
    await then?.()
    console.log(await page.locator('.gain').textContent(), '|', await page.locator('.stamp').textContent())
    await shot(name)
  }
  await live('live exact input')
  await live('live exact output', async () => {
    await page.locator('#b').fill('975')
    await page.locator('.slip').filter({ hasText: 'You pay at most' }).waitFor({ timeout: 30_000 })
  })
  // The four rehearsals, pressed on the built page against Unichain.
  for (const [name, pay, mode] of [['pay-musdc', 'mUSDC', 'in'], ['pay-mmumb', 'mMUMB', 'in'], ['get-mmumb', 'mUSDC', 'out'], ['get-musdc', 'mMUMB', 'out']] as const) {
    await page.goto(`http://localhost:4176/swap?pay=${pay}&amount=1000`)
    await page.locator('.stamp').filter({ hasText: 'Read from the contract' }).waitFor({ timeout: 30_000 })
    if (mode === 'out') await page.locator('#b').fill('1000')
    await page.locator('.go:not([aria-disabled])').click()
    await page.locator('aside h2').filter({ hasText: 'Rehearsed' }).waitFor({ timeout: 30_000 })
    console.log(size.width, name, '|', (await page.locator('dl.slip dd').allTextContents()).join(' · '), '|', await page.locator('.stamp').textContent())
    await shot(`live rehearsed ${name}`)
  }
  for (const state of STATES) {
    await page.goto(`http://localhost:4176/e2e/states.html?s=${encodeURIComponent(state)}`)
    await page.locator('.go').waitFor()
    await shot(state)
  }
  await page.close()
}
await browser.close()
await server.close()
