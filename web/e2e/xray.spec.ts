// /xray: the built page drawing the frozen record with a stand-in node, and every state from fixtures
// (states-xray.html). Nothing leaves the machine.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { RECEIPT_ENDPOINTS, TRACE_ENDPOINT } from '../src/chain/constants.ts'
import { frozenRecord as record } from '../test/fixtures/frozen.ts'
import { MADE, RECORDED as RECORDED_STATES, STATES, type StateName } from '../test/fixtures/p304/states.ts'
import { countShifts, footerBelow, hold, redrawn, shifted } from './browser.ts'
import { serveFrozen } from './chain.ts'

// No WebGL on this page, so without the config's software GL, as log.spec.ts.
test.use({ launchOptions: { args: [] } })

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const GALLERY = 'http://localhost:4179'

const json = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
const RECORDED = record.rows.find((r) => r.tx.startsWith('0xbd479a51'))!
type Logs = { address: string; topics: string[]; data: string }[]
const TRACE = json<object>(`../public/traces/${RECORDED.tx}.json`)
const LOGS = json<Record<string, Logs>>('../test/fixtures/p304/receipts.json')[RECORDED.tx]!
/** A swap the record does not hold, which is the recorded one under another name. */
const NEW = `0x${'ab'.repeat(32)}`
const BLOCK = `0x${RECORDED.block.toString(16)}`

let server: ViteDevServer
test.beforeAll(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  server = await createServer({ root, logLevel: 'warn', server: { port: 4179, strictPort: true } })
  await server.listen()
})
test.afterAll(() => server.close())

const settled = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.waitForTimeout(300)
}

async function state(page: Page, name: StateName, size = DESKTOP, motion: 'reduce' | 'no-preference' = 'reduce') {
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: motion })
  await page.goto(`${GALLERY}/e2e/states-xray.html?s=${encodeURIComponent(name)}`)
  await expect(page.locator('h1')).toBeVisible()
  await settled(page)
}

interface Node {
  receipt: 'ok' | 'down' | 'none' | 'elsewhere'
  trace: 'ok' | 'down' | 'short'
  /** Holds the replay back until it settles. */
  hold?: Promise<void>
}

/** A stand-in for the chain's endpoints, under the built page; `asked` is every request that left the page. */
async function node(page: Page, script: Node) {
  const asked: { url: string; method: string }[] = []
  const hosts = new Set([TRACE_ENDPOINT, ...RECEIPT_ENDPOINTS].map((u) => new URL(u).host))
  await page.route((url) => url.hostname !== 'localhost', async (route) => {
    const url = new URL(route.request().url())
    if (!hosts.has(url.host)) return route.abort()
    const { id, method } = route.request().postDataJSON() as { id: number; method: string }
    const drpc = url.host === new URL(TRACE_ENDPOINT).host
    asked.push({ url: url.host, method })
    const headers = { 'access-control-allow-origin': '*' }
    const answer = (result: unknown) => route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id, result }) })
    if (drpc) {
      await script.hold
      return script.trace === 'down' ? route.fulfill({ status: 503, headers }) : answer(TRACE)
    }
    if (script.receipt === 'down') return route.fulfill({ status: 503, headers })
    const logs = script.receipt === 'elsewhere' ? LOGS.filter((l) => !l.topics[1]?.startsWith('0x5221a586'))
      : script.trace === 'short' ? LOGS.slice(0, -1) : LOGS
    if (method === 'eth_getTransactionReceipt')
      return answer(script.receipt === 'none' ? null : { status: '0x1', blockNumber: BLOCK, logs })
    return answer(LOGS.map((l, i) => ({ ...l, blockNumber: BLOCK, transactionHash: NEW, logIndex: `0x${i.toString(16)}` })))
  })
  return asked
}

async function built(page: Page, path: string, script: Node = { receipt: 'down', trace: 'down' }, size = DESKTOP) {
  const asked = await node(page, script)
  const served = await serveFrozen(page)
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(path)
  await expect(page.locator('h1')).toBeVisible()
  await expect.poll(served, { message: 'the page was not given the frozen record' }).toBeGreaterThan(0)
  return asked
}

const bed = (page: Page) => page.locator('#bed')
const line = (page: Page) => page.locator('.live')

test('test_P304_xrayRecorded: a recorded swap is drawn from its committed trace, and the chain is not asked', async ({ page }) => {
  for (const path of [`/xray?tx=${RECORDED.tx}`, '/xray', `/xray/?tx=${RECORDED.tx}`, '/xray?tx=nonsense']) {
    const asked = await built(page, path)
    await expect(bed(page)).toBeVisible()
    // The newest recorded swap with a maker's part is this one.
    await expect(page.locator('h1')).toHaveText('Inside the swap of 24 December')
    await expect(line(page)).toHaveText('250 mUSDC for 246.2 mMUMB. Block 67,400,031, 21:39 UTC. See it on Uniscan')
    await expect(page.locator('.sums dd')).toHaveText(['54', '8', '389,781'])
    await expect(page.locator('.steps button')).toHaveText(['1 Ask', '2 Plan', '3 Borrow', '4 Guard', '5 Maker pays', '6 Pool fills', '7 Settle'])
    await expect(page.locator('#tolab')).toHaveAttribute('href', `/lab?tx=${RECORDED.tx}`)
    expect(asked, path).toEqual([])
    await page.unrouteAll()
  }
})

/** The two sizes Lighthouse measures at, phone and desktop. */
const MEASURED = [{ width: 412, height: 823 }, { width: 1350, height: 940 }]

for (const size of MEASURED) {
  test(`test_P304_xrayNoJump: ${size.width}x${size.height}, the footer waits below the first screen while the page loads`, async ({ page }) => {
    await countShifts(page)
    await node(page, { receipt: 'down', trace: 'down' })
    await serveFrozen(page)
    const record = await hold(page, '**/assets/history-*.json')
    const trace = await hold(page, '**/traces/*.json')
    await page.setViewportSize(size)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`/xray?tx=${RECORDED.tx}`)
    await expect(line(page)).toHaveText('Reading the record…')
    expect.soft(await footerBelow(page), 'with no record').toBeGreaterThanOrEqual(0)
    await record()
    await expect(page.locator('.wait')).toBeVisible()
    expect.soft(await footerBelow(page), 'with the empty bed').toBeGreaterThanOrEqual(0)
    await trace()
    await expect(bed(page)).toBeVisible()
    await settled(page)
    expect(await shifted(page)).toBeLessThan(0.05)
  })
}

test('test_P304_xrayShortPage: a page that ends short keeps no empty space under it', async ({ page }) => {
  /** The room between the last thing on the page and the end of it. */
  const spare = () => page.locator('main').evaluate((m) => m.getBoundingClientRect().bottom - m.lastElementChild!.getBoundingClientRect().bottom)
  const ends: [Node, string][] = [
    [{ receipt: 'ok', trace: 'down' }, 'didn’t answer.'],
    [{ receipt: 'down', trace: 'down' }, 'Unichain didn’t answer.'],
    [{ receipt: 'none', trace: 'down' }, 'no receipt'],
    [{ receipt: 'elsewhere', trace: 'down' }, 'no swap of this pool'],
  ]
  for (const [script, words] of ends) {
    await built(page, `/xray?tx=${NEW}`, script)
    await expect(line(page)).toContainText(words)
    expect(await spare(), words).toBeLessThanOrEqual(80)
    await page.unrouteAll()
  }
  await page.route('**/assets/history-*.json', (route) => route.fulfill({ status: 503 }))
  await page.goto('/xray')
  await expect(line(page)).toHaveText('The record didn’t load. Reload the page.')
  expect(await spare(), 'no record').toBeLessThanOrEqual(80)
})

test('test_P304_xrayLive: a swap that is not recorded is asked for, and drawn only if the replay is believed', async ({ page }) => {
  let release!: () => void
  const script: Node = { receipt: 'ok', trace: 'ok', hold: new Promise<void>((done) => (release = done)) }
  const asked = await built(page, `/xray?tx=${NEW}`, script)
  await expect(line(page)).toHaveText('250 mUSDC for 246.2 mMUMB. Asking a node to replay it…')
  await expect(page.locator('.wait')).toBeVisible()
  release()
  await expect(bed(page)).toBeVisible()
  await expect(page.locator('.sums dd')).toHaveText(['54', '8', '389,781'])
  await expect(page.locator('#tolab')).toHaveCount(0)
  // drpc replays and does nothing else; nothing else replays.
  const drpc = new URL(TRACE_ENDPOINT).host
  for (const a of asked) expect(a.url === drpc, `${a.method} at ${a.url}`).toBe(a.method === 'debug_traceTransaction')
  await page.unrouteAll()

  // Silent, then answering when asked again.
  const second: Node = { receipt: 'ok', trace: 'down' }
  await built(page, `/xray?tx=${NEW}`, second)
  await expect(line(page)).toHaveText('250 mUSDC for 246.2 mMUMB. Only one free node replays swaps, and it didn’t answer.')
  await expect(page.locator('#xslip dd')).toHaveText(['250 mUSDC', '246.2 mMUMB', '135.77 mMUMB', '110.43 mMUMB'])
  await expect(bed(page)).toHaveCount(0)
  second.trace = 'ok'
  await page.getByRole('button', { name: 'Ask again' }).click()
  await expect(bed(page)).toBeVisible()
  await page.unrouteAll()

  for (const [change, words] of [
    [{ trace: 'short' }, '250 mUSDC for 246.2 mMUMB. The replay doesn’t match the receipt, so it isn’t shown.'],
    [{ receipt: 'down' }, 'Unichain didn’t answer.'],
    [{ receipt: 'none' }, 'Unichain has no receipt for that transaction.'],
    [{ receipt: 'elsewhere' }, 'There’s no swap of this pool in that transaction.'],
  ] as const) {
    await built(page, `/xray?tx=${NEW}`, { receipt: 'ok', trace: 'ok', ...change })
    await expect(line(page), words).toHaveText(words)
    await expect(bed(page)).toHaveCount(0)
    await expect(page.locator('.again a').first()).toHaveAttribute('href', `https://uniscan.xyz/tx/${NEW}`)
    await page.unrouteAll()
  }
})

const dimmed = (page: Page) => page.locator('#bed [data-at][opacity="0.2"]')

test('test_P304_stepsChoose: a step lights its calls and says its sentence; again gives the whole swap back', async ({ page }) => {
  await state(page, 'Recorded')
  const button = (id: string) => page.locator(`[data-step="${id}"]`)
  await expect(page.locator('#xcard dl.slip')).toBeVisible()
  await expect(dimmed(page)).toHaveCount(0)
  await button('guard').click()
  await expect(button('guard')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#xcard h2')).toHaveText('0.13% under the opening price')
  await expect(page.locator('#xcard .stamp')).toHaveText('60,896 gas')
  await expect(page.locator('#xcalls summary')).toHaveText('5 calls in this step')
  await expect(page.locator('#xcalls li')).toHaveCount(5)
  // Its five calls stay lit; the other 49 and the pool's own places do not.
  await expect(dimmed(page)).toHaveCount(50)
  await button('pool').click()
  await expect(page.locator('#bed [data-pool]')).not.toHaveAttribute('opacity')
  await button('pool').click()
  await expect(button('pool')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#xcard dl.slip')).toBeVisible()
  await expect(page.locator('#xcalls summary')).toHaveText('All 54 calls')
  await expect(dimmed(page)).toHaveCount(0)

  // On a phone the sentence stands under its step.
  await state(page, 'Recorded', PHONE)
  await button('guard').click()
  await expect(page.locator('.steps li:nth-child(4) .under h2')).toHaveText('0.13% under the opening price')
  await expect(page.locator('#xcard')).toBeEmpty()

  // The drawing stays at the top while the list under it scrolls, and a step reached backwards is not left under it.
  await state(page, 'Recorded', PHONE)
  await button('settle').focus()
  await page.keyboard.press('Enter')
  await button('settle').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  expect(await bed(page).evaluate((e) => Math.round(e.getBoundingClientRect().top))).toBe(0)
  for (const id of ['pool', 'pays', 'guard', 'borrow', 'plan', 'ask']) {
    await page.keyboard.press('Shift+Tab')
    await expect(button(id)).toBeFocused()
    const covered = await button(id).evaluate((e) => {
      const box = e.getBoundingClientRect()
      return !e.contains(document.elementFromPoint(box.left + 20, box.top + box.height / 2))
    })
    expect(covered, `${id} is under the drawing`).toBe(false)
  }

  // Two stretches of the same step, three makers.
  await state(page, 'Three makers')
  await expect(button('pays')).toContainText('Makers pay')
  await button('guard').click()
  await expect(page.locator('#xcard p').first()).toHaveText('Each maker allows 2%. Three fills go on.')
})

/** What a run changes and React does not: a style's opacity, and the two transforms. */
const leftOver = (page: Page) => bed(page).evaluate((svg) => ({
  faded: [...svg.querySelectorAll<SVGElement>('[data-at], [data-lead], [data-zero]')].filter((e) => e.style.opacity !== '').length,
  moved: svg.querySelectorAll('[data-clip][transform], [data-lead][transform]').length,
}))
const WHOLE = { faded: 0, moved: 0 }

test('test_P304_follow: one line moves and opacity changes; nothing is drawn again; it ends whole', async ({ page }) => {
  await state(page, 'Recorded', DESKTOP, 'no-preference')
  await bed(page).evaluate((svg) => {
    const seen = { redrawn: 0, others: new Set<string>() }
    Object.assign(window, { seen })
    new MutationObserver((all) => {
      for (const m of all) {
        if (m.type === 'childList') seen.redrawn++
        else {
          const at = m.target as Element
          if (!at.matches('[data-at], [data-lead], [data-zero], [data-clip]')) seen.others.add(at.outerHTML.slice(0, 60))
        }
      }
    }).observe(svg, { subtree: true, childList: true, attributes: true, characterData: true })
  })
  const go = page.locator('#go')
  const lead = () => bed(page).evaluate((svg) => Number(svg.querySelector('[data-lead]')!.getAttribute('transform')?.match(/[\d.]+/)![0] ?? -1))
  await go.click()
  await expect(go).toHaveText('Stop')
  await expect.poll(lead).toBeGreaterThan(0)
  const first = await lead()
  await page.waitForTimeout(600)
  expect(await lead()).toBeGreaterThan(first)
  // The card says the step the line is in, and only later calls are faded.
  await expect(page.locator('#xcard h2')).toBeVisible()
  expect((await leftOver(page)).faded).toBeGreaterThan(0)
  await expect(go).toHaveText('Follow it', { timeout: 15_000 })
  expect(await leftOver(page)).toEqual(WHOLE)
  await expect(page.locator('#xcard dl.slip')).toBeVisible()
  expect(await page.evaluate(() => {
    const { seen } = window as unknown as { seen: { redrawn: number; others: Set<string> } }
    return { redrawn: seen.redrawn, others: [...seen.others] }
  })).toEqual({ redrawn: 0, others: [] })

  // Stopped half way.
  await go.click()
  await page.waitForTimeout(500)
  await go.click()
  await expect(go).toHaveText('Follow it')
  expect(await leftOver(page)).toEqual(WHOLE)

  // A step chosen during a run ends it and keeps its own dimming.
  await go.click()
  await page.waitForTimeout(500)
  await page.locator('[data-step="guard"]').click()
  await expect(go).toHaveText('Follow it')
  await expect(dimmed(page)).toHaveCount(50)
  expect(await leftOver(page)).toEqual(WHOLE)

  // A new size ends it, and the tide is as wide as the new drawing.
  await go.click()
  await page.waitForTimeout(500)
  await page.setViewportSize({ width: 1100, height: 900 })
  await redrawn(page, '#bed')
  await expect(go).toHaveText('Follow it')
  expect(await leftOver(page)).toEqual(WHOLE)
  const widths = await bed(page).evaluate((svg) => [svg.getAttribute('viewBox')!.split(' ')[2], svg.querySelector('[data-clip]')!.getAttribute('width')])
  expect(widths[1]).toBe(widths[0])
})

test('test_P304_followStill: with reduced motion the steps come one by one and no line moves', async ({ page }) => {
  await state(page, 'No maker')
  const go = page.locator('#go')
  await go.click()
  const names = page.locator('.steps button[aria-pressed="true"] span')
  for (const name of ['Ask', 'Pool fills', 'Settle']) await expect(names).toHaveText(name, { timeout: 3_000 })
  expect(await leftOver(page)).toEqual(WHOLE)
  await expect(go).toHaveText('Follow it', { timeout: 3_000 })
  await expect(names).toHaveCount(0)
})

test('test_P304_fitsLaptop: at 1520 by 730 the section, the tide and a chosen step’s card are in view', async ({ page }) => {
  test.setTimeout(120_000)
  for (const name of [...Object.keys(RECORDED_STATES), ...Object.keys(MADE)] as StateName[]) {
    await state(page, name, { width: 1520, height: 730 })
    for (const button of await page.locator('.steps button').all()) {
      await button.click()
      const [bottom, scrolled] = await page.locator('#xcard').evaluate((e) => [e.lastElementChild!.getBoundingClientRect().bottom, scrollY])
      expect(scrolled, name).toBe(0)
      expect(bottom, `${name}, ${await button.textContent()}`).toBeLessThanOrEqual(730)
    }
  }
})

async function tabbed(page: Page, most: number) {
  const seen: string[] = []
  for (let i = 0; i < most; i++) {
    await page.keyboard.press('Tab')
    const focus = await page.evaluate(() => {
      const e = document.activeElement
      if (!e || e === document.body) return null
      const box = e.getBoundingClientRect()
      return {
        name: e.getAttribute('aria-label') || e.textContent!.trim(),
        ring: getComputedStyle(e).outlineStyle !== 'none',
        inView: box.bottom > 0 && box.top < innerHeight,
      }
    })
    if (!focus) break
    expect(focus, focus.name).toMatchObject({ ring: true, inView: true })
    seen.push(focus.name)
  }
  return seen
}

test('test_P304_keyboard: on /xray, every control is reached in order, shows where the focus is and works', async ({ page }) => {
  await state(page, 'Recorded')
  expect(await tabbed(page, 30)).toEqual([
    'Confluence, home', 'Home', 'Swap', 'Activity', 'Maker', 'Lab', 'Docs', 'GitHub', 'See it on Uniscan',
    '1 Ask', '2 Plan', '3 Borrow', '4 Guard', '5 Maker pays', '6 Pool fills', '7 Settle',
    'Follow it', 'Change it in the lab', 'All 54 calls', 'Docs', 'Known risks', 'Contracts',
  ])
  await page.locator('[data-step="borrow"]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-step="borrow"]')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#xcalls summary').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#xcalls li').first()).toBeVisible()
})

test('test_P304_axe: /xray built and every state, at 1440 and 390', async ({ page }) => {
  test.setTimeout(600_000)
  const clean = async (what: string) => {
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), what).toEqual([])
  }
  for (const size of [DESKTOP, PHONE]) {
    await built(page, '/xray', { receipt: 'down', trace: 'down' }, size)
    await expect(bed(page)).toBeVisible()
    await settled(page)
    await clean(`built ${size.width}`)
    await page.unrouteAll()
    for (const name of STATES) {
      await state(page, name, size)
      await clean(`${name} ${size.width}`)
    }
    // A step chosen, and the list of calls open.
    await state(page, 'Refused', size)
    await page.locator('[data-step="guard"]').click()
    await page.locator('#xcalls summary').click()
    await clean(`a step and the list ${size.width}`)
  }
})

test('test_P304_noSidewaysScroll: /xray from 320 to 1920 px, in every state, and the steps never overlap', async ({ page }) => {
  test.setTimeout(900_000)
  for (const name of STATES) {
    await state(page, name, PHONE)
    if (await page.locator('#xcalls summary').count()) await page.locator('#xcalls summary').click()
    // Some states have no drawing to wait for.
    const drawn = await page.locator('#bed').count()
    for (const width of [320, 360, 390, 430, 700, 701, 768, 1024, 1060, 1061, 1280, 1440, 1520, 1920]) {
      await page.setViewportSize({ width, height: 800 })
      if (drawn) await redrawn(page, '#bed')
      const out = await page.evaluate(() => [...document.body.querySelectorAll<HTMLElement>('*')]
        .filter((e) => e instanceof HTMLElement && e.getClientRects().length > 0)
        .filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5 ||
          (e.matches('td, th, dd, b, p, h1, h2, button') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'))
        .map((e) => `${e.tagName} ${e.className} ${e.textContent!.slice(0, 30)}`))
      expect(out, `${name} ${width}`).toEqual([])
      if (width <= 700) continue
      const boxes = await page.locator('.steps button').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().toJSON() as DOMRect))
      boxes.forEach((box, i) => i && expect(box.left, `${name} ${width}: step ${i + 1}`).toBeGreaterThanOrEqual(boxes[i - 1]!.right))
    }
  }
})
