// /activity and /maker: the built pages drawing the frozen record (test/fixtures/frozen.ts), and every state from
// fixtures (states-log.html). One test gives them the committed record, which grows.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { ENDPOINTS } from '../src/chain/constants.ts'
import { readRecord, type RecordFile, type SwapRow } from '../src/log/row.ts'
import { activity, ACTIVITY, HEAD_TIME, made, MAKERS, type ActivityName, type MakerStateName } from '../test/fixtures/logStates.ts'
import { FROZEN_FILE as file, frozenRecord as record } from '../test/fixtures/frozen.ts'
import { Chain, serveFrozen } from './chain.ts'

// Without the config's software GL, as logLive.spec.ts (D-130): neither page uses WebGL, and under it a page of the
// gallery took up to 12 s to draw, past the 5 s a load is given.
test.use({ launchOptions: { args: [] } })

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const GALLERY = 'http://localhost:4179'

const newestFirst = [...record.rows].reverse()

let server: ViteDevServer
test.beforeAll(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  server = await createServer({ root, logLevel: 'warn', server: { port: 4179, strictPort: true } })
  await server.listen()
})
test.afterAll(() => server.close())

const settled = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.waitForTimeout(300)
}

/** A built page, with no endpoint answering: what it draws comes from the record. */
async function open(page: Page, path: string, size = DESKTOP) {
  const chain = new Chain()
  for (const url of ENDPOINTS) chain.down.add(url)
  await chain.attach(page)
  const served = await serveFrozen(page)
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(path)
  await expect(page.locator('h1')).toBeVisible()
  await expect(page.locator(path.startsWith('/maker') ? '.chan' : '.log .row').first()).toBeVisible()
  expect(served(), 'the page was not given the frozen record').toBeGreaterThan(0)
  await settled(page)
}

async function state(page: Page, of: 'activity' | 'maker', name: ActivityName | MakerStateName, size = DESKTOP, more = '') {
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${GALLERY}/e2e/states-log.html?p=${of}&s=${encodeURIComponent(name)}${more}`)
  await expect(page.locator('h1')).toBeVisible()
  await settled(page)
}

const EVERY = [...ACTIVITY.map((n) => ['activity', n] as const), ...MAKERS.map((n) => ['maker', n] as const)]
const swaps = (page: Page) => page.locator('.log li[data-kind="swap"]')
const chosen = (page: Page) => page.locator('.log .row[aria-pressed="true"]')

test('test_P303_recordFirst: with no endpoint answering, /activity is complete and says to which block', async ({ page }) => {
  await open(page, '/activity')
  await expect(swaps(page)).toHaveCount(7)
  const day = new Date(file.readAt.timestamp * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  await expect(page.locator('.live')).toHaveText(
    `Unichain didn’t answer. This is complete to block ${file.readAt.block.toLocaleString('en-US')}, ${day}.`)
  await expect(page.locator('.sums dd').first()).toHaveText('7')
  await expect(page.locator('.log li').last()).toContainText('The pool opens')
  await open(page, '/activity/')
  await expect(swaps(page)).toHaveCount(7)
  await open(page, '/maker')
  await expect(page.locator('.sums dd').first()).toHaveText('6')
  await expect(page.locator('.books')).toContainText('So it should hold')
  // What only the chain can say is not shown until it is read.
  await expect(page.locator('.books')).not.toContainText('On chain now')
  await expect(page.locator('#maker .live.bad')).toHaveText('Unichain didn’t answer.')
})

test('test_P303_recordFirst: the built pages draw the committed record, whatever its length', async ({ page }) => {
  const committed = readRecord(
    JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as RecordFile)
  const chain = new Chain()
  for (const url of ENDPOINTS) chain.down.add(url)
  await chain.attach(page)
  await page.goto('/activity')
  const day = new Date(committed.readAt.timestamp * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  await expect(page.locator('.live')).toHaveText(
    `Unichain didn’t answer. This is complete to block ${committed.readAt.block.toLocaleString('en-US')}, ${day}.`)
  await expect(page.locator('.sums dd').first()).toHaveText(committed.rows.length.toLocaleString('en-US'))
  await page.goto('/maker')
  // With or without a maker: the record may come to hold either.
  await expect(page.locator('.who')).toContainText(`${committed.registry.length} of 6 places taken`)
})

/** A picture with the page's text taken off the water, to be read by colour. */
async function picture(page: Page) {
  const style = await page.addStyleTag({ content: '.lab, .when, .what, .inrow { visibility: hidden !important }' })
  const image = (await page.screenshot({ fullPage: true })).toString('base64')
  await style.evaluate((e) => (e as HTMLStyleElement).remove())
  return image
}

/** Counts of jade, silt and dry hatching in each box of a picture. */
const count = (page: Page, image: string, boxes: { x: number; y: number; width: number; height: number }[]) =>
  page.evaluate(async ({ image, boxes }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return boxes.map((box) => {
      const data = context.getImageData(box.x, box.y, box.width, box.height).data
      const found = { jade: 0, silt: 0, hatch: 0 }
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
        // The dry bed's stripe, #A58A63.
        if (Math.abs(r - 165) < 9 && Math.abs(g - 138) < 9 && Math.abs(b - 99) < 9) found.hatch++
        else if (g - r > 30) found.jade++
        else if (r - b > 35 && r - g > 10) found.silt++
      }
      return found
    })
  }, { image, boxes })

test('test_P303_engraving: the water at a row’s middle is shared as the swap was, and each figure is on its own', async ({ page }) => {
  test.setTimeout(200_000)
  for (const name of ['Up to date', 'The maker was out'] as const) {
    await state(page, 'activity', name)
    const rows: SwapRow[] = activity(record, name).state.rows
    const columns = await page.locator('.log li[data-kind="swap"] .run').evaluateAll((all) => all.map((e) => {
      const row = e.closest('.row')!.getBoundingClientRect()
      const column = e.getBoundingClientRect()
      return { x: Math.floor(column.x), y: Math.round(row.y + row.height / 2 + scrollY) - 2, width: Math.ceil(column.width), height: 4 }
    }))
    const image = await picture(page)
    const found = await count(page, image, columns)
    let wide = 0
    for (const [i, row] of rows.entries()) {
      const { jade, silt, hatch } = found[i]!
      // A dust swap's water is only the thread.
      if (jade + silt < 60) continue
      wide++
      const share = Number((row.makerIn * 1000n) / row.paid) / 10
      expect(Math.abs((100 * jade) / (jade + silt) - share), `${name}, row ${i}: ${jade} jade, ${silt} silt, share ${share}`)
        .toBeLessThanOrEqual(3)
      const out = row.legs.length > 0 && row.makerIn === 0n
      if (out) expect([jade, hatch > 0], `${name}, row ${i}`).toEqual([0, true])
      else expect(hatch, `${name}, row ${i}`).toBe(0)
    }
    expect(wide, name).toBeGreaterThanOrEqual(6)
    const labels = await page.locator('.lab').evaluateAll((all) => all.map((e) => {
      const box = e.getBoundingClientRect()
      return { tone: e.classList.contains('j') ? 'jade' : 'silt', box: {
        x: Math.round(box.x + box.width / 2) - 8, y: Math.round(box.y + box.height / 2 + scrollY) - 8, width: 16, height: 16,
      } }
    }))
    expect(labels.length, name).toBeGreaterThanOrEqual(6)
    const under = await count(page, image, labels.map((l) => l.box))
    for (const [i, label] of labels.entries()) {
      const { jade, silt } = under[i]!
      expect(label.tone === 'jade' ? jade : silt, `${name}, label ${i} (${label.tone}): ${jade} jade, ${silt} silt`)
        .toBeGreaterThan(label.tone === 'jade' ? silt : jade)
    }
  }
})

test('test_P303_tx: ?tx= chooses a listed swap, one that arrives later, and nothing for nonsense', async ({ page }) => {
  const listed = newestFirst[3]!
  await open(page, `/activity?tx=${listed.tx}`)
  await expect(chosen(page)).toHaveCount(1)
  await expect(page.locator('.slipbox .stamp').first()).toContainText(`Block ${listed.block.toLocaleString('en-US')},`)
  await open(page, '/activity?tx=0x12')
  await expect(page.locator('.slipbox .stamp').first()).toContainText(`Block ${newestFirst[0]!.block.toLocaleString('en-US')},`)

  const coming = made(record.registry[0]!.strategyHash, { at: HEAD_TIME + 300, amount: 250 })
  const block = `Block ${coming.block.toLocaleString('en-US')},`
  await state(page, 'activity', 'Up to date', DESKTOP, `&tx=${coming.tx}`)
  await expect(page.locator('.slipbox')).not.toContainText(block)
  await page.evaluate(() => (window as unknown as { arrive: () => void }).arrive())
  await expect(page.locator('.slipbox .stamp').first()).toContainText(block)

  // Without one, a swap that arrives does not move the choice.
  await state(page, 'activity', 'Up to date')
  await swaps(page).nth(2).locator('.row').click()
  const before = await page.locator('.slipbox').textContent()
  await page.evaluate(() => (window as unknown as { arrive: () => void }).arrive())
  await expect(swaps(page)).toHaveCount(8)
  await expect(swaps(page).nth(3).locator('.row')).toHaveAttribute('aria-pressed', 'true')
  expect(await page.locator('.slipbox').textContent()).toBe(before)

  // On a phone nothing is chosen until a row is tapped, or named.
  await open(page, '/activity', PHONE)
  await expect(chosen(page)).toHaveCount(0)
  await expect(page.locator('.inrow')).toHaveCount(0)
  await open(page, `/activity?tx=${listed.tx}`, PHONE)
  await expect(page.locator('.log li.sel .inrow .stamp').first()).toContainText(`Block ${listed.block.toLocaleString('en-US')},`)
})

test('test_P303_makerStates: in, out for band and for drift, one way out, several, none, books that differ', async ({ page }) => {
  test.setTimeout(200_000)
  const h2 = page.locator('.left h2').first()
  await state(page, 'maker', 'In')
  await expect(h2).toHaveText('The most it can take in one swap')
  await expect(page.locator('.take .most')).toHaveText(['2,067mUSDC', '1,985mMUMB'])
  await expect(page.locator('.ok')).toHaveText('It adds up to the last digit.')
  await expect(page.locator('.chan circle')).toHaveCount(6)
  await expect(page.locator('.ruler [data-pin="own"]')).toHaveCount(1)

  await state(page, 'maker', 'Out, for its price')
  await expect(h2).toHaveText('It can’t fill right now')
  await expect(page.locator('.take .most')).toHaveText(['0mUSDC', '0mMUMB'])
  await expect(page.locator('.take svg[data-dry]')).toHaveCount(2)
  await expect(page.locator('.left .why')).toHaveText('The price is outside the maker’s limit.')
  await expect(page.locator('[data-missed]')).toHaveCount(2)

  await state(page, 'maker', 'Out, price running')
  await expect(page.locator('.left .why')).toHaveText('The price moved too fast for the maker.')

  await state(page, 'maker', 'One direction out')
  await expect(h2).toHaveText('The most it can take in one swap')
  await expect(page.locator('.take .most')).toHaveText(['2,067mUSDC', '0mMUMB'])
  await expect(page.locator('.take svg[data-dry]')).toHaveCount(1)
  await expect(page.locator('.take .why')).toHaveText('The maker can’t cover a fill.')

  await state(page, 'maker', 'Three makers')
  await expect(page.locator('.who')).toContainText('3 of 6 places taken')
  await expect(page.locator('.pick button')).toHaveCount(3)
  await page.locator('.pick button').nth(1).click()
  await expect(page.locator('.pick button').nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.who')).toContainText('registered after')
  await expect(page.locator('.books')).toHaveCount(0)

  await state(page, 'maker', 'No maker')
  await expect(h2).toHaveText('No maker right now')
  await expect(page.locator('.left')).toContainText('The pool fills every swap by itself.')
  await expect(page.locator('.who')).toContainText('0 of 6 places taken')

  await state(page, 'maker', 'Books don’t match')
  await expect(page.locator('.ok.bad')).toHaveText('It holds 25 mUSDC more than these swaps explain.')
})

test('test_P303_riverRows: a second eviction keeps its reason, and the rows that are no swap stand as notes', async ({ page }) => {
  await state(page, 'activity', 'Evicted twice')
  const second = page.locator('.log li', { hasText: 'The second time in a day.' })
  await expect(second).toContainText('It had nothing left to fill with')
  await expect(second.locator('b')).toHaveClass('alarm')
  // The two sentences are two lines.
  const tops = await second.locator('.what .q').evaluateAll((all) => all.map((e) => e.getClientRects()[0]!.y))
  expect(tops[1]! - tops[0]!).toBeGreaterThan(10)
  await state(page, 'activity', 'Reading newer swaps')
  await expect(page.getByRole('button', { name: 'Read the swaps between' })).toHaveCount(0)
  await state(page, 'activity', 'Forty swaps')
  await expect(page.locator('.log li.note .row .what button')).toHaveText('Further upstream')
  await page.getByRole('button', { name: 'Further upstream' }).click()
  await expect(swaps(page)).toHaveCount(47)
})

/** Tabs through a page: every stop shows where it is, and is in view. */
async function tabbed(page: Page, stops: number) {
  const seen: string[] = []
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab')
    const focus = await page.evaluate(() => {
      const e = document.activeElement
      if (!e || e === document.body) return null
      const box = e.getBoundingClientRect()
      // A fill's dot shows focus by its own edge thickening.
      const dot = e.querySelector('circle')
      return {
        name: e.getAttribute('aria-label') || e.textContent!.trim(),
        ring: getComputedStyle(e).outlineStyle !== 'none' || (dot !== null && getComputedStyle(dot).strokeWidth === '4px'),
        inView: box.bottom > 0 && box.top < innerHeight,
      }
    })
    if (!focus) break
    expect(focus, focus.name).toMatchObject({ ring: true, inView: true })
    seen.push(focus.name)
  }
  return seen
}
const NAV = ['Confluence, home', 'Home', 'Swap', 'Activity', 'Maker', 'Lab', 'Docs', 'GitHub']
const FOOT = ['Docs', 'Known risks', 'Contracts']

test('test_P303_keyboard: every control is reached in order, shows where the focus is and works', async ({ page }) => {
  await open(page, '/activity')
  const names = await swaps(page).locator('.row').evaluateAll((all) => all.map((e) => e.textContent!.trim()))
  expect(await tabbed(page, 30)).toEqual([...NAV, ...names, 'See it on Uniscan', 'See inside it', 'Try the same swap', ...FOOT])
  // A row's name is what it shows: the whole sentence.
  await expect(swaps(page).nth(5).locator('.row')).toHaveAccessibleName('20:43 1,000 mUSDC for 991.54 mMUMB 6.61 more than the pool alone')
  await swaps(page).nth(5).locator('.row').focus()
  await page.keyboard.press('Enter')
  await expect(swaps(page).nth(5).locator('.row')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.slipbox h2')).toHaveText('1,000 mUSDC in')

  await open(page, '/maker')
  const fills = await page.locator('.chan a').evaluateAll((all) => all.map((e) => e.getAttribute('aria-label')!))
  expect(fills).toHaveLength(6)
  expect(await tabbed(page, 30)).toEqual([...NAV, '0xe4B6…61DD', ...fills, 'See it on Uniscan', ...FOOT])

  await state(page, 'maker', 'Three makers')
  await page.locator('.pick button').nth(2).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.pick button').nth(2)).toHaveAttribute('aria-pressed', 'true')
})

test('test_P303_axe: the built pages and every state, at 1440 and 390', async ({ page }) => {
  test.setTimeout(600_000)
  const clean = async (what: string) => {
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), what).toEqual([])
  }
  for (const size of [DESKTOP, PHONE]) {
    for (const path of ['/activity', `/activity?tx=${newestFirst[4]!.tx}`, '/maker']) {
      await open(page, path, size)
      await clean(`${path} ${size.width}`)
    }
    for (const [of, name] of EVERY) {
      await state(page, of, name, size)
      await clean(`${of} ${name} ${size.width}`)
    }
  }
})

test('test_P303_noSidewaysScroll: 320 to 1920 px, in every state', async ({ page }) => {
  test.setTimeout(900_000)
  for (const [of, name] of EVERY) {
    await state(page, of, name, PHONE)
    for (const width of [320, 360, 390, 430, 700, 701, 768, 1024, 1060, 1061, 1240, 1241, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 })
      await page.waitForTimeout(100)
      // The body hides what overflows, so the elements themselves are asked. The drawings reach past their boxes.
      const out = await page.evaluate(() => [...document.body.querySelectorAll<HTMLElement>('*')]
        .filter((e) => e instanceof HTMLElement && e.getClientRects().length > 0)
        .filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5 ||
          (e.matches('td, th, dd, b, p, h1, h2') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'))
        .map((e) => `${e.tagName} ${e.className} ${e.textContent!.slice(0, 30)}`))
      expect(out, `${of} ${name} ${width}`).toEqual([])
    }
  }
})

test('test_P303_reducedMotion: nothing moves, and a swap that arrives is simply there', async ({ page }) => {
  const water = () => page.locator('.log > svg').evaluate((e) => e.innerHTML)
  await state(page, 'activity', 'Up to date')
  const before = await water()
  await page.waitForTimeout(1500)
  expect(await water()).toBe(before)
  await page.evaluate(() => (window as unknown as { arrive: () => void }).arrive())
  await expect(swaps(page)).toHaveCount(8)
  await expect.poll(water).not.toBe(before)
  const arrived = await water()
  await page.waitForTimeout(1500)
  expect(await water()).toBe(arrived)
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
  await state(page, 'maker', 'In')
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
})
