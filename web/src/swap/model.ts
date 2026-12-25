// Everything the swap page shows, from plain values. Pure, so every state can be drawn from fixtures.
import { TOKENS } from '../chain/constants.ts'
import { cut, cutUp, parseAmount, trimmed } from '../chain/format.ts'
import { toOutView, toView } from '../chain/quote.ts'
import { gainLine, outLine, type Line } from '../chain/status.ts'
import type { Ask } from '../chain/swapReader.ts'
import { day } from '../chain/day.ts'
import { flowFactor } from '../river/geometry.ts'
import { boundFor, type Mode } from './calls.ts'
import { gasCost } from './gas.ts'
import { parts } from './parts.ts'
import { outcomeSentence, type Swapped } from './receipt.ts'
import type { SwapShown } from './quoteStore.ts'
import { heldUp, nextStep, type Account, type Last, type NextStep, type Pending } from './steps.ts'
import type { Found } from './wallet.ts'

type WalletInfo = Found['info']

export interface Outcome extends Swapped {
  /** A receipt, or a rehearsal that was sent nowhere. */
  sent: boolean
  block: bigint
  hash?: string
  gasUsed: bigint
  /** Got or paid, minus what the quote said, in the units of that token. */
  difference: bigint
  tickAfter: number
  zeroForOne: boolean
  mode: Mode
}

export interface ModelInput {
  /** The last typed field: its direction, which side it is, and its text. */
  zeroForOne: boolean
  mode: Mode
  text: string
  quote: SwapShown
  /** When the recorded numbers were read, while nothing live has answered. */
  recordedAt: number | null
  wallet: null | { chainId: number; account: string }
  account: Account | null
  pending: Pending | null
  last: Last | null
  outcome: Outcome | null
  now: bigint
  /** The transaction being waited for. */
  hash?: string | null
  /** Several wallets, none picked yet. */
  choices?: WalletInfo[] | null
  /** A connection was asked for and there is no wallet. */
  noWallet?: string | null
  /** A window so low and wide that the line under the button is out of view. */
  low?: boolean
}

export interface Row { label: string; value: string; tone?: 'maker' | 'pool' | 'sum' }
export interface Model {
  pay: { symbol: string; text: string; invalid: boolean }
  get: { symbol: string; text: string }
  walletLabel: string
  held: string | null
  reach: { share: number; flow: number; makerOut: boolean; maker: string | null; pool: string | null; busy: boolean }
  gain: Line
  /** An outcome or a blocker, in the gain sentence's place above the button (D-98). */
  alert: Line
  /** The answer in one line, for under the button where the breakdown is out of view: a rehearsal's (D-92) or a sent
   *  swap's, with its transaction. */
  brief: { text: string; link?: string } | null
  /** `waiting`: the quote for what is typed is not here yet, so Rehearse and Swap can't be pressed. */
  step: NextStep & { waiting: boolean; link?: string }
  /** The wallet is open on something: the form can't change under it. */
  locked: boolean
  /** Buttons in the main button's place, one for each wallet. */
  choices: WalletInfo[] | null
  /** `activity`: after a live swap, where the page shows it. */
  slip: { head: string; rows: Row[]; stamp: string; link?: string; activity?: string }
  ruler: { tick: number | null; rehearsed: number | null }
  note: string | null
}

const PLACES = 4
const UNISCAN = 'https://uniscan.xyz/tx/'

export const askOf = (zeroForOne: boolean, mode: Mode, text: string): Ask | null => {
  const token = TOKENS[(mode === 'in') === zeroForOne ? 0 : 1]
  const amount = parseAmount(text, token.decimals)
  return amount === null ? null : { amount, mode, zeroForOne }
}

function sourceLine(quote: SwapShown, recordedAt: number | null): string {
  const block = quote.answer?.block.toLocaleString('en-US')
  if (recordedAt !== null)
    return quote.failed
      ? `Unichain didn’t answer. Recorded at block ${block} on ${day(recordedAt)}.`
      : `Recorded at block ${block} on ${day(recordedAt)}.`
  if (quote.failed) return block ? `Unichain didn’t answer. Showing block ${block}.` : 'Unichain didn’t answer.'
  return block ? `Read from the contract on Unichain at block ${block}.` : 'Reading the contract on Unichain.'
}

/** "0.9700 mMUMB per mUSDC": what one unit paid gets, fees included. */
function priceRow(paid: bigint, got: bigint, pay: (typeof TOKENS)[number], out: (typeof TOKENS)[number]): string {
  const scaled = (got * 10n ** BigInt(pay.decimals) * 10_000n) / (paid * 10n ** BigInt(out.decimals))
  return `${cut(scaled, PLACES, PLACES)} ${out.symbol} per ${pay.symbol}`
}

function gasRow(baseFee: bigint, tip: bigint): string {
  const cost = gasCost(baseFee, tip)
  return cost < 10n ** 12n ? 'under 0.000001 ETH' : `about ${cutUp(cost, 18, 6)} ETH`
}

export function model(input: ModelInput): Model {
  const { zeroForOne, mode, text, quote, wallet, account, pending, last, outcome, now } = input
  const pay = TOKENS[zeroForOne ? 0 : 1]
  const out = TOKENS[zeroForOne ? 1 : 0]
  const ask = askOf(zeroForOne, mode, text)
  const answer = quote.answer
  // The last answer stays on screen while the next is read, as long as it is about the same side and direction.
  const usable = answer && ask && answer.ask.mode === mode && answer.ask.zeroForOne === zeroForOne ? answer : null

  // Only an answer about exactly what is typed may be acted on.
  const fresh = usable !== null && usable.ask.amount === ask!.amount

  let gain: Line = []
  let computed = ''
  let paid = 0n
  let got = 0n
  let makerIn = 0n
  let makerOut = false
  let fillable = false

  if (usable) {
    const amount = usable.ask.amount
    if (mode === 'in') {
      const quoter = usable.quoter.ok
        ? ({ ok: true, amountOut: usable.quoter.amount } as const)
        : usable.quoter
      const tryAtMost = quote.end[`${zeroForOne}`]
      const view = toView({ amount, zeroForOne, lens: usable.lens, quoter, tryAtMost: tryAtMost ?? 0n })
      if (view) {
        // The reference sets the figure to try in bold; the home page's line is plain.
        gain = view.kind !== 'tooBig'
          ? gainLine(view, pay, out.decimals)
          : ['That is more than the pool and the maker can fill right now.', ...(tryAtMost === undefined
            ? []
            : [' Try ', { b: trimmed(tryAtMost, pay.decimals, 0) }, ' or less.'])]
        if (view.kind !== 'tooBig') {
          fillable = true
          paid = amount
          got = view.totalOut
          computed = cut(got, out.decimals, PLACES)
          makerOut = view.kind === 'makerOut' || view.kind === 'pastWalk'
          if (view.kind === 'normal' || view.kind === 'poolDry')
            makerIn = usable.lens.legs.filter((l) => l.status === 0).reduce((sum, l) => sum + l.amountIn, 0n)
        }
      }
    } else {
      const view = toOutView({ amount, zeroForOne, lens: usable.lens, quoter: usable.quoter, outDecimals: out.decimals })
      if (view) {
        gain = outLine(view, pay, out)
        if (view.kind !== 'pastEnd') {
          fillable = true
          paid = view.totalIn
          got = amount
          computed = cutUp(paid, pay.decimals, PLACES)
          makerOut = view.kind === 'makerOut' || view.kind === 'pastWalk'
          if (view.kind === 'normal') makerIn = view.makerIn
        }
      }
    }
  }

  const payText = mode === 'in' ? text : computed
  const getText = mode === 'in' ? computed : text
  const split = fillable && paid > 0n && (makerOut || makerIn > 0n)
  const share = makerOut || !split ? 0 : Number((makerIn * 1_000_000n) / paid) / 1_000_000
  // The total the labels split is the answer's own: while the next is read, the typed amount is a different one.
  const total = (mode === 'out' || fresh ? payText : trimmed(paid, pay.decimals, pay.decimals)).replaceAll(',', '')
  const labels = split && !makerOut ? parts(total, makerIn, pay.decimals) : null
  const wholePay = split && makerOut ? parts(total, 0n, pay.decimals).pool : null

  const paidWith = fillable ? (mode === 'in' ? paid : boundFor('out', paid)) : 0n
  const next = nextStep({
    wallet, ask: fillable || !fresh ? ask : null, paid: mode === 'in' && ask ? ask.amount : paidWith,
    account, now, pending, last,
  })
  // Swap takes its limit from the quote on screen, so never from the recorded one.
  const waiting = ask !== null && (next.step === 'rehearse' || next.step === 'swap')
    ? !fresh || (next.step === 'swap' && (quote.waiting || input.recordedAt !== null))
    : false

  const rows: Row[] = []
  let head = 'This swap'
  let stamp = sourceLine(quote, input.recordedAt)
  let link: string | undefined
  let activity: string | undefined
  if (outcome) {
    const inToken = TOKENS[outcome.zeroForOne ? 0 : 1]
    const outToken = TOKENS[outcome.zeroForOne ? 1 : 0]
    const exactIn = outcome.mode === 'in'
    head = outcome.sent ? 'Swapped' : 'Rehearsed'
    rows.push(
      { label: `You ${outcome.sent ? 'got' : 'would get'}`, value: `${cut(outcome.got, outToken.decimals, PLACES)} ${outToken.symbol}`, tone: 'sum' },
    )
    if (!exactIn)
      rows.push({ label: `You ${outcome.sent ? 'paid' : 'would pay'}`, value: `${cutUp(outcome.paid, inToken.decimals, PLACES)} ${inToken.symbol}` })
    rows.push(
      { label: 'from the maker', value: cut(outcome.makerOut, outToken.decimals, PLACES), tone: 'maker' },
      // The rest of what is shown above, so the three lines add up.
      { label: 'from the pool', value: cut(cutTo(outcome.got, outToken.decimals) - cutTo(outcome.makerOut, outToken.decimals), outToken.decimals, PLACES), tone: 'pool' },
    )
    const decimals = exactIn ? outToken.decimals : inToken.decimals
    const size = outcome.difference < 0n ? -outcome.difference : outcome.difference
    rows.push(
      { label: 'Difference from the quote', value: size === 0n ? '0' : `${outcome.difference < 0n ? '−' : '+'}${trimmed(size, decimals, decimals)}` },
      { label: 'Gas used', value: outcome.gasUsed.toLocaleString('en-US') },
    )
    const why = outcomeSentence(outcome.legs)
    stamp = outcome.sent
      ? `In block ${outcome.block.toLocaleString('en-US')}.${why ? ` ${why}` : ''}`
      : `Run at block ${outcome.block.toLocaleString('en-US')}. Nothing was sent.${why ? ` ${why}` : ''}`
    if (outcome.sent && outcome.hash) [link, activity] = [`${UNISCAN}${outcome.hash}`, `/activity?tx=${outcome.hash}`]
  } else if (fillable && usable) {
    rows.push(
      mode === 'in'
        ? { label: 'You get at least', value: `${cut(boundFor('in', got), out.decimals, PLACES)} ${out.symbol}` }
        : { label: 'You pay at most', value: `${cutUp(boundFor('out', paid), pay.decimals, PLACES)} ${pay.symbol}` },
      { label: 'Price, fees included', value: priceRow(paid, got, pay, out) },
    )
    // The recorded answer carries no fee.
    if (usable.baseFee > 0n) rows.push({ label: 'Gas', value: gasRow(usable.baseFee, usable.tip) })
  }

  const brief: Model['brief'] = !outcome ? null
    : outcome.sent
      ? { text: `You got ${amountOf(outcome.got, TOKENS[outcome.zeroForOne ? 1 : 0], cut)}.`, link: outcome.hash && `${UNISCAN}${outcome.hash}` }
      : {
          text: outcome.mode === 'in'
            ? `You’d get ${amountOf(outcome.got, TOKENS[outcome.zeroForOne ? 1 : 0], cut)}. Nothing was sent.`
            : `You’d pay ${amountOf(outcome.paid, TOKENS[outcome.zeroForOne ? 0 : 1], cutUp)}. Nothing was sent.`,
        }

  const holding = wallet && account && wallet.chainId === 130 ? account.tokens[zeroForOne ? 0 : 1] : null
  const blocked = !!input.noWallet && !wallet
  const said: Line = blocked ? [input.noWallet!] : next.alert ? next.line : []
  // On a low window a long wait is said where the alert is, over the gain sentence. An alert already there stays, and
  // the wait then keeps its own place under the button.
  const long = !!input.low && heldUp(pending, now)
  const alert = long && said.length === 0 ? next.line : said

  // Read with the quote, so it shows with no wallet.
  const faucet = answer?.faucet
  const note = faucet && faucet.stocked
    ? `It’s short of ${TOKENS[faucet.token].symbol}, so that’s what the faucet gives.`
    : null

  return {
    pay: { symbol: pay.symbol, text: payText, invalid: mode === 'in' && ask === null },
    get: { symbol: out.symbol, text: getText },
    walletLabel: wallet ? `${wallet.account.slice(0, 6)}…${wallet.account.slice(-4)}` : 'Connect a wallet',
    held: holding ? `You hold ${trimmed(holding.balance, pay.decimals, PLACES)} ${pay.symbol}.` : null,
    reach: {
      share,
      flow: fillable ? flowFactor(Number(paid / 10n ** BigInt(pay.decimals - 2)) / 100) : 1,
      makerOut: split && makerOut,
      maker: labels?.maker ?? null,
      pool: labels?.pool ?? wholePay,
      busy: pending !== null,
    },
    gain,
    alert,
    brief,
    step: {
      ...next, waiting, disabled: next.disabled || waiting || (next.step === 'rehearse' && !fillable),
      ...(alert.length && !(long && said.length) ? { line: [] } : {}),
      ...(blocked ? { bad: false } : {}),
      ...(pending?.phase === 'sent' && input.hash ? { link: `${UNISCAN}${input.hash}` } : {}),
      ...(!pending && last?.kind === 'failed' && last.hash ? { link: `${UNISCAN}${last.hash}` } : {}),
    },
    locked: pending?.phase === 'wallet',
    choices: input.choices?.length ? input.choices : null,
    slip: { head, rows, stamp, link, activity },
    ruler: {
      tick: outcome?.sent ? outcome.tickAfter : (answer?.tick ?? null),
      rehearsed: outcome && !outcome.sent ? outcome.tickAfter : null,
    },
    note,
  }
}

const amountOf = (value: bigint, token: (typeof TOKENS)[number], write: typeof cut) =>
  `${write(value, token.decimals, PLACES)} ${token.symbol}`

/** A value as far as the slip shows it, so that the parts shown add up to the total shown. */
function cutTo(value: bigint, decimals: number): bigint {
  const step = 10n ** BigInt(Math.max(0, decimals - PLACES))
  return (value / step) * step
}
