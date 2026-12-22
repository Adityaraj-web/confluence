// The river keeps clear of every heading, text and control on our own built page, up to a 100% maker share with the
// widest river. test/geometry.test.ts checks the geometry against the reference.
import { expect, test } from '@playwright/test'
import { flowFactor, layout, type Rect } from '../src/river/geometry.ts'
import { measure } from '../src/river/measure.ts'
import { water } from '../test/fixtures/water.ts'

const SIZES = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]

const texts = () => {
  const out: (Rect & { what: string })[] = []
  const add = (what: string, r: DOMRect) => out.push({ what, left: r.left, top: r.top + scrollY, width: r.width, height: r.height })
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent!.trim() || n.parentElement!.closest('footer,.scene,.staff,.tag,.sr,.debug,script,style,svg')) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) add(n.textContent!.trim().slice(0, 40), r)
  }
  for (const el of document.querySelectorAll('main input:not(#try), main button')) add(el.id || el.tagName, el.getBoundingClientRect())
  return out
}

for (const size of SIZES) {
  test(`test_P301_geometry: ${size.width} px, no heading or text of the page sits on water`, async ({ page }) => {
    // Nothing leaves this machine: the page shows its recorded data.
    await page.route((url) => url.hostname !== 'localhost', (route) => route.abort())
    await page.setViewportSize(size)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const geo = layout(await page.evaluate(measure))
    const rects = await page.evaluate(texts)
    expect(rects.some((r) => r.what.startsWith('Recorded at block'))).toBe(true)
    const hits = new Set<string>()
    for (const flow of [flowFactor(50), flowFactor(1000), flowFactor(3000)])
      for (const share of [0, 0.55, 1])
        for (const r of rects)
          for (let y = r.top; y <= r.top + r.height; y += 2)
            for (const [left, right] of water(geo, y, share, flow))
              if (left < r.left + r.width && right > r.left) hits.add(r.what)
    expect([...hits]).toEqual([])
  })
}
