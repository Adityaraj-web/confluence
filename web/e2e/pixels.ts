// What the river draws: screenshots with the page's own content hidden, classified by colour.
import type { Page } from '@playwright/test'

type Water = 'jade' | 'silt' | 'mixed' | 'land'

const HIDE = 'header, main, footer { visibility: hidden !important } .float, .gate, .cap { visibility: hidden !important }'

/** Counts over the window, and the colour under each of the given points. */
async function read(page: Page, points: { x: number; y: number }[]) {
  const style = await page.addStyleTag({ content: HIDE })
  await page.waitForTimeout(100)
  const image = (await page.screenshot()).toString('base64')
  await style.evaluate((e) => (e as HTMLStyleElement).remove())
  return page.evaluate(async ({ image, points }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data
    const colour = (i: number): 'jade' | 'silt' | 'mixed' | 'land' => {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
      if (g - r > 30) return 'jade'
      if (r - b > 35 && r - g > 10) return 'silt'
      return r < 200 && g < 200 ? 'mixed' : 'land'
    }
    let jade = 0
    let silt = 0
    for (let i = 0; i < data.length; i += 4) {
      const c = colour(i)
      if (c === 'jade') jade++
      else if (c === 'silt') silt++
    }
    // The commonest colour in a small square, so one streak of foam decides nothing.
    const under = points.map(({ x, y }) => {
      const seen = { jade: 0, silt: 0, mixed: 0, land: 0 }
      for (let dy = -12; dy <= 12; dy += 2)
        for (let dx = -12; dx <= 12; dx += 2) seen[colour((Math.round(y + dy) * bitmap.width + Math.round(x + dx)) * 4)]++
      return (Object.keys(seen) as (keyof typeof seen)[]).reduce((a, k) => (seen[k] > seen[a] ? k : a))
    })
    return { jade, silt, under }
  }, { image, points })
}

export const colours = async (page: Page) => read(page, [])

/** The colour of the river under the middle of each element. */
export async function water(page: Page, selectors: string[]): Promise<Water[]> {
  const points = []
  for (const selector of selectors) {
    const box = (await page.locator(selector).boundingBox())!
    points.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
  }
  return (await read(page, points)).under
}

/**
 * The text in the window whose letters have water within 4 px, and the fields and buttons with water in their box.
 * Letters, not line boxes: the ink is read from a picture without the river, the water from a picture without the
 * page. Silt is as pale as a light grey, so water is told by its colour, not its darkness. Plates, the gauge and the
 * footer are drawn to sit on water.
 */
export async function wet(page: Page): Promise<string[]> {
  // The canvas has been drawn where the window now is; a stale one would leave bare land that reads as clear.
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#water')!.getBoundingClientRect()
    return canvas.top <= 0 && canvas.bottom >= innerHeight
  })
  const rects = await page.evaluate(() => {
    const found: { what: string; x: number; y: number; w: number; h: number; control: boolean }[] = []
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const phone = innerWidth <= 820
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      // At 820 px and narrower the captions and the quote stand on their own ground.
      const skip = 'footer,.float,.staff,.tag,.sr,.debug,script,style,svg' + (phone ? ',.cap,.quote' : '')
      if (!n.textContent!.trim() || n.parentElement!.closest(skip)) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const r of range.getClientRects())
        if (r.bottom > 0 && r.top < innerHeight)
          found.push({ what: n.textContent!.trim().slice(0, 40), x: r.left, y: r.top, w: r.width, h: r.height, control: false })
    }
    for (const el of document.querySelectorAll('main input:not(#try), main button')) {
      const r = el.getBoundingClientRect()
      if (r.bottom > 0 && r.top < innerHeight && !(phone && el.closest('.quote')))
        found.push({ what: el.id || el.textContent!, x: r.left, y: r.top, w: r.width, h: r.height, control: true })
    }
    return found
  })
  const shot = async (css: string) => {
    const style = await page.addStyleTag({ content: css })
    await page.waitForTimeout(100)
    const image = (await page.screenshot()).toString('base64')
    await style.evaluate((e) => (e as HTMLStyleElement).remove())
    return image
  }
  const ink = await shot('#water, #flat { visibility: hidden !important }')
  const river = await shot(HIDE)
  return page.evaluate(async ({ ink, river, rects }) => {
    const read = async (image: string) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      return context.getImageData(0, 0, bitmap.width, bitmap.height)
    }
    const [text, water] = [await read(ink), await read(river)]
    const { width, height, data } = text
    const isWater = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return false
      const i = (y * width + x) * 4
      const [r, g, b] = [water.data[i]!, water.data[i + 1]!, water.data[i + 2]!]
      return g - r > 30 || (r - b > 35 && r - g > 10) || (r < 200 && g < 200)
    }
    // Text is darker than the land it stands on by far more than a contour line is.
    const isInk = (x: number, y: number) => {
      const i = (y * width + x) * 4
      return data[i]! + data[i + 1]! + data[i + 2]! < 450
    }
    const near = (x: number, y: number) => {
      for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) if (isWater(x + dx, y + dy)) return true
      return false
    }
    // A check that sees nothing passes everything: the river crosses every window of the page, and whole lines of
    // text have ink.
    let seen = false
    for (let y = 0; y < height && !seen; y += 4) for (let x = 0; x < width && !seen; x += 4) seen = isWater(x, y)
    if (!seen) throw new Error('no water in the window: the river was not drawn')
    let lines = 0
    let inked = 0
    const found = rects.filter((r) => {
      let ink = false
      let wet = false
      for (let y = Math.max(0, Math.floor(r.y)); y < Math.min(height, r.y + r.h) && !wet; y++)
        for (let x = Math.max(0, Math.floor(r.x)); x < Math.min(width, r.x + r.w) && !wet; x++) {
          if (r.control) wet = isWater(x, y)
          else if (isInk(x, y)) {
            ink = true
            wet = near(x, y)
          }
        }
      if (!r.control && r.y >= 0 && r.y + r.h <= height) {
        lines++
        if (ink) inked++
      }
      return wet
    })
    if (lines > 0 && inked === 0) throw new Error(`none of ${lines} lines of text has ink: the letters are not found`)
    return found.map((r) => r.what)
  }, { ink, river, rects })
}
