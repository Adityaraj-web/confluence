import { expect, test } from '@playwright/test'
import { Chain } from './chain.ts'

test('test_P302_homeLinks: “Swap” in the header and “Swap this amount” lead to /swap', async ({ page }) => {
  await new Chain().attach(page)
  await page.goto('/')
  await expect(page.locator('header').getByRole('link', { name: 'Swap', exact: true })).toHaveAttribute('href', '/swap')
  const link = page.getByRole('link', { name: 'Swap this amount' })
  await expect(link).toHaveAttribute('href', '/swap?pay=mUSDC&amount=1000')
  await page.locator('#amt').fill('2,000.5')
  await expect(link).toHaveAttribute('href', '/swap?pay=mUSDC&amount=2000.5')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('header').getByRole('link', { name: 'Swap', exact: true })).toBeVisible()
})
