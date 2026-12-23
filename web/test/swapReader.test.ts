import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createSwapReader, type Ask } from '../src/chain/swapReader.ts'
import { createSwapStore } from '../src/swap/quoteStore.ts'
import { AT_1000, encodeLens, quoterTooBig } from './fixtures/lens.ts'
import { answer, TEST_FAUCET, walletState, type Seen, type World } from './fixtures/rpc.ts'

const HEAD = 67_229_727n
const ASK_OUT = 991549859869719173233n
const world: World = {
  lens: () => encodeLens(AT_1000),
  quoter: () => ({ out: AT_1000.totalOut }),
  lensOut: (amount) =>
    encodeLens({ ...AT_1000, amount, totalIn: 1022310748n, totalOut: amount, poolOnlyIn: 1029000001n, poolOnlyOut: amount }),
  quoterOut: (amount) => (amount > 1600n * 10n ** 18n ? { revert: quoterTooBig() } : { in: 1022310748n }),
  slot0: () => ({ sqrtPriceX96: 78361599562334048374370274547203943n, tick: 276104 }),
}

const node = (log: Seen[], w: World = world): typeof fetch => async (_, init) => {
  const { id, method, params } = JSON.parse(String(init!.body))
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...answer(w, HEAD, method, params, log) }),
    { headers: { 'content-type': 'application/json' } })
}
const reader = (log: Seen[] = []) => createSwapReader({ urls: ['http://node'], fetchFn: node(log) })

describe('the swap page’s reads', () => {
  it('exact input: the Lens, the quoter, the pool’s tick and the fee at one block', async () => {
    const log: Seen[] = []
    const q = await reader(log).quote({ amount: 1_000_000_000n, mode: 'in', zeroForOne: true })
    assert.equal(q.block, HEAD - 2n)
    assert.deepEqual(q.quoter, { ok: true, amount: AT_1000.totalOut })
    assert.equal(q.lens.minHookGas, 2_151_859n)
    assert.equal(q.tick, 276104)
    assert.deepEqual([q.baseFee, q.tip], [500_000n, 1_000_000n])
    assert.deepEqual([...new Set(log.filter((s) => s.method === 'eth_call').map((s) => s.block))], [HEAD - 2n])
  })

  it('exact output: a positive amount to the Lens and quoteExactOutputSingle', async () => {
    const q = await reader().quote({ amount: ASK_OUT, mode: 'out', zeroForOne: true })
    assert.deepEqual(q.quoter, { ok: true, amount: 1022310748n })
    assert.equal(q.lens.totalOut, ASK_OUT)
  })

  it('past the pool’s end is an answer, not a failure', async () => {
    const q = await reader().quote({ amount: 1700n * 10n ** 18n, mode: 'out', zeroForOne: true })
    assert.deepEqual(q.quoter, { ok: false, reason: 'notEnoughLiquidity' })
  })
})

describe('the swap page’s quote store', () => {
  const settle = () => new Promise((r) => setTimeout(r, 40))

  it('an answer to an earlier amount is dropped', async () => {
    const first: Ask = { amount: 1_000_000_000n, mode: 'in', zeroForOne: true }
    const second: Ask = { amount: ASK_OUT, mode: 'out', zeroForOne: true }
    let release = () => {}
    const held = new Promise<void>((r) => (release = r))
    const real = reader()
    const slow = { ...real, quote: async (ask: Ask) => (ask.mode === 'in' ? held.then(() => real.quote(ask)) : real.quote(ask)) }
    const store = createSwapStore(slow, { rest: 1, every: 60_000, visible: () => true })
    store.ask(first)
    await settle()
    store.ask(second)
    await settle()
    release()
    await settle()
    assert.equal(store.get().answer?.ask.mode, 'out')
    store.stop()
  })

  it('a failed read keeps the numbers and marks them', async () => {
    const real = reader()
    let down = false
    const flaky = { ...real, quote: async (ask: Ask) => (down ? Promise.reject(new Error('down')) : real.quote(ask)) }
    const store = createSwapStore(flaky, { rest: 1, every: 60_000, visible: () => true })
    store.ask({ amount: 1_000_000_000n, mode: 'in', zeroForOne: true })
    await settle()
    down = true
    store.ask({ amount: 2_000_000_000n, mode: 'in', zeroForOne: true })
    await settle()
    assert.equal(store.get().failed, true)
    assert.equal(store.get().answer?.ask.amount, 1_000_000_000n)
    store.stop()
  })
})

describe('test_P302_faucetLine: read with the quote, only when a faucet is recorded', () => {
  const state = walletState()
  const stocked: World = { ...world, wallet: () => state }

  it('no faucet in the deployments file: not asked for', async () => {
    const log: Seen[] = []
    const q = await createSwapReader({ urls: ['http://node'], fetchFn: node(log, stocked), faucet: undefined }).quote(
      { amount: 1_000_000_000n, mode: 'in', zeroForOne: true })
    assert.equal(q.faucet, null)
    assert.ok(!log.some((s) => s.to === TEST_FAUCET))
  })

  it('a faucet: next() and whether it holds a claim, at the quote’s block', async () => {
    const log: Seen[] = []
    const q = await createSwapReader({ urls: ['http://node'], fetchFn: node(log, stocked), faucet: TEST_FAUCET }).quote(
      { amount: 1_000_000_000n, mode: 'in', zeroForOne: true })
    assert.deepEqual(q.faucet, { token: 1, amount: 1000n * 10n ** 18n, stocked: true })
    assert.equal(log.find((s) => s.to === TEST_FAUCET)!.block, q.block)
  })
})
