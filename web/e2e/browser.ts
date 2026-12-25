import { chromium, expect, type Page } from '@playwright/test'

/** Headless Chromium draws WebGL in software with these. */
export const SOFTWARE_GL = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
export const launch = () => chromium.launch({ args: SOFTWARE_GL })
export const REFERENCE = new URL('../../docs/design/p3-01-home.html', import.meta.url).href

/** Waits until the drawing's viewBox is as wide as the drawing is on screen. After a resize it is redrawn only when its
 *  observer says so: until then it is scaled to fit, and what is placed over it stands where it was. */
export const redrawn = (page: Page, drawing: string) => expect
  .poll(() => page.locator(drawing).evaluate((e) => (e as unknown as SVGSVGElement).viewBox.baseVal.width - Math.round(e.getBoundingClientRect().width)),
    { message: `${drawing} is not redrawn at its width` })
  .toBe(0)

/** Adds up, from the page's first frame, how far things moved under the visitor, as Chrome counts layout shift. */
export const countShifts = (page: Page) => page.addInitScript(`
  window.shifted = 0
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.shifted += entry.value
  }).observe({ type: 'layout-shift', buffered: true })
`)
export const shifted = (page: Page) => page.evaluate('window.shifted') as Promise<number>

/** Holds every request for `url` until the returned function is called, and at least 400 ms past that call. It has to
 *  be set after the routes that answer, so that it runs before them. */
export async function hold(page: Page, url: string) {
  let open!: () => void
  const closed = new Promise<void>((done) => (open = done))
  await page.route(url, async (route) => {
    await closed
    await route.fallback()
  })
  return async () => {
    await page.waitForTimeout(400)
    open()
  }
}

/** How far the footer's top is below the first screen; negative while it is on it. */
export const footerBelow = (page: Page) => page.locator('footer').evaluate((f) => f.getBoundingClientRect().top - innerHeight)
