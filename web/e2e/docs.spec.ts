// /docs in the built site: nothing asked of the network, the six stops by pointer and keyboard, "Copy", every link,
// and no label on the water at any width.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { COMMAND } from '../src/docs/quote.ts'
import { SHARE, STOPS } from '../src/docs/stops.ts'
import { redrawn } from './browser.ts'

// Nothing here is WebGL, so no software GL.
test.use({ launchOptions: { args: [] } })

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const REPO = 'https://github.com/Adityaraj-web/confluence'

async function open(page: Page, size = DESKTOP) {
  await page.setViewportSize(size)
  await page.goto('/docs')
  await expect(page.locator('#stop h2')).toBeVisible()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

const stop = (page: Page, i: number) => page.locator(`.stops button[data-i="${i}"]`)

/** The chosen stop's heading, words and contracts are on the page, and no other's. */
async function shows(page: Page, i: number) {
  const chosen = STOPS[i]!
  await expect(stop(page, i)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.stops button[aria-pressed=true]')).toHaveCount(1)
  await expect(page.locator('#stop h2')).toHaveText(chosen.heading)
  await expect(page.locator('#stop p')).toHaveText(chosen.text)
  await expect(page.locator('#stop dt')).toHaveText(chosen.links.map((l) => l.name))
  await expect(page.locator('#stop a')).toHaveText(chosen.links.map((l) => l.short))
  expect(await page.locator('#stop a').evaluateAll((all) => all.map((a) => a.getAttribute('href'))))
    .toEqual(chosen.links.map((l) => l.href))
}

test('test_P305_docs: no request leaves the site; every stop, by pointer and keyboard; copy; every link', async ({ page, context, baseURL }) => {
  const away: string[] = []
  page.on('request', (r) => {
    if (!r.url().startsWith(baseURL!) && !r.url().startsWith('data:')) away.push(r.url())
  })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await open(page)
  // The hook is chosen at first.
  await shows(page, 1)
  for (const i of [0, 1, 2, 3, 4, 5]) {
    await stop(page, i).click()
    await shows(page, i)
  }
  for (const [i, key] of [[0, 'Enter'], [1, 'Space'], [2, 'Enter'], [3, 'Space'], [4, 'Enter'], [5, 'Space']] as const) {
    await stop(page, i).focus()
    await page.keyboard.press(key)
    await shows(page, i)
  }
  await expect(page.locator('#map')).toHaveAttribute('aria-label', /1,000 mUSDC.*991\.55 mMUMB/)
  for (const amount of ['1,000', '551.31', '448.69', '546.65', '444.90', '991.55']) await expect(page.locator('#map')).toContainText(amount)

  // "Copy" takes the whole address, says so, and goes back.
  await stop(page, 3).click()
  const router = STOPS[3]!.links[1]!
  const copy = page.getByRole('button', { name: `Copy the address of ${router.name}` })
  await copy.click()
  await expect(page.locator('#stop .copy').nth(1)).toHaveText('Copied')
  expect(await clipboard()).toBe(router.value)
  await expect(page.locator('#stop .copy').nth(1)).toHaveText('Copy')
  await page.getByRole('button', { name: 'Copy the command' }).click()
  expect(await clipboard()).toBe(COMMAND)
  await expect(page.locator('#code')).toHaveText(COMMAND)

  // Refused: the whole address is shown and selected, and nothing says "Copied".
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('no', 'NotAllowedError')) })
  const selected = () => page.evaluate(() => getSelection()!.toString())
  await copy.click()
  await expect(page.locator('#stop a').nth(1)).toHaveText(router.value)
  await expect.poll(selected).toBe(router.value)
  await expect(page.locator('#stop .copy').nth(1)).toHaveText('Copy')
  await page.getByRole('button', { name: 'Copy the command' }).click()
  await expect.poll(selected).toBe(COMMAND)
  // Another stop and back: the address is short again.
  await stop(page, 0).click()
  await stop(page, 3).click()
  await expect(page.locator('#stop a').nth(1)).toHaveText(router.short)

  const hrefs = await page.locator('main a').evaluateAll((all) =>
    all.filter((a) => !a.closest('#stop')).map((a) => [a.textContent!.trim(), a.getAttribute('href')!]))
  const file = (path: string) => `${REPO}/blob/main/${path}`
  const gas = 'docs/GAS.md#5-your-gas-limit-do-not-use-eth_estimategas-alone-integrators-wallets-the-phase-3-ui'
  expect(hrefs).toEqual([
    ['Change the numbers in the lab', '/lab'],
    ['See the maker’s limits now', '/maker'],
    ['Every swap, and who filled it', '/activity'],
    ['Open the swap page', '/swap'],
    ['The gas rule', file(gas)],
    ['How it is done in the demo', file('contracts/script/DemoV2.s.sol')],
    ['Every known risk', file('docs/THREATS.md')],
    ['Architecture', file('docs/ARCHITECTURE.md')],
    ['Gas, measured', file('docs/GAS.md')],
    ['Every decision, and why', file('docs/DECISIONS.md')],
    ['What ran, with receipts', `${REPO}/tree/main/docs/evidence`],
  ])
  // The files are there, and so is the section of GAS.md the gas line goes to.
  for (const [, href] of hrefs) {
    const path = href!.startsWith(REPO) ? href!.replace(/^.*\/(blob|tree)\/main\//, '').split('#')[0]! : null
    if (path) expect(existsSync(new URL(`../../${path}`, import.meta.url)), path).toBe(true)
  }
  const headings = readFileSync(new URL('../../docs/GAS.md', import.meta.url), 'utf8').match(/^## .*$/gm)!
  const slug = (h: string) => h.slice(3).toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-')
  expect(headings.map(slug)).toContain(gas.split('#')[1])
  expect(away).toEqual([])
})

/** What overlaps what on the map and its stops, as the browser laid them out. */
const onTheMap = (page: Page) => page.evaluate(() => {
  const box = (e: Element) => e.getBoundingClientRect()
  const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
  const svg = document.querySelector<SVGSVGElement>('#map')!
  const to = svg.getScreenCTM()!.inverse()
  const waters = [...svg.querySelectorAll<SVGPathElement>('path[data-water]')]
  const inWater = (x: number, y: number) => {
    const point = new DOMPoint(x, y).matrixTransform(to)
    return point.x >= 0 && point.x <= svg.clientWidth && point.y >= 0 && point.y <= svg.clientHeight && waters.some((w) => w.isPointInFill(point))
  }
  const stops = [...document.querySelectorAll('.stops button[data-i]')]
  const wrong: string[] = []
  stops.forEach((a, i) => {
    const r = box(a)
    stops.slice(i + 1).forEach((b, n) => { if (hit(r, box(b))) wrong.push(`stops ${i + 1} and ${i + n + 2} overlap`) })
    let wet = 0
    for (let x = r.left; x <= r.right; x += 2) for (let y = r.top; y <= r.bottom; y += 2) if (inWater(x, y)) wet++
    if (wet) wrong.push(`stop ${i + 1} is on the water`)
    if (r.left < 0 || r.right > document.documentElement.clientWidth) wrong.push(`stop ${i + 1} is off the page`)
    const card = document.querySelector('#stop')!
    if (!card.closest('.stops') && hit(r, box(card.querySelector('h2')!))) wrong.push(`stop ${i + 1} is on the heading`)
    if (!card.closest('.stops') && hit(r, box(card.querySelector('dl')!))) wrong.push(`stop ${i + 1} is on the contracts`)
  })
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) wrong.push('the page scrolls sideways')
  // The maker's part of the two waters as drawn, along the island where it is fully open (chart.ts's `open` is 1).
  const [start, end] = innerWidth <= 1060 ? [0.33, 0.67] : [0.365, 0.645]
  const drawn = [0, 0]
  for (let x = svg.clientWidth * start; x <= svg.clientWidth * end; x += 4) for (let y = 0; y <= svg.clientHeight; y += 0.5)
    waters.forEach((w, i) => { if (w.isPointInFill(new DOMPoint(x, y))) drawn[i]!++ })
  return {
    share: drawn[0]! / (drawn[0]! + drawn[1]!),
    wrong, stops: stops.length, water: waters.length,
    inList: !!document.querySelector('.stops li #stop'), discs: svg.querySelectorAll('[data-disc]').length,
  }
})

test('test_P305_layout: no two stops overlap, none stands on the water, nothing scrolls sideways', async ({ page }) => {
  await open(page)
  for (const width of [320, 390, 700, 768, 1024, 1060, 1061, 1100, 1200, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await redrawn(page, '#map')
    const narrow = width <= 1060
    const { share, ...seen } = await onTheMap(page)
    expect(seen, `${width} px`).toEqual({ wrong: [], stops: 6, water: 2, inList: narrow, discs: narrow ? 6 : 0 })
    expect(Math.abs(share - SHARE), `${width} px: the maker’s water is ${share} of the river, for ${SHARE}`).toBeLessThanOrEqual(0.03)
  }
})

test('test_P305_axe: no violations, wide and narrow', async ({ page }) => {
  await open(page)
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewportSize(size)
    await expect(page.locator('.stops li #stop')).toHaveCount(size === PHONE ? 1 : 0)
    await redrawn(page, '#map')
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${size.width}`).toEqual([])
  }
})

test('test_P305_keyboard: every control of the page is reached in order and shows where the focus is', async ({ page }) => {
  await open(page)
  const seen: string[] = []
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab')
    const focus = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement
      if (element === document.body) return null
      const box = element.getBoundingClientRect()
      return {
        name: element.getAttribute('aria-label') || (element.id === 'code' ? 'the command' : element.textContent!.trim()),
        inMain: !!element.closest('main'),
        ring: getComputedStyle(element).outlineStyle !== 'none',
        inView: box.bottom > 0 && box.top < innerHeight,
      }
    })
    if (!focus) break
    expect(focus, focus.name).toMatchObject({ ring: true, inView: true })
    if (focus.inMain) seen.push(focus.name)
  }
  const hook = STOPS[1]!.links
  expect(seen).toEqual([
    '1You pay', '2The hook', '3The guard', '4The maker', '5The pool', '6You get',
    ...hook.flatMap((l) => [l.short, `Copy the address of ${l.name}`]),
    'Change the numbers in the lab', 'See the maker’s limits now', 'Every swap, and who filled it',
    'Open the swap page', 'the command', 'Copy the command', 'The gas rule', 'How it is done in the demo',
    'Every known risk', 'Architecture', 'Gas, measured', 'Every decision, and why', 'What ran, with receipts',
  ])
})

test('test_P305_links: “Docs” in the headers and footers that have it, and in no other', async ({ page }) => {
  // Only the frames are read here, so nothing is answered from outside.
  await page.route((url) => url.hostname !== 'localhost', (route) => route.abort())
  const texts = (links: string) => page.locator(links).evaluateAll((all) => all.map((a) => a.textContent!.trim()))
  for (const path of ['/', '/swap', '/activity', '/maker', '/xray', '/lab', '/docs']) {
    await page.setViewportSize(DESKTOP)
    await page.goto(path)
    // First of the footer's links, on all seven pages.
    await expect(page.locator('footer a[href="/docs"]'), path).toHaveText('Docs')
    expect((await texts('footer a'))[0], path).toBe('Docs')
    const header = await texts('header a')
    if (path === '/' || path === '/swap') {
      expect(header, path).not.toContain('Docs')
      continue
    }
    expect(header.slice(header.indexOf('Lab'), header.indexOf('Lab') + 3), path).toEqual(['Lab', 'Docs', 'GitHub'])
    await expect(page.locator('header a[href="/docs"][aria-current="page"]'), path).toHaveCount(path === '/docs' ? 1 : 0)
    // From 701 px up, on one row with the rest; at 700 it goes, and the footer's stays.
    await page.setViewportSize({ width: 701, height: 844 })
    await expect(page.locator('header a[href="/docs"]'), path).toBeVisible()
    // These pages redraw only when their observer says so: until then the old drawing may reach past the window.
    const drawing = { '/xray': '#bed', '/lab': '#tank', '/docs': '#map' }[path]
    if (drawing) await redrawn(page, drawing)
    const rows = await page.locator('header nav a:visible').evaluateAll((all) => new Set(all.map((a) => Math.round(a.getBoundingClientRect().top))).size)
    expect(rows, path).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 700, height: 844 })
    await expect(page.locator('header a[href="/docs"]'), path).toBeHidden()
    await expect(page.locator('footer a[href="/docs"]'), path).toBeVisible()
  }
})
