// State in, the one next step out. Pure: the main button is always this step.
import { TOKENS } from '../chain/constants.ts'
import { cut, trimmed } from '../chain/format.ts'
import type { Line } from '../chain/status.ts'
import type { Hex } from '../chain/reader.ts'
import type { Ask } from '../chain/swapReader.ts'
import { noEthBelow, plentyWei } from './gas.ts'

export interface Holding {
  balance: bigint
  toPermit2: bigint
  toRouter: { amount: bigint; expiration: number; nonce: number }
}
export interface Account {
  /** The block this was read at, and its timestamp: every deadline, expiry and cooldown is judged by it. */
  block: bigint
  time: bigint
  eth: bigint
  baseFee: bigint
  tip: bigint
  tokens: [Holding, Holding]
  faucet: null | { token: 0 | 1; amount: bigint; claimableAt: bigint; stocked: boolean }
}
export interface Pending { kind: 'rehearsal' | 'claim' | 'approve' | 'swap'; phase: 'running' | 'wallet' | 'sent'; since: bigint }
export type Last =
  | { kind: 'rehearsed'; baseFee: bigint; tip: bigint }
  | { kind: 'swapped' }
  | { kind: 'refused' }
  | { kind: 'moved' }
  /** The account's nonce passed the transaction's and there is no receipt for its hash. */
  | { kind: 'replaced' }
  /** `hash`: the transaction that failed on chain, which was sent and paid for. */
  | { kind: 'failed'; sentence: string; hash?: Hex }

export interface StepInput {
  wallet: null | { chainId: number }
  ask: Ask | null
  /** What the swap would take from the wallet: the amount, or the bound for exact output. */
  paid: bigint
  account: Account | null
  /** Seconds, by this computer: only for how long a press has been waited for. Dates come from `account.time`. */
  now: bigint
  pending: Pending | null
  last: Last | null
}

export type Step = 'rehearse' | 'switch' | 'claim' | 'approve' | 'swap' | 'wait'
export interface NextStep {
  step: Step
  button: string
  line: Line
  alt?: 'connect' | 'rehearse'
  disabled: boolean
  bad: boolean
  /** The line is an outcome or a blocker, not an explanation: it is shown above the button (D-98). */
  alert?: boolean
  /** Where the wallet is on Tokens, Approve, Swap: 0 to 3. Absent without a wallet. */
  on?: 0 | 1 | 2 | 3
}

const HELD_UP = 60n
export const HOW_TO_GET_ETH = 'https://developers.uniswap.org/docs/unichain/getting-started/get-funds-on-unichain'

const WHAT = 'A rehearsal runs the real transaction on Unichain’s latest block. It needs no wallet and sends nothing.'
const eth = (wei: bigint) => trimmed(wei, 18, 6)

const make = (step: Step, button: string, line: string | Line, more: Partial<NextStep> = {}): NextStep => ({
  step, button, line: typeof line === 'string' ? (line ? [line] : []) : line, disabled: false, bad: false, ...more,
})

const REFUSED = 'You turned it down in your wallet. Nothing was sent.'
const alert = true

/** Never "nothing was sent": the replacement may be the same swap. */
const REPLACED = 'This was replaced or cancelled in your wallet. Check your wallet’s activity.'

/** A step, saying what became of the last press at it, if it did not go through. */
function after(last: Last | null, next: NextStep): NextStep {
  if (last?.kind === 'refused') return { ...next, line: [REFUSED], alert }
  if (last?.kind === 'failed') return { ...next, line: [last.sentence], bad: true, alert }
  return next
}

/** "14:05", with the date when it is not today. */
function opensAt(at: bigint, now: bigint): string {
  const date = new Date(Number(at) * 1000)
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date(Number(now) * 1000).toDateString()
    ? time
    : `${time} on ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
}

/** The wallet or the chain has not answered for a minute, which the step's line then says. */
export const heldUp = (pending: Pending | null, now: bigint) =>
  !!pending && pending.kind !== 'rehearsal' && pending.phase !== 'running' && now - pending.since >= HELD_UP

function pendingStep({ pending, wallet, now }: StepInput & { pending: Pending }): NextStep {
  const late = heldUp(pending, now)
  const on = wallet ? ({ on: pending.kind === 'claim' ? 0 : pending.kind === 'approve' ? 1 : 2 } as const) : {}
  const off = { ...on, disabled: true }
  if (pending.kind === 'rehearsal') return make('wait', 'Rehearsing', '', off)
  if (pending.phase === 'running') return make('wait', 'Checking', '', off)
  if (pending.phase === 'wallet')
    return make('wait', 'Confirm in your wallet', late ? 'Nothing showing? Open your wallet.' : '', off)
  return make('wait', 'On its way', late ? 'Still waiting.' : 'Sent. Waiting for the next block.', off)
}

export function nextStep(input: StepInput): NextStep {
  const next = stepFor(input)
  // Said at every step, unlike the other outcomes: a replaced claim may leave the wallet with nothing to do today.
  return !input.pending && input.last?.kind === 'replaced' ? { ...next, line: [REPLACED], bad: true, alert } : next
}

function stepFor(input: StepInput): NextStep {
  const { wallet, ask, paid, account, pending, last } = input
  if (pending) return pendingStep({ ...input, pending })
  const idle = ask === null

  if (!wallet) {
    if (last?.kind === 'failed')
      return make('rehearse', 'Rehearse this swap', last.sentence, { alt: 'connect', disabled: idle, bad: true, alert })
    const rehearsed = last?.kind === 'rehearsed' ? last : null
    return make('rehearse', rehearsed ? 'Rehearse it again' : 'Rehearse this swap',
      rehearsed
        ? `To swap for real, bring a wallet with a little ETH on Unichain. ${eth(plentyWei(rehearsed.baseFee, rehearsed.tip))} ETH is plenty.`
        : WHAT,
      { alt: 'connect', disabled: idle })
  }
  if (wallet.chainId !== 130) return make('switch', 'Switch to Unichain', 'Your wallet is on another network.', { on: 0, alert })
  if (!account) return make('wait', 'Reading your wallet', '', { on: 0, disabled: true })

  // A rehearsal or a transaction that failed is said here too, in the line's place.
  const rehearse = (line: string | Line) =>
    after(last, make('rehearse', 'Rehearse this swap', line, { on: 0, disabled: idle, alert }))
  if (account.eth < noEthBelow(account.baseFee, account.tip))
    return rehearse([
      `This wallet doesn’t have enough ETH on Unichain to pay for gas. ${eth(plentyWei(account.baseFee, account.tip))} ETH is plenty. `,
      { b: 'How to get it' },
    ])

  if (!ask) return make('swap', 'Swap', 'Type an amount.', { on: 2, disabled: true })
  const pay = ask.zeroForOne ? 0 : 1
  const holding = account.tokens[pay]
  const symbol = TOKENS[pay].symbol

  if (holding.balance < paid) {
    const { faucet } = account
    if (!faucet) return rehearse('This wallet holds less than that.')
    if (faucet.claimableAt > account.time)
      return rehearse(`You’ve had today’s test tokens. The faucet opens again at ${opensAt(faucet.claimableAt, account.time)}.`)
    if (!faucet.stocked) return rehearse('The faucet is empty right now.')
    const token = TOKENS[faucet.token]
    return after(last, make('claim', `Get ${cut(faucet.amount, token.decimals, 0)} test ${token.symbol}`,
      'Free, once a day. You pay only the gas.', { alt: 'rehearse', on: 0 }))
  }

  const more = { alt: 'rehearse' as const }
  if (holding.toPermit2 < paid)
    return after(last, make('approve', `Approve ${symbol}`, 'Once for each token.', { ...more, on: 1 }))

  if (last?.kind === 'swapped') return make('swap', 'Swap again', '', { ...more, on: 3 })
  if (last?.kind === 'refused') return make('swap', 'Swap', REFUSED, { ...more, on: 2, alert })
  if (last?.kind === 'moved')
    return make('swap', 'Swap at the new price',
      'The price moved past your limit. Nothing was sent.', { ...more, on: 2, bad: true, alert })
  if (last?.kind === 'failed') return make('swap', 'Swap', last.sentence, { ...more, on: 2, bad: true, alert })

  const permitted = holding.toRouter.amount >= paid && BigInt(holding.toRouter.expiration) > account.time
  return make('swap', 'Swap',
    permitted ? 'Your wallet asks once, for the swap.' : 'Your wallet asks for a signature, then the swap.',
    { ...more, on: 2 })
}
