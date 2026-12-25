// C3: the sections below the hero. Their numbers come from history.json, facts.ts and the addresses file.
import { expect, test, type Page } from '@playwright/test'
import { layout } from '../src/river/geometry.ts'
import { measure } from '../src/river/measure.ts'
import deployments from '../../deployments/unichain.json' with { type: 'json' }
import { ENDPOINTS } from '../src/chain/constants.ts'
import { Chain, out } from './chain.ts'
import { colours, water } from './pixels.ts'

async function open(page: Page, size = { width: 1440, height: 900 }, chain = new Chain()) {
  await chain.attach(page)
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
}

/** The x of the decimal point in each element's text. */
const points = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((elements) => elements.map((element) => {
    const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const at = n.textContent!.indexOf('.')
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(n, at)
      range.setEnd(n, at + 1)
      return range.getBoundingClientRect().left
    }
    return -1
  }))

test('test_P301_record: the 21 December swap to the last digit, aligned on the point', async ({ page }) => {
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await open(page, size)
    const record = page.locator('#record')
    await expect(record.locator('h2')).toHaveText('It has already run on mainnet')
    await expect(record.locator('.big')).toHaveText('1,000 mUSDC in, on Unichain, 21 December 2026.')
    await expect(record.locator('dt')).toHaveText([
      'The pool alone, from the same state', 'What the swap delivered, in mMUMB', 'More for the trader'])
    await expect(record.locator('dd')).toHaveText(
      ['984.934194542570551127', '991.549859869719173233', '006.615665327148622106'])
    // The two leading zeros only hold the place.
    await expect(record.locator('dd .pad')).toHaveCSS('visibility', 'hidden')
    const x = await points(page, '#record dd')
    expect(Math.max(...x) - Math.min(...x)).toBeLessThan(1)
    await expect(record.getByRole('link', { name: 'See it on Uniscan' })).toHaveAttribute(
      'href', 'https://uniscan.xyz/tx/0x0bdc5396778975814804c9ced1e18a966bc0b54ebce0cb6d3a11922cf4251eb4')
    await expect(record.getByRole('link', { name: 'See the exact-output swap' })).toHaveAttribute(
      'href', 'https://uniscan.xyz/tx/0xf2f1518a7eaccd6b2011e94ab949aa79b46781b4bb115ca3a0fe54353442c818')
  }
})

/** Scrolls so that the scene's plates ride at this fraction of its height (they sit at 52% of the window). */
async function scene(page: Page, fraction: number) {
  const { island } = layout(await page.evaluate(measure))
  await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }),
    Math.round(island.top + island.height * fraction - page.viewportSize()!.height * 0.52))
  await page.waitForTimeout(400)
}

const STAGES = [
  { at: 0.06, plates: { f0: '1,000mUSDC' } },
  { at: 0.4, plates: { f1: '551.31mUSDC', f2: '448.69mUSDC' } },
  { at: 0.7, plates: { f1: '546.65mMUMB', f2: '444.90mMUMB' } },
  { at: 0.97, plates: { f0: '991.55mMUMB' } },
] as const

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`test_P301_scene: ${size.width} px, the plates ride their own channels with the 21 December amounts`, async ({ page }) => {
    // The quote on screen has the maker out, so only the scene's own split can put jade under the maker's plate.
    await open(page, size, new Chain((tokens) => (tokens === 1000 ? out(2, 1_000_000_000n) : {})))
    await expect(page.locator('#tj')).toContainText('is dry')
    for (const stage of STAGES) {
      await scene(page, stage.at)
      for (const id of ['f0', 'f1', 'f2'] as const) {
        const plate = page.locator(`#${id}`)
        const text = (stage.plates as Record<string, string>)[id]
        if (text) await expect(plate).toHaveText(text)
        else await expect(plate).toBeHidden()
      }
      const under = await water(page, Object.keys(stage.plates).map((id) => `#${id}`))
      const [maker, pool] = under
      if ('f1' in stage.plates) expect([maker, pool], `at ${stage.at}`).toEqual(['jade', 'silt'])
      else expect(['jade', 'silt', 'mixed'], `at ${stage.at}`).toContain(maker)
    }
    // Four captions, and the same story as a list for a screen reader.
    await expect(page.locator('#scene .cap')).toHaveText([
      'The trader pays in', 'The hook splits it for the best price', 'The maker’s guard checks the fill',
      'One payment comes out'])
    await expect(page.locator('#scene')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.locator('#inside ol.sr li')).toHaveText([
      'The trader pays 1,000 mUSDC.',
      'The hook sends 551.31 mUSDC to the maker and 448.69 mUSDC to the pool.',
      'The maker’s guard checks the price, and the maker pays 546.65 mMUMB from their wallet.',
      'The pool pays 444.90 mMUMB.',
      'The trader receives 991.55 mMUMB.',
    ])
    const cents = (t: string) => Math.round(Number(t) * 100)
    expect(cents('551.31') + cents('448.69')).toBe(100_000)
    expect(cents('546.65') + cents('444.90')).toBe(99_155)
  })
}

const verdict = (page: Page) => page.locator('#verdict')
const staff = (page: Page) => page.locator('#staff text')

test('test_P301_guardTrial: past a limit the maker refuses and its water goes; the quote is untouched', async ({ page }) => {
  // On the recorded quote: nothing answers, so the figures are the record's.
  const chain = new Chain()
  for (const url of ENDPOINTS) chain.silent.add(url)
  await open(page, { width: 1440, height: 900 }, chain)
  const hero = await page.locator('.quote').innerText()
  await page.locator('#guard').scrollIntoViewIfNeeded()
  await page.locator('#try').scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await expect(page.locator('#guard .big')).toHaveText('No fill more than 2% from the price the block opened at.')
  await expect(verdict(page)).toHaveText('Your quote is 0.54% away: the maker fills it.')
  await expect(staff(page)).toHaveText(['0.9978', '0.9782', '0.9587', 'drag'])
  expect((await colours(page)).jade).toBeGreaterThan(5000)

  await page.locator('#try').fill('2')
  await expect(verdict(page)).toHaveText('2.00% away: the maker fills it.')
  await page.locator('#try').fill('2.1')
  await expect(verdict(page)).toHaveText('2.10% away: refused. The pool fills it alone.')
  await expect(page.locator('#try')).toHaveAttribute('aria-valuetext', /mMUMB per mUSDC, 2\.10% away: refused/)
  await page.waitForTimeout(400)
  expect((await colours(page)).jade).toBe(0)
  expect(await page.locator('.quote').innerText()).toBe(hero)

  await page.locator('#try').fill('-2.1')
  await expect(verdict(page)).toHaveText('2.10% away: refused. The pool fills it alone.')
  // Leaving the section ends the trial.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
  await page.waitForTimeout(400)
  expect((await colours(page)).jade).toBeGreaterThan(5000)
  await page.locator('#try').scrollIntoViewIfNeeded()
  await expect(verdict(page)).toHaveText('Your quote is 0.54% away: the maker fills it.')
})

test('test_P301_guardTrial: with the maker out there is no marker until one is dragged', async ({ page }) => {
  await open(page, { width: 1440, height: 900 }, new Chain((t) => (t === 1000 ? out(2, 1_000_000_000n) : {})))
  await expect(page.locator('#tj')).toContainText('is dry')
  await page.locator('#try').scrollIntoViewIfNeeded()
  await expect(verdict(page)).toHaveText('The maker is out. The pool fills the swap.')
  await expect(staff(page)).toHaveText(['0.9978', '0.9782', '0.9587'])
})

// Out for drift or funds, a price inside the limit fills nothing; out for the price itself, it would.
for (const [status, inside] of [[3, 'The maker is out. The pool fills the swap.'], [4, 'The maker is out. The pool fills the swap.'],
  [2, '1.00% away: the maker fills it.']] as const) {
  test(`test_P301_guardTrial: maker out with status ${status}, a price inside the limit`, async ({ page }) => {
    await open(page, { width: 1440, height: 900 }, new Chain((t) => (t === 1000 ? out(status, 1_000_000_000n) : {})))
    await expect(page.locator('#tj')).toContainText('is dry')
    await page.locator('#try').scrollIntoViewIfNeeded()
    await page.locator('#try').fill('1')
    await expect(verdict(page)).toHaveText(inside)
    await expect(page.locator('#try')).toHaveAttribute('aria-valuetext', new RegExp(inside.replace(/\./g, '\\.')))
    await page.locator('#try').fill('2.1')
    await expect(verdict(page)).toHaveText('2.10% away: refused. The pool fills it alone.')
  })
}

test('test_P301_checks: what has been checked and what hasn’t, and the three contracts', async ({ page }) => {
  await open(page)
  const checks = page.locator('#checks')
  await expect(checks.locator('h2')).toHaveText('What has been checked, and what hasn’t')
  await expect(checks.locator('h3')).toHaveText(['Checked', 'Not covered'])
  await expect(checks.locator('li')).toHaveText([
    '393 contract tests', '15 attack scenarios', 'Both live swaps match their quotes exactly', 'No owner, no admin key',
    'No outside audit', 'Test tokens with no value', 'No fee-on-transfer tokens',
    'A rival can push a small maker out for a block',
  ])
  const { hook, lens, bandGuard } = deployments.contracts
  await expect(checks.locator('th')).toHaveText(['Hook', 'Quote lens', 'Maker’s guard'])
  await expect(checks.locator('td.a')).toHaveText([hook.address, lens.address, bandGuard.address])
  const links = checks.getByRole('link', { name: 'Read the code' })
  await expect(links).toHaveCount(3)
  for (const [i, { address }] of [hook, lens, bandGuard].entries())
    await expect(links.nth(i)).toHaveAttribute('href', `https://uniscan.xyz/address/${address}#code`)
})

test('test_P301_footer: the closing line, the two links and the pause button, and no credit line', async ({ page }) => {
  await open(page)
  const footer = page.locator('footer')
  expect((await footer.innerText()).split(/\n+/).map((l) => l.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' '))
    .toBe('Two waters, one swap, nothing left over Docs Source on GitHub Known risks Pause the water')
})
