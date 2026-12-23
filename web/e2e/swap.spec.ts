// The swap page's look and its live quote (C1): the reach, every state from fixtures, keyboard, widths, no WebGL and no
// motion. The rehearsal and the wallet are C2 and C3.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { Chain, out, type Shapes } from './chain.ts'
import { STATES, type StateName } from './stateNames.ts'

const DESKTOP = { width: 1440, height: 900 }
const LAPTOP = { width: 1520, height: 730 }
const PHONE = { width: 390, height: 844 }
const GALLERY = 'http://localhost:4177'

let server: ViteDevServer
test.beforeAll(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  server = await createServer({ root, logLevel: 'warn', server: { port: 4177, strictPort: true } })
  await server.listen()
})
test.afterAll(() => server.close())

async function open(page: Page, { size = DESKTOP, chain = new Chain(), path = '/swap', still = true } = {}) {
  await chain.attach(page)
  await page.setViewportSize(size)
  if (still) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(path)
  await expect(page.locator('.stamp')).toContainText('Read from the contract')
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  return chain
}

async function state(page: Page, name: StateName, size = DESKTOP) {
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${GALLERY}/e2e/states.html?s=${encodeURIComponent(name)}`)
  await expect(page.locator('.go')).toBeVisible()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.waitForTimeout(300)
}

/** Jade and silt pixels in a horizontal strip through the middle of the reach, from a picture of the water alone. */
async function midReach(page: Page) {
  const style = await page.addStyleTag({ content: '.tag, #flip { visibility: hidden !important }' })
  const box = (await page.locator('#reach').boundingBox())!
  const image = (await page.screenshot({ clip: { x: box.x, y: box.y + box.height / 2 - 6, width: box.width, height: 12 } }))
    .toString('base64')
  await style.evaluate((e) => (e as HTMLStyleElement).remove())
  return page.evaluate(async (image) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data
    let jade = 0
    let silt = 0
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
      // Deep to bright jade has little red; silt has much more red than blue.
      if (g - r > 30) jade++
      else if (r - b > 35 && r - g > 10) silt++
    }
    return { jade, silt }
  }, image)
}

for (const size of [DESKTOP, PHONE]) {
  for (const maker of [25, 55, 80]) {
    test(`test_P302_reach: ${size.width} px, the water at mid-reach gives the maker’s ${maker}% within 3 points`, async ({ page }) => {
      await open(page, { size, chain: new Chain(() => ({ maker })) })
      await expect(page.locator('#tj')).toContainText(`${maker * 10}.00`)
      await page.waitForTimeout(500)
      const { jade, silt } = await midReach(page)
      expect(jade + silt).toBeGreaterThan(500)
      expect(Math.abs((100 * jade) / (jade + silt) - maker)).toBeLessThanOrEqual(3)
    })
  }

  test(`test_P302_reach: ${size.width} px, maker out shows no jade and the hatched bed`, async ({ page }) => {
    const shapes: Shapes = () => out(2, 1_000_000_000n)
    await open(page, { size, chain: new Chain(shapes) })
    await expect(page.locator('#tj')).toContainText('is out')
    await page.waitForTimeout(500)
    expect((await midReach(page)).jade).toBeLessThan(20)
    await expect(page.locator('#bed path[data-bed]')).toHaveCount(1)
  })
}

test('test_P302_reach: an amount too big to fill shows no share and no figure on the water', async ({ page }) => {
  await state(page, 'Too much')
  await expect(page.locator('#tj')).toHaveText('')
  await expect(page.locator('#ts')).toHaveText('')
  await expect(page.locator('#bed path[data-bed]')).toHaveCount(1)
  await page.waitForTimeout(500)
  expect((await midReach(page)).jade).toBeLessThan(20)
})

test('test_P302_staleQuote: typed, then pressed before the new quote arrives: nothing is rehearsed', async ({ page }) => {
  const chain = await open(page)
  const go = page.locator('.go')
  const release = chain.hold((r) => r.method === 'eth_call')
  await page.locator('#a').fill('2000')
  await expect(go).toHaveAttribute('aria-disabled', 'true')
  await expect(go).toHaveText('Rehearse this swap')
  await go.click({ force: true })
  // The old split under the old total.
  await expect(page.locator('#tj b')).toHaveText('550.00')
  await expect(page.locator('#ts b')).toHaveText('450.00')
  await page.waitForTimeout(600)
  expect(chain.log.filter((r) => r.method === 'eth_simulateV1')).toHaveLength(0)
  release()
  await expect(go).not.toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('#tj b')).toHaveText('1,100.00')
})

test('test_P302_noWallet: the page is complete with no wallet in the browser', async ({ page }) => {
  await open(page)
  await expect(page.locator('h1')).toHaveText('Swap on the live pool')
  await expect(page.locator('#b')).toHaveValue('975.0000')
  await expect(page.locator('#tj')).toContainText('550.00')
  await expect(page.locator('#ts')).toContainText('450.00')
  await expect(page.locator('.gain')).toContainText('more than the pool alone would give')
  await expect(page.locator('.go')).toHaveText('Rehearse this swap')
  await expect(page.locator('footer')).toContainText('No outside audit')
  await expect(page.locator('footer')).toContainText('Test tokens with no value')
})

test('test_P302_quote: exact output, reversing, and ?pay=&amount=', async ({ page }) => {
  await open(page, { path: '/swap?pay=mUSDC&amount=2000' })
  await expect(page.locator('#a')).toHaveValue('2000')
  await page.locator('#b').fill('975')
  await expect(page.locator('#a')).toHaveValue('1,000.0000')
  await expect(page.locator('.gain')).toContainText('less than the pool alone would cost')
  await expect(page.locator('.slip')).toContainText('You pay at most')
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  // The last typed keeps its value: still asking for 975, now of the other token.
  await expect(page.locator('#b')).toHaveValue('975')
  await expect(page.locator('#get .unit')).toHaveText('mUSDC')
})

test('test_P302_axe: every state, at 1440 and 390', async ({ page }) => {
  test.setTimeout(400_000)
  for (const size of [DESKTOP, PHONE])
    for (const name of STATES) {
      await state(page, name, size)
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${name} ${size.width}`).toEqual([])
    }
})

test('test_P302_keyboard: everything is reached in order, with a visible ring', async ({ page }) => {
  await open(page)
  const seen: string[] = []
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab')
    const focus = await page.evaluate(() => {
      const e = document.activeElement
      if (!e || e === document.body) return null
      const style = getComputedStyle(e)
      const box = e.getBoundingClientRect()
      return {
        name: e.id || e.getAttribute('aria-label') || e.textContent!.trim(),
        // The two amounts show focus on the bank beside them.
        ring: style.outlineStyle !== 'none' || e.matches('#a, #b'),
        inView: box.bottom > 0 && box.top < innerHeight,
      }
    })
    if (!focus) break
    expect(focus, focus.name).toMatchObject({ ring: true, inView: true })
    seen.push(focus.name)
  }
  expect(seen).toEqual([
    'Confluence, home', 'Home', 'Swap', 'GitHub', 'wallet', 'a', 'flip', 'b', 'Rehearse this swap', 'Connect a wallet',
    'Known risks', 'Contracts', 'pause',
  ])
  await page.locator('#a').focus()
  const bank = await page.locator('.bank').first().evaluate((e) => getComputedStyle(e).boxShadow)
  expect(bank).not.toBe('none')
})

test('test_P302_noSidewaysScroll: 320 to 1920 px, live and in every state', async ({ page }) => {
  test.setTimeout(400_000)
  for (const width of [320, 390, 560, 768, 1024, 1140, 1141, 1440, 1920]) {
    for (const name of ['No wallet', 'No ETH', 'Swapped', 'Maker out', 'Past the end'] as const) {
      await state(page, name, { width, height: 800 })
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(over, `${name} ${width}`).toBeLessThanOrEqual(0)
    }
  }
})

test('test_P302_buttonInView: the main button without scrolling at 1520x730 and 1440x900', async ({ page }) => {
  test.setTimeout(200_000)
  for (const size of [LAPTOP, DESKTOP])
    for (const name of STATES) {
      await state(page, name, size)
      const box = (await page.locator('.go').boundingBox())!
      expect(box.y + box.height, `${name} at ${size.width}x${size.height}`).toBeLessThanOrEqual(size.height)
    }
})

test('test_P302_noWebgl: flat shapes from the same geometry', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === 'webgl' ? null : (get as (...a: unknown[]) => unknown).call(this, type, ...rest)
    } as typeof get
  })
  await open(page)
  await expect(page.locator('#reach svg.flat path')).toHaveCount(2)
  const { jade, silt } = await midReach(page)
  expect(Math.abs((100 * jade) / (jade + silt) - 55)).toBeLessThanOrEqual(3)
})

test('test_P302_reducedMotion: still under reduced motion and under “Pause the water”', async ({ page }) => {
  const drawn = () => page.locator('#water').evaluate((c) => Number((c as HTMLElement).dataset.drawn ?? 0))
  await open(page)
  await page.waitForTimeout(800)
  const before = await drawn()
  await page.waitForTimeout(1500)
  expect(await drawn()).toBe(before)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(drawn, { timeout: 20_000 }).toBeGreaterThan(before + 2)
  await page.locator('#pause').click()
  await expect(page.locator('#pause')).toHaveText('Let the water run')
  await page.waitForTimeout(800)
  const paused = await drawn()
  await page.waitForTimeout(1500)
  expect(await drawn()).toBe(paused)
})
