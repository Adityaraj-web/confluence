// Checkpoint screenshots of C3, into screenshots/ (git-ignored): the full page, the four stages of the scene and the
// gauge inside and past its limit, all read from Unichain. Also writes the README's picture, docs/site-home.png. Run after `pnpm build`:
// pnpm --dir web exec tsx e2e/shots-c3.ts
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { preview } from 'vite'
import { layout } from '../src/river/geometry.ts'
import { measure } from '../src/river/measure.ts'
import { launch } from './browser.ts'

const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }]
const root = fileURLToPath(new URL('..', import.meta.url))
const shots = fileURLToPath(new URL('../screenshots/', import.meta.url))
mkdirSync(shots, { recursive: true })
const server = await preview({ root, logLevel: 'warn', preview: { port: 4179, strictPort: true } })
const browser = await launch()

const scrollAndWait = async (page: Page, y: number) => {
  await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), Math.round(y))
  await page.waitForTimeout(1200)
}

for (const size of SIZES) {
  const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => console.log(e.message))
  // tsx names functions with a helper the page does not have.
  await page.addInitScript('globalThis.__name = (f) => f')
  await page.goto('http://localhost:4179/')
  await page.locator('.quote .src').filter({ hasText: 'Read from the contract' }).waitFor({ timeout: 30_000 })
  const at = `${size.width}x${size.height}`
  if (size.width === 1440) {
    await page.waitForTimeout(1500)
    await page.screenshot({ path: fileURLToPath(new URL('../../docs/site-home.png', import.meta.url)) })
  }

  const { island } = layout(await page.evaluate(measure))
  for (const [i, fraction] of [0.06, 0.4, 0.7, 0.97].entries()) {
    await scrollAndWait(page, island.top + island.height * fraction - size.height * 0.52)
    await page.screenshot({ path: `${shots}c3-scene-${i + 1}-${at}.png` })
  }

  const guard = await page.locator('#guard').boundingBox()
  const top = guard!.y + await page.evaluate(() => scrollY)
  await scrollAndWait(page, top + (size.width > 820 ? 0 : 80))
  console.log(`${at}: ${await page.locator('#verdict').innerText()}`)
  await page.screenshot({ path: `${shots}c3-gauge-inside-${at}.png` })
  await page.locator('#try').fill('2.6')
  await page.waitForTimeout(800)
  console.log(`${at}: ${await page.locator('#verdict').innerText()}`)
  await page.screenshot({ path: `${shots}c3-gauge-past-${at}.png` })

  // A full page: the canvas is only a window tall, so the window is made as tall as the page.
  await page.locator('#try').blur()
  await scrollAndWait(page, 0)
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  console.log(`${at}: page ${height} px`)
  const hero = (await page.locator('.hero').boundingBox())!.height
  await page.addStyleTag({ content: `.hero { min-height: ${hero}px !important } footer { min-height: ${
    (await page.locator('footer').boundingBox())!.height}px !important }` })
  await page.setViewportSize({ width: size.width, height })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${shots}c3-full-${at}.png` })
  await page.close()
}
await browser.close()
server.httpServer.close()
