// Runs the approved reference page at each checked width and records (1) the boxes its layout() measures, (2) the
// geometry it computes from them, and (3) where its text and controls sit. test/geometry.test.ts feeds (1) to
// geometry.ts and requires (2). (3) is kept as a record; clearance is measured on our own page (geometry.spec.ts).
// Run: pnpm --dir web exec tsx e2e/reference-boxes.ts
import { writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const SIZES = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]
const SOURCE_LINE = 'Recorded at block 67,182,749 on 22 December 2026. Test tokens, no value.'
const reference = new URL('../../docs/design/p3-01-home.html', import.meta.url).href

// Passed as a string so the bundler adds nothing to it; it reads the reference's own `geo` and `isle`.
const measure = `(() => {
  const sy = scrollY
  const rect = (r) => ({ left: r.left, top: r.top + sy, width: r.width, height: r.height })
  const box = (sel) => rect(document.querySelector(sel).getBoundingClientRect())
  const sections = [...document.querySelectorAll('section[data-river]:not(.hero)')].map((s) =>
    s.dataset.river === 'scene'
      ? { kind: 'scene', box: box('#scene') }
      : { kind: s.dataset.river, wide: s.hasAttribute('data-wide'), box: rect(s.querySelector('.left,.right').getBoundingClientRect()) })
  const text = []
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement
    if (!n.textContent.trim() || el.closest('footer,.scene,.staff,.tag,.sr,script,style,svg')) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) text.push({ what: n.textContent.trim().slice(0, 40), ...rect(r) })
  }
  for (const el of document.querySelectorAll('main input:not(#try), main button'))
    text.push({ what: el.id || el.tagName, ...rect(el.getBoundingClientRect()) })
  return {
    boxes: { width: document.documentElement.clientWidth, height: document.documentElement.scrollHeight,
      hero: box('.hero'), run: box('.run'), sections, footer: box('footer') },
    expected: { width: geo.W, height: geo.H, small: geo.small, y0: geo.y0, points: geo.P, sea: geo.sea, trib: geo.trib,
      island: { a: isle.a, b: isle.b, g: isle.g, top: isle.top, height: isle.h } },
    text,
  }
})()`

const browser = await chromium.launch()
const out: Record<string, unknown> = {}
for (const size of SIZES) {
  const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
  await page.goto(reference)
  // The reference's source line is a prototype's note, which the site does not port; measure with the site's line.
  await page.evaluate(`document.getElementById('src').textContent = ${JSON.stringify(SOURCE_LINE)}`)
  await page.evaluate('document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => r(layout()))))')
  out[size.width] = await page.evaluate(measure)
  await page.close()
}
await browser.close()
writeFileSync(new URL('../test/fixtures/reference-geometry.json', import.meta.url), JSON.stringify(out, null, 1) + '\n')
console.log('wrote test/fixtures/reference-geometry.json')
