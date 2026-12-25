// The seven steps of a swap, found in its trace by address and selector, never by position, with the figures each
// one states (P3-04). Every place is in exactly one step, and the steps' gas adds up to the PoolManager's `unlock`
// call. Null: the trace does not fit (another router, several swaps), and there are no steps.
import { decodeFunctionData, decodeFunctionResult, encodeAbiParameters, keccak256, parseAbiParameters } from 'viem'
import { bandGuardAbi } from '../abi/bandGuard.ts'
import { hookReadAbi } from '../abi/hook.ts'
import { AQUA, HOOK, POOL_ID, POOL_MANAGER, ROUTER, UNIVERSAL_ROUTER } from '../chain/constants.ts'
import { awayBps, bandAt, execPrice } from '../chain/guard.ts'
import type { Hex } from '../chain/reader.ts'
import { debtsOf, uintAt, word, type Debts } from './debts.ts'
import { FUNCTIONS, GUARD_ERRORS } from './names.ts'
import { PM_SWAP, UNLOCK, type Call, type Trace } from './trace.ts'

export type StepId = 'ask' | 'plan' | 'borrow' | 'guard' | 'pays' | 'back' | 'pool' | 'settle'
/** `stretches`: first and last place, both inside. */
export interface Step { id: StepId; stretches: [number, number][]; gas: bigint }

export interface Fill {
  /** The router's `swap`. */
  call: Call
  ok: boolean
  maker: Hex
  /** What the leg took in and gave; for a refused one, what was asked of it and 0. */
  amountIn: bigint
  amountOut: bigint
  /** The plan's figure for this leg, in the swap's own amount: the router's `amount`. */
  planned: bigint
  /** The fill's price against the opening price, as the guard saw it, in bps; null if the guard was not reached. */
  awayBps: number | null
  bandBps: number
  /** The guard's error, when it is the guard that refused. */
  refusal: string | null
}

export interface Swap {
  zeroForOne: boolean
  exactIn: boolean
  /** The swap's own amount: the input for exact input, the output for exact output. */
  asked: bigint
  /** What the hook took from the PoolManager for the fills. */
  borrowed: bigint
  /** What the trader paid and got. */
  paid: bigint
  got: bigint
  fills: Fill[]
  steps: Step[]
  debts: Debts
}

const hook = HOOK.toLowerCase()
const manager = POOL_MANAGER.toLowerCase()
const named = (call: Call, name: string) => FUNCTIONS[call.selector]?.startsWith(`${name}(`) === true
const within = (call: Call, out: Call[] = []): Call[] => {
  for (const c of call.calls) {
    out.push(c)
    within(c, out)
  }
  return out
}

/** The id of the pool a swap's input names: the hash of the key's five words. */
function poolOf(input: Hex) {
  const key = [0, 1, 2, 3, 4].map((i) => BigInt(`0x${word(input, i)}`))
  return keccak256(encodeAbiParameters(parseAbiParameters('uint256,uint256,uint256,uint256,uint256'), key as [bigint, bigint, bigint, bigint, bigint]))
}

/** The guard's own call: the amounts it was given and the anchor it read, through guard.ts. */
function guardOf(router: Call, zeroForOne: boolean) {
  const guard = within(router).find((c) => named(c, 'extruction'))
  const anchor = guard && within(guard).find((c) => named(c, 'anchorOfX'))
  // A refused fill undoes the guard's frame; what it read in it still stands as it was answered.
  if (!guard || !anchor || anchor.error !== undefined) return null
  const args = decodeFunctionData({ abi: bandGuardAbi, data: guard.input }).args as readonly unknown[]
  const registers = args[3] as { amountIn: bigint; amountOut: bigint }
  // BandGuardArgs: pool manager, two tokens, fee, spacing, hooks, then the band in two bytes.
  const bandBps = Number(`0x${(args[4] as Hex).slice(2 + 2 * 86, 2 + 2 * 88)}`)
  const [snapTick] = decodeFunctionResult({ abi: hookReadAbi, functionName: 'anchorOfX', data: anchor.output })
  if (registers.amountIn === 0n || registers.amountOut === 0n) return { bandBps, awayBps: null }
  const band = bandAt(snapTick, bandBps)
  return { bandBps, awayBps: awayBps(band, execPrice(band, zeroForOne, registers.amountIn, registers.amountOut)) }
}

function fillOf(call: Call, approval: Call, zeroForOne: boolean): Fill {
  const inner = within(call)
  const pull = inner.find((c) => c.to === AQUA.toLowerCase() && named(c, 'pull') && !c.undone)
  const push = inner.find((c) => c.to === AQUA.toLowerCase() && named(c, 'push') && !c.undone)
  // router.swap(order, tokenIn, tokenOut, amount, takerData): the order starts with its maker.
  const order = Number(uintAt(call.input, 0)) / 32
  const maker = `0x${word(call.input, order).slice(24)}` as Hex
  const failed = call.output.slice(0, 10)
  const guard = guardOf(call, zeroForOne)
  return {
    call, ok: !call.undone, maker, planned: uintAt(call.input, 3),
    // A refused fill moved nothing. What was asked of it is what the hook approved: the gross input in both modes,
    // where the router's own `amount` is the output for exact output.
    amountIn: call.undone ? uintAt(approval.input, 1) : push ? uintAt(push.input, 4) : 0n,
    amountOut: !call.undone && pull ? uintAt(pull.input, 3) : 0n,
    awayBps: guard?.awayBps ?? null, bandBps: guard?.bandBps ?? 0,
    refusal: call.undone ? GUARD_ERRORS[failed] ?? null : null,
  }
}

export function stepsOf(trace: Trace): Swap | null {
  const root = trace.calls[0]!
  const unlocks = trace.calls.filter((c) => c.to === manager && c.selector === UNLOCK)
  const swaps = trace.calls.filter((c) => c.to === manager && c.selector === PM_SWAP)
  const [unlock] = unlocks
  const [swap] = swaps
  if (root.to !== UNIVERSAL_ROUTER.toLowerCase() || unlocks.length !== 1 || swaps.length !== 1) return null
  if (!unlock || !swap || swap.pool === undefined || poolOf(swap.input) !== POOL_ID.toLowerCase()) return null

  const before = swap.calls.find((c) => c.to === hook && named(c, 'beforeSwap'))
  const inHook = before?.calls ?? []
  const plan = inHook.find((c) => named(c, 'planExactIn') || named(c, 'planExactOut'))
  const take = inHook.find((c) => c.to === manager && named(c, 'take'))
  const routers = inHook.filter((c) => c.to === ROUTER.toLowerCase() && named(c, 'swap'))
  const zeroForOne = uintAt(swap.input, 5) === 1n
  const specified = BigInt.asIntN(256, uintAt(swap.input, 6))
  const exactIn = specified < 0n
  // The approval before each fill: the hook's last `approve` ahead of the router's call.
  const approvals = routers.map((r) => inHook.findLast((c) => named(c, 'approve') && c.place < r.place)!)
  const fills = routers.map((r, i) => fillOf(r, approvals[i]!, zeroForOne))

  const stretches = new Map<StepId, [number, number][]>()
  const add = (id: StepId, from: number, to: number) => {
    if (!stretches.has(id)) stretches.set(id, [])
    if (to >= from) stretches.get(id)!.push([from, to])
  }
  const pool = swap.pool
  add('ask', 0, (plan?.place ?? pool) - 1)
  if (plan) add('plan', plan.place, (take?.place ?? pool) - 1)
  if (take) add('borrow', take.place, (approvals[0]?.place ?? pool) - 1)
  const allRefused = fills.length > 0 && fills.every((f) => !f.ok)
  fills.forEach((fill, i) => {
    const start = approvals[i]!.place
    const next = approvals[i + 1]?.place ?? pool
    const pull = within(fill.call).find((c) => c.to === AQUA.toLowerCase() && named(c, 'pull') && !c.undone)
    if (fill.ok && pull) {
      add('guard', start, pull.place - 1)
      add('pays', pull.place, next - 1)
    } else if (allRefused && i === fills.length - 1) {
      add('guard', start, fill.call.end)
      add('back', fill.call.end + 1, pool - 1)
    } else if (!fill.ok && !allRefused) {
      // Refused among fills that went on: the stretch ends with its own approval's reset. What the hook does after the
      // last one (it pays back what did not fill and pays in what did) is Maker pays (D-156).
      const reset = inHook.find((c) => named(c, 'approve') && c.place > fill.call.place)!
      add('guard', start, reset.end)
      add('pays', reset.end + 1, next - 1)
    } else add('guard', start, next - 1)
  })
  add('pool', pool, swap.end)
  add('settle', swap.end + 1, trace.places - 1)

  const steps: Step[] = [...stretches].filter(([, list]) => list.length > 0).map(([id, list]) => ({ id, stretches: list, gas: 0n }))
  const stepAt = (place: number) => steps.find((s) => s.stretches.some(([a, b]) => place >= a && place <= b))!
  // A call's own gas goes to the step it starts in; the swap's own is the pool's. Calls outside `unlock` keep their
  // places and add no gas (D-145).
  for (const call of [unlock, ...within(unlock)])
    (call === swap ? stepAt(pool) : stepAt(call.place)).gas += call.ownGas

  const debts = debtsOf(trace)
  // The router pays in and takes out for the trader.
  const sum = (why: 'settle' | 'take') => debts.moves
    .filter((m) => m.who === root.to && m.why === why)
    .reduce((total, m) => total + (m.by < 0n ? -m.by : m.by), 0n)
  return {
    zeroForOne, exactIn, asked: exactIn ? -specified : specified, borrowed: take ? uintAt(take.input, 2) : 0n,
    paid: sum('settle'), got: sum('take'), fills, steps, debts,
  }
}
