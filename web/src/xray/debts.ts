// What is owed to the pool, call by call, from the PoolManager's own calls (P3-04). Pure. The sign is the
// PoolManager's: below zero the account owes the pool, above it the pool owes the account. A call counts when it
// returns, as v4 accounts it (PoolManager.sol).
import { concatHex, keccak256, pad } from 'viem'
import { HOOK, POOL_MANAGER } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'
import { FUNCTIONS } from './names.ts'
import type { Call, Trace } from './trace.ts'

export type Why = 'take' | 'settle' | 'swap' | 'hook' | 'mint' | 'burn' | 'clear'

export interface Move {
  /** The last place of the call that made it. */
  place: number
  who: Hex
  token: Hex
  by: bigint
  owes: bigint
  why: Why
}
/** An answer the pool gave a caller about the caller's own debt, and the figure worked out from the calls before it. */
export interface Check { place: number; who: Hex; said: bigint; worked: bigint }
export interface Debts { moves: Move[]; checks: Check[]; open: { who: Hex; token: Hex; owes: bigint }[] }

const ZERO: Hex = `0x${'0'.repeat(40)}`
const hook = HOOK.toLowerCase()
const manager = POOL_MANAGER.toLowerCase()

export const word = (hex: Hex, i: number) => hex.slice(10 + 64 * i, 74 + 64 * i)
const addressAt = (hex: Hex, i: number) => `0x${word(hex, i).slice(24)}` as Hex
export const uintAt = (hex: Hex, i: number) => BigInt(`0x${word(hex, i) || '0'}`)
const signed = (v: bigint) => BigInt.asIntN(256, v)
/** A BalanceDelta or a BeforeSwapDelta: two int128 in one word. */
const halves = (v: bigint) => [BigInt.asIntN(128, v >> 128n), BigInt.asIntN(128, v)] as const

export function debtsOf(trace: Trace): Debts {
  const owed = new Map<string, { who: Hex; token: Hex; owes: bigint }>()
  const tokens = new Set<Hex>()
  const moves: Move[] = []
  const checks: Check[] = []
  let synced = ZERO

  const move = (call: Call, who: Hex, token: Hex, by: bigint, why: Why) => {
    tokens.add(token)
    if (by === 0n) return
    const key = `${who} ${token}`
    const entry = owed.get(key) ?? { who, token, owes: 0n }
    entry.owes += by
    owed.set(key, entry)
    moves.push({ place: call.end, who, token, by, owes: entry.owes, why })
  }

  const apply = (call: Call) => {
    const name = FUNCTIONS[call.selector]?.split('(')[0]
    const { input, from } = call
    if (name === 'take') move(call, from, addressAt(input, 0), -uintAt(input, 2), 'take')
    else if (name === 'sync') synced = addressAt(input, 0)
    else if (name === 'settle' || name === 'settleFor') {
      move(call, name === 'settle' ? from : addressAt(input, 0), synced, BigInt(call.output === '0x' ? 0 : call.output), 'settle')
      synced = ZERO
    } else if (name === 'mint' || name === 'burn') {
      const token = `0x${word(input, 1).slice(24)}` as Hex
      move(call, from, token, name === 'mint' ? -uintAt(input, 2) : uintAt(input, 2), name)
    } else if (name === 'clear') move(call, from, addressAt(input, 0), -uintAt(input, 1), 'clear')
    else if (name === 'swap') {
      // swap(key, params, hookData): the key's five words, then zeroForOne and amountSpecified.
      const c0 = addressAt(input, 0)
      const c1 = addressAt(input, 1)
      const [d0, d1] = halves(BigInt(call.output))
      move(call, from, c0, d0, 'swap')
      move(call, from, c1, d1, 'swap')
      const before = call.calls.find((c) => c.to === hook && FUNCTIONS[c.selector]?.startsWith('beforeSwap('))
      if (before && !before.undone) {
        // beforeSwap returns (selector, delta, fee); the delta is what the hook is owed, specified currency first.
        const delta = BigInt(`0x${before.output.slice(66, 130)}`)
        const [specified, unspecified] = halves(delta)
        const exactIn = signed(uintAt(input, 6)) < 0n
        const [sp, un] = (uintAt(input, 5) === 1n) === exactIn ? [c0, c1] : [c1, c0]
        move(call, hook as Hex, sp, specified, 'hook')
        move(call, hook as Hex, un, unspecified, 'hook')
      }
    } else if (name === 'exttload' && input.length === 74) {
      // CurrencyDelta's slot for the caller and a currency: keccak256(caller, currency).
      const slot = `0x${word(input, 0)}`
      for (const token of tokens) {
        if (keccak256(concatHex([pad(from), pad(token)])) !== slot) continue
        checks.push({ place: call.place, who: from, said: signed(BigInt(call.output)), worked: owed.get(`${from} ${token}`)?.owes ?? 0n })
      }
    }
  }

  const visit = (call: Call) => {
    call.calls.forEach(visit)
    if (!call.undone && call.to === manager) apply(call)
  }
  visit(trace.calls[0]!)
  return { moves, checks, open: [...owed.values()].filter((d) => d.owes !== 0n) }
}
