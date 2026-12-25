// C2's screenshots, into screenshots/log/ (git-ignored), at the spec's four sizes: every state of /activity and /maker
// from fixtures (states-log.html), the two pages as they draw the record, and each state beside the same state of the
// design reference (side/). It also prints every box and font that differs from the reference's by more than 1.5 px.
// Run: pnpm --dir web exec tsx e2e/shots-log.ts
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { ACTIVITY, MAKERS } from '../test/fixtures/logStates.ts'
import { launch } from './browser.ts'

const SIZES = [{ width: 1520, height: 730 }, { width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]
const root = fileURLToPath(new URL('..', import.meta.url))
const out = fileURLToPath(new URL('../screenshots/log/', import.meta.url))
const reference = new URL('../../docs/design/p3-03-activity.html', import.meta.url).href
for (const folder of ['', 'ref/', 'side/']) mkdirSync(`${out}${folder}`, { recursive: true })

/** The reference's states in its own order; what it has none for, we draw alone. */
const NUMBER: Record<string, number> = {
  'activity Up to date': 0, 'activity A swap arrives': 1, 'activity Reading newer swaps': 2, 'activity Not all read': 3,
  'activity No answer': 4, 'activity The maker was out': 5, 'activity Evicted twice': 6, 'activity Forty swaps': 7,
  'maker In': 0, 'maker Out, for its price': 1, 'maker Out, price running': 2, 'maker Three makers': 3,
  'maker No maker': 4, 'maker Forty fills': 5, 'maker Books don’t match': 6,
}
/** The row the reference has open, as the n-th swap row. On narrow screens it opens none only in "Up to date". */
const CHOSEN: Record<string, number> = {
  'activity A swap arrives': 0, 'activity Reading newer swaps': 1, 'activity Not all read': 1, 'activity No answer': 4,
  'activity The maker was out': 0, 'activity Evicted twice': 4, 'activity Forty swaps': 0,
}

/** What should stand and look the same: each selector's boxes and type, in order. */
const SAME = [
  'header', '.mark', 'header nav', 'header nav a[aria-current]', 'main', 'h1', '.live', '.sums', '.sums dt', '.sums dd',
  '.sums small', '.who', '.berths', '.pick button', '.two', '.log', '.log li', '.log li > .row', '.when', '.when i', '.run',
  '.what', '.what b', '.what span', '.lab', 'aside', '.slipbox h2', '.slipbox dl.slip', '.slipbox dt', '.slipbox dd', '.inrow',
  '.ruler', '.stamp', '.left section', '.left h2', '.take', '.take svg', '.why', '.chan', '.books', '.books tr', '.books th',
  '.books td', '.ok', 'aside.of-maker h2', 'aside.of-maker dl.slip', 'footer', 'footer > *',
]
type Seen = Record<string, { box: number[]; type: string }[]>
const measure = (page: Page): Promise<Seen> => page.evaluate((selectors) => {
  const found: Seen = {}
  for (const selector of selectors) {
    found[selector] = [...document.querySelectorAll(selector)]
      .filter((e) => e.getClientRects().length > 0 && !e.closest('#states, [hidden]'))
      .map((e) => {
        const r = e.getBoundingClientRect()
        const s = getComputedStyle(e)
        return { box: [r.x, r.y + scrollY, r.width, r.height].map((n) => Math.round(n * 10) / 10), type: `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.color}` }
      })
  }
  return found
}, SAME)

/** The first of each selector's differences, and how many there are. */
function differences(ours: Seen, theirs: Seen) {
  const lines: string[] = []
  for (const selector of SAME) {
    const [a, b] = [ours[selector]!, theirs[selector]!]
    if (a.length !== b.length) lines.push(`${selector}: ${a.length} against ${b.length}`)
    const off: string[] = []
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const [mine, ref] = [a[i]!, b[i]!]
      if (mine.type !== ref.type) off.push(`[${i}] type ${mine.type} | ${ref.type}`)
      const d = mine.box.map((n, k) => Math.round((n - ref.box[k]!) * 10) / 10)
      if (d.some((n) => Math.abs(n) > 1.5)) off.push(`[${i}] x,y,w,h ${d.join(',')}`)
    }
    if (off.length) lines.push(`${selector}: ${off[0]}${off.length > 1 ? ` (+${off.length - 1} more)` : ''}`)
  }
  return lines
}

const server = await createServer({ root, logLevel: 'error', server: { port: 4176, strictPort: true } })
await server.listen()
const browser = await launch()
const only = process.argv[2]

for (const size of SIZES) {
  const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => console.log(e.message))
  // tsx names functions with a helper the page does not have.
  await page.addInitScript('globalThis.__name = (f) => f')
  const ready = async () => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page.waitForTimeout(600)
  }
  const shot = async (folder: string, name: string) => {
    const file = `${out}${folder}${size.width}x${size.height}-${name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}.png`
    await page.screenshot({ path: file, fullPage: true })
    return file
  }
  const states = [...ACTIVITY.map((s) => ['activity', s]), ...MAKERS.map((s) => ['maker', s])] as [string, string][]
  for (const [of, name] of states.filter(([of, name]) => !only || `${of} ${name}` === only)) {
    const key = `${of} ${name}`
    await page.goto(`http://localhost:4176/e2e/states-log.html?p=${of}&s=${encodeURIComponent(name)}`)
    await page.locator('h1').waitFor()
    await ready()
    const nth = CHOSEN[key]
    if (nth !== undefined) {
      await page.locator('.log li[data-kind="swap"] .row').nth(nth).click()
      await page.evaluate(() => {
        ;(document.activeElement as HTMLElement).blur()
        scrollTo(0, 0)
      })
      // The pointer is left nowhere: a hovered row is underlined.
      await page.mouse.move(0, 0)
      await ready()
    }
    const ours = await measure(page)
    const mine = await shot('', key)
    console.log(`\n## ${size.width} ${key}`)
    const n = NUMBER[key]
    if (n === undefined) continue
    await page.goto(`${reference}?p=${of}&n=${n}&bare=1&still=1`)
    await page.locator('h1:visible').first().waitFor()
    await ready()
    for (const line of differences(ours, await measure(page))) console.log(line)
    const theirs = await shot('ref/', key)
    const data = (file: string) => `data:image/png;base64,${readFileSync(file).toString('base64')}`
    await page.setContent(`<body style="margin:0;background:#d3007a;display:flex;gap:12px;align-items:flex-start;width:${size.width * 2 + 12}px">
      <img src="${data(theirs)}" width="${size.width}"><img src="${data(mine)}" width="${size.width}">`)
    await shot('side/', key)
  }
  if (!only)
    for (const path of ['activity', 'maker']) {
      await page.goto(`http://localhost:4176/${path}`)
      await page.locator(path === 'maker' ? '.chan' : '.log .row').first().waitFor()
      await ready()
      await shot('', `record ${path}`)
    }
  await page.close()
}
await browser.close()
await server.close()
