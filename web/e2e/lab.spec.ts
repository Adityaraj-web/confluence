// /lab: the built page with a stand-in node for the check, and every state from fixtures (states-lab.html). Nothing
// leaves the machine.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { decodeAbiParameters, decodeFunctionData, numberToHex, parseAbiParameters } from 'viem'
import { createServer, type ViteDevServer } from 'vite'
import { universalRouterAbi } from '../src/abi/universalRouter.ts'
import { ENDPOINTS } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { depthValues, holdsOf, opening, positionOf, stateOf, withAmount } from '../src/lab/model.ts'
import { split } from '../src/lab/split.ts'
import { VISITOR } from '../src/swap/calls.ts'
import { frozenRecord as record } from '../test/fixtures/frozen.ts'
import { STATES, type StateName } from '../test/fixtures/p304/lab-states.ts'
import { swapLogs } from '../test/fixtures/swapLogs.ts'
import { countShifts, footerBelow, hold, redrawn, shifted } from './browser.ts'
import { serveFrozen } from './chain.ts'

// No WebGL on this page, so without the config's software GL, as log.spec.ts.
test.use({ launchOptions: { args: [] } })

const DESKTOP = { width: 1440, height: 900 }
const LAPTOP = { width: 1520, height: 730 }
const PHONE = { width: 390, height: 844 }
const GALLERY = 'http://localhost:4180'
const tx = (start: string) => record.rows.find((r) => r.tx.startsWith(start))!.tx

let server: ViteDevServer
test.beforeAll(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  server = await createServer({ root, logLevel: 'warn', server: { port: 4180, strictPort: true } })
  await server.listen()
})
test.afterAll(() => server.close())

const settled = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.waitForTimeout(300)
}

async function state(page: Page, name: StateName, size = DESKTOP) {
  await page.setViewportSize(size)
  await page.goto(`${GALLERY}/e2e/states-lab.html?s=${encodeURIComponent(name)}`)
  await expect(page.locator('#tank')).toBeVisible()
  await settled(page)
}

type Says = 'equal' | 'differs' | 'failed' | 'silent'

/** The opening swap for the amount in a router call, as the contracts would answer it, or off by a little. */
function answered(data: Hex, says: Says) {
  const [, inputs] = decodeFunctionData({ abi: universalRouterAbi, data }).args as [Hex, Hex[], bigint]
  const [, params] = decodeAbiParameters(parseAbiParameters('bytes,bytes[]'), inputs[0]!)
  const [{ amount }] = decodeAbiParameters(parseAbiParameters(
    '((address,address,uint24,int24,address) poolKey,bool zeroForOne,uint128 amount,uint128 bound,bytes hookData)'), params[0]!)
  const found = split(stateOf(withAmount(opening().lab, amount)))
  const [leg] = found.legs
  const logs = swapLogs({
    trader: VISITOR, zeroForOne: true, paid: found.paid, got: found.got - (says === 'differs' ? 10n ** 16n : 0n),
    legIn: leg!.amountIn, legOut: leg!.amountOut, status: leg!.status,
  })
  return { calls: [{ status: says === 'failed' ? '0x0' : '0x1', logs: says === 'failed' ? [] : logs }] }
}

interface Node {
  says: Says
  /** Each answer to the check waits for its turn here. */
  hold?: (n: number) => Promise<void> | undefined
}

/** A stand-in for the check's endpoints, under the built page; `asked` is every method that left the page. */
async function built(page: Page, path: string, script: Node = { says: 'equal' }, size = DESKTOP, first?: () => Promise<unknown>) {
  const asked: string[] = []
  let checks = 0
  const hosts = new Set(ENDPOINTS.map((u) => new URL(u).host))
  await page.route((url) => url.hostname !== 'localhost', async (route) => {
    if (!hosts.has(new URL(route.request().url()).host)) return route.abort()
    const { id, method, params } = route.request().postDataJSON() as { id: number; method: string; params: unknown[] }
    asked.push(method)
    const headers = { 'access-control-allow-origin': '*' }
    const answer = (result: unknown) => route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id, result }) })
    if (script.says === 'silent') return route.fulfill({ status: 503, headers })
    if (method === 'eth_blockNumber') return answer(numberToHex(67_438_515))
    const { says } = script
    await script.hold?.(checks++)
    const [{ blockStateCalls }] = params as [{ blockStateCalls: [{ calls: [{ data: Hex }] }] }]
    return answer([answered(blockStateCalls[0].calls[0].data, says)])
  })
  const served = await serveFrozen(page)
  await first?.()
  await page.setViewportSize(size)
  await page.goto(path)
  await expect(page.locator('h1')).toBeVisible()
  return { asked, served }
}

const got = (page: Page) => page.locator('#lgot')
const gain = (page: Page) => page.locator('#lgain')
const chk = (page: Page) => page.locator('#lcheck')
const paid = (page: Page) => page.locator('#lamt')
const slider = (page: Page, id: string) => page.locator(`#${id}`)
const holds = (page: Page) => page.locator('#basins label span')
const SAME = 'The real contracts give the same, to the last digit.Run on Unichain at block 67,438,513. Nothing was sent.'
const RUNNING = 'Running it on the real contracts…Nothing is sent.'

test('test_P304_labOpens: the 21 December swap, to the digit, and only the check asks the chain', async ({ page }) => {
  for (const path of ['/lab', '/lab/', '/lab?tx=nonsense']) {
    const { asked, served } = await built(page, path)
    await expect(got(page)).toHaveText('991.5498mMUMB')
    await expect(paid(page)).toHaveValue('1,000')
    await expect(page.locator('.live')).toHaveText('The best split fills every basin to one level. This is the pool on the day it opened.')
    await expect(gain(page)).toHaveText('6.61 more than the pool alone would give: a 0.67% better price.')
    await expect(page.locator('#lslip dd')).toHaveText(['546.6538 mMUMB', '444.8959 mMUMB', '0.9915 mMUMB per mUSDC'])
    await expect(page.locator('#tank [data-figure] text')).toHaveText(['448.69', '551.31'])
    await expect(chk(page)).toHaveText(SAME)
    expect(new Set(asked), path).toEqual(new Set(['eth_blockNumber', 'eth_simulateV1']))
    expect(served(), 'no record is fetched without a swap to open').toBe(0)
    await page.unrouteAll()
  }
})

for (const size of [{ width: 412, height: 823 }, { width: 1350, height: 940 }]) {
  test(`test_P304_labNoJump: ${size.width}x${size.height}, the footer waits below the first screen while the record is read`, async ({ page }) => {
    await countShifts(page)
    let record!: () => Promise<void>
    await built(page, `/lab?tx=${tx('0xbd479a51')}`, { says: 'silent' }, size, async () => {
      record = await hold(page, '**/assets/history-*.json')
    })
    await expect(page.locator('.live')).toHaveText('Reading the record…')
    expect.soft(await footerBelow(page), 'with no record').toBeGreaterThanOrEqual(0)
    await record()
    await expect(page.locator('#tank')).toBeVisible()
    await expect(chk(page)).toContainText('didn’t answer')
    await settled(page)
    expect(await shifted(page)).toBeLessThan(0.05)
  })
}

test('test_P304_labFromSwap: a recorded swap opens on its own state; any other on the opening one', async ({ page }) => {
  await built(page, `/lab?tx=${tx('0xbd479a51')}`, { says: 'silent' })
  await expect(page.locator('.live')).toContainText('This is the pool on 24 December.')
  await expect(paid(page)).toHaveValue('250')
  await expect(got(page)).toHaveText('246.2093mMUMB')
  await expect(holds(page)).toHaveText(['2,057 mMUMB', '99,459 mMUMB'])
  await page.unrouteAll()

  await built(page, `/lab?tx=${tx('0xf2181a61')}`, { says: 'silent' })
  await expect(page.locator('.pay span')).toHaveText('mMUMB')
  await expect(paid(page)).toHaveValue('1,000')
  await expect(got(page)).toHaveText('1,013.5492mUSDC')
  await expect(page.locator('.axis')).toHaveText('What the next mMUMB buys, in mUSDC')
  await expect(holds(page)).toHaveText(['3,210 mUSDC', '101,108 mUSDC'])
  await page.unrouteAll()

  // Exact output: no lab.
  await built(page, `/lab?tx=${tx('0xf2f1518a')}`, { says: 'silent' })
  await expect(page.locator('.live')).toContainText('the day it opened')
  await expect(got(page)).toHaveText('991.5498mMUMB')
})

test('test_P304_labChange: each control, a maker added and taken out, and back to the start', async ({ page }) => {
  await built(page, '/lab', { says: 'silent' })
  const press = async (id: string, key: string) => {
    await slider(page, id).focus()
    await page.keyboard.press(key)
  }
  // The amount, a press at a time, its ends, and typed.
  await press('ramt', 'ArrowRight')
  await expect(paid(page)).toHaveValue('1,050')
  await press('ramt', 'ArrowLeft')
  await press('ramt', 'ArrowLeft')
  await expect(paid(page)).toHaveValue('990')
  await press('ramt', 'End')
  await expect(paid(page)).toHaveValue('10,000')
  await press('ramt', 'Home')
  await expect(paid(page)).toHaveValue('50')
  // Dragged.
  const box = (await slider(page, 'ramt').boundingBox())!
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2)
  await expect.poll(async () => Number((await paid(page).inputValue()).replace(/,/g, ''))).toBeGreaterThan(2_500)
  await paid(page).fill('1500')
  await paid(page).press('Enter')
  await expect(paid(page)).toHaveValue('1,500')
  await expect(got(page)).not.toHaveText('991.5498mMUMB')
  await expect(page.locator('.live')).toContainText('the day it opened')

  // The limit, the pool and the maker. The scale is the starting state's (D-154): none of them moves it.
  const scale = () => page.locator('#tank g[font-size] > g').evaluateAll((all) =>
    all.map((g) => `${g.textContent} ${g.querySelector('text')!.getAttribute('y')}`))
  const before = await scale()
  expect(before.length).toBeGreaterThan(5)
  await press('rlim', 'ArrowLeft')
  await expect(page.locator('#lim span')).toHaveText('1.5%')
  await expect(page.locator('.live')).toContainText('Start again')
  await press('depth', 'ArrowRight')
  await expect(holds(page)).toHaveText(['2,600 mMUMB', '100,000 mMUMB'])
  await press('stock-1', 'ArrowLeft')
  await expect(holds(page)).toHaveText(['2,600 mMUMB', '95,000 mMUMB'])
  expect(await scale()).toEqual(before)
  await page.getByRole('button', { name: 'Start again' }).click()
  await expect(holds(page)).toHaveText(['2,500 mMUMB', '100,000 mMUMB'])
  await expect(paid(page)).toHaveValue('1,000')
  await expect(got(page)).toHaveText('991.5498mMUMB')
  await expect(slider(page, 'ramt')).toBeFocused()

  // Makers come and go, and the focus goes with them.
  const add = page.getByRole('button', { name: 'Add a maker' })
  await add.click()
  await expect(slider(page, 'stock-2')).toBeFocused()
  await expect(page.locator('#basins label b')).toHaveText(['The pool', 'Maker 1', 'Maker 2'])
  await add.click()
  await expect(slider(page, 'stock-3')).toBeFocused()
  await expect(add).toHaveCount(0)
  await page.getByRole('button', { name: 'Take out maker 2' }).click()
  await expect(slider(page, 'stock-3'), 'the one that moved into its place').toBeFocused()
  await page.getByRole('button', { name: 'Take out maker 2' }).click()
  await expect(slider(page, 'stock-1'), 'the one before it').toBeFocused()
  await page.getByRole('button', { name: 'Take out the maker' }).click()
  await expect(page.locator('#addm')).toBeFocused()
  await expect(page.locator('#lim')).toHaveCount(0)
  await expect(gain(page)).toHaveText('No maker. The pool fills all of it.')
  await expect(page.locator('#tank')).toHaveAttribute('aria-label', 'No maker and the pool.')
})

test('test_P304_labExact: what was recorded stays to the last unit until its own control is moved', async ({ page }) => {
  await state(page, 'Every digit')
  const amount = '1,000.123456789012345678'
  const untouched = async (what: string) => {
    await expect(paid(page), what).toHaveValue(amount)
  }
  await untouched('as opened')
  // Every digit is in sight, not scrolled out of the box.
  for (const size of [DESKTOP, PHONE, { width: 1520, height: 730 }]) {
    await page.setViewportSize(size)
    await redrawn(page, '#tank')
    expect(await paid(page).evaluate((e) => e.scrollWidth - e.clientWidth), `${size.width}`).toBeLessThanOrEqual(0)
  }
  await page.setViewportSize(DESKTOP)
  await expect(holds(page)).toHaveText(['3,210 mUSDC', '101,108 mUSDC'])
  // Into the field and out again, typing nothing.
  await paid(page).focus()
  await page.keyboard.press('Tab')
  await untouched('after the field is left')
  for (const [id, key] of [['depth', 'ArrowRight'], ['stock-1', 'ArrowRight'], ['rlim', 'ArrowRight']] as const) {
    await slider(page, id).focus()
    await page.keyboard.press(key)
    await untouched(`after ${id}`)
  }
  // And the amount moved leaves the balances and the limit as they are.
  await state(page, 'Every digit')
  await slider(page, 'ramt').focus()
  await page.keyboard.press('ArrowRight')
  await expect(paid(page)).toHaveValue('1,050')
  await expect(holds(page)).toHaveText(['3,210 mUSDC', '101,108 mUSDC'])
  await expect(page.locator('#lim span')).toHaveText('1.75%')
})

test('test_P304_labOutsideTheSlider: an amount the slider cannot show stays until the visitor changes it', async ({ page }) => {
  for (const [name, amount, toward, away, end] of [
    ['Past the slider', '12,345.678901', 'ArrowRight', 'ArrowLeft', '10,000'],
    ['Under the slider', '25.000001', 'ArrowLeft', 'ArrowRight', '50'],
  ] as const) {
    await state(page, name)
    await expect(paid(page), name).toHaveValue(amount)
    // Typed into and put back as it was: nothing was changed.
    await paid(page).focus()
    await page.keyboard.press('End')
    await page.keyboard.type('1')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Tab')
    await expect(paid(page), `${name}: typed and put back`).toHaveValue(amount)
    await expect(chk(page)).toHaveText(SAME)
    for (const [id, key] of [['depth', 'ArrowRight'], ['stock-1', 'ArrowLeft'], ['rlim', 'ArrowLeft']] as const) {
      await slider(page, id).focus()
      await page.keyboard.press(key)
      await expect(paid(page), `${name}: after ${id}`).toHaveValue(amount)
    }
    // Further out on its own slider there is nowhere to go; back toward the range, its end.
    await slider(page, 'ramt').focus()
    await page.keyboard.press(toward)
    await expect(paid(page), `${name}: past the end`).toHaveValue(amount)
    await page.keyboard.press(away)
    await expect(paid(page), name).toHaveValue(end)
  }
})

test('test_P304_labNothing: a maker that takes nothing is said to, and why', async ({ page }) => {
  await state(page, 'Outside the limit')
  await expect(gain(page)).toHaveText('The price is outside the limit. The pool fills all of it.')
  await state(page, 'Too small')
  await expect(gain(page)).toHaveText('Too small a part for a maker. The pool fills all of it.')
  await state(page, 'One takes nothing')
  await expect(page.locator('#lslip dd').nth(1)).toHaveText('nothing: price outside its limit')
})

test('test_P304_labTooMuch: what goes through, with a maker and without', async ({ page }) => {
  await built(page, '/lab', { says: 'silent' })
  await paid(page).fill('10000')
  await paid(page).press('Enter')
  await expect(gain(page)).toHaveText('Only 2,586 of 10,000 goes through. The best split would ask the pool for more than it holds, so the hook leaves it all to the pool.')
  await page.getByRole('button', { name: 'Take out the maker' }).click()
  await expect(gain(page)).toHaveText('Only 2,586 of 10,000 goes through. The pool holds no more.')
  await expect(page.locator('#tank [data-figure] text')).toHaveText(['2,586.99'])
})

test('test_P304_labCheck: the five answers, and none that is not for what is on screen', async ({ page }) => {
  const script: Node = { says: 'equal' }
  await built(page, '/lab', script)
  await expect(chk(page)).toHaveText(SAME)
  await expect(chk(page)).toHaveClass(/ok/)
  // The first change takes the word away at once; it comes back only with the answer for the new figures.
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  script.hold = () => held
  await slider(page, 'ramt').focus()
  await page.keyboard.press('ArrowRight')
  expect(await chk(page).textContent()).toBe(RUNNING)
  await page.waitForTimeout(900)
  await expect(chk(page)).toHaveText(RUNNING)
  release()
  await expect(chk(page)).toHaveText(SAME)

  // An answer that comes after a newer change is dropped.
  const waits: (() => void)[] = []
  script.hold = (n) => new Promise<void>((done) => void (waits[n] = done))
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => waits.filter(Boolean).length).toBeGreaterThan(0)
  const stale = waits.filter(Boolean)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => waits.filter(Boolean).length).toBeGreaterThan(stale.length)
  stale.forEach((done) => done())
  await page.waitForTimeout(500)
  await expect(chk(page)).toHaveText(RUNNING)
  waits.forEach((done) => done?.())
  await expect(chk(page)).toHaveText(SAME)

  script.hold = undefined
  // While something is typed that the figures do not show, no answer stands under it.
  await paid(page).fill('2')
  expect(await chk(page).textContent()).toBe('')
  await page.waitForTimeout(900)
  expect(await chk(page).textContent()).toBe('')
  await paid(page).press('Tab')
  await expect(paid(page)).toHaveValue('50')
  await expect(chk(page)).toHaveText(SAME)

  for (const [says, words, bad] of [
    ['differs', 'The contracts give 991.5398 mMUMB.That is not what this page worked out. Trust the contracts.', true],
    ['failed', 'The contracts didn’t let this swap through.Run on Unichain at block 67,438,513. Nothing was sent.', true],
    ['silent', 'Worked out in your browser.Unichain didn’t answer, so the contracts haven’t checked it.', false],
  ] as const) {
    await page.unrouteAll()
    await built(page, '/lab', { says })
    await expect(chk(page), says).toHaveText(words)
    if (bad) await expect(chk(page)).toHaveClass(/bad/)
    else await expect(chk(page)).not.toHaveClass(/bad|ok/)
  }
})

test('test_P304_labCheckGoes: every control takes the word away as soon as it is touched', async ({ page }) => {
  await state(page, 'Opening day')
  const press = async (id: string, key: string) => {
    await slider(page, id).focus()
    await page.keyboard.press(key)
  }
  for (const [what, touch] of [
    ['the amount', () => press('ramt', 'ArrowRight')],
    ['the pool', () => press('depth', 'ArrowRight')],
    ['the maker', () => press('stock-1', 'ArrowLeft')],
    ['the limit', () => press('rlim', 'ArrowLeft')],
    ['add', () => page.locator('#addm').click()],
    ['take out', () => page.getByRole('button', { name: 'Take out maker 2' }).click()],
    ['start again', () => page.getByRole('button', { name: 'Start again' }).click()],
    ['typing', () => paid(page).fill('1234')],
  ] as const) {
    await expect(chk(page), what).toHaveText(SAME)
    await touch()
    expect(await chk(page).textContent(), what).toBe(RUNNING)
  }
  await expect(chk(page)).toHaveText(SAME)
})

test('test_P304_basinPixels: the jade and silt in the drawing give the maker’s share', async ({ page }) => {
  for (const [name, size] of [['Opening day', DESKTOP], ['Opening day', PHONE], ['Three makers', DESKTOP]] as const) {
    await state(page, name, size)
    const image = (await page.locator('#tank').screenshot()).toString('base64')
    const { jade, silt } = await page.evaluate(async (image) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data
      let jade = 0
      let silt = 0
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
        // Not the ink, the red of a lid or the brown of a name: the water and its ripples alone.
        if (g - r > 30 && g > 55) jade++
        else if (r - b > 35 && r - g > 10 && g > 90) silt++
      }
      return { jade, silt }
    }, image)
    const slip = await page.locator('#tank [data-figure] text').allTextContents()
    const [pool, ...makers] = slip.map((t) => Number(t.replace(/,/g, '')))
    const want = makers.reduce((a, b) => a + b, 0) / (pool! + makers.reduce((a, b) => a + b, 0))
    expect(Math.abs(jade / (jade + silt) - want), `${name} ${size.width}: ${jade / (jade + silt)} for ${want}`).toBeLessThan(0.03)
  }
})

test('test_P304_labFits: at 1520 by 730 the drawing, its sliders and the slip down to the limit are in view', async ({ page }) => {
  test.setTimeout(300_000)
  for (const name of STATES) {
    await state(page, name, LAPTOP)
    for (const selector of ['#tank', '#basins', '#lslip', ...(name.includes('no maker') || name === 'No maker' ? [] : ['#lim'])]) {
      const bottom = await page.locator(selector).evaluate((e) => Math.max(e.getBoundingClientRect().bottom,
        ...[...e.querySelectorAll('input, button, dd')].map((c) => c.getBoundingClientRect().bottom)))
      expect(bottom, `${name}: ${selector}`).toBeLessThanOrEqual(730)
    }
    expect(await page.evaluate(() => scrollY)).toBe(0)
  }
})

/** Every slider, its label and "Take out": on top of nothing, under nothing, and large enough to use. */
async function usable(page: Page, what: string) {
  const controls = page.locator('#basins input, #basins label, #basins button, #addm')
  const boxes: { name: string; x0: number; x1: number; y0: number; y1: number }[] = []
  for (const control of await controls.all()) {
    await control.scrollIntoViewIfNeeded()
    const seen = await control.evaluate((e) => {
      const box = e.getBoundingClientRect()
      const there = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return {
        name: e.id || e.getAttribute('aria-label') || e.textContent!, on: e.contains(there),
        x0: box.left, x1: box.right, y0: box.top + scrollY, y1: box.bottom + scrollY,
        cut: e.tagName === 'INPUT' ? false : [...e.querySelectorAll('b, span')].some((c) => c.scrollWidth > c.clientWidth + 1 && getComputedStyle(c).display !== 'inline'),
      }
    })
    expect(seen.on, `${what}: ${seen.name} is under something`).toBe(true)
    expect(seen.cut, `${what}: ${seen.name} is cut`).toBe(false)
    expect(seen.x0, `${what}: ${seen.name}`).toBeGreaterThanOrEqual(0)
    expect(seen.x1, `${what}: ${seen.name}`).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5)
    if (seen.name === 'depth' || seen.name.startsWith('stock-')) expect(seen.x1 - seen.x0, `${what}: ${seen.name}`).toBeGreaterThanOrEqual(150)
    boxes.push(seen)
  }
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) =>
    expect(a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1, `${what}: ${a.name} and ${b.name}`).toBe(false)))
}

test('test_P304_labThreeMakers: every control stays usable, and the focus goes somewhere sensible', async ({ page }) => {
  test.setTimeout(300_000)
  for (const size of [{ width: 1024, height: 768 }, PHONE, { width: 320, height: 700 }, { width: 701, height: 800 }, { width: 1100, height: 800 }, LAPTOP]) {
    await state(page, 'Three makers', size)
    await usable(page, `${size.width}`)
    await page.getByRole('button', { name: 'Take out maker 1' }).click()
    await expect(slider(page, 'stock-2')).toBeFocused()
    await expect(slider(page, 'stock-2')).toBeInViewport()
    await usable(page, `${size.width}, one taken out`)
    await page.getByRole('button', { name: 'Add a maker' }).click()
    await expect(slider(page, 'stock-4')).toBeFocused()
    await expect(slider(page, 'stock-4')).toBeInViewport()
    for (const name of ['Take out maker 3', 'Take out maker 2']) await page.getByRole('button', { name }).click()
    await page.getByRole('button', { name: 'Take out the maker' }).click()
    await expect(page.locator('#addm')).toBeFocused()
    await expect(page.locator('#addm')).toBeInViewport()
  }
})

test('test_P304_labDrag: a basin’s slider stays where it is under the pointer, and its value never goes back', async ({ page }) => {
  test.setTimeout(600_000)
  for (const size of [LAPTOP, { width: 1024, height: 768 }, PHONE]) {
    for (const [name, id] of [['Opening day', 'depth'], ['Opening day', 'stock-1'], ['Three makers', 'depth'], ['Three makers', 'stock-1']] as const) {
      const what = `${size.width}, ${name}, ${id}`
      await state(page, name, size)
      const input = slider(page, id)
      await input.scrollIntoViewIfNeeded()
      const read = () => input.evaluate((e: HTMLInputElement) => {
        const box = e.getBoundingClientRect()
        const shown = document.querySelector(`label[for="${e.id}"] span`)!.textContent!
        return { x: box.left, w: box.width, y: box.top, at: e.valueAsNumber, value: Number(shown.replace(/[^0-9]/g, '')) }
      })
      const first = await read()
      // The thumb is 16 px wide: its middle runs from 8 px in to 8 px short.
      const thumb = (s: typeof first) => s.x + 8 + ((s.w - 16) * s.at) / 1000
      const y = first.y + 22
      let pointer = thumb(first)
      await page.mouse.move(pointer, y)
      await page.mouse.down()
      const moved = { width: 0, left: 0, thumb: 0, back: 0 }
      let last = first.value
      // Right past the end, then back past the start.
      for (const [toward, to] of [[1, first.x + first.w + 20], [-1, first.x - 20]] as const) {
        while (toward * (to - pointer) > 0) {
          pointer += toward * 3
          await page.mouse.move(pointer, y)
          const now = await read()
          moved.width = Math.max(moved.width, Math.abs(now.w - first.w))
          moved.left = Math.max(moved.left, Math.abs(now.x - first.x))
          moved.thumb = Math.max(moved.thumb, Math.abs(thumb(now) - Math.min(now.x + now.w - 8, Math.max(now.x + 8, pointer))))
          if (toward * (now.value - last) < 0) moved.back++
          last = now.value
        }
      }
      await page.mouse.up()
      expect(moved.width, `${what}: the slider’s width changed`).toBeLessThan(0.5)
      expect(moved.left, `${what}: the slider moved sideways`).toBeLessThan(0.5)
      expect(moved.thumb, `${what}: the thumb left the pointer`).toBeLessThanOrEqual(2)
      expect(moved.back, `${what}: the value went backwards`).toBe(0)
    }
  }
})

test('test_P304_labDragLetGo: let go anywhere, the thumb goes to its value', async ({ page }) => {
  await state(page, 'Opening day')
  const values = depthValues(holdsOf(opening().lab).pool)
  const input = slider(page, 'depth')
  const box = (await input.boundingBox())!
  const now = () => input.evaluate((e: HTMLInputElement) => e.valueAsNumber)
  const at = async () => positionOf(values, Number((await holds(page).first().textContent())!.replace(/[^0-9]/g, '')))
  await page.mouse.move(box.x + 8 + ((box.width - 16) * (await now())) / 1000, box.y + 22)
  await page.mouse.down()
  // Between two of its values, on the slider and off it.
  await page.mouse.move(box.x + 30, box.y + 22, { steps: 5 })
  await page.mouse.move(box.x + 30, box.y + 260, { steps: 5 })
  expect(await now(), 'held: with the pointer').not.toBe(await at())
  await page.mouse.up()
  await expect.poll(now, 'let go: at its value').toBe(await at())
  // And a key still moves it by one value.
  const before = await now()
  await input.focus()
  await page.keyboard.press('ArrowRight')
  expect(await now()).toBeGreaterThan(before)
  expect(await now()).toBe(await at())
})

test('test_P304_labColumns: with none to three makers, each control has its own room under its own basin', async ({ page }) => {
  test.setTimeout(600_000)
  for (const name of ['No maker', 'Opening day', 'Tight limit', 'Three makers'] as const) {
    await state(page, name)
    for (const width of [1920, 1520, 1440, 1366, 1280, 1200, 1100, 1061, 1024, 820, 768, 701]) {
      await page.setViewportSize({ width, height: 800 })
      await redrawn(page, '#tank')
      const seen = await page.evaluate(() => {
        const box = (e: Element) => {
          const { left, right, top, bottom } = e.getBoundingClientRect()
          return { left, right, top, bottom }
        }
        const controls = [...document.querySelectorAll('#basins .ctl, #addm, #lim')]
        return {
          placed: document.querySelector('#basins')!.classList.contains('placed'),
          wide: [...document.querySelectorAll('#basins .ctl')].filter((c) => {
            const [name, figure] = [box(c.querySelector('label b')!), box(c.querySelector('label span')!)]
            return name.left < box(c).left - 0.5 || figure.right > box(c).right + 0.5 || name.right > figure.left + 0.5
          }).map((c) => c.textContent!),
          controls: controls.map((c) => ({ name: c.id || c.textContent!.slice(0, 20), ...box(c) })),
          under: [...document.querySelectorAll('#basins .ctl')].map((c) => (box(c).left + box(c).right) / 2),
          basins: [...document.querySelectorAll('#tank [data-lane] > rect:first-child')].map(box),
          add: document.querySelector('#addm') && box(document.querySelector('#addm')!),
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })
      const what = `${name} at ${width}`
      const on = (a: { left: number; right: number; top: number; bottom: number }, b: typeof a) =>
        a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
      expect(seen.wide, `${what}: a label wider than its control`).toEqual([])
      seen.controls.forEach((a, i) => seen.controls.slice(i + 1).forEach((b) =>
        expect(on(a, b), `${what}: ${a.name} over ${b.name}`).toBe(false)))
      for (const basin of seen.basins) if (seen.add) expect(on(seen.add, basin), `${what}: “Add a maker” over a basin`).toBe(false)
      expect(seen.sideways, `${what}: sideways scroll`).toBeLessThanOrEqual(0)
      if (width >= 1440) expect(seen.placed, `${what}: not under its basins`).toBe(true)
      if (seen.placed) seen.under.forEach((x, i) =>
        expect(Math.abs(x - (seen.basins[i]!.left + seen.basins[i]!.right) / 2), `${what}: control ${i} off its basin`).toBeLessThanOrEqual(1))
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
      // The amount's ring is on the line it sits on.
      const ringed = e.id === 'lamt' ? e.parentElement! : e
      return {
        name: e.getAttribute('aria-label') || e.textContent!.trim() || e.id,
        ring: getComputedStyle(ringed).outlineStyle !== 'none',
        inView: box.bottom > 0 && box.top < innerHeight,
      }
    })
    if (!focus) break
    expect(focus, focus.name).toMatchObject({ ring: true, inView: true })
    seen.push(focus.name)
  }
  return seen
}

test('test_P304_keyboard: on /lab, every control is reached in order, shows where the focus is and works', async ({ page }) => {
  await built(page, '/lab')
  await expect(page.locator('#tank')).toBeVisible()
  expect(await tabbed(page, 30)).toEqual([
    'Confluence, home', 'Home', 'Swap', 'Activity', 'Maker', 'Lab', 'Docs', 'GitHub', 'lamt', 'Amount to swap', 'Add a maker', 'depth',
    'stock-1', 'Take out the maker', 'rlim', 'Docs', 'Known risks', 'Contracts',
  ])
  await expect(slider(page, 'ramt')).toHaveAttribute('aria-valuetext', '1,000 mUSDC')
  await expect(slider(page, 'depth')).toHaveAttribute('aria-valuetext', '2,500 mMUMB to give')
  await expect(slider(page, 'stock-1')).toHaveAttribute('aria-valuetext', '100,000 mMUMB to give')
  await expect(slider(page, 'rlim')).toHaveAttribute('aria-valuetext', '2%')
  await page.locator('#addm').focus()
  await page.keyboard.press('Enter')
  await expect(slider(page, 'stock-2')).toBeFocused()
})

test('test_P304_axe: /lab built and every state, at 1440 and 390', async ({ page }) => {
  test.setTimeout(600_000)
  const clean = async (what: string) => {
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), what).toEqual([])
  }
  for (const size of [DESKTOP, PHONE]) {
    await built(page, '/lab', { says: 'equal' }, size)
    await expect(chk(page)).toHaveText(SAME)
    await settled(page)
    await clean(`built ${size.width}`)
    await page.unrouteAll()
    for (const name of STATES) {
      await state(page, name, size)
      await clean(`${name} ${size.width}`)
    }
  }
})

test('test_P304_noSidewaysScroll: /lab from 320 to 1920 px, in every state, and no words on words', async ({ page }) => {
  test.setTimeout(900_000)
  for (const name of STATES) {
    await state(page, name, PHONE)
    for (const width of [320, 360, 390, 430, 700, 701, 768, 1024, 1060, 1061, 1280, 1440, 1520, 1920]) {
      await page.setViewportSize({ width, height: 800 })
      await redrawn(page, '#tank')
      const out = await page.evaluate(() => [...document.body.querySelectorAll<HTMLElement>('*')]
        .filter((e) => e instanceof HTMLElement && e.getClientRects().length > 0)
        .filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5 ||
          (e.matches('td, th, dd, b, p, h1, h2, button') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'))
        .map((e) => `${e.tagName} ${e.className} ${e.textContent!.slice(0, 30)}`))
      expect(out, `${name} ${width}`).toEqual([])
      // The drawing's words, as the face sets them.
      const words = await page.locator('#tank [data-label] text, #tank [data-figure] text').evaluateAll((all) => all.map((e) => {
        const box = e.getBoundingClientRect()
        const svg = (e as SVGTextElement).ownerSVGElement!.getBoundingClientRect()
        // The line box is taller than the letters.
        return { text: e.textContent!, x0: box.left - svg.left, x1: box.right - svg.left, y0: box.top + box.height * 0.2, y1: box.bottom - box.height * 0.2, wide: svg.width }
      }))
      words.forEach((a, i) => {
        expect(a.x0, `${name} ${width}: “${a.text}”`).toBeGreaterThanOrEqual(-0.5)
        expect(a.x1, `${name} ${width}: “${a.text}”`).toBeLessThanOrEqual(a.wide + 0.5)
        for (const b of words.slice(i + 1))
          expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1, `${name} ${width}: “${a.text}” on “${b.text}”`).toBe(false)
      })
    }
  }
})
