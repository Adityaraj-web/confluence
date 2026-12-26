// P3-05's leftovers: Home's first caption on a phone, and /swap's two waiting lines on a low, wide window.
import { expect, test, type Page } from '@playwright/test'
import { Chain } from './chain.ts'
import { MockWallet } from './mockWallet.ts'

// No pixel of either river is read here, so no software GL: the layout is the same without it.
test.use({ launchOptions: { args: [] } })

test('test_P305_plate: on a phone the first caption and the waiting plate are at least 6 px apart', async ({ page }) => {
  await new Chain().attach(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/')
  await expect(page.locator('.quote .src')).toContainText('Read from the contract')
  await page.evaluate(() => document.fonts.ready.then(() => undefined))

  for (const width of [320, 360, 390, 820]) {
    await page.setViewportSize({ width, height: 844 })
    // The scene low in the window: the plate has not set off yet, and waits at the scene's top.
    const measure = () => page.evaluate(() => {
      document.documentElement.style.scrollBehavior = 'auto'
      const scene = document.querySelector('#scene')!
      scrollTo(0, scrollY + scene.getBoundingClientRect().top - innerHeight * 0.8)
      const captions = [...document.querySelectorAll<HTMLElement>('.cap')]
      const first = captions[0]!.getBoundingClientRect()
      const plate = document.querySelector('#f0')!.getBoundingClientRect()
      return {
        atRest: Math.abs(plate.top + plate.height / 2 - scene.getBoundingClientRect().top) < 1,
        apart: plate.top - first.bottom >= 6,
        underTheLinks: first.top > document.querySelector('.links.real')!.getBoundingClientRect().bottom,
        // The other three stand where they did.
        others: captions.slice(1).map((c) => Math.round(parseFloat(c.style.top))),
      }
    })
    await expect.poll(measure, { message: `${width} px` })
      .toEqual({ atRest: true, apart: true, underTheLinks: true, others: [308, 728, 1418] })
    await expect(page.locator('#f0')).toContainText('1,000')
  }
})

/** Connected on Unichain with the tokens and the token approval, ready to swap 1,000 mUSDC, on a clock the test can
 *  step. */
async function ready(page: Page) {
  const chain = new Chain()
  const wallet = new MockWallet(chain)
  wallet.chainId = '0x82'
  chain.wallet.balance = [5_000_000_000n, 0n]
  chain.wallet.toPermit2 = [1n << 255n, 0n]
  await chain.attach(page)
  await wallet.attach(page)
  await page.clock.install()
  await page.setViewportSize({ width: 1520, height: 730 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/swap')
  await expect(page.locator('.stamp')).toContainText('Read from the contract')
  await page.locator('#wallet').click()
  await expect(page.locator('.go')).toHaveText('Swap')
  return wallet
}

for (const { line, button, leaveIt } of [
  { line: 'Nothing showing? Open your wallet.', button: 'Confirm in your wallet', leaveIt: (w: MockWallet) => { w.silent = 'eth_sendTransaction' } },
  { line: 'Still waiting.', button: 'On its way', leaveIt: (w: MockWallet) => { w.slow = true } },
]) {
  test(`test_P305_waiting: “${line}” shows over the gain sentence on a low, wide window`, async ({ page }) => {
    const wallet = await ready(page)
    leaveIt(wallet)
    await page.locator('.go').click()
    await expect(page.locator('.go')).toHaveText(button)
    const place = () => page.locator('.go').boundingBox()
    const before = await place()
    await page.clock.runFor(61_000)

    const alert = page.locator('.alert')
    const say = page.locator('.say')
    for (const [width, height] of [[1520, 730], [1366, 768], [1141, 800]] as const) {
      await page.setViewportSize({ width, height })
      await expect(alert, `${width}x${height}`).toHaveText(line)
      await expect(alert).toBeInViewport({ ratio: 1 })
      await expect(say).not.toContainText(line)
      await expect(page.locator('#gain')).toBeHidden()
      // Said once: one live region holds it.
      await expect(page.getByRole('status').filter({ hasText: line })).toHaveCount(1)
    }
    // Nothing moved for it.
    await page.setViewportSize({ width: 1520, height: 730 })
    expect(await place()).toEqual(before)
    // A taller window, or one column: the line is where it was.
    for (const [width, height] of [[1440, 900], [1140, 730]] as const) {
      await page.setViewportSize({ width, height })
      await expect(say, `${width}x${height}`).toContainText(line)
      await expect(alert).toHaveText('')
      await expect(page.locator('#gain')).toBeVisible()
    }
  })
}
