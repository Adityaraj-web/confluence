// The browser port of the exact-input split against the recorded swaps, the reference model's vectors, the Lens (60
// states saved by test/fixtures/p304/make.ts) and itself (the level the drawing shows).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { MAKER, POSITION, STRATEGY, TOKENS } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { filledLegs, readRecord, type RecordFile } from '../src/log/row.ts'
import { books } from '../src/log/sums.ts'
import { basinsOf } from '../src/lab/basins.ts'
import { fromSwap } from '../src/lab/model.ts'
import { LAB_MAKERS, MAKER_PARAMS, overrides, strategyHash } from '../src/lab/state.ts'
import { solve, split, tickAt, type LabState, type Venue } from '../src/lab/split.ts'
import { FROZEN_FILE, frozenRecord } from './fixtures/frozen.ts'

const json = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
const exactInWithMaker = frozenRecord.rows.filter((r) => r.exactIn && filledLegs(r.legs).length > 0)

describe('test_P304_splitRecorded', () => {
  it('the four recorded exact-input swaps with a maker’s part: legs, pool part and price after, to the wei', () => {
    assert.equal(exactInWithMaker.length, 4)
    for (const row of exactInWithMaker) {
      const from = fromSwap(frozenRecord, row.tx)
      assert.ok(from, `${row.tx}: not suitable`)
      const s = split(from.state)
      assert.deepEqual(s.legs.map((l) => [l.amountIn, l.amountOut, l.status]), row.legs.map((l) => [l.amountIn, l.amountOut, l.status]), row.tx)
      assert.deepEqual([s.paid, s.got, s.poolIn, s.poolOut, s.sqrtPriceAfter],
        [row.paid, row.got, row.poolIn, row.poolOut, row.sqrtPriceAfter], row.tx)
    }
  })
  it('a swap that does not qualify opens no state', () => {
    const exactOut = frozenRecord.rows.find((r) => !r.exactIn)!
    const noMaker = frozenRecord.rows.find((r) => r.legs.length === 0)!
    for (const tx of [exactOut.tx, noMaker.tx, `0x${'ab'.repeat(32)}` as Hex]) assert.equal(fromSwap(frozenRecord, tx), null, tx)
  })
  it('another depth, unread ticks, or a result the port does not give: not suitable', () => {
    const tx = exactInWithMaker[0]!.tx
    const spoil = (change: (e: RecordFile['events'][number]) => void) => {
      const file = structuredClone(FROZEN_FILE)
      change(file.events.find((e) => e.tx === tx && e.name === 'ConfluenceSwap')!)
      return fromSwap(readRecord(file), tx)
    }
    assert.ok(spoil(() => {}))
    assert.equal(spoil((e) => { (e.args as { liquidity: string }).liquidity = String(POSITION.liquidity + 1n) }), null, 'depth')
    assert.equal(spoil((e) => { e.pool!.clean = false }), null, 'ticks')
    assert.equal(spoil((e) => { const [leg] = (e.args as { legs: { amountOut: string }[] }).legs; leg!.amountOut = String(BigInt(leg!.amountOut) + 1n) }), null, 'result')
  })
})

interface Case { name: string; mode?: string; amount: string; alloc: string[]; venues: Record<'x' | 'y' | 'cap', string>[] & { feeE9: number }[] }
const venue = (v: { x: string; y: string; cap: string; feeE9: number }): Venue =>
  ({ x: BigInt(v.x), y: BigInt(v.y), cap: BigInt(v.cap), feeE9: BigInt(v.feeE9) })

describe('test_P304_splitVectors', () => {
  const vectors = <T>(name: string) => json<{ cases: T[] }>(`../../contracts/test/vectors/${name}.json`).cases
  it('every exact-input case of the reference model, equal', () => {
    // The committed v1 demo vectors are a real-number closed form, which the contracts match within amount / 1e9
    // (test_V201_matchesV1DemoClosedForm). The port is held to the reference model's integer solve of the same
    // inputs, which SplitMath mirrors to the wei (test/fixtures/p304/make.ts).
    const integers = json<{ name: string; alloc: string[] }[]>('./fixtures/p304/v1-demo.json')
    let cases = 0
    for (const file of ['split_2v', 'split_3v', 'split_caps'])
      for (const c of vectors<Case>(file).filter((c) => c.mode === 'in')) {
        const got = solve(c.venues.map((v) => venue(v as never)), BigInt(c.amount))
        assert.deepEqual(got, c.alloc.map(BigInt), c.name)
        cases++
      }
    type Demo = { name: string; amount: string; closedForm: { allocPool: string; allocPriya: string }; poolVenue: { x: string; y: string; capIn: string; feeE9: number }; priya: { x: string; y: string; cap: string; feeE9: number } }
    for (const c of vectors<Demo>('v1_demo')) {
      const got = solve([venue({ ...c.poolVenue, cap: c.poolVenue.capIn }), venue({ ...c.priya, cap: c.priya.cap })], BigInt(c.amount))
      assert.deepEqual(got, integers.find((i) => i.name === c.name)!.alloc.map(BigInt), c.name)
      // And, as the contracts' own test does, within amount / 1e9 of the closed form.
      const off = got[1]! - BigInt(c.closedForm.allocPriya)
      assert.ok((off < 0n ? -off : off) <= BigInt(c.amount) / 1_000_000_000n, c.name)
      cases++
    }
    assert.equal(cases, 30)
  })
})

interface Saved {
  state: { zeroForOne: boolean; amount: string; sqrtPriceX96: string; liquidity: string; bandBps: number; makers: { x: string; y: string }[] }
  emaTickX: string | null
  lens: { totalIn: string; totalOut: string; poolIn: string; poolOut: string; poolOnlyOut: string; legs: { amountIn: string; amountOut: string; status: number }[] }
}
const toState = (s: Saved['state']): LabState => ({
  ...s, amount: BigInt(s.amount), sqrtPriceX96: BigInt(s.sqrtPriceX96), liquidity: BigInt(s.liquidity),
  makers: s.makers.map((m) => ({ x: BigInt(m.x), y: BigInt(m.y) })),
})

describe('test_P304_splitLens', () => {
  const saved = json<Saved[]>('./fixtures/p304/lens.json')
  it('60 states saved with the Lens’s answers: totals, every leg and status, pool alone, 0 wei', () => {
    assert.equal(saved.length, 60)
    const statuses = new Set<number>()
    const directions = new Set<boolean>()
    saved.forEach(({ state, emaTickX, lens }, i) => {
      const s = split(toState(state), emaTickX === null ? undefined : BigInt(emaTickX))
      const legs = s.legs.map((l) => ({ amountIn: String(l.amountIn), amountOut: String(l.amountOut), status: l.status }))
      assert.deepEqual({ totalIn: String(s.paid), totalOut: String(s.got), poolIn: String(s.poolIn), poolOut: String(s.poolOut), poolOnlyOut: String(s.poolOnlyOut), legs },
        lens, `state ${i}`)
      for (const l of s.legs) statuses.add(l.status)
      directions.add(state.zeroForOne)
    })
    assert.deepEqual([...statuses].sort(), [0, 2, 3, 4, 5, 8])
    assert.equal(directions.size, 2)
  })
})

/** A seeded generator, so that every run sees the same states. */
function seeded(seed: bigint) {
  return (n: number) => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n)
    return Number((seed >> 33n) % BigInt(n))
  }
}

const OPEN = 79228162514264337593543950336000000n

describe('test_P304_level', () => {
  it('used basins under their lids share a level, each area is its amount, and the figures add up', () => {
    const rnd = seeded(3n)
    const skipped: Record<string, number> = {}
    let checked = 0
    for (let i = 0; i < 500; i++) {
      const zeroForOne = rnd(2) === 0
      const unit = 10n ** BigInt(TOKENS[zeroForOne ? 0 : 1].decimals)
      const state: LabState = {
        zeroForOne, amount: BigInt(50 + rnd(9950)) * unit, sqrtPriceX96: OPEN,
        liquidity: POSITION.liquidity * BigInt(200 + rnd(4800)) / 1000n, bandBps: 50 * (1 + rnd(10)),
        makers: Array.from({ length: rnd(4) }, () => {
          const stock = BigInt(5_000 + rnd(295_000))
          return { x: stock * 10n ** 6n, y: stock * 10n ** 18n }
        }),
      }
      const s = split(state)
      assert.equal(s.paid, s.poolIn + s.legs.reduce((t, l) => t + l.amountIn, 0n), 'paid')
      assert.equal(s.got, s.poolOut + s.legs.reduce((t, l) => t + l.amountOut, 0n), 'got')
      const why = s.legs.some((l) => l.status === 8) ? 'the maker’s part was dropped (status 8)'
        : s.secondDrop ? 'a second drop round, not solved again' : null
      if (why) {
        skipped[why] = (skipped[why] ?? 0) + 1
        continue
      }
      checked++
      const used = basinsOf(state, s).filter((b) => b.amount > 0)
      const level = used.filter((b) => !b.atLid).map((b) => b.level)
      for (const l of level) assert.ok(Math.abs(l / level[0]! - 1) < 1e-8, `state ${i}: levels ${level.join(' ')}`)
      for (const b of used) {
        const area = b.width * (b.level - b.floor)
        assert.ok(Math.abs(area / b.amount - 1) < 1e-4, `state ${i}: an area of ${area} for ${b.amount}`)
        // A lid holds: nothing stands above it.
        assert.ok(b.level <= b.lid * (1 + 1e-9), `state ${i}: over its lid`)
      }
      for (const b of used.filter((b) => b.atLid)) assert.ok(!level.length || b.level <= level[0]! * (1 + 1e-8), `state ${i}: a lid above the water`)
    }
    console.log(`level: ${checked} states checked, skipped ${JSON.stringify(skipped)}`)
    assert.ok(checked >= 400, `only ${checked} checked`)
  })
})

describe('test_P304_overrides', () => {
  const chain = json<{ state: Saved['state']; anchor: { block: string; timestamp: number; snapTick: number; emaTickX: string }; words: Record<string, Record<string, Hex>>; balances: Record<string, string> }>('./fixtures/p304/chain.json')
  it('the live strategy’s hash', () => {
    const [slot] = frozenRecord.registry
    assert.equal(strategyHash(MAKER, slot!.params), STRATEGY)
    assert.deepEqual({ ...slot!.params, bandBps: undefined }, { ...MAKER_PARAMS, bandBps: undefined }, 'the lab makers’ rules')
  })
  it('the live state through state.ts gives the slots and words read from the chain', () => {
    const { anchor } = chain
    const got = overrides(toState(chain.state), {
      makers: [MAKER], anchor: { block: BigInt(anchor.block), timestamp: anchor.timestamp, snapTick: anchor.snapTick, emaTickX: BigInt(anchor.emaTickX) },
    })
    let [compared, balances] = [0, 0]
    for (const [address, words] of Object.entries(chain.words)) {
      const set = got[address as Hex]!
      const slots: Record<string, Hex> = (set.state ?? set.stateDiff)!
      const held = chain.balances[address]
      Object.entries(words).forEach(([slot, value], i) => {
        assert.ok(slot in slots, `${address}: the lab writes no slot ${slot}`)
        // A maker's wallet may hold more than its strategy's balance, which is what the lab's maker is given: the
        // token's balance slot is checked against `balanceOf`.
        if (held !== undefined && i === 0) {
          assert.equal(BigInt(value), BigInt(held), `${address}: not the balance slot`)
          balances++
        } else {
          assert.equal(slots[slot], value, `${address} ${slot}`)
          compared++
        }
      })
    }
    // Pool: slot0, liquidity, two ticks, two bitmap words; hook: anchor, length, three of the maker; Aqua two;
    // each token: the maker's allowance, and its balance.
    assert.deepEqual([compared, balances], [6 + 5 + 2 + 2, 2])
  })
  it('the lab’s makers are addresses with no key, and the pool’s storage is replaced, not patched', () => {
    assert.equal(new Set(LAB_MAKERS).size, LAB_MAKERS.length)
    const got = overrides(toState(chain.state))
    const manager = Object.entries(got).filter(([, v]) => v.state)
    assert.equal(manager.length, 1)
    assert.equal(Object.keys(manager[0]![1].state!).length, 6)
  })
  it('tickAt is the tick of a price', () => {
    assert.equal(tickAt(OPEN), 276_324)
  })
  it('the books of a swap are the maker’s balances before it', () => {
    const row = exactInWithMaker.at(-1)!
    const brought = frozenRecord.makers[STRATEGY]!
    const [x, y] = books(brought.balances, STRATEGY, frozenRecord.rows, row.block - 1n).should
    assert.deepEqual(fromSwap(frozenRecord, row.tx)!.state.makers, [{ x, y }])
  })
})
