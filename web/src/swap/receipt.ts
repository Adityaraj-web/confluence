// A receipt's logs, or a rehearsal's, in; what happened out. Pure. Only the pinned hook's ConfluenceSwap for the pinned
// pool and the trader's own transfers of the two pinned tokens are believed.
import { decodeAbiParameters, decodeEventLog, parseAbiParameters, toEventSelector, toFunctionSelector } from 'viem'
import { hookEventsAbi } from '../abi/hook.ts'
import { HOOK, POOL_ID, TOKENS } from '../chain/constants.ts'
import { REASONS } from '../chain/quote.ts'
import { MAKER_OUT } from '../chain/status.ts'
import type { Hex } from '../chain/reader.ts'

export interface Log { address: Hex; topics: Hex[]; data: Hex }
export interface Leg { status: number; amountIn: bigint; amountOut: bigint }
export interface Swapped {
  paid: bigint
  got: bigint
  makerIn: bigint
  makerOut: bigint
  poolIn: bigint
  poolOut: bigint
  legs: Leg[]
}

const TRANSFER = toEventSelector('Transfer(address,address,uint256)')
const FILLED = 0
const SKIP_GAS = 6
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function legsOf(logs: Log[]): Leg[] | null {
  for (const log of logs) {
    if (!same(log.address, HOOK)) continue
    try {
      const event = decodeEventLog({ abi: hookEventsAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]] })
      if (event.eventName !== 'ConfluenceSwap' || !same(event.args.poolId, POOL_ID)) continue
      return event.args.legs.map(({ status, amountIn, amountOut }) => ({ status, amountIn, amountOut }))
    } catch {
      // Another of the hook's events.
    }
  }
  return null
}

export function decodeSwap({ logs, trader, zeroForOne }: { logs: Log[]; trader: Hex; zeroForOne: boolean }): Swapped | null {
  const legs = legsOf(logs)
  if (!legs) return null
  const [tokenIn, tokenOut] = zeroForOne ? [TOKENS[0], TOKENS[1]] : [TOKENS[1], TOKENS[0]]
  const moved = (token: Hex, side: 1 | 2) =>
    logs
      .filter((l) => same(l.address, token) && l.topics[0] === TRANSFER && same(`0x${l.topics[side]!.slice(-40)}`, trader))
      .reduce((sum, l) => sum + BigInt(l.data), 0n)
  const paid = moved(tokenIn.address, 1)
  const got = moved(tokenOut.address, 2)
  const filled = legs.filter((l) => l.status === FILLED)
  const makerIn = filled.reduce((sum, l) => sum + l.amountIn, 0n)
  const makerOut = filled.reduce((sum, l) => sum + l.amountOut, 0n)
  return { paid, got, makerIn, makerOut, poolIn: paid - makerIn, poolOut: got - makerOut, legs }
}

/** Why the maker had no part, as a sentence; empty when a leg filled. */
export function outcomeSentence(legs: Leg[]): string {
  if (legs.some((l) => l.status === FILLED)) return ''
  const status = legs[0]?.status
  if (status === SKIP_GAS) return 'The gas limit was too low for the maker’s part, so the pool filled it all.'
  return MAKER_OUT[REASONS[status ?? -1] ?? 'other']
}

export type Why = 'bound' | 'deadline' | 'allowance' | 'permit' | 'other'

const WHY: Record<string, Why> = Object.fromEntries(
  ([
    ['V4TooLittleReceived(uint256,uint256)', 'bound'],
    ['V4TooMuchRequested(uint256,uint256)', 'bound'],
    ['TransactionDeadlinePassed()', 'deadline'],
    ['AllowanceExpired(uint256)', 'allowance'],
    ['InsufficientAllowance(uint256)', 'allowance'],
    ['InvalidNonce()', 'permit'],
    ['InvalidSignature()', 'permit'],
    ['InvalidSigner()', 'permit'],
    ['SignatureExpired(uint256)', 'permit'],
  ] as const).map(([signature, why]) => [toFunctionSelector(signature), why]),
)
const EXECUTION_FAILED = toFunctionSelector('ExecutionFailed(uint256,bytes)')

export function failureWhy(data: Hex | undefined): Why {
  if (!data) return 'other'
  const selector = data.slice(0, 10) as Hex
  if (selector === EXECUTION_FAILED) {
    const [, inner] = decodeAbiParameters(parseAbiParameters('uint256,bytes'), `0x${data.slice(10)}`)
    return failureWhy(inner)
  }
  return WHY[selector] ?? 'other'
}

export const WHY_SENTENCE: Record<Why, string> = {
  bound: 'The price moved past your limit.',
  deadline: 'The deadline passed before it could run.',
  allowance: 'The router isn’t approved to take the token.',
  permit: 'The signature was already used or has expired.',
  other: 'The transaction failed.',
}
