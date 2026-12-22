// Draws the reference's river and ours from the same boxes, share and clock, and counts the pixels that differ.
// Run: pnpm --dir web parity
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { createServer } from 'vite'
import { flowFactor } from '../src/river/geometry.ts'
import { launch, REFERENCE } from './browser.ts'

const SIZES = [{ width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }]
const SHARE = 0.55
const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({ root, logLevel: 'warn', server: { port: 4174, strictPort: true } })
await server.listen()

// The reference's boxes, as its own layout() measures them.
const boxesOf = `(() => {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top + scrollY, width: r.width, height: r.height } }
  const one = (s) => document.querySelector(s)
  return {
    width: document.documentElement.clientWidth, height: document.documentElement.scrollHeight,
    hero: rect(one('.hero')), run: rect(one('.run')), footer: rect(one('footer')),
    sections: [...document.querySelectorAll('section[data-river]:not(.hero)')].map((s) => s.dataset.river === 'scene'
      ? { kind: 'scene', box: rect(one('#scene')) }
      : { kind: s.dataset.river, wide: s.hasAttribute('data-wide'), box: rect(s.querySelector('.left,.right')) }),
  }
})()`

const settle = (page: Page) => page.waitForTimeout(400)
const shot = async (page: Page, y: number) => {
  await page.evaluate(`scrollTo({ top: ${y}, behavior: 'instant' })`)
  await settle(page)
  return (await page.screenshot()).toString('base64')
}
/** The number of pixels that differ by more than 2 in any channel, and the largest difference. */
const compare = (page: Page, a: string, b: string) => page.evaluate(`(async () => {
  const load = (s) => new Promise((done) => { const i = new Image(); i.onload = () => done(i); i.src = 'data:image/png;base64,' + s })
  const data = (i) => { const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data }
  const x = data(await load('${a}')), y = data(await load('${b}'))
  let differ = 0, most = 0
  for (let i = 0; i < x.length; i += 4) {
    const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]))
    if (d > 2) differ++
    most = Math.max(most, d)
  }
  return { differ, most, pixels: x.length / 4 }
})()`) as Promise<{ differ: number; most: number; pixels: number }>

const browser = await launch()
let total = 0
for (const size of SIZES) {
  const reference = await browser.newPage({ viewport: size })
  await reference.goto(`${REFERENCE}?still`)
  await reference.evaluate('document.fonts.ready')
  await settle(reference)
  await reference.evaluate(`layout(); view.share = view.toShare = ${SHARE}; view.flow = view.toFlow = ${flowFactor(1000)}; placeTags(); dirty = true`)
  await reference.addStyleTag({ content: 'header,main,footer{visibility:hidden}.float,.gate,.staff,.cap{display:none!important}' })
  const boxes = await reference.evaluate(boxesOf)

  const ours = await browser.newPage({ viewport: size })
  await ours.addInitScript(`window.parity = ${JSON.stringify({ boxes, share: SHARE, flow: flowFactor(1000) })}`)
  await ours.goto('http://localhost:4174/e2e/parity.html')
  await ours.waitForSelector('canvas[data-drawn]')

  const height = (boxes as { height: number }).height
  for (const y of [0, Math.round(height * 0.3), Math.round(height * 0.55), height - size.height]) {
    const result = await compare(reference, await shot(reference, y), await shot(ours, y))
    total += result.differ
    console.log(`${size.width}x${size.height} scrolled to ${y}: ${result.differ} of ${result.pixels} pixels differ (largest difference ${result.most})`)
  }
  await reference.close()
  await ours.close()
}
await browser.close()
await server.close()
console.log(`total differing pixels: ${total}`)
