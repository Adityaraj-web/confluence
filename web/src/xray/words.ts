// Every sentence of /xray. Pure: a swap read from its trace, and its row, in. Amounts are formatted as /activity's.
import { shortAddress } from '../activity/address.ts'
import { cut } from '../chain/format.ts'
import { AQUA, GUARD, HOOK, LENS, PERMIT2, POOL_MANAGER, ROUTER, TOKENS, UNIVERSAL_ROUTER } from '../chain/constants.ts'
import { filledLegs, type SwapRow } from '../log/row.ts'
import { clockTime, headline, shortDay, short, underLine } from '../log/words.ts'
import { PRECOMPILES } from './names.ts'
import type { StepId, Swap } from './steps.ts'
import { SPLITTERS, TRADER_MARK, type Call } from './trace.ts'

const NAMES: Record<Exclude<StepId, 'pays'>, string> = {
  ask: 'Ask', plan: 'Plan', borrow: 'Borrow', guard: 'Guard', back: 'Hand back', pool: 'Pool fills', settle: 'Settle',
}
const COUNT = ['', 'One', 'Two', 'Three']

const total = <T>(list: readonly T[], of: (item: T) => bigint) => list.reduce((sum, item) => sum + of(item), 0n)
const filled = (swap: Swap) => swap.fills.filter((f) => f.ok)

export const stepName = (id: StepId, swap: Swap) => (id !== 'pays' ? NAMES[id] : filled(swap).length > 1 ? 'Makers pay' : 'Maker pays')

export interface Told { head: string; under: string }

/** What a step's card says. `rows`: the swap's row, for why no maker had a part. */
export function tell(id: StepId, swap: Swap, { rows, hadMaker }: { rows: readonly SwapRow[]; hadMaker: boolean }): Told {
  const [i, o] = swap.zeroForOne ? [0, 1] as const : [1, 0] as const
  const say = (value: bigint, token: 0 | 1, up = false) => `${short(value, TOKENS[token].decimals, up)} ${TOKENS[token].symbol}`
  const fills = filled(swap)
  const [makerIn, makerOut] = [total(fills, (f) => f.amountIn), total(fills, (f) => f.amountOut)]
  /** The pool's part of an input, so that it and the makers', cut to a hundredth, add up to what is shown paid. */
  const restOf = (whole: bigint, part: bigint) => {
    const cent = 10n ** BigInt(TOKENS[i].decimals - 2)
    return whole < cent ? whole - part : ((whole + cent - 1n) / cent) * cent - (part / cent) * cent
  }
  const many = swap.fills.length > 1
  const told = (head: string, under: string): Told => ({ head, under })

  switch (id) {
    case 'ask':
      return told(swap.exactIn ? `Swap ${say(swap.asked, i, true)}` : `Get exactly ${say(swap.asked, o)}`,
        swap.steps.some((s) => s.id === 'plan') ? 'The pool asks its hook first.' : 'The hook has no maker to ask.')
    case 'plan': {
      if (swap.fills.length === 0) return told('All of it to the pool', rows[0] ? underLine(rows[0], { kind: 'dry' }, hadMaker).text : '')
      const planned = total(swap.fills, (f) => f.planned)
      const who = many ? 'the makers' : 'the maker'
      return told(
        swap.exactIn ? `${say(planned, i)} to ${who}, ${say(restOf(swap.asked, planned), i)} to the pool`
          : `${say(planned, o)} from ${who}, ${say(swap.asked - planned, o)} from the pool`,
        'The split that gives the best price, worked out on-chain.')
    }
    case 'borrow': return told(`The hook takes ${say(swap.borrowed, i)}`, 'On credit: now it owes the pool.')
    case 'guard': {
      if (fills.length === 0) {
        const guard = swap.fills.every((f) => f.refusal !== null)
        return told(guard ? 'The guard refuses' : many ? 'The fills failed' : 'The fill failed',
          many ? 'Nothing leaves the makers’ wallets.' : 'Nothing leaves the maker’s wallet.')
      }
      // The furthest from the opening price of the fills the guard saw, refused ones among them.
      const seen = swap.fills.filter((f) => f.awayBps !== null)
      const away = seen.reduce((far, f) => (Math.abs(f.awayBps!) > Math.abs(far) ? f.awayBps! : far), 0)
      const bands = [...new Set(seen.map((f) => f.bandBps))]
      const limit = !many ? `The maker allows ${bands[0]! / 100}%.`
        : bands.length === 1 ? `Each maker allows ${bands[0]! / 100}%.` : 'Each maker has its own limit.'
      const goes = !many ? 'The fill goes on.' : `${COUNT[fills.length]} ${fills.length > 1 ? 'fills go' : 'fill goes'} on.`
      const refused = swap.fills.filter((f) => !f.ok && f.refusal !== null).length
      const failed = swap.fills.filter((f) => !f.ok && f.refusal === null).length
      return told(
        away === 0 ? 'At the opening price' : `${(Math.abs(away) / 100).toFixed(2)}% ${away < 0 ? 'under' : 'over'} the opening price`,
        [limit, goes, refused ? `The guard refuses ${COUNT[refused]!.toLowerCase()}.` : '',
          failed ? `${COUNT[failed]} ${failed > 1 ? 'fills fail' : 'fill fails'}.` : ''].filter(Boolean).join(' '))
    }
    case 'pays': {
      const several = fills.length > 1
      return told(`${say(makerOut, o)} from ${several ? 'their own wallets' : 'the maker’s own wallet'}`,
        `${several ? 'They get' : 'It gets'} ${say(makerIn, i)} for it.`)
    }
    case 'back': return told(`The hook hands back ${say(swap.borrowed, i)}`, 'Its debt is gone. The pool will fill all of it.')
    case 'pool': {
      const poolIn = swap.paid - makerIn
      if (poolIn === 0n) return told('Nothing left for the pool', `The ${fills.length > 1 ? 'makers' : 'maker'} filled all of it.`)
      const paid = makerIn === 0n ? say(swap.paid, i, true) : say(restOf(swap.paid, makerIn), i)
      return told(`${paid} for ${say(swap.got - makerOut, o)}`,
        makerIn === 0n ? 'All of it, on the pool’s own curve.' : 'The rest, on the pool’s own curve.')
    }
    case 'settle':
      return told(`The trader pays ${say(swap.paid, i, true)}${swap.got ? ` and gets ${say(swap.got, o)}` : ''}`,
        'Every debt is back to zero, or the whole swap would undo itself.')
  }
}

export const headingOf = (rows: readonly SwapRow[]) => (rows[0] ? `Inside the swap of ${shortDay(rows[0].timestamp)}` : 'Inside one swap')

/** Under the heading. A transaction with several swaps states no amounts. */
export function sublineOf(rows: readonly SwapRow[]): string {
  const [row] = rows
  if (!row) return ''
  const where = `Block ${cut(row.block, 0, 0)}, ${clockTime(row.timestamp)} UTC.`
  return rows.length > 1 ? where : `${headline(row)}. ${where}`
}

export interface Line { k: string; v: string; c: '' | 'sum' | 'j' | 's' }

/** The whole swap in figures, as the reference's slip. */
export function slipOf(row: SwapRow): Line[] {
  const [i, o] = row.zeroForOne ? [TOKENS[0], TOKENS[1]] : [TOKENS[1], TOKENS[0]]
  const got = (value: bigint) => `${short(value, o.decimals, false)} ${o.symbol}`
  const lines: Line[] = [
    { k: 'Paid', v: `${short(row.paid, i.decimals, true)} ${i.symbol}`, c: '' },
    { k: 'Got', v: got(row.got), c: 'sum' },
  ]
  const legs = filledLegs(row.legs)
  if (row.makerOut === 0n) return [...lines, { k: 'from the pool', v: 'all of it', c: 's' }]
  legs.forEach((leg, n) => lines.push({ k: legs.length > 1 ? `from maker ${n + 1}` : 'from the maker', v: got(leg.amountOut), c: 'j' }))
  return [...lines, { k: 'from the pool', v: got(row.poolOut), c: 's' }]
}

/** While the page has nothing to draw: reading the committed trace, looking for a transaction that is not recorded, or
 *  waiting for its replay. */
export function waitingLine(rows: readonly SwapRow[], stage: 'reading' | 'looking' | 'asking'): string {
  const words = { reading: 'Reading its trace…', looking: 'Looking for the transaction…', asking: 'Asking a node to replay it…' }[stage]
  return rows.length === 1 ? `${headline(rows[0]!)}. ${words}` : words
}

export const WHY_NOT = {
  silent: 'Only one free node replays swaps, and it didn’t answer.',
  doubted: 'The replay doesn’t match the receipt, so it isn’t shown.',
  unreached: 'Unichain didn’t answer.',
  absent: 'Unichain has no receipt for that transaction.',
  other: 'There’s no swap of this pool in that transaction.',
} as const
/** Under the heading when there is no replay; the swap's amounts first, where its receipt is in. */
export function failedLine(rows: readonly SwapRow[], kind: keyof typeof WHY_NOT): string {
  const amounts = (kind === 'silent' || kind === 'doubted') && rows.length === 1
  return amounts ? `${headline(rows[0]!)}. ${WHY_NOT[kind]}` : WHY_NOT[kind]
}

export const NO_STEPS = 'This isn’t one swap through Uniswap’s router, so it isn’t cut into steps.'
export const TOO_MANY = 'Too many calls to draw.'

/** Over the list of calls: all of them, or how many the chosen step holds. */
export const callsSummary = (all: number, inStep: number | null) =>
  inStep === null ? `All ${all} calls` : `${inStep || 'No'} call${inStep === 1 ? '' : 's'} in this step`

const WHO: Record<string, string> = Object.fromEntries(([
  [UNIVERSAL_ROUTER, 'Router'], [POOL_MANAGER, 'PoolManager'], [HOOK, 'Hook'], [GUARD, 'Guard'], [LENS, 'Lens'], [AQUA, 'Aqua'],
  [ROUTER, '1inch router'], [PERMIT2, 'Permit2'], [TRADER_MARK, 'the trader'],
  ...SPLITTERS.map((a) => [a, 'Splitter'] as const), ...TOKENS.map((t) => [t.address, t.symbol] as const),
] as const).map(([address, name]) => [address.toLowerCase(), name]))

/** Who a call went to: a fixed table, a precompile's name, or the address cut to its two ends. */
export const whoOf = (call: Pick<Call, 'to'>) => WHO[call.to] ?? PRECOMPILES[call.to] ?? shortAddress(call.to)
