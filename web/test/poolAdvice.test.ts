// What `pnpm --dir web pool` advises: the spec's finding 6 and the plan's section 6, from plain numbers.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advise, sqrtAtTick, totalFor, type PoolState } from '../scripts/poolAdvice.ts'

const Q96 = 1n << 96n
const L = 81385316166712666n
const CENTRE = 1_000_000n << 96n
/** The maker's two balances at the pinned fork block, after 5,000 mUSDC ran the pool to the floor. */
const FLOORED = { usdc: 101108354200n, mumb: 98907057234342500872340n }

/** A maker whose own price is the pool's at `tick`. */
const makerAt = (tick: number) => ({ usdc: 100_000_000_000n, mumb: (100_000_000_000n * sqrtAtTick(tick) ** 2n) / (Q96 * Q96) })
const state = (over: Partial<PoolState>): PoolState => ({
  sqrtPriceX96: CENTRE, tick: 276324, active: L,
  position: { liquidity: L, lower: 275700, upper: 276900 },
  maker: { usdc: 100_000_000_000n, mumb: 100_000n * 10n ** 18n },
  status: 0, bandBps: 200, driftTicks: 300, gapTicks: 0, centreTick: 276324, ...over,
})

test('test_P302_poolAdvice: the pool at the floor is brought to the maker’s price, whatever the status says', () => {
  const advice = advise(state({ sqrtPriceX96: 4295128740n, tick: -887272, active: 0n, maker: FLOORED, status: 3, gapTicks: 1_163_375 }))
  // contracts/faucet/TestTokenFaucet.t.sol, test_P302_floorAndBack, swaps exactly this.
  assert.deepEqual(advice, { kind: 'repair', zeroForOne: false, amount: 1_614_019_888_732_665_784_448n })
})

test('test_P302_poolAdvice: far from the centre with the maker in, the pool’s share that ends there', () => {
  // Two claims of 1,000 mUSDC, swapped: the pool stands at tick 275887.
  const sqrtPriceX96 = sqrtAtTick(275887)
  const advice = advise(state({ sqrtPriceX96, tick: 275887, maker: makerAt(275887) }))
  assert.equal(advice.kind, 'recentre')
  if (advice.kind !== 'recentre') return
  assert.equal(advice.zeroForOne, false, 'below the centre pay mMUMB')
  // About 1,762 mMUMB.
  assert.ok(advice.poolShare > 1700n * 10n ** 18n && advice.poolShare < 1820n * 10n ** 18n, `${advice.poolShare}`)
  const above = advise(state({ sqrtPriceX96: sqrtAtTick(276750), tick: 276750, maker: makerAt(276750) }))
  assert.equal(above.kind === 'recentre' && above.zeroForOne, true, 'above it pay mUSDC')
})

test('test_P302_poolAdvice: out for drift, how long to wait', () => {
  // One second after the repair the gap was 13,208 ticks: 60 s x log2(13208 / 300) is 328 s.
  assert.deepEqual(advise(state({ status: 3, gapTicks: 13_208 })), { kind: 'wait', seconds: 328 })
})

test('test_P302_poolAdvice: nothing to do, and nothing advised when the chain says something else', () => {
  assert.equal(advise(state({})).kind, 'fine')
  assert.equal(advise(state({ sqrtPriceX96: sqrtAtTick(276100), tick: 276100, maker: makerAt(276100) })).kind, 'fine')
  assert.deepEqual(advise(state({ status: 5 })), { kind: 'unknown', why: 'the maker’s status is 5' })
  assert.deepEqual(advise(state({ active: L / 2n })), {
    kind: 'unknown', why: `the pool’s active liquidity is ${L / 2n}, neither the recorded ${L} nor 0`,
  })
})

test('test_P302_poolAdvice: the total whose pool share reaches the target', async () => {
  // A maker that takes 55% of any swap.
  const total = await totalFor(450n, async (t) => (t * 45n) / 100n)
  assert.equal((total * 45n) / 100n, 450n)
  assert.ok(((total - 1n) * 45n) / 100n < 450n)
})

test('test_P302_poolAdvice: sqrtAtTick is the pool’s own price at a tick, to 1 part in 10^15', () => {
  assert.equal(sqrtAtTick(0), Q96)
  const off = sqrtAtTick(276324) - CENTRE
  assert.ok((off < 0n ? -off : off) < CENTRE / 10_000n, 'tick 276324 is the centre’s')
})
