// The swap page's look and its live quote (C1): the reach, every state from fixtures, keyboard, widths, no WebGL and no
// motion (C1); the rehearsal (C2). The wallet is C3.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { ENDPOINTS } from '../src/chain/constants.ts'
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
  await expect(page.locator('.go').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.waitForTimeout(300)
}

/** Jade and silt pixels in a horizontal strip through the middle of the reach, from a picture of the water alone. */
async function midReach(page: Page, at?: { x: number; y: number; width: number; height: number }) {
  const style = await page.addStyleTag({ content: '.tag, #flip { visibility: hidden !important }' })
  const box = (await page.locator('#reach').boundingBox())!
  const image = (await page.screenshot({ clip: at ?? { x: box.x, y: box.y + box.height / 2 - 6, width: box.width, height: 12 } }))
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
      // Each label stands wholly on its own water, or wholly on land.
      for (const [id, own] of [['#tj', 'j'], ['#ts', 's']] as const) {
        const tag = page.locator(id)
        const onWater = (await tag.getAttribute('class'))!.split(' ').includes(own)
        const label = (await tag.boundingBox())!
        const under = await midReach(page, { x: label.x, y: label.y + label.height / 2 - 3, width: label.width, height: 6 })
        const area = Math.floor(label.width) * 6
        const [mine, other] = own === 'j' ? [under.jade, under.silt] : [under.silt, under.jade]
        if (onWater) expect(mine / area, `${id} on its water`).toBeGreaterThan(0.9)
        else expect((mine + other) / area, `${id} on land`).toBeLessThan(0.1)
      }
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

const simulations = (chain: Chain) => chain.log.filter((r) => r.method === 'eth_simulateV1')
const line = (page: Page) => page.locator('.alert:not(:empty), .say:not(:empty)')

test('test_P302_rehearsal: with no wallet, what you would get, at which block, and that nothing was sent', async ({ page }) => {
  const chain = await open(page)
  await expect(page.locator('[data-pin=rehearsed]')).toHaveCount(0)
  await page.locator('.go').click()
  const slip = page.locator('aside section').first()
  await expect(slip.locator('h2')).toHaveText('Rehearsed')
  await expect(slip.locator('dt')).toHaveText(['You would get', 'from the maker', 'from the pool', 'Difference from the quote', 'Gas used'])
  await expect(slip.locator('dd')).toHaveText(['975.0000 mMUMB', '536.2500', '438.7500', '0', '407,501'])
  await expect(slip.locator('.stamp')).toHaveText('Run at block 67,199,998. Nothing was sent.')
  // Nothing about it looks like a sent transaction.
  await expect(slip.locator('a')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText(/Swapped|You got|Uniscan/)
  await expect(page.locator('.go')).toHaveText('Rehearse it again')
  // The faint second marker: where the pool would stand.
  const x = async (pin: string) => (await page.locator(`[data-pin=${pin}]`).boundingBox())!.x
  expect(await x('rehearsed')).toBeLessThan(await x('now'))
  await expect(page.locator('.ruler')).toHaveAttribute('aria-label', /The rehearsal would leave it at/)
  expect(simulations(chain)).toHaveLength(1)
  expect(chain.log.filter((r) => /send|sign|Accounts/.test(r.method))).toEqual([])
})

test('test_P302_phoneResult: on a phone the result is under the button, in the first screen', async ({ page }) => {
  await open(page, { size: PHONE })
  const brief = page.locator('.brief')
  await expect(brief).toHaveCount(0)
  await page.locator('.go').click()
  await expect(brief).toHaveText('You’d get 975.0000 mMUMB. Nothing was sent. See the breakdown')
  // The page did not scroll itself, and the line is in what the phone shows.
  expect(await page.evaluate(() => scrollY)).toBe(0)
  const at = (await brief.boundingBox())!
  expect(at.y + at.height).toBeLessThanOrEqual(PHONE.height)
  // Under the main button, above "Connect a wallet".
  const go = (await page.locator('.go').boundingBox())!
  const alt = (await page.locator('.act .alt').boundingBox())!
  expect(at.y).toBeGreaterThanOrEqual(go.y + go.height)
  expect(alt.y).toBeGreaterThanOrEqual(at.y + at.height)
  await brief.getByRole('link', { name: 'See the breakdown' }).click()
  await expect(page.locator('#slip h2')).toBeInViewport()
  // Another amount: the line goes with the result.
  await page.locator('#a').fill('2000')
  await expect(brief).toHaveCount(0)
  await expect(page.locator('.go')).not.toHaveAttribute('aria-disabled', 'true')
  await page.locator('#b').fill('975')
  await expect(page.locator('#a')).toHaveValue('1,000.0000')
  await expect(page.locator('.go')).not.toHaveAttribute('aria-disabled', 'true')
  await page.locator('.go').click()
  await expect(brief).toContainText('You’d pay 1,000.0000 mUSDC. Nothing was sent.')
})

test('test_P302_phoneResult: not in two columns, where the breakdown is beside the form', async ({ page }) => {
  await open(page)
  await page.locator('.go').click()
  await expect(page.locator('#slip h2')).toHaveText('Rehearsed')
  await expect(page.locator('.brief')).toBeHidden()
})

test('test_P302_alert: an outcome or a blocker is above the button, on the first screen, and the button stays put', async ({ page }) => {
  test.setTimeout(200_000)
  const ALERTS = ['Turned down', 'Price moved', 'Failed on chain', 'Signature used', 'Maker skipped', 'Replaced',
    'No ETH', 'Wrong network', 'Faucet empty', 'Claimed today', 'Holds less', 'No wallet found'] as const
  for (const size of [LAPTOP, PHONE]) {
    await state(page, 'Ready', size)
    const usual = (await page.locator('.go').boundingBox())!
    await expect(page.locator('.alert')).toBeEmpty()
    await expect(page.locator('.gain')).toBeVisible()
    for (const name of ALERTS) {
      const where = `${name} at ${size.width}x${size.height}`
      await state(page, name, size)
      const alert = page.locator('.alert')
      await expect(alert, where).not.toBeEmpty()
      await expect(page.locator('.gain'), where).toBeHidden()
      await expect(page.locator('.say'), where).toBeEmpty()
      const [at, go, above] = [(await alert.boundingBox())!, (await page.locator('.go').boundingBox())!,
        (await page.locator('#b').boundingBox())!]
      expect(go.y, `${where}: the button moved`).toBe(usual.y)
      expect(at.y + at.height, `${where}: over the button`).toBeLessThanOrEqual(go.y)
      expect(at.y, `${where}: over the amount`).toBeGreaterThanOrEqual(above.y + above.height - 1)
      expect(at.y + at.height, where).toBeLessThanOrEqual(size.height)
    }
  }
})

test('test_P302_rehearsal: exact output, and the other direction', async ({ page }) => {
  await open(page)
  await page.locator('#b').fill('975')
  await expect(page.locator('#a')).toHaveValue('1,000.0000')
  await page.locator('.go').click()
  const slip = page.locator('aside section').first()
  await expect(slip.locator('h2')).toHaveText('Rehearsed')
  await expect(slip).toContainText('You would pay1,000.0000 mUSDC')
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  // Another swap: the last result is gone.
  await expect(slip.locator('h2')).toHaveText('This swap')
  await expect(page.locator('[data-pin=rehearsed]')).toHaveCount(0)
  await expect(page.locator('.go')).not.toHaveAttribute('aria-disabled', 'true')
  await page.locator('.go').click()
  await expect(slip.locator('h2')).toHaveText('Rehearsed')
  await expect(slip.locator('dd').first()).toContainText('mUSDC')
  await expect(slip).toContainText('You would pay')
})

test('test_P302_lateAnswer: a rehearsal that answers after the amount changed is dropped', async ({ page }) => {
  const chain = await open(page)
  const release = chain.hold((r) => r.method === 'eth_simulateV1')
  await page.locator('.go').click()
  await expect(page.locator('.go')).toHaveText('Rehearsing')
  await expect(page.locator('.go')).toBeDisabled()
  await page.locator('#a').fill('2000')
  await expect(page.locator('#b')).toHaveValue('1,950.0000')
  release()
  await page.waitForTimeout(800)
  await expect(page.locator('aside h2').first()).toHaveText('This swap')
  await expect(page.locator('[data-pin=rehearsed]')).toHaveCount(0)
  await expect(page.locator('.go')).toHaveText('Rehearse this swap')
})

test('test_P302_noAnswer: no endpoint answering leaves the numbers and says nothing was sent', async ({ page }) => {
  test.setTimeout(60_000)
  const chain = await open(page)
  for (const url of ENDPOINTS) chain.down.add(url)
  await page.locator('.go').click()
  await expect(line(page)).toHaveText('Unichain didn’t answer, so nothing was rehearsed. Nothing was sent.')
  await expect(page.locator('#b')).toHaveValue('975.0000')
  await expect(page.locator('aside h2').first()).toHaveText('This swap')
  // It works again when they answer again.
  chain.down.clear()
  await page.locator('.go').click()
  await expect(page.locator('aside h2').first()).toHaveText('Rehearsed')
})

test('test_P302_skippedMaker: the pool fills it all, and the result says why', async ({ page }) => {
  // The quote has the maker; by the time of the run it is out for its band.
  const chain = await open(page)
  await page.locator('.go').waitFor()
  chain.change(() => out(2, 1_000_000_000n))
  await page.locator('.go').click()
  const slip = page.locator('aside section').first()
  await expect(slip.locator('dd').nth(1)).toHaveText('0.0000')
  await expect(slip.locator('.stamp')).toHaveText(
    'Run at block 67,199,998. Nothing was sent. The price is outside the maker’s limit, so the pool fills all of it.')
})

test('test_P302_pastEnd: an amount past the pool’s end can’t be rehearsed, and says how much can', async ({ page }) => {
  const shapes: Shapes = (tokens) => (tokens > 1600 ? { quoter: 'tooBig', maker: 0, status: 8, poolExact: false, poolOnlyOut: 1609n * 10n ** 18n } : {})
  const chain = await open(page, { chain: new Chain(shapes) })
  await page.locator('#b').fill('1700')
  await expect(page.locator('.gain')).toHaveText('You can ask for up to 1,609 mMUMB. To get more, type what you pay.')
  await expect(page.locator('.go')).toBeDisabled()
  await page.locator('.go').click({ force: true })
  expect(simulations(chain)).toHaveLength(0)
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
    'Confluence, home', 'Home', 'Swap', 'Activity', 'Maker', 'Lab', 'GitHub', 'wallet', 'a', 'flip', 'b', 'Rehearse this swap', 'Connect a wallet',
    'Docs', 'Known risks', 'Contracts', 'pause',
  ])
  await page.locator('#a').focus()
  const bank = await page.locator('.bank').first().evaluate((e) => getComputedStyle(e).boxShadow)
  expect(bank).not.toBe('none')
})

test('test_P302_noSidewaysScroll: 320 to 1920 px, live and in every state', async ({ page }) => {
  test.setTimeout(1_200_000)
  for (const width of [320, 390, 560, 768, 1024, 1140, 1141, 1440, 1920]) {
    for (const name of STATES) {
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
      // Several wallets give several buttons in the one's place.
      for (const button of await page.locator('.go').all()) {
        const box = (await button.boundingBox())!
        expect(box.y + box.height, `${name} at ${size.width}x${size.height}`).toBeLessThanOrEqual(size.height)
      }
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
