// What a row says.
import { cut, cutUp } from '../chain/format.ts'
import { TOKENS } from '../chain/constants.ts'
import type { Alone } from './alone.ts'
import { filledLegs, type RegistryRow, type SwapRow } from './row.ts'
import type { State } from './store.ts'
import { gainOf } from './sums.ts'

const sides = (row: SwapRow) => (row.zeroForOne ? [TOKENS[0], TOKENS[1]] as const : [TOKENS[1], TOKENS[0]] as const)

/** Two decimals, or as many as it takes to show two figures of a tiny amount. */
export function short(value: bigint, decimals: number, up: boolean): string {
  let places = 2
  while (value > 0n && places < decimals && value < 10n ** BigInt(decimals - places + 1)) places++
  const full = (up ? cutUp : cut)(value, decimals, places)
  return full.replace(/\.?0+$/, '')
}

/** "1,000 mUSDC for 991.54 mMUMB": what was paid rounded up in the last digit shown, what was got cut. */
export function headline(row: SwapRow): string {
  const [pay, get] = sides(row)
  return `${short(row.paid, pay.decimals, true)} ${pay.symbol} for ${short(row.got, get.decimals, false)} ${get.symbol}`
}

const FILL_ALL = 'The pool filled all of it.'
/** status.ts's sentences, shortened to the past. By LegStatus code. */
const WHY: Record<number, string> = {
  1: 'The maker’s fill failed.',
  2: 'The price was outside the maker’s limit.',
  3: 'The price moved too fast for the maker.',
  4: 'The maker couldn’t cover a fill.',
  6: 'The gas limit was too low for the maker’s part.',
}

/** The one line under the headline; empty when there is nothing true to add. `hadMaker`: any maker had registered
 *  before this swap. */
export function underLine(row: SwapRow, alone: Alone, hadMaker: boolean): { text: string; gain: boolean } {
  const say = (text: string) => ({ text, gain: false })
  if (!row.before) return say(FILL_ALL)
  if (row.legs.length === 0) return say(hadMaker ? 'No maker then.' : 'No maker yet.')
  if (filledLegs(row.legs).length === 0) return say(WHY[row.legs[0]!.status] ?? FILL_ALL)
  if (alone.kind === 'dry') return say('The pool alone would have run dry.')
  const gain = gainOf(row, alone)
  if (!gain) return say('')
  const { decimals } = TOKENS[gain.token]
  const shown = cut(gain.amount, decimals, gain.amount < 10n ** BigInt(decimals) ? 4 : 2)
  if (/^[0.]+$/.test(shown)) return say('The same as the pool alone.')
  return { text: `${shown} ${row.exactIn ? 'more' : 'cheaper'} than the pool alone`, gain: true }
}

/** The two figures on a row's water. At two places they add up to what the headline says was paid; with none, what
 *  was paid is cut, as the reference does. */
export function waterFigures(row: SwapRow, places: number) {
  const { decimals } = sides(row)[0]
  const step = 10n ** BigInt(decimals - places)
  const maker = row.makerIn / step
  const pool = (places === 0 ? row.paid / step : (row.paid + step - 1n) / step) - maker
  return { maker: cut(maker * step, decimals, places), pool: cut(pool * step, decimals, places) }
}

const HEADS: Record<RegistryRow['what'], string> = {
  joins: 'A maker joins',
  back: 'The maker is back',
  leaves: 'A maker leaves',
  changes: 'The maker changes its rules',
  evicted: 'The maker is evicted',
}
/** ConfluenceHook.EvictReason. */
const EVICTED = ['A deeper maker took its place', 'It had closed its strategy', 'It had nothing left to fill with']

export function registryWords({ what, again, reason }: Pick<RegistryRow, 'what' | 'again' | 'reason'>) {
  return {
    head: HEADS[what],
    sub: what === 'evicted' ? (EVICTED[reason ?? -1] ?? '') : '',
    alarm: again ? 'The second time in a day.' : '',
  }
}

/** 1.0001^ticks as a percentage, to the nearest 0.1, a trailing .0 dropped: 300 ticks is "3%". */
export function driftPercent(ticks: number): string {
  return `${Math.round((1.0001 ** ticks - 1) * 1000) / 10}%`
}

const grouped = (block: bigint) => cut(block, 0, 0)
/** "23 December", in UTC. */
export const shortDay = (timestamp: number) =>
  new Date(timestamp * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
/** "14:05", in UTC. */
export const clockTime = (timestamp: number) => new Date(timestamp * 1000).toISOString().slice(11, 16)

/** The line under the activity page's heading: how far the page has read. */
export function liveLine({ phase, completeTo, gap, found, arrived, rows }: State): { text: string; bad: boolean } {
  const say = (text: string) => ({ text, bad: false })
  const to = `${grouped(completeTo.block)}${completeTo.timestamp === null ? '' : `, ${shortDay(completeTo.timestamp)}`}`
  if (phase === 'noAnswer') return { text: `Unichain didn’t answer. This is complete to block ${to}.`, bad: true }
  if (phase === 'capped') {
    // The newest swap on the far side of the break: what came between it and here is not all read.
    const known = rows.find((r) => gap !== null && r.block < gap)
    return say(`Many swaps${known ? ` since ${shortDay(known.timestamp)}` : ''}. Not all are read yet.`)
  }
  if (gap !== null && found > 0) return say(`${found} newer ${found === 1 ? 'swap' : 'swaps'} found. Reading further back…`)
  if (arrived) return say(`Just now: ${headline(arrived)}.`)
  return say(phase === 'upToDate' ? `Up to date at block ${to}.` : `Complete to block ${to}.`)
}
