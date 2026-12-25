// /activity and /maker with a chain behind them: the built pages, the walk and the maker's read answered by the walk's
// scripted node, whose blocks go on from the record's last.
import { expect, test, type Page } from '@playwright/test'
import { numberToHex } from 'viem'
import { exactIn } from '../src/data/demo.ts'
import { frozenRecord as record } from '../test/fixtures/frozen.ts'
import { Node, type Block } from '../test/fixtures/node.ts'
import { attachLog, Chain, serveFrozen, setHidden } from './chain.ts'
import { MockWallet } from './mockWallet.ts'

// Without the config's software GL, which /swap's and Home's WebGL need and these pages don't: it also rasterises SVG
// on a software GPU, where each frame of the opening river takes half a second and the page stops for 10 to 20 s.
test.use({ launchOptions: { args: [] } })

/** The pages are given the frozen record, so that their counts hold however long the committed one grows.
 *  It was read at this block; the node's swaps come after it. */
const TOP = Number(record.readAt.block)
const last = [...record.anchors.values()].reduce((a, b) => (b.block > a.block ? b : a))
const LAST_WORD = numberToHex(
  BigInt(last.timestamp) | (last.block << 40n) | (BigInt(last.snapTick) << 104n) | (last.emaTickX << 128n), { size: 32 })

const block = (after: number): Block => ({ block: TOP + after, time: record.readAt.timestamp + after })
/** A chain with a swap this many blocks after the record, for each number given. */
function chainAfter(...after: number[]) {
  const node = new Node(after.map(block), TOP + 300)
  node.base = LAST_WORD
  node.registered = [...record.registry]
  return node
}

/** The chain's three endpoints, and the frozen record in place of the committed one. */
async function attach(page: Page, node: Node, hold?: Parameters<typeof attachLog>[2]) {
  const served = await serveFrozen(page)
  await attachLog(page, node, hold)
  return served
}

const live = (page: Page) => page.locator('.live').first()
const swaps = (page: Page) => page.locator('.log li[data-kind="swap"]')
const count = (page: Page) => page.locator('.sums dd').first()
const upTo = (block: number) => `Up to date at block ${(block - 2).toLocaleString('en-US')}.`
/** The page looks again when its tab is shown. */
async function look(page: Page) {
  await setHidden(page, true)
  await setHidden(page, false)
}

test('test_P303_arrives: a swap lands while the page is open: announced, drawn, the choice and the view unmoved', async ({ page }) => {
  const node = chainAfter()
  const served = await attach(page, node)
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto('/activity')
  await expect(live(page)).toHaveText(upTo(TOP + 300))
  expect(served(), 'the page was not given the frozen record').toBeGreaterThan(0)
  await swaps(page).nth(2).locator('.row').click()
  await page.evaluate(() => scrollTo(0, 220))
  const slip = await page.locator('.slipbox').textContent()
  const place = async (i: number) => (await swaps(page).nth(i).boundingBox())!.y
  const before = await place(2)

  // Every time the river is drawn again.
  await page.evaluate(() => {
    const drawn: number[] = []
    Object.assign(window, { drawn })
    new MutationObserver(() => drawn.push(performance.now()))
      .observe(document.querySelector('.log > svg')!, { childList: true, subtree: true, attributes: true })
  })
  node.blocks.push(block(350))
  node.head = TOP + 360
  await look(page)
  await expect(swaps(page)).toHaveCount(8)
  await expect(live(page)).toHaveText('Just now: 1,000 mUSDC for 991 mMUMB.')
  await expect(count(page)).toHaveText('8')
  // The river opens at the top in about a second, and then is still.
  await page.waitForTimeout(2500)
  const drawn = await page.evaluate(() => (window as unknown as { drawn: number[] }).drawn)
  expect(drawn.length).toBeGreaterThan(10)
  expect(drawn.at(-1)! - drawn[0]!).toBeGreaterThan(800)
  expect(drawn.at(-1)! - drawn[0]!).toBeLessThan(2200)
  // The swap that was chosen still is, and stands where it stood.
  await expect(swaps(page).nth(3).locator('.row')).toHaveAttribute('aria-pressed', 'true')
  expect(await page.locator('.slipbox').textContent()).toBe(slip)
  expect(Math.abs((await place(3)) - before)).toBeLessThanOrEqual(1)

  // A second one the same day: the row under it gives up its date, which moves what is written inside that row.
  const day = () => swaps(page).nth(0).locator('.when i').textContent()
  const first = await day()
  node.blocks.push(block(400))
  node.head = TOP + 410
  await look(page)
  await expect(swaps(page)).toHaveCount(9)
  await page.waitForTimeout(2500)
  expect(await day()).toBe(first)
  await expect(swaps(page).nth(1).locator('.when i')).toHaveCount(0)
  await expect(swaps(page).nth(4).locator('.row')).toHaveAttribute('aria-pressed', 'true')
  expect(Math.abs((await place(4)) - before)).toBeLessThanOrEqual(1)
})

test('test_P303_catchUp: the totals stay the record’s until the walk meets it', async ({ page }) => {
  const node = chainAfter(10, 20, 30)
  let release!: () => void
  const held = new Promise<void>((done) => { release = done })
  // The slot before the oldest of the three: the step that would meet the record.
  await attach(page, node, async (method, params) => {
    if (method === 'eth_getStorageAt' && Number(params[2]) === TOP + 9) await held
  })
  await page.goto('/activity')
  await expect(live(page)).toHaveText('2 newer swaps found. Reading further back…')
  await expect(swaps(page)).toHaveCount(9)
  await expect(count(page)).toHaveText('7')
  release()
  await expect(count(page)).toHaveText('10')
  await expect(live(page)).toHaveText(upTo(TOP + 300))
})

test('test_P303_notAllRead: after 100 steps the walk stops, says so, and goes on when asked', async ({ page }) => {
  test.setTimeout(150_000)
  const node = chainAfter(...Array.from({ length: 105 }, (_, i) => 10 + i * 2))
  await attach(page, node)
  await page.goto('/activity')
  // A hundred blocks, four requests each.
  await expect(live(page)).toHaveText(/^Many swaps since \d+ \w+\. Not all are read yet\.$/, { timeout: 60_000 })
  await expect(count(page)).toHaveText('7')
  const more = page.getByRole('button', { name: 'Further upstream' })
  const between = page.getByRole('button', { name: 'Read the swaps between' })
  // The break is below the 100 rows the walk read, 25 to a page.
  for (let i = 0; i < 4; i++) await more.click()
  await between.click()
  await expect(count(page)).toHaveText('112', { timeout: 30_000 })
  await expect(live(page)).toHaveText(upTo(TOP + 300))
  await expect(between).toHaveCount(0)
})

test('test_P303_hiddenTab: a hidden tab asks nothing, and looks at once when it is shown', async ({ page }) => {
  const node = chainAfter()
  await attach(page, node)
  await page.clock.install()
  await page.goto('/activity')
  await expect(live(page)).toHaveText(upTo(TOP + 300))
  // One slot read is one look.
  const looks = () => node.count('eth_getStorageAt')
  await expect.poll(looks).toBe(1)
  // Shown, it looks every 30 s.
  await page.clock.runFor(31_000)
  await expect.poll(looks).toBe(2)
  await setHidden(page, true)
  const asked = node.log.length
  await page.clock.runFor(120_000)
  await page.waitForTimeout(300)
  expect(node.log.length).toBe(asked)
  // Shown again: at once, with no time passing.
  await setHidden(page, false)
  await expect.poll(looks).toBe(3)
})

test('test_P303_makerLive: the maker is read with each look, and silence is said', async ({ page }) => {
  const node = chainAfter()
  node.makerFails = true
  await attach(page, node)
  await page.goto('/maker')
  const silent = page.locator('#maker .live.bad')
  const most = page.locator('.take .most')
  const link = page.getByRole('link', { name: 'Try a swap of 1,000' })
  await expect(silent).toHaveText('Unichain didn’t answer.')
  await expect(page.locator('#maker')).not.toContainText('Reading the maker…')

  node.makerFails = false
  await look(page)
  await expect(most).toHaveText(['2,067mUSDC', '1,985mMUMB'])
  await expect(silent).toHaveCount(0)
  await expect(page.locator('.ok')).toHaveText('It adds up to the last digit.')
  await expect(link).toHaveAttribute('href', '/swap?pay=mUSDC&amount=1000')

  node.makerFails = true
  await look(page)
  await expect(silent).toHaveText(`Unichain didn’t answer. This is the maker at block ${(TOP + 298).toLocaleString('en-US')}.`)
  await expect(most).toHaveText(['2,067mUSDC', '1,985mMUMB'])

  // A swap, and the maker's balances as it leaves them: the walk reaches the block of the read, and the books add up.
  node.makerFails = false
  node.blocks.push(block(350))
  node.head = TOP + 360
  node.balances = [node.balances[0] + 550_000_000n, node.balances[1] - 546_000_000_000_000_000_000n]
  await look(page)
  await expect(page.locator('.sums dd').first()).toHaveText('7')
  await expect(page.locator('.books tr.chain td').first()).toHaveText('101,237.398974')
  await expect(page.locator('.ok')).toHaveText('It adds up to the last digit.')

  // Only the other way in: the link pays that token. Neither: no link.
  node.takes = { in: [0n, node.takes.in[1]], status: [4, 0] }
  await look(page)
  await expect(link).toHaveAttribute('href', '/swap?pay=mMUMB&amount=1000')
  node.takes = { in: [0n, 0n], status: [2, 2] }
  await look(page)
  await expect(page.locator('.left h2').first()).toHaveText('It can’t fill right now')
  await expect(link).toHaveCount(0)
})

test('test_P303_links: from Home and Swap to the two pages, and between them', async ({ page }) => {
  await new Chain().attach(page)
  const header = page.locator('header')
  const to = (name: string) => header.getByRole('link', { name, exact: true })
  await page.goto('/')
  await expect(to('Activity')).toHaveAttribute('href', '/activity')
  await expect(page.locator('#record').getByRole('link', { name: 'Every swap since' })).toHaveAttribute('href', '/activity')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(to('Activity')).toBeVisible()

  const between = async (path: string) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(path)
    await expect(to('Activity'), path).toHaveAttribute('href', '/activity')
    await expect(to('Maker'), path).toHaveAttribute('href', '/maker')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(to('Activity'), path).toBeVisible()
    await expect(to('Maker'), path).toBeVisible()
  }
  await between('/swap')
  // The other two pages ask the chain other things.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await attach(page, chainAfter())
  await between('/activity')
  await between('/maker')
})

test('test_P304_links: into /xray and /lab from Home and Activity', async ({ page }) => {
  const header = page.locator('header')
  const wide = { width: 1440, height: 900 }
  const phone = { width: 390, height: 844 }

  // Home: two links under “Follow the 1,000”, none in the header (D-131).
  await new Chain().attach(page)
  await serveFrozen(page)
  await page.goto('/')
  await expect(header.getByRole('link', { name: /lab|x-ray|inside it/i })).toHaveCount(0)
  const real = page.locator('#inside').getByRole('link', { name: 'See the real one, call by call' })
  const numbers = page.locator('#inside').getByRole('link', { name: 'Change the numbers' })
  for (const size of [wide, phone]) {
    await page.setViewportSize(size)
    await expect(real).toHaveAttribute('href', `/xray?tx=${exactIn.tx}`)
    await expect(numbers).toHaveAttribute('href', '/lab')
    await expect(real).toBeVisible()
    await expect(numbers).toBeVisible()
  }
  await page.setViewportSize(wide)
  await real.click()
  await expect(page.locator('h1')).toHaveText('Inside the swap of 21 December')
  await page.goBack()
  await numbers.click()
  await expect(page.locator('#lgot')).toHaveText('991.5498mMUMB')

  // Activity: every swap's slip leads inside it.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await attach(page, chainAfter())
  await page.goto('/activity')
  const listed = [...record.rows].reverse()
  await expect(swaps(page)).toHaveCount(listed.length)
  const inside = page.getByRole('link', { name: 'See inside it' })
  for (const [i, row] of listed.entries()) {
    await swaps(page).nth(i).locator('.row').click()
    await expect(inside).toHaveAttribute('href', `/xray?tx=${row.tx}`)
  }
  await page.setViewportSize(phone)
  await swaps(page).nth(0).locator('.row').click()
  await swaps(page).nth(1).locator('.row').click()
  await expect(page.locator('.inrow').getByRole('link', { name: 'See inside it' })).toHaveAttribute('href', `/xray?tx=${listed[1]!.tx}`)
  await inside.click()
  await expect(page.locator('#bed')).toBeVisible()
})

test('test_P304_links: “Lab” in the headers that have it, the current page on /lab alone', async ({ page }) => {
  const header = page.locator('header')
  const lab = header.getByRole('link', { name: 'Lab', exact: true })
  const wide = { width: 1440, height: 900 }
  const phone = { width: 390, height: 844 }
  await attach(page, chainAfter())

  // In the other headers; on /swap from 1024 px up (D-128).
  for (const path of ['/activity', '/maker', '/xray', '/lab']) {
    await page.goto(path)
    for (const size of [wide, phone]) {
      await page.setViewportSize(size)
      await expect(lab, path).toBeVisible()
      await expect(lab, path).toHaveAttribute('href', '/lab')
    }
    await expect(header.locator('a[aria-current="page"]'), path)
      .toHaveText({ '/activity': ['Activity'], '/maker': ['Maker'], '/xray': [], '/lab': ['Lab'] }[path]!)
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await new Chain().attach(page)
  await page.goto('/swap')
  for (const [width, shown] of [[1440, true], [1024, true], [1023, false], [390, false]] as const) {
    await page.setViewportSize({ width, height: 844 })
    await expect(lab, `/swap at ${width}`).toBeVisible({ visible: shown })
  }
})

test('test_P304_links: each header keeps to one row of whole words, with no sideways scroll', async ({ page }) => {
  for (const path of ['/', '/swap', '/activity', '/maker', '/xray', '/lab']) {
    // Home and /swap ask for quotes; the pages with the record walk the chain past it.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    if (path === '/' || path === '/swap') await new Chain().attach(page)
    else await attach(page, chainAfter())
    await page.goto(path)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      const measure = () => page.evaluate(() => {
        const links = [...document.querySelectorAll('header nav a')].filter((a) => a.getClientRects().length > 0)
        const lines = (a: Element) => {
          const words = document.createRange()
          words.selectNodeContents(a)
          return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size
        }
        const boxes = [...document.querySelectorAll('header a, header button')].filter((e) => e.getClientRects().length > 0)
          .map((e) => e.getBoundingClientRect())
        return {
          rows: new Set(links.map((a) => Math.round(a.getBoundingClientRect().top))).size,
          wrapped: links.filter((a) => lines(a) !== 1).map((a) => a.textContent),
          past: boxes.filter((b) => b.right > document.documentElement.clientWidth + 0.5 || b.left < -0.5).length,
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })
      // Polled: Home's plates over the water take a moment to follow a narrower window.
      await expect.poll(measure, { message: `${path} at ${width}` }).toEqual({ rows: 1, wrapped: [], past: 0, sideways: 0 })
    }
  }
})

test('test_P303_swapHeader: with the wallet button, one row and no wrapped label on a phone', async ({ page }) => {
  const chain = new Chain()
  const wallet = new MockWallet(chain)
  wallet.chainId = '0x82'
  await chain.attach(page)
  await wallet.attach(page)
  await page.goto('/swap')
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const measure = () => page.evaluate(() => {
    const boxes = (selector: string) => [...document.querySelectorAll(selector)].filter((e) => e.getClientRects().length > 0)
      .map((e) => e.getBoundingClientRect())
    const middle = (b: DOMRect) => b.top + b.height / 2
    const label = document.createRange()
    label.selectNodeContents(document.querySelector('#wallet')!)
    const mark = boxes('header .mark')[0]!
    const button = boxes('#wallet')[0]!
    const links = boxes('header nav a')
    return {
      lines: new Set([...label.getClientRects()].map((r) => Math.round(r.top))).size,
      links: links.length,
      linkRows: new Set(links.map((b) => Math.round(middle(b)))).size,
      // Below the mark and the button, on a row of their own.
      under: links[0]!.top >= Math.max(mark.bottom, button.bottom) - 1,
      beside: Math.abs(middle(links[0]!) - middle(button)) < 8,
      out: Math.max(...[mark, button, ...links].map((b) => b.right)) - innerWidth,
    }
  })
  for (const connected of [false, true]) {
    if (connected) {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.locator('#wallet').click()
      await expect(page.locator('#wallet')).toHaveText(/^0x/)
    }
    for (const width of [320, 343, 344, 360, 374, 375, 390, 414, 430, 431, 479, 480, 560, 620, 621, 700, 820, 1024]) {
      await page.setViewportSize({ width, height: 844 })
      await page.waitForTimeout(100)
      const found = await measure()
      const what = `${width} px, ${connected ? 'connected' : 'not connected'}`
      expect(found.lines, `${what}: the wallet label wraps`).toBe(1)
      expect(found.out, `${what}: past the edge`).toBeLessThanOrEqual(0)
      expect(found.linkRows, what).toBe(1)
      expect(found.links, what).toBe(width <= 620 ? 3 : width < 1024 ? 5 : 6)
      if (width < 344) expect(found.under, `${what}: the links are not on their own row`).toBe(true)
      else expect(found.beside, `${what}: the header is two rows`).toBe(true)
    }
  }
})
