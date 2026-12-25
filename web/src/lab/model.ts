// Where the lab starts and what each control changes. It opens on the 21 December swap, or on a recorded swap's own
// state: the pool from its log, the makers' balances from the record up to the block before, its amount and direction,
// only when the port reproduces that swap to the wei (D-152). Every figure is the chain's own unit, so a swap opened
// from the record keeps its own until the visitor changes that control. Pure.
import { POSITION, TOKENS } from '../chain/constants.ts'
import { parseAmount, trimmed } from '../chain/format.ts'
import type { Hex } from '../chain/reader.ts'
import { filledLegs, type Recorded, type SwapRow } from '../log/row.ts'
import { books } from '../log/sums.ts'
import { MAKER_PARAMS, segments, split, tickAt, type LabState } from './split.ts'

export const MAX_MAKERS = 3

export function fromSwap(record: Recorded, tx: Hex): { state: LabState; row: SwapRow } | null {
  // A transaction with several swaps: the first (D-119).
  const row = record.rows.find((r) => r.tx === tx)
  if (!row?.before || !row.exactIn || row.clean !== true || filledLegs(row.legs).length === 0) return null
  const { sqrtPriceX96, liquidity } = row.before
  if (liquidity !== POSITION.liquidity || tickAt(sqrtPriceX96) !== row.snapTick) return null
  if (row.legs.length > MAX_MAKERS) return null

  const limits = new Set<number>()
  const makers: LabState['makers'] = []
  for (const leg of row.legs) {
    const brought = record.makers?.[leg.strategyHash]
    const joined = record.events?.find((e) => e.name === 'MakerRegistered' && e.args.strategyHash === leg.strategyHash)
    const params = joined?.name === 'MakerRegistered' ? joined.args.params : undefined
    // The lab offers one limit and the live maker's other rules (D-141).
    if (!brought || !params || params.feeE9 !== MAKER_PARAMS.feeE9 || params.driftTicks !== MAKER_PARAMS.driftTicks
      || !params.exclusive) return null
    limits.add(params.bandBps)
    const [x, y] = books(brought.balances, leg.strategyHash, record.rows, row.block - 1n).should
    makers.push({ x, y })
  }
  const [bandBps] = limits
  if (limits.size !== 1 || bandBps === undefined) return null

  const state = { zeroForOne: row.zeroForOne, amount: row.paid, sqrtPriceX96, liquidity, bandBps, makers }
  const s = split(state)
  const same = s.paid === row.paid && s.got === row.got && s.sqrtPriceAfter === row.sqrtPriceAfter
    && s.legs.every((l, i) => l.amountIn === row.legs[i]!.amountIn && l.amountOut === row.legs[i]!.amountOut && l.status === row.legs[i]!.status)
  return same ? { state, row } : null
}

// ------------------------------------------------------------------------------------------------- what the lab holds

export interface Holding { x: bigint; y: bigint }
export interface LabMaker extends Holding {
  /** Its own for as long as it is there: a name for its slider, its focus and its water's ripples. */
  id: number
  /** What it started with: the price its stock is scaled at, and the ends of its slider. */
  base: Holding
}
export interface Lab extends Omit<LabState, 'makers'> { makers: LabMaker[] }
export interface Start {
  lab: Lab
  /** The swap's own time; null for the opening state. */
  timestamp: number | null
}

/** The pool as it opened: 1 mUSDC for 1 mMUMB. A test keeps it equal to the record. */
const OPEN_SQRT_PRICE = (1n << 96n) * 1_000_000n
/** What an added maker has to give, in whole tokens: the live maker's opening stock. */
const NEW_STOCK = 100_000n

const unit = (token: 0 | 1) => 10n ** BigInt(TOKENS[token].decimals)
/** The token paid in and the token paid out. */
export const tokenIn = (lab: { zeroForOne: boolean }): 0 | 1 => (lab.zeroForOne ? 0 : 1)
export const tokenOut = (lab: { zeroForOne: boolean }): 0 | 1 => (lab.zeroForOne ? 1 : 0)
/** What a maker holds of the token paid out: what its slider sets. */
const stockOf = (zeroForOne: boolean, h: Holding) => (zeroForOne ? h.y : h.x)
/** To the nearest whole token. */
const whole = (amount: bigint, token: 0 | 1) => Number((amount + unit(token) / 2n) / unit(token))

const asMaker = (id: number, { x, y }: Holding): LabMaker => ({ id, x, y, base: { x, y } })
const labOf = (state: LabState): Lab => ({ ...state, makers: state.makers.map((m, i) => asMaker(i + 1, m)) })
export const stateOf = (lab: Lab): LabState => ({ ...lab, makers: lab.makers.map(({ x, y }) => ({ x, y })) })

export const opening = (): Start => ({
  lab: labOf({
    zeroForOne: true, amount: 1_000n * unit(0), sqrtPriceX96: OPEN_SQRT_PRICE, liquidity: POSITION.liquidity,
    bandBps: 200, makers: [{ x: NEW_STOCK * unit(0), y: NEW_STOCK * unit(1) }],
  }),
  timestamp: null,
})

export function startFrom(record: Recorded, tx: Hex): Start | null {
  const found = fromSwap(record, tx)
  return found && { lab: labOf(found.state), timestamp: found.row.timestamp }
}

// ------------------------------------------------------------------------------------------------- the controls

/** What the pool can give from its price to its end, at this depth. */
function poolGive(lab: Lab, liquidity: bigint) {
  return segments({ ...stateOf(lab), liquidity }, 1n << 255n).reduce((sum, s) => sum + s.capOut, 0n)
}

/** What each basin can give, in whole tokens of what is paid out: what stands on its slider. */
export function holdsOf(lab: Lab) {
  const out = tokenOut(lab)
  return { pool: whole(poolGive(lab, lab.liquidity), out), makers: lab.makers.map((m) => whole(stockOf(lab.zeroForOne, m), out)) }
}

export const withAmount = (lab: Lab, amount: bigint): Lab => ({ ...lab, amount })
export const withBand = (lab: Lab, bandBps: number): Lab => ({ ...lab, bandBps })

/** The pool deep enough to give `tokens`. At the start's own figure, the start's own liquidity. */
export function withDepth(lab: Lab, start: Lab, tokens: number): Lab {
  const give = poolGive(start, start.liquidity)
  if (tokens === whole(give, tokenOut(start))) return { ...lab, liquidity: start.liquidity }
  return { ...lab, liquidity: (start.liquidity * BigInt(tokens) * unit(tokenOut(lab))) / give }
}

/** A maker with `tokens` to give, at the price it started at. */
export function withStock(lab: Lab, id: number, tokens: number): Lab {
  const scaled = (maker: LabMaker): LabMaker => {
    const stock = stockOf(lab.zeroForOne, maker.base)
    if (tokens === whole(stock, tokenOut(lab))) return { ...maker, ...maker.base }
    const to = BigInt(tokens) * unit(tokenOut(lab))
    const at = (held: bigint) => (held * to) / stock
    return { ...maker, x: at(maker.base.x), y: at(maker.base.y) }
  }
  return { ...lab, makers: lab.makers.map((m) => (m.id === id ? scaled(m) : m)) }
}

export const takeOut = (lab: Lab, id: number): Lab => ({ ...lab, makers: lab.makers.filter((m) => m.id !== id) })

/** 100,000 to give, at the price the start's first maker had; with no maker at the start, at the pool's. */
export function addMaker(lab: Lab, start: Lab): Lab {
  if (lab.makers.length >= MAX_MAKERS) return lab
  const stock = NEW_STOCK * unit(tokenOut(lab))
  const price = start.makers[0]?.base
  const square = start.sqrtPriceX96 * start.sqrtPriceX96
  const holding = lab.zeroForOne
    ? { x: price ? (price.x * stock) / price.y : (stock << 192n) / square, y: stock }
    : { x: stock, y: price ? (price.y * stock) / price.x : (stock * square) >> 192n }
  const id = 1 + lab.makers.reduce((most, m) => Math.max(most, m.id), 0)
  return { ...lab, makers: [...lab.makers, asMaker(id, holding)] }
}

/** Whether the pool, the makers or the limit differ from where the lab opened. The amount is not a change of the pool. */
export const moved = (lab: Lab, start: Lab) =>
  lab.liquidity !== start.liquidity || lab.bandBps !== start.bandBps || lab.makers.length !== start.makers.length
  || lab.makers.some((m, i) => m.x !== start.makers[i]!.x || m.y !== start.makers[i]!.y)

// ------------------------------------------------------------------------------------------------- a slider's values

/** The values a slider can give, in whole tokens. */
export interface Values { min: number; max: number; step(value: number): number }

const snapped = (value: number, step: number) => Math.round(value / step) * step

/** 50 to 10,000 of what is paid. */
export const amountValues: Values = { min: 50, max: 10_000, step: (v) => (v < 1_000 ? 10 : v < 3_000 ? 50 : 100) }

/** The pool from 0.2 to 5 times what it gave at the start. */
export function depthValues(give: number): Values {
  return { min: snapped(0.2 * give, 100), max: snapped(5 * give, 100), step: () => 100 }
}

/** A maker from 0.05 to 3 times what it had at the start. */
export function stockValues(stock: number): Values {
  const step = (v: number) => (v < 20_000 ? 1_000 : 5_000)
  return { min: snapped(0.05 * stock, step(0.05 * stock)), max: snapped(3 * stock, step(3 * stock)), step }
}

export function nearest(values: Values, value: number): number {
  return Math.min(values.max, Math.max(values.min, snapped(value, values.step(value))))
}

/** The value `times` presses of an arrow key away, from a value that need not be one of the slider's. */
export function stepFrom(values: Values, value: number, direction: 1 | -1, times = 1): number {
  let at = value
  for (let i = 0; i < times; i++) {
    if (direction > 0) {
      const step = values.step(at)
      at = at < values.min ? values.min : Math.max(at, Math.min(values.max, (Math.floor(at / step) + 1) * step))
    } else {
      // The step that holds just below the value: at a boundary, the finer one.
      const step = values.step(at - 1e-6)
      at = at > values.max ? values.max : Math.min(at, Math.max(values.min, (Math.ceil(at / step) - 1) * step))
    }
  }
  return at
}

const PLACES = 1_000
/** Where the thumb stands, 0 to 1,000: the logarithm of the value, held at the ends. */
export function positionOf({ min, max }: Values, value: number): number {
  return Math.round(PLACES * Math.min(1, Math.max(0, Math.log(value / min) / Math.log(max / min))))
}
export const valueAt = (values: Values, position: number) =>
  nearest(values, values.min * (values.max / values.min) ** (position / PLACES))

// ------------------------------------------------------------------------------------------------- the amount as text

/** All of the amount: nothing of a recorded swap's is left off. */
export const amountText = (lab: Lab) => {
  const { decimals } = TOKENS[tokenIn(lab)]
  return trimmed(lab.amount, decimals, decimals)
}

/** What a typed amount means: held to the slider's two ends. Null: not an amount. */
export function typed(text: string, lab: Lab): { amount: bigint; inRange: boolean } | null {
  const amount = parseAmount(text, TOKENS[tokenIn(lab)].decimals)
  if (amount === null) return null
  const one = unit(tokenIn(lab))
  const [low, high] = [BigInt(amountValues.min) * one, BigInt(amountValues.max) * one]
  const held = amount < low ? low : amount > high ? high : amount
  return { amount: held, inRange: held === amount }
}

/** The one limit of the makers: 0.5% to 5%, in basis points. */
export const limitValues: Values = { min: 50, max: 500, step: () => 50 }
