// The page without a mouse, without motion, without WebGL, and at every width.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { Chain, setHidden } from './chain.ts'
import { wet } from './pixels.ts'

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

async function open(page: Page, size = DESKTOP, still = true, firstQuoteMs?: number) {
  await new Chain().attach(page)
  await page.setViewportSize(size)
  if (still) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('.quote .src')).toContainText('Read from the contract', { timeout: firstQuoteMs })
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

/** How often the river has been drawn. */
const drawn = (page: Page) => page.locator('#water').evaluate((c) => Number((c as HTMLElement).dataset.drawn ?? 0))

/** The count once it has stood still for 1.5 s, waited for at most 8 s: on a slow machine the frame already under way
 *  lands late. A loop still running never stands still. */
async function atRest(page: Page) {
  const until = Date.now() + 8_000
  let count = await drawn(page)
  for (let since = Date.now(); Date.now() - since < 1500;) {
    expect(Date.now(), 'the river did not come to rest').toBeLessThan(until)
    await page.waitForTimeout(250)
    const now = await drawn(page)
    if (now !== count) {
      count = now
      since = Date.now()
    }
  }
  return count
}

const LINKS = [['The record', '#record'], ['Inside a swap', '#inside'], ['The guard', '#guard']] as const

for (const size of [{ width: 1920, height: 1080 }, DESKTOP, { width: 1280, height: 720 }]) {
  test(`test_P301_headerLinks: ${size.width} px, each lands on its section, heading in view and no text on the water`, async ({ page }) => {
    // Still water: where a link lands does not depend on the animation, and software GL takes seconds a frame.
    test.setTimeout(90_000)
    await open(page, size)
    for (const [name, id] of LINKS) {
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
      await page.locator('header').getByRole('link', { name }).click()
      await expect.poll(() => page.evaluate((s) => Math.abs(document.querySelector(s)!.getBoundingClientRect().top), id))
        .toBeLessThan(2)
      const heading = (await page.locator(`${id} h2`).boundingBox())!
      expect(heading.y, name).toBeGreaterThanOrEqual(0)
      expect(heading.y + heading.height, name).toBeLessThanOrEqual(size.height)
      await page.waitForTimeout(500)
      expect(await wet(page), name).toEqual([])
    }
  })
}

test('test_P301_keyboard: every control is reached in order, shows where the focus is and works', async ({ page }) => {
  await open(page)
  const seen: string[] = []
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab')
    const focus = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement
      if (element === document.body) return null
      // The ring may be drawn on what stands for the control: the amount's underline, the gauge's drawing.
      const stand = element.id === 'amt' ? element.closest('.field')! : element.id === 'try' ? element.nextElementSibling! : element
      const style = getComputedStyle(stand)
      const box = stand.getBoundingClientRect()
      return {
        name: element.id || element.getAttribute('aria-label') || element.textContent!.trim(),
        ring: style.outlineStyle !== 'none' || style.boxShadow !== 'none',
        inView: box.bottom > 0 && box.top < innerHeight,
      }
    })
    if (!focus) break
    expect(focus, focus.name).toMatchObject({ ring: true, inView: true })
    seen.push(focus.name)
  }
  expect(seen).toEqual([
    'Confluence, top of page', 'Swap', 'Activity', 'The record', 'Inside a swap', 'The guard', 'GitHub', 'amt', 'Reverse direction', 'rng',
    'Swap this amount',
    'See it on Uniscan', 'See the exact-output swap', 'Every swap since', 'See the real one, call by call', 'Change the numbers', 'try', 'Read the code', 'Read the code', 'Read the code',
    'Docs', 'Source on GitHub', 'Known risks', 'Pause the water',
  ])
})

test('test_P301_keyboard: the gauge’s marker moves with the arrows, Home and End', async ({ page }) => {
  await open(page)
  const verdict = page.locator('#verdict')
  await page.locator('#try').focus()
  await page.keyboard.press('End')
  await expect(verdict).toHaveText('3.60% away: refused. The pool fills it alone.')
  await page.keyboard.press('Home')
  await expect(verdict).toHaveText('3.60% away: refused. The pool fills it alone.')
  await expect(page.locator('#try')).toHaveAttribute('aria-valuetext', /^0\.9431 mMUMB per mUSDC/)
  for (let i = 0; i < 17; i++) await page.keyboard.press('ArrowUp')
  await expect(verdict).toHaveText('1.90% away: the maker fills it.')
  await page.keyboard.press('ArrowDown')
  await expect(verdict).toHaveText('2.00% away: the maker fills it.')
  await page.keyboard.press('ArrowDown')
  await expect(verdict).toHaveText('2.10% away: refused. The pool fills it alone.')
})

test('test_P301_keyboard: the amount, the direction, the slider and pause work without a mouse', async ({ page }) => {
  await open(page)
  const amount = page.locator('#amt')
  const output = page.locator('.quote output')
  await amount.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('2000')
  await expect(output).toHaveText('1,950.0000')
  await page.keyboard.press('Tab') // Reverse direction
  await page.keyboard.press('Enter')
  await expect(page.locator('.pay .unit')).toHaveText('mMUMB')
  await page.keyboard.press('Space')
  await expect(page.locator('.pay .unit')).toHaveText('mUSDC')
  await page.keyboard.press('Tab') // the slider
  await page.keyboard.press('ArrowRight')
  await expect(amount).toHaveValue('2,050')
  await page.keyboard.press('ArrowLeft')
  await expect(amount).toHaveValue('2,000')
  const pause = page.getByRole('button', { name: /the water/ })
  await pause.focus()
  await page.keyboard.press('Enter')
  await expect(pause).toHaveText('Let the water run')
  await page.keyboard.press('Space')
  await expect(pause).toHaveText('Pause the water')
})

for (const size of [DESKTOP, PHONE]) {
  test(`test_P301_axe: ${size.width} px, no violation`, async ({ page }) => {
    await open(page, size)
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
  })
}

test('test_P301_noSidewaysScroll: nothing reaches past the window from 320 to 1920 px', async ({ page }) => {
  await open(page, { width: 320, height: 800 })
  for (const width of [320, 360, 390, 414, 768, 820, 821, 1024, 1180, 1181, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 })
    await page.waitForTimeout(300)
    // The body hides what overflows it, so each element is measured, not only the scroll width.
    const past = await page.evaluate(() => {
      const wide = [...document.querySelectorAll('header *, main *, footer *')].filter((e) => {
        if (e.closest('.sr, svg')) return false
        const box = e.getBoundingClientRect()
        return box.width > 0 && (box.right > document.documentElement.clientWidth + 0.5 || box.left < -0.5)
      })
      return wide.map((e) => `${e.tagName} ${e.id} ${e.className} ${e.textContent!.trim().slice(0, 30)}`)
    })
    expect(past, `${width}`).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}`).toBe(0)
    // Beside the text, not over it.
    if (width > 820) {
      const staff = (await page.locator('.staff').boundingBox())!
      const column = (await page.locator('#guard .right').boundingBox())!
      expect(staff.x + staff.width, `${width}`).toBeLessThanOrEqual(column.x)
    }
  }
})

test('test_P301_noWebgl: the flat river, the quote, the scene and the gauge all work', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript('HTMLCanvasElement.prototype.getContext = () => null')
  await open(page)
  await expect(page.locator('#flat')).toBeVisible()
  await expect(page.locator('#water')).toBeHidden()
  await expect(page.locator('.quote output')).toHaveText('975.0000')
  await page.locator('#try').fill('2.1')
  await expect(page.locator('#verdict')).toContainText('refused')
  await page.locator('#inside').scrollIntoViewIfNeeded()
  await expect(page.locator('#scene .cap')).toHaveCount(4)
  expect(errors).toEqual([])
})

test('test_P301_reducedMotion: the water is drawn once per change, not in a loop', async ({ page }) => {
  await open(page)
  await page.waitForTimeout(500)
  const rest = await drawn(page)
  const picture = await page.screenshot()
  await page.waitForTimeout(1000)
  expect((await page.screenshot()).equals(picture)).toBe(true)
  expect(await drawn(page)).toBe(rest)
  await page.locator('#amt').fill('2000')
  await expect.poll(() => drawn(page)).toBeGreaterThan(rest)
})

test('test_P301_pausePersists: "Pause the water" stops the loop and is remembered', async ({ page }) => {
  await open(page, DESKTOP, false)
  const running = await drawn(page)
  await expect.poll(() => drawn(page)).toBeGreaterThan(running)
  await page.getByRole('button', { name: 'Pause the water' }).click()
  for (const visit of ['this', 'the next']) {
    // Software GL draws about 4 frames a second here, so 1.5 s without one is a loop that has stopped.
    await test.step(`${visit} visit`, () => atRest(page))
    await expect(page.getByRole('button', { name: 'Let the water run' })).toBeVisible()
    await page.reload()
  }
  await page.getByRole('button', { name: 'Let the water run' }).click()
  const again = await drawn(page)
  await expect.poll(() => drawn(page)).toBeGreaterThan(again)
})

test('test_P301_contextLoss: the flat river stands in while the WebGL context is lost', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#water')!.getContext('webgl')!
    Object.assign(window, { lose: gl.getExtension('WEBGL_lose_context') })
  })
  await page.evaluate('window.lose.loseContext()')
  await expect(page.locator('#flat')).toBeVisible()
  await expect(page.locator('#water')).toBeHidden()
  await page.evaluate('window.lose.restoreContext()')
  await expect(page.locator('#flat')).toBeHidden()
  await expect(page.locator('#water')).toBeVisible()
})

test('test_P301_hiddenTabDoesNotDraw: the loop rests while the tab is hidden', async ({ page }) => {
  // The moving river under software GL holds the page's thread, so the first quote can take longer than 5 s.
  await open(page, DESKTOP, false, 15_000)
  const first = await drawn(page)
  await expect.poll(() => drawn(page)).toBeGreaterThan(first)
  await setHidden(page, true)
  await page.waitForTimeout(1500) // as in pausePersists: a frame already under way lands first
  const rest = await drawn(page)
  await page.waitForTimeout(1500)
  expect(await drawn(page)).toBe(rest)
  await setHidden(page, false)
  await expect.poll(() => drawn(page)).toBeGreaterThan(rest)
})
