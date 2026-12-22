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
