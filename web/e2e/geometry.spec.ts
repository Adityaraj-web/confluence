// The river keeps clear of every heading, text and control on our own built page, up to a 100% maker share with the
// widest river. test/geometry.test.ts checks the geometry against the reference.
import { expect, test } from '@playwright/test'
import { flowFactor, layout, type Rect } from '../src/river/geometry.ts'
import { measure } from '../src/river/measure.ts'
import { ENDPOINTS } from '../src/chain/constants.ts'
import { water } from '../test/fixtures/water.ts'
import { Chain, out } from './chain.ts'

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

/** The states that change the text's height, so the river moves against it. */
const STATES = [
  { name: 'recorded', type: null, source: 'Recorded at block', chain: () => { const c = new Chain(); for (const u of ENDPOINTS) c.silent.add(u); return c } },
  { name: 'offline', type: null, source: 'didn’t answer', chain: () => { const c = new Chain(); for (const u of ENDPOINTS) c.down.add(u); return c } },
  { name: 'live', type: null, source: 'Read from the contract', chain: () => new Chain() },
  { name: 'runs dry', type: '2222', source: 'Read from the contract', chain: () => new Chain((t) => (t === 2222 ? { poolOnlyIn: 1_684_281_016n } : {})) },
  { name: 'maker out', type: '1112', source: 'Read from the contract', chain: () => new Chain((t) => (t === 1112 ? out(2, 1_112_000_000n) : {})) },
  { name: 'too big', type: '9999', source: 'Read from the contract', chain: () => new Chain((t) => (t === 9999 ? { quoter: 'tooBig', totalIn: 3_800_000_000n } : {})) },
  { name: 'empty field', type: '', source: 'Read from the contract', chain: () => new Chain() },
]

for (const size of SIZES) {
  test(`test_P301_geometry: ${size.width} px, no heading or text of the page sits on water, in every state`, async ({ browser }) => {
    for (const state of STATES) {
      const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
      await state.chain().attach(page)
      await page.goto('/')
      if (state.type !== null) {
        await expect(page.locator('.quote .src')).toContainText('Read from the contract')
        await page.locator('#amt').fill(state.type)
      }
      // The state is on screen before it is measured.
      if (state.name === 'runs dry') await expect(page.locator('.gain')).toContainText('run dry')
      if (state.name === 'maker out') await expect(page.locator('.gain')).toContainText('outside the maker’s limit')
      if (state.name === 'too big') await expect(page.locator('.toobig')).toBeVisible()
      await expect(page.locator('.quote .src')).toContainText(state.source)
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      const geo = layout(await page.evaluate(measure))
      const rects = await page.evaluate(texts)
      expect(rects.some((r) => r.what.includes('Test tokens, no value'))).toBe(true)
      const hits = new Set<string>()
      for (const flow of [flowFactor(50), flowFactor(1000), flowFactor(3000)])
        for (const share of [0, 0.55, 1])
          for (const r of rects)
            for (let y = r.top; y <= r.top + r.height; y += 2)
              for (const [left, right] of water(geo, y, share, flow))
                if (left < r.left + r.width && right > r.left) hits.add(r.what)
      expect([...hits], state.name).toEqual([])
      await page.close()
    }
  })
}
