// Every sentence on /lab. Pure. The amounts are the port's own, cut and never rounded up, except on the water, where
// the figures add up to what was paid. The contracts' word is the check's, and only the check's (D-140).
import { TOKENS } from '../chain/constants.ts'
import { cut, trimmed } from '../chain/format.ts'
import type { Checked } from './run.ts'
import { amountText, tokenIn, tokenOut, type Lab } from './model.ts'
import type { Split } from './split.ts'

const symbol = (token: 0 | 1) => TOKENS[token].symbol
const unit = (token: 0 | 1) => 10n ** BigInt(TOKENS[token].decimals)
const figure = (value: bigint, token: 0 | 1, places: number) => cut(value, TOKENS[token].decimals, places)
const group = (n: number) => n.toLocaleString('en-US')

export const LEDE = 'The best split fills every basin to one level.'
export const whenLine = (timestamp: number | null) => timestamp === null
  ? 'This is the pool on the day it opened.'
  : `This is the pool on ${new Date(timestamp * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}.`
export const axisLine = (zeroForOne: boolean) =>
  `What the next ${symbol(tokenIn({ zeroForOne }))} buys, in ${symbol(tokenOut({ zeroForOne }))}`

export const makerName = (i: number, makers: number) => (makers > 1 ? `Maker ${i + 1}` : 'The maker')
/** It holds the button's own words, so that saying them finds it. */
export const takeOutName = (i: number, makers: number) => (makers > 1 ? `Take out maker ${i + 1}` : 'Take out the maker')
/** Under a basin: what it can give. `short` leaves the token's name to the axis, where four stand in a row. */
export const holdsWords = (tokens: number, zeroForOne: boolean, short: boolean) =>
  `${group(tokens)}${short ? '' : ` ${symbol(tokenOut({ zeroForOne }))}`}`
export const sceneLabel = (makers: number) =>
  `${makers === 0 ? 'No maker' : `${makers} maker${makers > 1 ? 's' : ''}`} and the pool.`

export const poolLabel = (phone: boolean, dry: boolean) =>
  dry ? (phone ? 'runs dry' : 'alone, it runs dry') : phone ? 'pool ends' : 'the pool ends'
export const limitLabel = (bandBps: number, higher: boolean) => `${bandBps / 100}% limit${higher ? ', higher up' : ''}`
/** By the width of the pool's basin in pixels. */
export const aloneLabel = (width: number) => (width < 58 ? '' : width < 150 ? 'alone' : 'the pool alone')

/** Why a maker takes nothing, by ConfluenceSplitter's status. The lab's swap is from rest, so no maker pauses, and
 *  none is ever short of tokens. */
export const nothingWords = (status: number): string =>
  ({ 2: 'price outside its limit', 5: 'part too small', 8: 'no better than the pool alone' } as Record<number, string>)[status] ?? ''
const NONE_SAID: Record<number, string> = {
  2: 'The price is outside the limit.',
  5: 'Too small a part for a maker.',
  8: 'A maker’s part would do no better than the pool alone.',
}

/** The line under what is got: `bold` in the colour of its `tone`. */
export interface Line { before: string; bold: string; after: string; tone: 'more' | 'no' | 'q' | '' }

export function gainLine(split: Split, lab: Lab): Line {
  const [from, to] = [tokenIn(lab), tokenOut(lab)]
  const line = (bold: string, after: string, tone: Line['tone'], before = ''): Line => ({ before, bold, after, tone })
  if (split.paid < lab.amount) {
    const rest = lab.makers.length
      ? ' The best split would ask the pool for more than it holds, so the hook leaves it all to the pool.'
      : ' The pool holds no more.'
    return line(`Only ${figure(split.paid, from, 0)} of ${amountText(lab)} goes through.`, rest, 'no')
  }
  if (split.legs.every((l) => l.amountIn === 0n)) {
    if (split.legs.length === 0) return line('No maker.', ' The pool fills all of it.', 'q')
    const [first] = split.legs
    const one = split.legs.every((l) => l.status === first!.status) ? NONE_SAID[first!.status] : undefined
    return line(one ?? 'No maker takes a part.', ' The pool fills all of it.', 'q')
  }
  if (split.poolOnlyIn < lab.amount)
    return line(`${figure(split.poolOnlyIn, from, 0)} ${symbol(from)}`, '.', 'more', 'The pool alone would run dry at ')
  const more = split.got - split.poolOnlyOut
  if (more < unit(to) / 10_000n) return line('', '', '', 'The same as the pool alone would give.')
  const bps = (more * 10_000n) / split.poolOnlyOut
  return line(`${figure(more, to, more < unit(to) ? 4 : 2)} more`,
    ` than the pool alone would give: a ${cut(bps, 2, 2)}% better price.`, 'more')
}

export interface Row { k: string; v: string; c: 'j' | 's' | 'q' | '' }

/** Whether each maker has a row. It has when one of them fills, and when the line above does not say why none does. */
function makerRows(split: Split, lab: Lab): boolean {
  if (split.legs.some((l) => l.amountIn > 0n)) return true
  if (split.paid < lab.amount) return split.legs.some((l) => l.status === 2 || l.status === 5)
  return new Set(split.legs.map((l) => l.status)).size > 1
}

/** Each part of what is got, and the price: the parts as /activity and /xray cut them. */
export function slipRows(split: Split, lab: Lab): Row[] {
  const [from, to] = [tokenIn(lab), tokenOut(lab)]
  const of = (value: bigint) => `${figure(value, to, 4)} ${symbol(to)}`
  const rows: Row[] = !makerRows(split, lab) ? [] : split.legs.map((leg, i) => {
    const k = split.legs.length > 1 ? `from maker ${i + 1}` : 'from the maker'
    if (leg.amountIn > 0n) return { k, v: of(leg.amountOut), c: 'j' }
    const why = nothingWords(leg.status)
    return { k, v: why ? `nothing: ${why}` : 'nothing', c: 'q' }
  })
  rows.push({ k: 'from the pool', v: of(split.poolOut), c: 's' })
  const price = split.paid === 0n ? 0n : (split.got * unit(from) * 10_000n) / (split.paid * unit(to))
  rows.push({ k: 'Price with fees', v: `${cut(price, 4, 4)} ${symbol(to)} per ${symbol(from)}`, c: '' })
  return rows
}

/** The figures on the water, at two places: they add up to what was paid, taken up to the cent. The makers' are cut
 *  and the pool's is the rest, as on /activity. */
export function waterFigures(split: Split, lab: Lab): { pool: string | null; makers: (string | null)[] } {
  const from = tokenIn(lab)
  const cent = unit(from) / 100n
  const cents = split.legs.map((l) => l.amountIn / cent)
  let pool = (split.paid + cent - 1n) / cent - cents.reduce((a, b) => a + b, 0n)
  // With nothing for the pool, what the cutting left over goes on the first maker's water.
  if (split.poolIn === 0n) {
    const first = split.legs.findIndex((l) => l.amountIn > 0n)
    if (first >= 0) cents[first]! += pool
    pool = 0n
  }
  const say = (n: bigint) => figure(n * cent, from, 2)
  return {
    pool: split.poolIn > 0n ? say(pool) : null,
    makers: split.legs.map((l, i) => (l.amountIn > 0n ? say(cents[i]!) : null)),
  }
}

export interface Answer { head: string; under: string; tone: 'ok' | 'bad' | '' }

/** The check's five answers. Null: still running. A wrong figure is the contracts', and they are right (D-140). */
export function checkWords(checked: Checked | null, split: Split, lab: Lab): Answer {
  if (!checked) return { head: 'Running it on the real contracts…', under: 'Nothing is sent.', tone: '' }
  if (checked.kind === 'silent')
    return { head: 'Worked out in your browser.', under: 'Unichain didn’t answer, so the contracts haven’t checked it.', tone: '' }
  const ran = `Run on Unichain at block ${cut(checked.block, 0, 0)}. Nothing was sent.`
  if (checked.kind === 'equal') return { head: 'The real contracts give the same, to the last digit.', under: ran, tone: 'ok' }
  const { contracts } = checked
  if (!contracts) return { head: 'The contracts didn’t let this swap through.', under: ran, tone: 'bad' }
  const [from, to] = [tokenIn(lab), tokenOut(lab)]
  let head = 'The contracts split it differently.'
  if (contracts.got !== split.got) {
    // Where four places would read the same as the page's own figure, all of them.
    const same = figure(contracts.got, to, 4) === figure(split.got, to, 4)
    head = `The contracts give ${figure(contracts.got, to, same ? TOKENS[to].decimals : 4)} ${symbol(to)}.`
  } else if (contracts.paid !== split.paid) {
    head = `The contracts take ${trimmed(contracts.paid, TOKENS[from].decimals, TOKENS[from].decimals)} ${symbol(from)}.`
  }
  return { head, under: 'That is not what this page worked out. Trust the contracts.', tone: 'bad' }
}
