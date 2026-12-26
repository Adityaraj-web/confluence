// Films the site (P3-05). Each shot is photographed frame by frame with the page's clock held, so the picture does not
// depend on how fast this machine is. Read-only: the pages ask Unichain what they always ask, and nothing is sent.
// An answer from the chain is handed to the page unchanged, 0.8 s of page time after it was asked for, or not at all.
//
//   pnpm --dir web film                        every shot, joined into web/film/confluence.mp4
//   pnpm --dir web film --shot 3               that shot alone, then joined again
//   pnpm --dir web film --from http://localhost:4173    another build of the site
//   pnpm --dir web film --stills               the first, middle and last frame of each shot, in web/screenshots/film/
//
// Needs ffmpeg.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { APIResponse, Browser, Locator, Page, Route } from '@playwright/test'
import { launch } from '../e2e/browser.ts'
import { clockSteps, END_CARD, FPS, frames, HELD_FRAMES, PICTURE, SHOTS, STRIP, stillsOf, type Shot } from './shots.ts'

const web = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))
const { values: options } = parseArgs({
  options: {
    shot: { type: 'string' },
    from: { type: 'string', default: 'https://confluence-app.vercel.app' },
    stills: { type: 'boolean', default: false },
  },
})
const site = new URL(options.from).origin
const only = options.shot === undefined ? SHOTS : SHOTS.filter((s) => String(s.n) === options.shot)
if (only.length === 0) throw new Error(`no shot ${options.shot}: they are 1 to ${SHOTS.length}`)

// ---- what is added to the page: a pointer, and nothing that moves by its own clock -------------------------------

/** Runs before the clock is installed: it keeps the browser's own frames, and draws a pointer under the mouse. */
const PAGE_SETUP = `
  window.__frame = window.requestAnimationFrame.bind(window)
  addEventListener('DOMContentLoaded', () => {
    const pointer = document.createElement('div')
    pointer.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;display:none'
    pointer.innerHTML = '<span style="position:absolute;left:-15px;top:-15px;width:30px;height:30px;border-radius:50%;'
      + 'border:3px solid #F8F6EA;box-shadow:0 0 0 2px #0B2B2C;display:none"></span>'
      + '<svg width="24" height="30" viewBox="0 0 24 30" style="position:absolute;left:-2px;top:-2px;overflow:visible">'
      + '<path d="M2 2V24L7.6 18.8L11.8 28L16.2 26.1L12.1 17.2H19.8Z" fill="#0B2B2C" stroke="#F8F6EA" stroke-width="2"'
      + ' stroke-linejoin="round"/></svg>'
    document.body.append(pointer)
    const ring = pointer.firstChild
    addEventListener('mousemove', (e) => {
      pointer.style.display = 'block'
      pointer.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'
    }, true)
    addEventListener('mousedown', () => { ring.style.display = 'block' }, true)
    addEventListener('mouseup', () => { ring.style.display = 'none' }, true)
  })
`
/**
 * Transitions and smooth scrolling are not on the page's clock; the debug panels are only there to lock the ratio. The
 * site's footer is left out of the picture and keeps its place, so that no page scrolls differently (D-187).
 */
const FILM_CSS = `
  *, *::before, *::after { transition-property: none !important }
  html { scroll-behavior: auto !important }
  .debug, .limit { display: none !important }
  footer { opacity: 0 !important }
`

/** Two of the browser's own frames: scrolls, observers and renders that are due have happened. */
const settle = (page: Page) => page.evaluate('new Promise((done) => __frame(() => __frame(() => done())))')

// ---- the chain -------------------------------------------------------------------------------------------------

/** One press that asked the chain: when the page asked, when it showed the answer, and what the chain really took. */
interface Wait { pressed: number; asked: number | null; shown: number | null; answers: number; ms: number }

/** Holds what the page asks another origin: fetched at once, handed over unchanged at its frame, or not at all. */
async function chain(page: Page) {
  interface Held { due: number; route: Route; answer: Promise<{ response: APIResponse; ms: number } | null> }
  let holding = false
  let frame = 0
  /** Nothing asked before this frame is handed over earlier than it. */
  let gate = 0
  let armed = false
  let held: Held[] = []
  const waits: Wait[] = []
  let done: () => Promise<boolean> = async () => true

  await page.route((url) => url.origin !== site, async (route) => {
    if (!holding) return route.continue()
    if (armed) {
      armed = false
      gate = frame + HELD_FRAMES
      waits.at(-1)!.asked = frame
    }
    const from = Date.now()
    held.push({
      due: Math.max(frame, gate), route,
      answer: route.fetch().then((response) => ({ response, ms: Date.now() - from }), () => null),
    })
  })

  return {
    waits,
    start: () => void (holding = true),
    at: (now: number) => void (frame = now),
    /** A press that asks the chain: what it asks first opens a wait of 0.8 s. `shows`: the answer is on the page. */
    press(shows: () => Promise<boolean>) {
      armed = true
      gate = 0
      done = shows
      waits.push({ pressed: frame, asked: null, shown: null, answers: 0, ms: 0 })
    },
    /** Hands over all that is due. What the page then asks for is fetched and handed over too, one after another. */
    async deliver() {
      const wait = waits.at(-1)
      for (;;) {
        const due = held.filter((h) => h.due <= frame)
        if (due.length === 0) break
        held = held.filter((h) => h.due > frame)
        let slowest = 0
        for (const { route, answer } of due) {
          const got = await answer
          if (got) await route.fulfill({ response: got.response })
          else await route.abort()
          slowest = Math.max(slowest, got?.ms ?? 0)
        }
        if (wait && wait.shown === null) {
          wait.answers += due.length
          wait.ms += slowest
        }
        await settle(page)
        // A page that asks again once it has its answer is served in the same frame.
        await new Promise((done) => setTimeout(done, 100))
      }
      if (wait && wait.shown === null && !armed && (await done())) wait.shown = frame
    },
  }
}
type Chain = Awaited<ReturnType<typeof chain>>

// ---- what each shot does ----------------------------------------------------------------------------------------

interface Point { x: number; y: number }
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const box = async (on: Locator) => {
  const found = await on.boundingBox()
  if (!found) throw new Error(`not on the page: ${on}`)
  return found
}
const centre = async (on: Locator): Promise<Point> => {
  const b = await box(on)
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
/** The pointer's way from one point to another, between two frames. */
async function glide(page: Page, i: number, [a, b]: [number, number], from: Point, to: Point) {
  if (i < a || i > b) return
  const t = ease((i - a) / (b - a))
  await page.mouse.move(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)
}
const near = (p: Point): Point => ({ x: p.x + 150, y: p.y + 80 })
/** A press and release, three frames apart. */
async function click(page: Page, i: number, at: number) {
  if (i === at) await page.mouse.down()
  if (i === at + 3) await page.mouse.up()
}
const scrollTo = (page: Page, y: number) => page.evaluate((top) => window.scrollTo(0, top), y)
/** Sets the page so that an element's top is `above` px under the window's top. */
const frameAt = async (page: Page, selector: string, above: number) => scrollTo(page, (await inDocument(page, selector)).top - above)
/** An element's top and height in the document. */
const inDocument = (page: Page, selector: string) => page.locator(selector).evaluate((e) => {
  const b = e.getBoundingClientRect()
  return { top: b.top + scrollY, height: b.height }
})
const says = async (on: Locator, words: string) => (await on.innerText()).includes(words)
async function must(true_: Promise<boolean>, what: string) {
  if (!(await true_)) throw new Error(`the shot did not do what it is about: ${what}`)
}
const value = (on: Locator) => on.evaluate((e) => {
  const input = e as HTMLInputElement
  return { min: Number(input.min), max: Number(input.max), now: Number(input.value) }
})

interface Script {
  /** Where the page stands when the shot starts, set before its clock is held. */
  before?(page: Page): Promise<void>
  /** Returns what happens at each frame. */
  play(page: Page, chain: Chain): Promise<(i: number) => Promise<void>>
}

const SCRIPTS: Record<number, Script> = {
  // The hero: the amount is dragged from 1,000 to 2,000 and back.
  1: {
    async play(page) {
      const range = page.locator('#rng')
      const { min, max, now } = await value(range)
      const b = await box(range)
      const thumb = (v: number): Point => ({ x: b.x + 8 + ((v - min) / (max - min)) * (b.width - 16), y: b.y + b.height / 2 })
      return async (i) => {
        await glide(page, i, [30, 58], near(thumb(now)), thumb(now))
        if (i === 60) await page.mouse.down()
        await glide(page, i, [62, 152], thumb(now), thumb(2000))
        if (i === 180) await must(page.locator('#amt').inputValue().then((v) => v === '2,000'), 'the amount is not 2,000')
        await glide(page, i, [200, 278], thumb(2000), thumb(now))
        if (i === 280) await page.mouse.up()
      }
    },
  },
  // "Follow the 1,000", scrolled at an even speed.
  2: {
    async before(page) {
      await scrollTo(page, (await inDocument(page, '#scene')).top - 300)
    },
    async play(page) {
      const scene = await inDocument(page, '#scene')
      const from = scene.top - 300
      // The last caption ends up a little below the middle of the window.
      const to = scene.top + 0.98 * scene.height - 380
      return async (i) => {
        if (i >= 30 && i <= 405) await scrollTo(page, from + ((to - from) * (i - 30)) / 375)
      }
    },
  },
  // The staff: the marker is dragged past the maker's limit.
  3: {
    async before(page) {
      const staff = await inDocument(page, '#staff')
      await scrollTo(page, staff.top + staff.height / 2 - PICTURE.height / 2)
    },
    async play(page) {
      const range = page.locator('#try')
      const { min, max, now } = await value(range)
      const b = await box(range)
      const x = (await box(page.locator('#staff'))).x + 40
      // The thumb is 30 px of the track.
      const marker = (v: number): Point => ({ x, y: b.y + 15 + ((max - v) / (max - min)) * (b.height - 30) })
      const past = 2.8
      return async (i) => {
        await glide(page, i, [30, 58], near(marker(now)), marker(now))
        if (i === 60) await page.mouse.down()
        await glide(page, i, [64, 140], marker(now), marker(past))
        if (i === 190) {
          await page.mouse.up()
          await must(says(page.locator('#verdict'), 'refused'), 'no price is refused')
        }
      }
    },
  },
  // /swap with no wallet: the rehearsal, then its breakdown.
  4: {
    async before(page) {
      // At 640 px: the heading, the button and both lines under it.
      await frameAt(page, 'main h1', 4)
    },
    async play(page, asked) {
      const button = await centre(page.getByRole('button', { name: 'Rehearse this swap' }))
      const head = page.locator('#slip h2')
      return async (i) => {
        await glide(page, i, [45, 73], near(button), button)
        if (i === 75) asked.press(() => says(head, 'Rehearsed'))
        await click(page, i, 75)
        await glide(page, i, [110, 140], button, { x: button.x + 250, y: button.y + 40 })
        if (i === frames(SHOTS[3]!) - 1) await must(says(head, 'Rehearsed'), 'nothing was rehearsed')
      }
    },
  },
  // /activity: the list, and one swap chosen.
  5: {
    async play(page) {
      const row = page.locator('li[data-kind="swap"] > button').nth(2)
      const at = await centre(row)
      return async (i) => {
        await glide(page, i, [45, 73], near(at), at)
        await click(page, i, 75)
        if (i === 110) await must(row.getAttribute('aria-pressed').then((v) => v === 'true'), 'the swap is not chosen')
      }
    },
  },
  // /xray: "Follow it" to the end.
  6: {
    async before(page) {
      // At 640 px: the heading and, under the section, the longest step's sentence.
      await frameAt(page, '#xray h1', 4)
    },
    async play(page) {
      const go = page.locator('#go')
      const at = await centre(go)
      return async (i) => {
        await glide(page, i, [30, 58], near(at), at)
        await click(page, i, 60)
        if (i === 70) await must(says(go, 'Stop'), 'the line does not run')
        await glide(page, i, [90, 120], at, { x: PICTURE.width - 60, y: PICTURE.height - 40 })
        if (i === frames(SHOTS[5]!) - 1) await must(says(go, 'Follow it'), 'the line has not reached the end')
      }
    },
  },
  // /lab: a maker added, the pool made deeper, and the contracts' answer to each.
  7: {
    async before(page) {
      // At 640 px: the amount, the basins, their sliders and the contracts' line, also once there are two makers. The
      // page moves the focus to a new maker's slider, and so has nothing to scroll to.
      await frameAt(page, '#lab .two', 37)
    },
    async play(page, asked) {
      const add = await centre(page.locator('#addm'))
      const check = page.locator('#lcheck')
      const same = () => says(check, 'give the same')
      let thumb: (at: number) => Point
      let depth = 0
      return async (i) => {
        await glide(page, i, [30, 52], near(add), add)
        if (i === 55) asked.press(same)
        await click(page, i, 55)
        if (i === 150) {
          // The basins have moved over for the new maker: the pool's slider is measured where it now is.
          const range = page.locator('#depth')
          const b = await box(range)
          depth = (await value(range)).now
          thumb = (at) => ({ x: b.x + 8 + (at / 1000) * (b.width - 16), y: b.y + b.height / 2 })
        }
        if (i >= 150 && i <= 178) await glide(page, i, [150, 178], near(thumb(depth)), thumb(depth))
        if (i === 180) await page.mouse.down()
        if (i >= 182 && i <= 226) await glide(page, i, [182, 226], thumb(depth), thumb(Math.min(1000, depth + 220)))
        if (i === 228) {
          asked.press(same)
          await page.mouse.up()
        }
        if (i === frames(SHOTS[6]!) - 1) await must(same(), 'the contracts have not answered')
      }
    },
  },
}

/** What a page shows when it is ready to be filmed. */
async function ready(page: Page, shot: Shot) {
  if (shot.n <= 3) await page.locator('.quote .src', { hasText: 'Read from the contract' }).waitFor()
  if (shot.n === 4) await page.getByText('Read from the contract on Unichain at block').waitFor()
  if (shot.n === 5) await page.locator('#activity .live', { hasText: /Up to date|Complete to/ }).waitFor()
  if (shot.n === 6) await page.locator('#go').waitFor()
  if (shot.n === 7) await page.locator('#lcheck', { hasText: 'give the same' }).waitFor()
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

// ---- filming -----------------------------------------------------------------------------------------------------

/** Plays one shot and photographs the frames `keep` names a file for. */
async function play(browser: Browser, shot: Shot, keep: (i: number) => string | null): Promise<Wait[]> {
  const context = await browser.newContext({ viewport: PICTURE, deviceScaleFactor: PICTURE.scale })
  try {
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(PAGE_SETUP)
    await page.clock.install()
    const asked = await chain(page)
    await page.goto(site + shot.path)
    await ready(page, shot)
    await page.addStyleTag({ content: FILM_CSS })
    const script = SCRIPTS[shot.n]!
    await script.before?.(page)
    await page.waitForTimeout(1000)
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
    asked.start()
    // Time for the river to come to where the page stands, then the first photograph, which is thrown away.
    for (let i = 0; i < 45; i++) {
      for (const ms of clockSteps(i)) await page.clock.runFor(ms)
      await settle(page)
    }
    await page.screenshot({ type: 'jpeg' })
    const act = await script.play(page, asked)
    for (let i = 0; i < frames(shot); i++) {
      asked.at(i)
      await act(i)
      await settle(page)
      for (const ms of clockSteps(i)) await page.clock.runFor(ms)
      await asked.deliver()
      await settle(page)
      const unfit = /didn’t answer|didn’t load|Reading/.exec(await page.locator('body').innerText())
      if (unfit) throw new Error(`at frame ${i} the page says “${unfit[0]}”`)
      if (errors.length) throw new Error(`at frame ${i} the page failed: ${errors[0]}`)
      const file = keep(i)
      if (file) await page.screenshot({ path: file, type: 'jpeg', quality: 95 })
    }
    const unshown = asked.waits.find((w) => w.shown === null)
    if (unshown) throw new Error(`the answer to the press at frame ${unshown.pressed} was never shown`)
    return asked.waits
  } finally {
    await context.close()
  }
}

/** A shot whose page does not answer, or does not do what it is about, is thrown away: three tries in all. */
async function filmed<T>(shot: Shot, work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work()
    } catch (error) {
      console.log(`shot ${shot.n}: thrown away, attempt ${attempt} of 3: ${(error as Error).message.split('\n')[0]}`)
      if (attempt === 3) throw new Error(`shot ${shot.n} could not be filmed`, { cause: error })
    }
  }
}

// ---- what the script draws itself: the caption's strip and the end card -------------------------------------------

const data = (path: string, type: string) => `data:${type};base64,${readFileSync(web(path)).toString('base64')}`
const face = (family: string, style: string, path: string) =>
  `@font-face{font-family:'${family}';${style};font-weight:100 900;src:url(${data(path, 'font/woff2')})}`
const FACES = face('Caslon', 'font-style:italic', 'node_modules/@fontsource-variable/libre-caslon-condensed/files/libre-caslon-condensed-latin-wght-italic.woff2')
  + face('Overpass', 'font-style:normal', 'node_modules/@fontsource-variable/overpass/files/overpass-latin-wght-normal.woff2')

/** A drawing of the script's own, `height` CSS px high at the film's scale. */
async function card(browser: Browser, height: number, css: string, body: string, file: string) {
  const page = await browser.newPage({ viewport: { width: PICTURE.width, height }, deviceScaleFactor: PICTURE.scale })
  await page.setContent(`<style>${FACES}html,body{margin:0;height:100%}body{display:flex;flex-direction:column;`
    + `align-items:center;justify-content:center;${css}}</style>${body}`)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.screenshot({ path: file })
  await page.close()
}
const strip = (browser: Browser, shot: Shot, file: string) => card(browser, STRIP / PICTURE.scale,
  "background:#0B2B2C;color:#F8F6EA;font:italic 480 40px/1 'Caslon'", `<div style="padding-top:4px">${shot.caption}</div>`, file)
const endCard = (browser: Browser, file: string) => card(browser, PICTURE.height,
  "background:#E9F0EC;color:#0B2B2C;font:650 40px/1.2 'Overpass';gap:44px",
  `<img alt="" width="220" height="220" src="${data('public/favicon.svg', 'image/svg+xml')}"><div>${END_CARD}</div>`, file)

// ---- ffmpeg -------------------------------------------------------------------------------------------------------

const ffmpeg = (...args: string[]) => void execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' })
/** The picture over the strip, in RGB; the photographs are JPEG, so full range and BT.601. */
const STACK = '[0:v]scale=in_color_matrix=bt601:in_range=pc,format=gbrp[p];[1:v]format=gbrp[s];[p][s]vstack'

function encode(picture: string[], stripFile: string, out: string) {
  ffmpeg(...picture, '-i', stripFile, '-filter_complex', `${STACK},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`,
    '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-r', String(FPS), '-colorspace', 'bt709',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-an', '-movflags', '+faststart', out)
}
const still = (picture: string, stripFile: string, out: string) =>
  ffmpeg('-i', picture, '-i', stripFile, '-filter_complex', `${STACK}[v]`, '-map', '[v]', '-frames:v', '1', out)

const empty = (dir: string) => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}
const numbered = (dir: string, i: number) => `${dir}/${String(i).padStart(5, '0')}.jpg`
const report = (shot: Shot, waits: Wait[]) => {
  for (const w of waits) {
    console.log(`shot ${shot.n}: pressed at frame ${w.pressed}, asked at ${w.asked}, shown at ${w.shown}: the wait is shown at `
      + `${((w.shown! - w.asked!) / FPS).toFixed(2)} s; the chain really took ${w.ms} ms, over ${w.answers} answers`)
  }
}

// ---- the two runs -------------------------------------------------------------------------------------------------

/** The stills' names, in the order of the contact sheet. */
const stillFile = (shot: Shot, k: number) => web(`screenshots/film/shot${shot.n}-${k + 1}.png`)

async function stills(browser: Browser) {
  mkdirSync(web('screenshots/film'), { recursive: true })
  for (const shot of only) {
    const dir = web(`film/stills/${shot.n}`)
    empty(dir)
    await strip(browser, shot, `${dir}/strip.png`)
    const wanted = stillsOf(shot)
    if (shot.path === null) {
      await endCard(browser, `${dir}/card.png`)
      for (const k of wanted.keys()) still(`${dir}/card.png`, `${dir}/strip.png`, stillFile(shot, k))
    } else {
      // The frames where something is pressed are kept too, to be looked at.
      const presses: Record<number, number[]> = { 1: [60, 180], 3: [60, 140], 4: [75, 99], 5: [75], 6: [60], 7: [55, 100, 180, 260] }
      const waits = await filmed(shot, () => play(browser, shot, (i) =>
        wanted.includes(i) || presses[shot.n]?.includes(i) ? numbered(dir, i) : null))
      for (const [k, i] of wanted.entries()) still(numbered(dir, i), `${dir}/strip.png`, stillFile(shot, k))
      for (const i of presses[shot.n] ?? []) still(numbered(dir, i), `${dir}/strip.png`, web(`screenshots/film/press-${shot.n}-${i}.png`))
      report(shot, waits)
    }
    console.log(`shot ${shot.n}: stills taken`)
  }
  const all = SHOTS.flatMap((shot) => [0, 1, 2].map((k) => stillFile(shot, k)))
  const missing = all.filter((file) => !existsSync(file))
  if (missing.length) return console.log(`no contact sheet: ${missing.length} stills are missing`)
  const dir = web('film/stills/sheet')
  empty(dir)
  all.forEach((file, i) => copyFileSync(file, `${dir}/${String(i).padStart(2, '0')}.png`))
  const sheet = web('screenshots/film/contact-sheet.png')
  ffmpeg('-start_number', '0', '-i', `${dir}/%02d.png`, '-vf', 'scale=640:360,tile=3x8:padding=8:margin=8:color=0x6b7d79',
    '-frames:v', '1', sheet)
  console.log(`contact sheet: ${sheet}`)
}

async function film(browser: Browser) {
  mkdirSync(web('film/shots'), { recursive: true })
  for (const shot of only) {
    const out = web(`film/shots/${shot.n}.mp4`)
    const dir = web(`film/frames/${shot.n}`)
    empty(dir)
    rmSync(out, { force: true })
    const started = Date.now()
    await strip(browser, shot, `${dir}/strip.png`)
    if (shot.path === null) {
      await endCard(browser, `${dir}/card.png`)
      encode(['-loop', '1', '-framerate', String(FPS), '-t', String(shot.seconds), '-i', `${dir}/card.png`], `${dir}/strip.png`, out)
    } else {
      const waits = await filmed(shot, () => play(browser, shot, (i) => numbered(dir, i)))
      encode(['-framerate', String(FPS), '-i', `${dir}/%05d.jpg`], `${dir}/strip.png`, out)
      report(shot, waits)
    }
    console.log(`shot ${shot.n}: ${frames(shot)} frames in ${Math.round((Date.now() - started) / 1000)} s, ${out}`)
  }
  const parts = SHOTS.map((s) => web(`film/shots/${s.n}.mp4`))
  const missing = SHOTS.filter((s) => !existsSync(web(`film/shots/${s.n}.mp4`))).map((s) => s.n)
  if (missing.length) return console.log(`nothing joined: shot ${missing.join(', ')} not filmed`)
  writeFileSync(web('film/shots.txt'), parts.map((p) => `file '${p}'\n`).join(''))
  const out = web('film/confluence.mp4')
  ffmpeg('-f', 'concat', '-safe', '0', '-i', web('film/shots.txt'), '-c', 'copy', '-movflags', '+faststart', out)
  console.log(`joined: ${out}`)
}

const browser = await launch()
try {
  console.log(`filming ${site}, read-only`)
  await (options.stills ? stills(browser) : film(browser))
} finally {
  await browser.close()
}
