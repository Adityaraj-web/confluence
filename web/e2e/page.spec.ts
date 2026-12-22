// C3: the sections below the hero. Their numbers come from history.json, facts.ts and the addresses file.
import { expect, test, type Page } from '@playwright/test'
import { Chain } from './chain.ts'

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
