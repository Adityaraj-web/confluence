// Every state of /activity and /maker, from the frozen record (frozen.ts) and made-up swaps. The made-up swaps are priced by
// the page's own maths, so their figures agree with each other. For the tests, the screenshots and states-log.html.
import { POSITION } from '../../src/chain/constants.ts'
import { sqrtPriceAtTick } from '../../src/chain/guard.ts'
import type { Hex } from '../../src/chain/reader.ts'
import type { MakerRead } from '../../src/maker/model.ts'
import { alonePath } from '../../src/log/alone.ts'
import type { Ev, Recorded, Slot, SwapRow } from '../../src/log/row.ts'
import type { State } from '../../src/log/store.ts'
import { books, totals } from '../../src/log/sums.ts'

// The made-up swaps go on from here: the block and time the frozen record was read at, after its last swap. Their times
// are written from HEAD_TIME, so that each stays newer than every recorded one.
export const HEAD = 67_400_788n
export const HEAD_TIME = 1_798_149_147
const TICK = 276_214
export const OTHERS = ['0x71C3b2aE40D3c5a1F6B0e9D2c8A7f4E1b3C99A0f', '0x18bE4F7cA09d2b6E3a5C8f1D7e0B4a9C6d2E44c2'] as Hex[]

const UNIT = [10n ** 6n, 10n ** 18n] as const

export interface Made {
  at: number; amount: number; zeroForOne?: boolean; status?: number; second?: number
  /** The maker's price, in ticks from the snapshot's. */
  away?: number
}

/** An exact-input swap of `amount` (in the token paid), 55% the maker's unless it was out. */
export function made(strategyHash: Hex, { at, amount, zeroForOne = true, status = 0, second = 0, away = 0 }: Made): SwapRow {
  const i = zeroForOne ? 0 : 1
  const paid = BigInt(Math.round(amount * 1e6)) * (UNIT[i] / 10n ** 6n)
  const before = { sqrtPriceX96: sqrtPriceAtTick(TICK), liquidity: POSITION.liquidity, fee: 3000 }
  const share = (percent: bigint) => (status === 0 ? (paid * percent) / 100n : 0n)
  const [first, other] = [share(55n - BigInt(second)), share(BigInt(second))]
  const poolIn = paid - first - other
  const pool = alonePath(before, zeroForOne, true, poolIn)
  // The maker sells at one price, less its fee: no slippage.
  const priceE12 = BigInt(Math.round(1.0001 ** (TICK + away)))
  const out = (given: bigint) => ((zeroForOne ? given * priceE12 : given / priceE12) * 997n) / 1000n
  const legs = [
    { strategyHash, amountIn: first, amountOut: out(first), status },
    ...(second ? [{ strategyHash: `0x${'5a'.repeat(32)}` as Hex, amountIn: other, amountOut: out(other), status: 0 }] : []),
  ]
  const makerOut = legs.reduce((sum, l) => sum + l.amountOut, 0n)
  const block = HEAD - BigInt(HEAD_TIME - at)
  return {
    block, logIndex: 1, tx: `0x${block.toString(16).padStart(64, '0')}`, timestamp: at, zeroForOne, exactIn: true,
    paid, got: pool.amount + makerOut, poolIn, poolOut: pool.amount, makerIn: first + other, makerOut, legs,
    before, sqrtPriceAfter: sqrtPriceAtTick(TICK + Math.round((zeroForOne ? -1 : 1) * 110 * (Number(poolIn) / Number(UNIT[i])) / 450)),
    filledInFull: true, clean: true, snapTick: TICK,
  }
}

export interface Fixture { state: State; record: Recorded; read: MakerRead | null }

/** The head the rows were read at: made-up swaps can be later than the record's. */
const headOf = (rows: readonly SwapRow[]) => rows.reduce((max, r) => (r.block > max ? r.block : max), HEAD)

/** The state the store would hold: these rows over the record's. */
function state(record: Recorded, over: Partial<State> = {}): State {
  const rows = over.rows ?? [...record.rows].reverse()
  return {
    rows, totals: totals(rows), events: (record.events ?? []).filter((e) => e.name.startsWith('Maker')),
    registry: record.registry, phase: 'upToDate', completeTo: { block: headOf(rows), timestamp: null }, gap: null, found: 0,
    arrived: null, whole: rows, maker: null, makerSilent: false, ...over,
  }
}

const registryEvent = (name: 'MakerEvicted' | 'MakerRegistered', at: number, slot: Slot, reason?: number): Ev => ({
  name, block: HEAD - BigInt(HEAD_TIME - at), logIndex: 0, tx: `0x${at.toString(16).padStart(64, '0')}`,
  args: { maker: slot.maker, strategyHash: slot.strategyHash, ...(reason !== undefined && { reason }), ...(name === 'MakerRegistered' && { params: slot.params }) },
})

export const ACTIVITY = [
  'Up to date', 'A swap arrives', 'Reading newer swaps', 'Not all read', 'No answer', 'The maker was out',
  'Evicted twice', 'Forty swaps', 'Two makers',
] as const
export type ActivityName = (typeof ACTIVITY)[number]

export function activity(record: Recorded, name: ActivityName): Fixture & { times: Record<string, number> } {
  const slot = record.registry[0]!
  const rows = [...record.rows].reverse()
  const swap = (m: Made) => made(slot.strategyHash, m)
  const times = { ...record.times }
  const event = (kind: 'MakerEvicted' | 'MakerRegistered', at: number, reason?: number) => {
    const e = registryEvent(kind, at, slot, reason)
    times[String(e.block)] = at
    return e
  }
  const withRows = (newer: SwapRow[], over: Partial<State> = {}) =>
    state(record, { rows: [...newer, ...rows], found: newer.length, ...over })
  const two = [swap({ at: HEAD_TIME + 99_600, amount: 500, zeroForOne: false }), swap({ at: HEAD_TIME + 96_300, amount: 1000 })]
  const states: Record<ActivityName, () => State> = {
    'Up to date': () => state(record),
    'A swap arrives': () => {
      const row = swap({ at: HEAD_TIME + 90, amount: 250 })
      return withRows([row], { arrived: row })
    },
    'Reading newer swaps': () => withRows(two, { phase: 'record', gap: two.at(-1)!.block, totals: totals(record.rows) }),
    'Not all read': () => withRows(two, { phase: 'capped', gap: two.at(-1)!.block, totals: totals(record.rows) }),
    'No answer': () => state(record, { phase: 'noAnswer', completeTo: { block: 67_400_600n, timestamp: HEAD_TIME - 188 } }),
    'The maker was out': () => withRows([
      swap({ at: HEAD_TIME + 96_300, amount: 1000, zeroForOne: false, status: 2 }), swap({ at: HEAD_TIME + 93_000, amount: 300 }),
    ]),
    'Evicted twice': () => {
      const out = [event('MakerEvicted', HEAD_TIME + 93_000, 0), event('MakerRegistered', HEAD_TIME + 93_900),
        event('MakerEvicted', HEAD_TIME + 96_300, 2), event('MakerRegistered', HEAD_TIME + 97_200)]
      return state(record, { events: [...state(record).events, ...out] })
    },
    'Forty swaps': () => withRows(Array.from({ length: 40 }, (_, j) => swap({
      at: HEAD_TIME + 887_800 - j * 31_000, amount: [1000, 100, 250, 1000, 40, 500, 1400][j % 7]!, zeroForOne: j % 3 !== 1,
      status: j % 9 === 5 ? 2 : 0,
    }))),
    'Two makers': () => withRows([swap({ at: HEAD_TIME + 90, amount: 1000, second: 20 })]),
  }
  return { state: states[name](), record, read: null, times }
}

export const MAKERS = [
  'In', 'Out, for its price', 'Out, price running', 'One direction out', 'Three makers', 'No maker', 'Forty fills',
  'Books don’t match', 'Reading',
] as const
export type MakerStateName = (typeof MAKERS)[number]

/** `maxIn` as the Lens gave it on 24 December 2026 (the design reference's figures). */
const TAKE: [bigint, bigint] = [2_067_928_057n, 1_985_548_014_975_465_827_004n]

export function maker(record: Recorded, name: MakerStateName): Fixture {
  const slot = record.registry[0]!
  const start = record.makers![slot.strategyHash.toLowerCase()]!.balances
  // Forty-four swaps after the record's, newest first, their prices to both sides of the opening one.
  const forty = Array.from({ length: 44 }, (_, j) => {
    const amount = [1000, 100, 250, 1000, 500][j % 5]!
    return made(slot.strategyHash, {
      at: HEAD_TIME + 800 + j * 52_000, amount, zeroForOne: j % 2 === 0, status: j % 11 === 7 ? 2 : 0,
      away: (j % 2 ? 1 : -1) * Math.round(amount * 0.055 + ((j * 37) % 22)),
    })
  }).reverse()
  const missed = [made(slot.strategyHash, { at: HEAD_TIME + 105_000, amount: 500, status: 2 }),
    made(slot.strategyHash, { at: HEAD_TIME + 101_400, amount: 1000, status: 2 })]
  const newer = name === 'Forty fills' ? forty : name === 'Out, for its price' ? missed : []
  const rows = [...newer, ...[...record.rows].reverse()]
  const should = books(start, slot.strategyHash, rows).should
  const others: Slot[] = OTHERS.map((maker, i) => ({ ...slot, maker, strategyHash: `0x${`${i + 1}b`.repeat(32)}` as Hex }))
  const registry = name === 'No maker' ? [] : name === 'Three makers' ? [slot, ...others] : [slot]
  const status: [number, number] = name === 'Out, for its price' ? [2, 2] : name === 'Out, price running' ? [3, 3]
    : name === 'One direction out' ? [0, 4] : [0, 0]
  const read: MakerRead | null = name === 'Reading' ? null : {
    block: headOf(rows),
    registry,
    limits: registry.map((s) => ({ strategyHash: s.strategyHash, in: [status[0] ? 0n : TAKE[0], status[1] ? 0n : TAKE[1]], status })),
    balances: Object.fromEntries(registry.map((s) => [s.strategyHash.toLowerCase(),
      [should[0] + (name === 'Books don’t match' ? 25_000_000n : 0n), should[1]] as [bigint, bigint]])),
    sqrtPriceX96: sqrtPriceAtTick(name === 'Out, for its price' ? 275_981 : TICK),
  }
  return { state: state(record, { rows, registry, maker: read }), record, read }
}
