// The river is drawn from the quote: pixels are sampled just below the meeting point, and on the dry bed.
import { expect, test, type Page } from '@playwright/test'
import { at, layout, tributary } from '../src/river/geometry.ts'
import { measure } from '../src/river/measure.ts'
import { Chain, out, READ_AT } from './chain.ts'

interface Box { y: number; left: number; right: number }

/** Jade, silt and hatched-bed pixels on the given lines of the page, scrolled so they are on screen. */
async function count(page: Page, rows: Box[]) {
  const top = Math.max(0, Math.round(rows[0]!.y - 200))
  await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), top)
  await page.waitForTimeout(400)
  const image = (await page.screenshot()).toString('base64')
  return page.evaluate(async ({ image, rows, top }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const seen = { jade: 0, silt: 0, bed: 0, pixels: 0 }
    for (const row of rows) {
      const left = Math.max(0, Math.round(row.left))
      const line = context.getImageData(left, Math.round(row.y - top), Math.min(bitmap.width, Math.round(row.right)) - left, 1).data
      for (let i = 0; i < line.length; i += 4) {
        const [r, g, b] = [line[i]!, line[i + 1]!, line[i + 2]!]
        seen.pixels++
        if (g - r > 30) seen.jade++
        else if (r - b > 35 && r - g > 10) seen.silt++
        if (r < 222 && r - b > 8) seen.bed++
      }
    }
    return seen
  }, { image, rows, top })
}

async function riverAt(page: Page, chain: Chain) {
  await chain.attach(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('.quote .src')).toContainText(READ_AT)
  // The labels and the text are not water.
  await page.addStyleTag({ content: 'header, main, footer { visibility: hidden }' })
  return layout(await page.evaluate(measure))
}

/** The channel 40 to 200 px below the meeting point. */
const channel = (geo: ReturnType<typeof layout>) =>
  Array.from({ length: 81 }, (_, i) => {
    const y = geo.y0 + 40 + i * 2
    const c = at(geo, y)
    return { y, left: c.x - c.w * 1.3, right: c.x + c.w * 1.3 }
  })

test('test_P301_riverMatchesQuote: the jade share below the meeting point is the quote’s', async ({ page }) => {
  // 70% to the maker: not the recorded quote's 55%, so the river has to follow the live one.
  const geo = await riverAt(page, new Chain(() => ({ maker: 70 })))
  await expect(page.locator('#tj b')).toHaveText('682.50')
  const seen = await count(page, channel(geo))
  expect(seen.jade + seen.silt).toBeGreaterThan(seen.pixels * 0.5)
  expect(Math.abs(seen.jade / (seen.jade + seen.silt) - 0.7)).toBeLessThan(0.03)
})

test('test_P301_riverMatchesQuote: a maker that is out leaves no jade water and a hatched bed', async ({ page }) => {
  const geo = await riverAt(page, new Chain((tokens) => out(2, BigInt(tokens) * 10n ** 6n)))
  await expect(page.locator('#tj')).toHaveText('the maker’s streamis dry')
  const below = await count(page, channel(geo))
  expect(below.jade).toBe(0)
  expect(below.silt).toBeGreaterThan(below.pixels * 0.5)
  // Where the maker's tributary ran, above the meeting point.
  const half = at(geo, geo.y0).w
  const bed = await count(page, Array.from({ length: 61 }, (_, i) => {
    const y = geo.y0 - 220 + i * 2
    const x = tributary(geo, y, 'maker', 0, 1).x + half * 0.45
    return { y, left: x - half * 0.25, right: x + half * 0.25 }
  }))
  expect(bed.jade).toBe(0)
  expect(bed.bed).toBeGreaterThan(bed.pixels * 0.8)
})
