// C2: the live reads, every row of the quote table as the page shows it, the fallback and the polling rules.
import { expect, test, type Page } from '@playwright/test'
import { ENDPOINTS } from '../src/chain/constants.ts'
import { Chain, out, READ_AT, RECORDED_AT, setHidden, type Shapes } from './chain.ts'

const total = (page: Page) => page.locator('.quote output')
const gain = (page: Page) => page.locator('.quote .gain')
const source = (page: Page) => page.locator('.quote .src')
const amount = (page: Page) => page.locator('#amt')
const slider = (page: Page) => page.locator('#rng')

const LIVE = `Read from the contract on Unichain at block ${READ_AT}. Test tokens, no value.`
/** No live read has landed: the numbers on screen are the record's. */
const FAILED = `Unichain didn’t answer. Recorded at block ${RECORDED_AT} on 22 December 2026. Test tokens, no value.`

async function open(page: Page, chain: Chain, path = '/') {
  await chain.attach(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(path)
}

test('test_P301_firstPaintIsComplete: with no endpoint answering yet, nothing is missing', async ({ page }) => {
  const chain = new Chain()
  for (const url of ENDPOINTS) chain.silent.add(url)
  await open(page, chain)
  await expect(total(page)).toHaveText('970.0274')
  await expect(gain(page)).toHaveText('6.39 more than the pool alone would give: a 0.66% better price.')
  await expect(source(page)).toHaveText(`Recorded at block ${RECORDED_AT} on 22 December 2026. Test tokens, no value.`)
  await expect(page.locator('#tj b')).toHaveText('534.42')
  await expect(page.locator('#ts b')).toHaveText('435.60')
  await expect(slider(page)).toHaveAttribute('max', '3000')
  await expect(page.locator('body')).not.toContainText('—')
  await expect(page.locator('[role="progressbar"], .spinner')).toHaveCount(0)
})

test('test_P301_liveReplacesRecorded: the quote, the ladder and the source line come from the chain', async ({ page }) => {
  const chain = new Chain((tokens) => ({ totalIn: tokens > 2500 ? 2_500_000_000n : undefined }))
  await open(page, chain, '/?debug')
  await expect(total(page)).toHaveText('975.0000')
  await expect(gain(page)).toHaveText('10.00 more than the pool alone would give: a 1.03% better price.')
  await expect(source(page)).toHaveText(LIVE)
  await expect(slider(page)).toHaveAttribute('max', '2500')
  await expect(page.locator('.debug')).toContainText(ENDPOINTS[0]!)
  await expect(page.locator('.debug')).toContainText('67199998')
  // Dragged to a ladder step: its number is on screen at once, before the resting quote answers.
  const release = chain.hold((r) => r.amounts.length === 1 && r.amounts[0] === 2_000_000_000n)
  await slider(page).fill('2000')
  await expect(total(page)).toHaveText('1,950.0000')
  release()
})

test('test_P301_staleAnswerDropped: a late answer to an old amount changes nothing', async ({ page }) => {
  const chain = new Chain()
  await open(page, chain)
  await expect(source(page)).toHaveText(LIVE)
  const release = chain.hold((r) => r.amounts.length === 1 && r.amounts[0] === 1_234_000_000n)
  await amount(page).fill('1234')
  await expect.poll(() => chain.log.filter((r) => r.amounts[0] === 1_234_000_000n).length).toBeGreaterThan(1)
  await amount(page).fill('1111')
  await expect(total(page)).toHaveText('1,083.2250')
  release()
  await page.waitForTimeout(500)
  await expect(total(page)).toHaveText('1,083.2250')
  await expect(source(page)).toHaveText(LIVE)
})

// Each row of the table, at an amount that is not on the ladder, so only the resting quote can answer.
const ROWS: Shapes = (tokens) => {
  const wei = BigInt(tokens) * 10n ** 6n
  if (tokens === 2222) return { poolOnlyIn: 1_684_281_016n }
  if (tokens === 9999) return { quoter: 'tooBig', totalIn: 3_800_000_000n }
  if (tokens === 1112) return out(2, wei)
  if (tokens === 1113) return out(3, wei)
  if (tokens === 1114) return out(4, wei)
  if (tokens === 1115) return out(8, wei)
  if (tokens === 1116) return { quoter: (wei * 10n ** 12n * 965n) / 1000n }
  if (tokens === 1117) return { quoter: 1_000n * 10n ** 18n }
  if (tokens === 1118) return { poolExact: false, quoter: 1_001n * 10n ** 18n }
  if (tokens === 1119) return { planCode: 6 }
  return {}
}
const POOL_FILLS = 'so the pool fills all of it.'

test('test_P301_quoteTable: every row, as the page shows it', async ({ page }) => {
  const chain = new Chain(ROWS)
  await open(page, chain)
  await expect(source(page)).toHaveText(LIVE)
  const type = (value: string) => amount(page).fill(value)
  const dry = page.locator('#tj')

  await type('1111')
  await expect(gain(page)).toHaveText('11.11 more than the pool alone would give: a 1.03% better price.')

  await type('2222')
  await expect(gain(page)).toHaveText(
    'The pool alone would run dry at 1,684 mUSDC. With the maker, all 2,222 goes through.')
  await expect(gain(page)).not.toContainText('%')
  await expect(total(page)).toHaveText('2,166.4500')

  for (const [value, sentence, pool] of [
    ['1112', `The price is outside the maker’s limit, ${POOL_FILLS}`, '1,073.0800'],
    ['1113', `The price moved too fast for the maker, ${POOL_FILLS}`, '1,074.0450'],
    ['1114', `The maker can’t cover a fill right now, ${POOL_FILLS}`, '1,075.0100'],
    ['1115', 'The pool fills all of it.', '1,075.9750'],
    ['1116', `The maker’s fill would fail right now, ${POOL_FILLS}`, '1,076.9400'],
  ] as const) {
    await type(value)
    await expect(gain(page)).toHaveText(sentence)
    await expect(total(page)).toHaveText(pool)
    await expect(dry).toHaveText('the maker’s streamis dry')
  }

  // Quotes that disagree otherwise: V4Quoter's total, no split.
  await type('1117')
  await expect(total(page)).toHaveText('1,000.0000')
  await expect(gain(page)).toHaveText('')
  await expect(page.locator('#tj b, #ts b')).toHaveCount(0)

  // Past the pool walk: V4Quoter's total, one stream.
  await type('1118')
  await expect(total(page)).toHaveText('1,001.0000')
  await expect(gain(page)).toHaveText('')

  // The plan could not run: the numbers stay.
  await type('1119')
  await expect(source(page)).toContainText('Unichain didn’t answer.')
  await expect(total(page)).toHaveText('1,001.0000')

  await type('9999')
  await expect(page.locator('.quote .toobig')).toHaveText(
    'That is more than the pool and the maker can fill right now. Try 3,000 or less.')
  await expect(total(page)).toHaveCount(0)

  await type('')
  await expect(page.locator('.quote .hint')).toHaveText('Enter an amount')
  await expect(page.locator('.quote .toobig')).toBeVisible()
  await type('0')
  await expect(page.locator('.quote .hint')).toBeVisible()
  await type('1111')
  await expect(total(page)).toHaveText('1,083.2250')
  await expect(source(page)).toHaveText(LIVE)
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  await expect(page.locator('.quote .get .unit')).toHaveText('mUSDC')
  await expect(total(page)).toHaveText('1,083.2250')
})

test('test_P301_fallback: a failing endpoint is passed over', async ({ page }) => {
  const chain = new Chain()
  chain.down.add(ENDPOINTS[0]!)
  await open(page, chain, '/?debug')
  await expect(source(page)).toHaveText(LIVE)
  await expect(page.locator('.debug')).toContainText(ENDPOINTS[1]!)
})

test('test_P301_fallback: no answer in 6 s moves on to the next endpoint', async ({ page }) => {
  await page.clock.install()
  const chain = new Chain()
  chain.silent.add(ENDPOINTS[0]!)
  await open(page, chain)
  await expect(source(page)).toContainText('Recorded at block')
  await page.clock.runFor(6_500)
  await expect(source(page)).toHaveText(LIVE)
  expect(new Set(chain.log.map((r) => r.url))).toEqual(new Set([ENDPOINTS[1]]))
})

test('test_P301_fallback: with every endpoint down the last numbers stay and the source line says so', async ({ page }) => {
  const chain = new Chain()
  for (const url of ENDPOINTS) chain.down.add(url)
  await open(page, chain)
  await expect(source(page)).toHaveText(FAILED)
  await expect(total(page)).toHaveText('970.0274')
  await expect(page.locator('body')).not.toContainText('—')
  await expect(gain(page)).toContainText('6.39 more')
  // The recorded ladder still answers the slider.
  await slider(page).fill('2000')
  await expect(total(page)).toHaveText('1,929.6214')
})

test('test_P301_rereadEvery30s: the visible amount is read again, and an equal answer leaves the ladder', async ({ page }) => {
  await page.clock.install()
  const chain = new Chain()
  await open(page, chain)
  await expect(source(page)).toHaveText(LIVE)
  await expect.poll(() => chain.count('chunk')).toBe(4)
  expect(chain.count('quote')).toBe(1)
  await page.clock.runFor(29_000)
  expect(chain.count('quote')).toBe(1)
  await page.clock.runFor(2_000)
  await expect.poll(() => chain.count('quote')).toBe(2)
  await page.clock.runFor(30_000)
  await expect.poll(() => chain.count('quote')).toBe(3)
  expect(chain.count('chunk')).toBe(4)
})

test('test_P301_ladderReloadsWhenItDiffers: a changed answer reloads both ladders', async ({ page }) => {
  await page.clock.install()
  const chain = new Chain()
  await open(page, chain)
  await expect.poll(() => chain.count('chunk')).toBe(4)
  chain.change((tokens) => ({ maker: 40, totalIn: tokens > 2500 ? 2_500_000_000n : undefined }))
  chain.head += 30n
  await page.clock.runFor(31_000)
  await expect(page.locator('#tj b')).toHaveText('390.00')
  await expect.poll(() => chain.count('chunk')).toBe(8)
  await expect(slider(page)).toHaveAttribute('max', '2500')
})

test('test_P301_hiddenTabDoesNotPoll: nothing is read while the tab is hidden', async ({ page }) => {
  await page.clock.install()
  const chain = new Chain()
  await open(page, chain)
  await expect.poll(() => chain.count('chunk')).toBe(4)
  await expect(source(page)).toHaveText(LIVE)
  await setHidden(page, true)
  const seen = chain.log.length
  await page.clock.runFor(120_000)
  await page.waitForTimeout(300)
  expect(chain.log.length).toBe(seen)
  // Back again: read at once, then every 30 s.
  await setHidden(page, false)
  await expect.poll(() => chain.count('quote')).toBe(2)
  await page.clock.runFor(31_000)
  await expect.poll(() => chain.count('quote')).toBe(3)
})

test('test_P301_hiddenTabDoesNotPoll: an answer that lands after the tab is hidden starts nothing', async ({ page }) => {
  await page.clock.install()
  const chain = new Chain()
  await open(page, chain)
  await expect.poll(() => chain.count('chunk')).toBe(4)
  await expect(source(page)).toHaveText(LIVE)
  // The pool has changed, so this re-read would reload the ladders; it is held until the tab is hidden.
  chain.change(() => ({ maker: 40 }))
  const release = chain.hold((r) => r.amounts.length === 1)
  await page.clock.runFor(31_000)
  await expect.poll(() => chain.count('quote')).toBe(2)
  await setHidden(page, true)
  release()
  await expect(page.locator('#tj b')).toHaveText('390.00')
  await page.waitForTimeout(300)
  expect(chain.count('chunk')).toBe(4)
})

test('test_P301_fallback: once a live read has landed, a failure names the block on screen', async ({ page }) => {
  const chain = new Chain()
  await open(page, chain)
  await expect(source(page)).toHaveText(LIVE)
  await expect.poll(() => chain.count('chunk')).toBe(4)
  for (const url of ENDPOINTS) chain.down.add(url)
  await amount(page).fill('1111')
  await expect(source(page)).toHaveText(`Unichain didn’t answer. Showing block ${READ_AT}. Test tokens, no value.`)
})

test('test_P301_decimalAmount: a fraction, a tiny amount and a huge one leave the page standing', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const chain = new Chain()
  await open(page, chain)
  await expect(source(page)).toHaveText(LIVE)
  for (const text of ['1000.5', '1,234.56', '0.5', '50.000001', '999999999999999']) {
    await amount(page).fill(text)
    await expect(page.locator('h1')).toBeVisible()
    await expect(amount(page)).toHaveValue(text)
  }
  await amount(page).fill('1000.5')
  await expect(page.locator('#rng')).toHaveAttribute('aria-valuetext', '1,000.5 mUSDC')
  await expect(total(page)).toHaveText('975.4875')
  expect(errors).toEqual([])
})
