// The wallet's path on a mocked chain: connect, switch, claim, approve, sign, swap; a reload in the middle; and every
// way of stopping before anything is sent.
import { expect, test, type Page } from '@playwright/test'
import { universalRouterAbi } from '../src/abi/universalRouter.ts'
import { decodeFunctionData, hexToNumber } from 'viem'
import { TOKENS, UNIVERSAL_ROUTER } from '../src/chain/constants.ts'
import { TEST_FAUCET } from '../test/fixtures/rpc.ts'
import { Chain, out } from './chain.ts'
import { MockWallet } from './mockWallet.ts'

async function open(page: Page, { chain = new Chain(), wallet = new MockWallet(chain), size = { width: 1440, height: 900 } } = {}) {
  await chain.attach(page)
  await wallet.attach(page)
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/swap')
  await expect(page.locator('.stamp')).toContainText('Read from the contract')
  return { chain, wallet }
}
const go = (page: Page) => page.locator('.go')
const say = (page: Page) => page.locator('.say')
const alert = (page: Page) => page.locator('.alert')

/** Connected on Unichain with the tokens and the token approval, ready to swap 1,000 mUSDC. */
async function ready(page: Page, chain = new Chain()) {
  const wallet = new MockWallet(chain)
  wallet.chainId = '0x82'
  chain.wallet.balance = [5_000_000_000n, 0n]
  chain.wallet.toPermit2 = [1n << 255n, 0n]
  await open(page, { chain, wallet })
  await page.locator('#wallet').click()
  await expect(go(page)).toHaveText('Swap')
  return { chain, wallet }
}

test('test_P302_path: connect, switch, claim, approve, sign, swap, with the button saying each step', async ({ page }) => {
  const { wallet } = await open(page)
  await expect(page.locator('.faucet')).toHaveText('It’s short of mMUMB, so that’s what the faucet gives.')
  await page.getByRole('button', { name: 'Connect a wallet' }).first().click()
  await expect(go(page)).toHaveText('Switch to Unichain')
  await go(page).click()
  await expect(go(page)).toHaveText('Get 1,000 test mMUMB')
  await expect(say(page)).toHaveText('Free, once a day. You pay only the gas.')
  await go(page).click()
  // The form turns to the token received.
  await expect(go(page)).toHaveText('Approve mMUMB')
  await expect(page.locator('#pay .unit')).toHaveText('mMUMB')
  await expect(page.locator('#a')).toHaveValue('1,000')
  await expect(page.locator('#pay .held')).toContainText('You hold 1,000 mMUMB.')
  // A reload in the middle comes back at the same step, with the wallet, from the chain.
  await page.reload()
  await expect(page.locator('#wallet')).toHaveText('0x49Dd…E8AC')
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  await expect(go(page)).toHaveText('Approve mMUMB')
  await go(page).click()
  await expect(go(page)).toHaveText('Swap')
  await expect(say(page)).toHaveText('Your wallet asks for a signature, then the swap.')
  await go(page).click()
  const slip = page.locator('#slip')
  await expect(slip.locator('h2')).toHaveText('Swapped')
  // The whole claim is spent and today's is taken: there is nothing to swap again with.
  await expect(go(page)).toHaveText('Rehearse this swap')
  await expect(alert(page)).toContainText('You’ve had today’s test tokens.')
  await expect(slip.locator('dt').first()).toHaveText('You got')
  await expect(slip.getByRole('link', { name: 'See it on Uniscan' })).toHaveAttribute('href', `https://uniscan.xyz/tx/${wallet.sent[2]!.hash}`)
  await expect(slip.getByRole('link', { name: 'See it in Activity' })).toHaveAttribute('href', `/activity?tx=${wallet.sent[2]!.hash}`)
  // In two columns the slip is beside the form, so the line under the button stays hidden (D-92).
  await expect(page.locator('.brief')).toBeHidden()

  expect(wallet.sent.map((t) => t.to.toLowerCase())).toEqual(
    [TEST_FAUCET, TOKENS[1].address, UNIVERSAL_ROUTER].map((a) => a.toLowerCase()))
  expect(wallet.signed).toBe(1)
  const swap = wallet.sent[2]!
  // max(1,448,072, minHookGas 2,151,859 + 1,448,072).
  expect(hexToNumber(swap.gas!)).toBe(3_599_931)
  expect(decodeFunctionData({ abi: universalRouterAbi, data: swap.data }).args[0]).toBe('0x0a10')
  // Claim and approve leave the gas to the wallet.
  expect(wallet.sent.slice(0, 2).map((t) => t.gas)).toEqual([undefined, undefined])

  // Swap back what was received, all of it.
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  await page.getByRole('button', { name: 'Use all' }).click()
  await expect(page.locator('#a')).toHaveValue('975')
  await expect(go(page)).toHaveText('Approve mUSDC')
  await go(page).click()
  await expect(go(page)).toHaveText('Swap')
  await go(page).click()
  await expect(slip.locator('h2')).toHaveText('Swapped')
  await expect(slip.locator('dd').first()).toContainText('mMUMB')
  expect(wallet.signed).toBe(2)
  expect(wallet.sent).toHaveLength(5)
})

test('test_P302_claimAmount: asking for more than is held, then claiming, leaves 1,000 in the field', async ({ page }) => {
  const chain = new Chain()
  const wallet = new MockWallet(chain)
  wallet.chainId = '0x82'
  chain.wallet.balance = [0n, 1_983_099_719_739_438_346_466n]
  await open(page, { chain, wallet })
  await page.locator('#wallet').click()
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  await page.locator('#a').fill('2000')
  await expect(go(page)).toHaveText('Get 1,000 test mMUMB')
  await go(page).click()
  await expect(go(page)).toHaveText('Approve mMUMB')
  await expect(page.locator('#a')).toHaveValue('1,000')
  await expect(page.locator('#pay .unit')).toHaveText('mMUMB')
})

test('test_P302_limit: ?debug shows the G handed to the wallet, to compare with what the wallet says', async ({ page }) => {
  const chain = new Chain()
  const wallet = new MockWallet(chain)
  wallet.chainId = '0x82'
  chain.wallet.balance = [5_000_000_000n, 0n]
  chain.wallet.toPermit2 = [1n << 255n, 0n]
  await open(page, { chain, wallet })
  await page.goto('/swap?debug')
  await page.locator('#wallet').click()
  await expect(go(page)).toHaveText('Swap')
  await expect(page.locator('.limit')).toHaveCount(0)
  await go(page).click()
  await expect(page.locator('#slip h2')).toHaveText('Swapped')
  await expect(page.locator('.limit')).toHaveText(`G sent to the wallet: ${hexToNumber(wallet.sent[0]!.gas!).toLocaleString('en-US')}`)
})

test('test_P302_pending: asked, sent, and a reload that keeps waiting and offers no second swap', async ({ page }) => {
  const { wallet } = await ready(page)
  wallet.slow = true
  await go(page).click()
  await expect(go(page)).toHaveText('On its way')
  await expect(go(page)).toBeDisabled()
  await expect(say(page)).toContainText('Sent. Waiting for the next block.')
  await expect(say(page).locator('a')).toHaveAttribute('href', /uniscan\.xyz\/tx\/0x0+1$/)
  await page.reload()
  await expect(go(page)).toHaveText('On its way')
  await expect(go(page)).toBeDisabled()
  await page.locator('#a').fill('500')
  await expect(go(page)).toHaveText('On its way')
  wallet.land(wallet.sent[0]!.hash)
  await expect(page.locator('#slip h2')).toHaveText('Swapped')
  expect(wallet.sent).toHaveLength(1)
})

test('test_P302_swappedResult: in one column the line under the button says what was received, with the link', async ({ page }) => {
  const chain = new Chain()
  const wallet = new MockWallet(chain)
  wallet.chainId = '0x82'
  chain.wallet.balance = [5_000_000_000n, 0n]
  chain.wallet.toPermit2 = [1n << 255n, 0n]
  await open(page, { chain, wallet, size: { width: 390, height: 844 } })
  await page.locator('#wallet').click()
  await expect(go(page)).toHaveText('Swap')
  await go(page).click()
  const brief = page.locator('.brief')
  await expect(brief).toHaveText('You got 975.0000 mMUMB. See it on Uniscan')
  await expect(brief.getByRole('link')).toHaveAttribute('href', `https://uniscan.xyz/tx/${wallet.sent[0]!.hash}`)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  const [at, button] = [(await brief.boundingBox())!, (await go(page).boundingBox())!]
  expect(at.y).toBeGreaterThanOrEqual(button.y + button.height)
  expect(at.y + at.height).toBeLessThanOrEqual(844)
  // Another amount: the result goes.
  await page.locator('#a').fill('500')
  await expect(brief).toHaveCount(0)
})

test('test_P302_replaced: cancelled in the wallet after a reload, the form unlocks and says so', async ({ page }) => {
  const { chain, wallet } = await ready(page)
  wallet.slow = true
  await go(page).click()
  await expect(go(page)).toHaveText('On its way')
  await page.reload()
  await expect(go(page)).toHaveText('On its way')
  // Another transaction took its nonce, and spent the mUSDC.
  chain.wallet.nonce++
  chain.wallet.balance = [1_000_000n, 0n]
  await expect(async () => {
    chain.head += 5n
    await expect(alert(page)).toHaveText('This was replaced or cancelled in your wallet. Check your wallet’s activity.', { timeout: 500 })
  }).toPass({ timeout: 30_000 })
  await expect(page.locator('#pay .held')).toContainText('You hold 1 mUSDC.')
  await expect(go(page)).not.toHaveText('On its way')
  await expect(page.locator('body')).not.toContainText('Nothing was sent')
  expect(await page.evaluate(() => sessionStorage.getItem('confluence.pending'))).toBeNull()
})

test('test_P302_nothingSent: the signature turned down', async ({ page }) => {
  const { wallet } = await ready(page)
  wallet.refuse = 'eth_signTypedData_v4'
  await go(page).click()
  await expect(alert(page)).toHaveText('You turned it down in your wallet. Nothing was sent.')
  expect(wallet.sent).toEqual([])
})

test('test_P302_nothingSent: the price moved while signing', async ({ page }) => {
  const { chain, wallet } = await ready(page)
  // The quote on screen says 975; by the fresh read it says less than the 0.5% bound.
  chain.change(() => ({ quoter: 960n * 10n ** 18n }))
  await go(page).click()
  await expect(go(page)).toHaveText('Swap at the new price')
  await expect(alert(page)).toContainText('Nothing was sent.')
  expect(wallet.sent).toEqual([])
})

test('test_P302_nothingSent: the rehearsal drops the maker', async ({ page }) => {
  const { chain, wallet } = await ready(page)
  // Only the run loses it: the quote still has the maker's leg.
  const release = chain.hold((r) => r.method === 'eth_estimateGas')
  await go(page).click()
  await expect.poll(() => chain.log.filter((r) => r.method === 'eth_estimateGas').length).toBe(1)
  chain.change(() => ({ ...out(2, 1_000_000_000n), quoter: 975n * 10n ** 18n }))
  release()
  await expect(alert(page)).toContainText('Nothing was sent.')
  expect(wallet.sent).toEqual([])
})

test('test_P302_nothingSent: the wallet on another network at the last moment', async ({ page }) => {
  const { chain, wallet } = await ready(page)
  const release = chain.hold((r) => r.method === 'eth_simulateV1')
  await go(page).click()
  await expect(go(page)).toHaveText('Checking')
  wallet.chainId = '0x1'
  release()
  await expect(alert(page)).toContainText('Your wallet is on another network. Nothing was sent.')
  expect(wallet.sent).toEqual([])
})

test('test_P302_lateAnswer: the amount changed while an estimate was open', async ({ page }) => {
  const { chain, wallet } = await ready(page)
  const release = chain.hold((r) => r.method === 'eth_estimateGas')
  await go(page).click()
  await expect.poll(() => chain.log.filter((r) => r.method === 'eth_estimateGas').length).toBe(1)
  await page.locator('#a').fill('2000')
  await expect(go(page)).toHaveText('Swap')
  release()
  await page.waitForTimeout(800)
  expect(wallet.sent).toEqual([])
  await expect(page.locator('#slip h2')).toHaveText('This swap')
})

test('test_P302_wallets: one button each when there are several, and a line when there are none', async ({ page }) => {
  const chain = new Chain()
  const second = new MockWallet(chain)
  await chain.attach(page)
  await page.goto('/swap')
  await page.locator('#wallet').click()
  await expect(alert(page)).toHaveText('No wallet in this browser.')
  await new MockWallet(chain).attach(page, { name: 'One', rdns: 'test.one' })
  await second.attach(page, { name: 'Two', rdns: 'test.two' })
  await page.reload()
  await page.locator('#wallet').click()
  await expect(page.getByRole('group', { name: 'Choose a wallet' }).getByRole('button')).toHaveText(['One', 'Two'])
  await page.getByRole('button', { name: 'Two' }).click()
  await expect(page.locator('#wallet')).toHaveText('0x49Dd…E8AC')
  expect(second.asked).toContain('eth_requestAccounts')
  await page.getByRole('button', { name: /Disconnect/ }).click()
  await expect(page.locator('#wallet')).toHaveText('Connect a wallet')
})

test('test_P302_failedOnChain: the sentence in the alert, and the transaction on Uniscan', async ({ page }) => {
  const { wallet } = await ready(page)
  wallet.slow = true
  await go(page).click()
  await expect.poll(() => wallet.sent.length).toBe(1)
  wallet.land(wallet.sent[0]!.hash, '0x0')
  await expect(alert(page)).not.toBeEmpty()
  await expect(say(page).getByRole('link', { name: 'See it on Uniscan' }))
    .toHaveAttribute('href', `https://uniscan.xyz/tx/${wallet.sent[0]!.hash}`)
  await expect(page.locator('#slip h2')).not.toHaveText('Swapped')
})

test('test_P302_movedPrice: the quote is read again before the new price can be taken', async ({ page }) => {
  const { chain, wallet } = await ready(page)
  // The screen still has the old quote when the press reads the new one.
  chain.change(() => out(2, 1_000_000_000n))
  await go(page).click()
  await expect(go(page)).toHaveText('Swap at the new price')
  // Well inside the 30 s the page would otherwise take.
  await expect(page.locator('#tj')).toContainText('is out', { timeout: 5_000 })
  await expect(go(page)).not.toHaveAttribute('aria-disabled', 'true')
  expect(wallet.sent).toEqual([])
})
