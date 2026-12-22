// The river keeps clear of every heading, text and control of the built page, measured on screen: what is drawn, not
// geometry.ts's model of it, since the shader's water reaches further on a slant than its width and has ragged banks.
// test/geometry.test.ts checks the control points against the reference.
import { expect, test, type Browser } from '@playwright/test'
import { ENDPOINTS } from '../src/chain/constants.ts'
import { Chain, out, type Shapes } from './chain.ts'
import { wet } from './pixels.ts'

interface Size { width: number; height: number }

/** The spec's five widths, and those where the layout changes. */
const SIZES: Size[] = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 600, height: 900 },
  { width: 720, height: 1000 },
  { width: 820, height: 1180 },
  { width: 821, height: 900 },
  { width: 900, height: 800 },
  { width: 1024, height: 768 },
  { width: 1180, height: 800 },
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1600, height: 900 },
  { width: 1920, height: 1080 },
]
const SPEC_WIDTHS = [390, 820, 1024, 1440, 1920]

const ground = 'rgb(233, 240, 236)' // --land

async function open(browser: Browser, size: Size, chain: Chain) {
  const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
  await chain.attach(page)
  await page.goto('/')
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  // What wet() leaves out at these widths has to stand on the page's own ground.
  if (size.width <= 820)
    expect(await page.locator('.quote').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(ground)
  return page
}

/** The maker filling everything: the widest its stream gets. */
const ALL: Shapes = () => ({ maker: 100 })

const WHOLE_PAGE = [
  { name: 'filled', shapes: undefined, type: null, settled: 'from a maker’s' },
  { name: 'maker out', shapes: ((t) => (t === 1000 ? out(2, 1_000_000_000n) : {})) as Shapes, type: null, settled: 'is dry' },
  { name: 'all from the maker, at 3,000', shapes: ALL, type: '3000', settled: '2,925.00' },
]

for (const size of SIZES) {
  test(`test_P301_geometry: ${size.width} px, no letter of the page on or against water`, async ({ browser }) => {
    test.setTimeout(240_000)
    for (const state of WHOLE_PAGE) {
      const page = await open(browser, size, new Chain(state.shapes))
      if (state.type !== null) {
        await expect(page.locator('.quote .src')).toContainText('Read from the contract')
        await page.locator('#amt').fill(state.type)
      }
      await expect(page.locator('#tj')).toContainText(state.settled)
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      const found = new Set<string>()
      for (let y = 0; y < height; y += Math.round(size.height * 0.8)) {
        await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y)
        await page.waitForTimeout(150)
        for (const what of await wet(page)) found.add(what)
      }
      expect([...found], state.name).toEqual([])
      await page.close()
    }
  })
}

const silent = () => { const c = new Chain(); for (const u of ENDPOINTS) c.silent.add(u); return c }
const down = () => { const c = new Chain(); for (const u of ENDPOINTS) c.down.add(u); return c }

/** The states that change the text's height, so the river moves against it. */
const HERO = [
  { name: 'recorded', type: null, source: 'Recorded at block', chain: silent },
  { name: 'offline', type: null, source: 'didn’t answer', chain: down },
  { name: 'runs dry', type: '2222', source: 'Read from the contract', chain: () => new Chain((t) => (t === 2222 ? { poolOnlyIn: 1_684_281_016n } : {})) },
  { name: 'too big', type: '9999', source: 'Read from the contract', chain: () => new Chain((t) => (t === 9999 ? { quoter: 'tooBig', totalIn: 3_800_000_000n } : { maker: 100 })) },
  { name: 'empty field', type: '', source: 'Read from the contract', chain: () => new Chain(ALL) },
]

for (const size of SIZES.filter((s) => SPEC_WIDTHS.includes(s.width))) {
  test(`test_P301_geometry: ${size.width} px, the hero stays clear in every state that moves it`, async ({ browser }) => {
    test.setTimeout(120_000)
    for (const state of HERO) {
      const page = await open(browser, size, state.chain())
      if (state.type !== null) {
        await expect(page.locator('.quote .src')).toContainText('Read from the contract')
        await page.locator('#amt').fill(state.type)
      }
      // The state is on screen before it is measured.
      if (state.name === 'runs dry') await expect(page.locator('.gain')).toContainText('run dry')
      if (state.name === 'too big') await expect(page.locator('.toobig')).toBeVisible()
      await expect(page.locator('.quote .src')).toContainText(state.source)
      await page.waitForTimeout(400)
      expect(await wet(page), state.name).toEqual([])
      await page.close()
    }
  })
}
