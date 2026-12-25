// What /maker says, from the rows, the record and one read of the chain. It reads nothing itself.
import { TOKENS } from '../chain/constants.ts'
import { day } from '../chain/day.ts'
import { cut, trimmed } from '../chain/format.ts'
import { awayBps, bandAt, execPrice, netOfFee } from '../chain/guard.ts'
import type { Hex } from '../chain/reader.ts'
import { filledLegs, type Recorded, type Slot, type SwapRow } from '../log/row.ts'
import type { State } from '../log/store.ts'
import { books, difference, feesEarned, type Pair } from '../log/sums.ts'
import { driftPercent, liveLine } from '../log/words.ts'
import type { Fill } from './channel.ts'

/** One block, one endpoint. */
export interface MakerRead {
  block: bigint
  /** `strategiesOf`. */
  registry: readonly Slot[]
  /** `ConfluenceLens.makerLimits`: the most each side takes in, mUSDC side first, and why not (LegStatus). */
  limits: { strategyHash: Hex; in: Pair; status: [number, number] }[]
  /** Each maker's two Aqua balances, by strategy hash in lower case. */
  balances: Record<string, Pair>
  sqrtPriceX96: bigint
}

export const PLACES = 6
const DRAWN = 40
const SKIP_BAND = 2
const WHY: Record<number, string> = {
  2: 'The price is outside the maker’s limit.',
  3: 'The price moved too fast for the maker.',
  4: 'The maker can’t cover a fill.',
}

/** `?maker=`: a full address, or nothing. */
export function readMaker(search: string): string | null {
  const maker = new URLSearchParams(search).get('maker')
  return maker && /^0x[0-9a-fA-F]{40}$/.test(maker) ? maker.toLowerCase() : null
}

const tickOf = (price: number) => Math.log(price) / Math.log(1.0001)

function fillsOf(rows: readonly SwapRow[], hash: string, feeE9: number, bandBps: number): Fill[] {
  return [...rows].reverse().flatMap((row) => {
    const leg = row.legs.find((l) => l.strategyHash.toLowerCase() === hash)
    if (!leg) return []
    const filled = filledLegs([leg]).length > 0
    if (!filled && leg.status !== SKIP_BAND) return []
    const band = bandAt(row.snapTick, bandBps)
    // A missed fill stands at the bank on the pool's side of the opening price.
    const above = row.before !== null && tickOf((Number(row.before.sqrtPriceX96) / 2 ** 96) ** 2) >= row.snapTick
    const away = filled
      ? awayBps(band, execPrice(band, row.zeroForOne, netOfFee(leg.amountIn, feeE9), leg.amountOut))
      : above ? bandBps : -bandBps
    const size = Number(row.zeroForOne ? row.paid : row.got) / 10 ** TOKENS[0].decimals
    return [{ tx: row.tx, time: row.timestamp, size, away, out: !filled }]
  })
}

const both = ([a, b]: Pair, places0: number, places1: number): [string, string] =>
  [cut(a, TOKENS[0].decimals, places0), cut(b, TOKENS[1].decimals, places1)]

function verdict([d0, d1]: Pair) {
  const parts = [d0, d1].flatMap((d, i) => {
    if (d === 0n) return []
    const { symbol, decimals } = TOKENS[i]!
    return [`${trimmed(d < 0n ? -d : d, decimals, decimals)} ${symbol} ${d < 0n ? 'less' : 'more'}`]
  })
  return parts.length
    ? { ok: false, text: `It holds ${parts.join(' and ')} than these swaps explain.` }
    : { ok: true, text: 'It adds up to the last digit.' }
}

export function makerView(state: State, record: Recorded, read: MakerRead | null, choice: string | null) {
  // A walk that has not reached the record yet leaves a hole in the rows: count and add up the last whole set.
  const rows = state.whole
  /** The latest read was not answered: an earlier one stays, with its block. */
  const silence = !state.makerSilent ? null
    : read ? `Unichain didn’t answer. This is the maker at block ${cut(read.block, 0, 0)}.` : 'Unichain didn’t answer.'
  /** The walk stopped short of the head, so the fills and the books are not of now. */
  const line = !state.makerSilent && (state.phase === 'noAnswer' || state.phase === 'capped') ? liveLine(state).text : null
  const registry = state.registry ?? record.registry
  const slot = registry.find((s) => s.maker.toLowerCase() === choice?.toLowerCase()) ?? registry[0] ?? null
  const places = registry.length
  const picks = registry.length > 1 ? registry.map((s) => ({ maker: s.maker, chosen: s === slot })) : []
  if (!slot) return {
    silence, line, places, picks, address: null, since: null, registration: null, count: 0, fees: null, take: null, fills: [], band: 0, rules: [], books: null, prices: null,
  }

  const hash = slot.strategyHash.toLowerCase()
  const known = record.makers?.[hash]
  const registered = known && record.times?.[String(known.block)]
  const { feeE9, bandBps, driftTicks, exclusive } = slot.params
  const all = fillsOf(rows, hash, feeE9, bandBps)

  const limit = read?.limits.find((l) => l.strategyHash.toLowerCase() === hash)
  const most = limit?.in.map((v, i) => Number(v) / 10 ** TOKENS[i]!.decimals)
  const take = limit && most ? {
    out: limit.in[0] === 0n && limit.in[1] === 0n,
    /** What “Try a swap of 1,000” pays: a token the maker takes now, mUSDC when it takes both. */
    pay: TOKENS.find((_, i) => limit.in[i]! > 0n)?.symbol ?? null,
    sides: limit.in.map((v, i) => ({
      shown: cut(v, TOKENS[i]!.decimals, 0),
      fraction: v === 0n ? 1 : most[i]! / Math.max(...most),
      why: v === 0n ? (WHY[limit.status[i]!] ?? 'The maker can’t fill this way right now.') : '',
    })),
  } : null

  const evicted = state.events.filter((e) => e.name === 'MakerEvicted' && e.args.maker.toLowerCase() === slot.maker.toLowerCase())
  const rules: [string, string][] = [
    ['Fee', `${(feeE9 / 1e7).toFixed(2)}%`],
    ['Limit, from the opening price', `${bandBps / 100}%`],
    ['Pauses if the price runs', driftPercent(driftTicks)],
    ['Can be filled by', exclusive ? 'Confluence only' : 'Anyone'],
    ['Times evicted', String(evicted.length)],
  ]

  const balances = read?.balances[hash]
  let ledger: { rows: [string, string, string][]; verdict: ReturnType<typeof verdict> | null } | null = null
  if (known) {
    const mine = books(known.balances as Pair, slot.strategyHash, rows, read?.block)
    // A swap between the two reads would show as a difference: compare only when the rows reach the maker's block.
    const chain = read && balances && state.completeTo.block >= read.block ? balances : null
    ledger = {
      rows: [
        ['Brought', ...both(mine.start, 2, 2)],
        ['Took in', ...both(mine.took, 2, 2)],
        ['Gave out', ...both(mine.gave, 2, 2)],
        ['So it should hold', ...both(mine.should, 6, 18)],
        ...(chain ? [['On chain now', ...both(chain, 6, 18)] as [string, string, string]] : []),
      ],
      verdict: chain ? verdict(difference(mine, chain)) : null,
    }
  }

  return {
    silence, line, places, picks,
    address: slot.maker,
    /** The transaction that registered it, when it has been read. */
    registration: state.events.findLast((e) => e.name === 'MakerRegistered' && e.args.strategyHash.toLowerCase() === hash)?.tx ?? null,
    since: registered ? `since ${day(registered)}` : `registered after ${day(record.readAt.timestamp)}`,
    /** All its fills; `fills` holds the newest 40, the missed ones among them. */
    count: all.filter((f) => !f.out).length,
    fees: both(feesEarned(rows, slot.strategyHash, feeE9), 2, 2),
    take,
    fills: all.slice(-DRAWN),
    band: bandBps,
    rules,
    books: ledger,
    // A maker that has closed its strategy, or holds none of one token, has no price.
    prices: read && balances?.every((b) => b > 0n) ? {
      pool: tickOf((Number(read.sqrtPriceX96) / 2 ** 96) ** 2),
      own: tickOf(Number(balances[1]) / Number(balances[0])),
    } : null,
  }
}
