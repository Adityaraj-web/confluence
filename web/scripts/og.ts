// public/og.png, 1200x630, from the built page's own hero on the recorded data (no endpoint is asked).
// Run after `pnpm build`: pnpm --dir web og
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { launch } from '../e2e/browser.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const server = await preview({ root, logLevel: 'warn', preview: { port: 4179, strictPort: true } })
const browser = await launch()
// 1440x756 CSS pixels at 5/6 is 1200x630: the desktop layout, whole.
const page = await browser.newPage({ viewport: { width: 1440, height: 756 }, deviceScaleFactor: 5 / 6, reducedMotion: 'reduce' })
await page.route((url) => url.hostname !== 'localhost', () => {}) // never answered: the recorded numbers stay
await page.goto('http://localhost:4179/')
await page.evaluate('document.fonts.ready')
await page.waitForTimeout(1500)
await page.screenshot({ path: `${root}public/og.png` })
await browser.close()
server.httpServer.close()
console.log('wrote public/og.png')
