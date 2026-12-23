import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeFunctionData, encodeErrorResult, parseAbi } from 'viem'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import { erc20WriteAbi } from '../src/abi/erc20Write.ts'
import { permit2Abi } from '../src/abi/permit2.ts'
import { LENS, PERMIT2, POOL_MANAGER, QUOTER, TOKENS, UNIVERSAL_ROUTER } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import type { Ask } from '../src/chain/swapReader.ts'
import { plain } from '../src/chain/status.ts'
import { boundFor, routerCall, VISITOR } from '../src/swap/calls.ts'
import { model, type ModelInput } from '../src/swap/model.ts'
import { createRehearser } from '../src/swap/rehearse.ts'
import { createRehearsals } from '../src/swap/rehearsals.ts'
import { AT_1000, encodeLens, quoterTooBig } from './fixtures/lens.ts'
import { answer, BLOCK_TIME, walletState, type Seen, type SimCall, type WalletState, type World } from './fixtures/rpc.ts'
import { quoteShown } from './fixtures/swap.ts'
import { swapLogs } from './fixtures/swapLogs.ts'

const HEAD = 67_229_727n
const BLOCK = HEAD - 2n
const DEADLINE = 1_797_900_000n + 1200n
const ASK: Ask = { amount: 1_000_000_000n, mode: 'in', zeroForOne: true }
const OUT_AMOUNT = 991549859869719173233n
const TRADE = { trader: VISITOR, zeroForOne: true, paid: ASK.amount, got: AT_1000.totalOut, legIn: AT_1000.legIn, legOut: AT_1000.legOut, status: 0 }

const base: World = {
  lens: () => encodeLens(AT_1000),
  quoter: () => ({ out: AT_1000.totalOut }),
  lensOut: (amount) =>
    encodeLens({ ...AT_1000, amount, totalIn: 1022310748n, totalOut: amount, poolOnlyIn: 1029000001n, poolOnlyOut: amount }),
  quoterOut: () => ({ in: 1022310748n }),
  slot0: () => ({ sqrtPriceX96: 78361599562334048374370274547203943n, tick: 275995 }),
  swap: () => ({ logs: swapLogs(TRADE), gasUsed: 407_501n }),
}

interface Request { url: string; method: string; params: unknown[] }
const node = (w: World, log: Request[] = [], down: string[] = []): typeof fetch => async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  const { id, method, params } = JSON.parse(String(init!.body))
  if (down.some((d) => url.startsWith(d))) return new Response('down', { status: 502 })
  log.push({ url, method, params })
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...answer(w, HEAD, method, params ?? [], [] as Seen[]) }),
    { headers: { 'content-type': 'application/json' } })
}
const rehearser = (w: World = base, log: Request[] = [], down: string[] = [], urls = ['http://one']) =>
  createRehearser({ urls, fetchFn: node(w, log, down) })
const sent = (log: Request[]) => log.find((r) => r.method === 'eth_simulateV1')!
const callsOf = (log: Request[]) => (sent(log).params[0] as { blockStateCalls: [{ calls: SimCall[] }] }).blockStateCalls[0].calls
const same = (a: string, b: string) => assert.equal(a.toLowerCase(), b.toLowerCase())

describe('test_P302_rehearsalCalls', () => {
  it('exact input: quote and quoter, mint, two approvals, the swap with its gas, the pool; all at the quote’s block', async () => {
    const log: Request[] = []
    await rehearser(base, log)(ASK)
    const calls = callsOf(log)
    assert.equal(BigInt(sent(log).params[1] as Hex), BLOCK)
    ;[LENS, QUOTER, TOKENS[0].address, TOKENS[0].address, PERMIT2, UNIVERSAL_ROUTER, POOL_MANAGER]
      .forEach((to, i) => same(calls[i]!.to, to))
    calls.forEach((c, i) => same(c.from, i === 2 ? dep.deployer : VISITOR))
    assert.equal(decodeFunctionData({ abi: erc20WriteAbi, data: calls[2]!.data }).args![1], ASK.amount)
    same(decodeFunctionData({ abi: erc20WriteAbi, data: calls[2]!.data }).args![0] as string, VISITOR)
    assert.equal(decodeFunctionData({ abi: erc20WriteAbi, data: calls[3]!.data }).args![1], ASK.amount)
    assert.deepEqual(decodeFunctionData({ abi: permit2Abi, data: calls[4]!.data }).args!.slice(2), [ASK.amount, Number(DEADLINE)])
    assert.equal(calls[5]!.data, routerCall({ mode: 'in', zeroForOne: true, amount: ASK.amount, bound: boundFor('in', AT_1000.totalOut), deadline: DEADLINE }).data)
    // minHookGas is 2,151,859 in the fixture, so the floor of 3,000,000 applies.
    assert.equal(BigInt(calls[5]!.gas!), 3_000_000n)
    // Nothing is signed or sent.
    assert.deepEqual(log.filter((r) => /send|sign/i.test(r.method)), [])
  })

  it('exact output: the visitor is given and allows the most it could pay, 0.5% over the quote', async () => {
    const log: Request[] = []
    const w = { ...base, swap: () => ({ logs: swapLogs({ ...TRADE, paid: 1022310748n, got: OUT_AMOUNT }), gasUsed: 408_133n }) }
    const r = await rehearser(w, log)({ amount: OUT_AMOUNT, mode: 'out', zeroForOne: true })
    const most = boundFor('out', 1022310748n)
    assert.equal(decodeFunctionData({ abi: erc20WriteAbi, data: callsOf(log)[2]!.data }).args![1], most)
    assert.ok(r.kind === 'done')
    assert.deepEqual([r.outcome.paid, r.outcome.got, r.outcome.difference], [1022310748n, OUT_AMOUNT, 0n])
  })
})

describe('test_P302_rehearsal', () => {
  it('what it says: the figures from the logs, the block, the tick after, nothing sent', async () => {
    const r = await rehearser()(ASK)
    assert.ok(r.kind === 'done')
    assert.deepEqual(r.outcome, {
      paid: ASK.amount, got: AT_1000.totalOut, makerIn: AT_1000.legIn, makerOut: AT_1000.legOut,
      poolIn: ASK.amount - AT_1000.legIn, poolOut: AT_1000.totalOut - AT_1000.legOut,
      legs: [{ status: 0, amountIn: AT_1000.legIn, amountOut: AT_1000.legOut }],
      sent: false, block: BLOCK, gasUsed: 407_501n, difference: 0n, tickAfter: 275995, zeroForOne: true, mode: 'in',
    })
    assert.equal(r.quoter, AT_1000.totalOut)
    assert.equal(r.lens.totalOut, AT_1000.totalOut)
  })

  it('a skipped maker is said, with nothing sent', async () => {
    const w = { ...base, swap: () => ({ logs: swapLogs({ ...TRADE, legIn: 0n, legOut: 0n, status: 2 }), gasUsed: 200_000n }) }
    const store = createRehearsals(rehearser(w))
    await store.press(ASK)
    const m = model(input(store.get()))
    assert.equal(m.slip.head, 'Rehearsed')
    assert.equal(m.slip.stamp,
      'Run at block 67,229,725. Nothing was sent. The price is outside the maker’s limit, so the pool fills all of it.')
    assert.equal(m.slip.link, undefined)
  })

  it('a missed bound is a failure with its block, not a result', async () => {
    const revert = encodeErrorResult({ abi: parseAbi(['error V4TooLittleReceived(uint256,uint256)']), errorName: 'V4TooLittleReceived', args: [2n, 1n] })
    const store = createRehearsals(rehearser({ ...base, swap: () => ({ revert }) }))
    await store.press(ASK)
    const s = store.get()
    assert.equal(s.outcome, null)
    const m = model(input(s))
    assert.equal(plain(m.step.line), 'The rehearsal failed at block 67,229,725. The price moved past your limit. Nothing was sent.')
    assert.equal(m.step.bad, true)
    assert.equal(m.slip.head, 'This swap')
  })

  it('an amount past the pool’s end is not simulated', async () => {
    const log: Request[] = []
    const store = createRehearsals(rehearser({ ...base, quoterOut: () => ({ revert: quoterTooBig() }) }, log))
    const ask: Ask = { amount: 1700n * 10n ** 18n, mode: 'out', zeroForOne: true }
    await store.press(ask)
    assert.equal(sent(log), undefined)
    assert.deepEqual(store.get().last,
      { kind: 'failed', sentence: 'At block 67,229,725 the pool and the maker can’t fill that. Nothing was sent.' })
  })

  it('no endpoint answering is said, with nothing sent', async () => {
    const store = createRehearsals(rehearser(base, [], ['http://one', 'http://two'], ['http://one', 'http://two']))
    await store.press(ASK)
    assert.equal(store.get().pending, null)
    assert.deepEqual(store.get().last,
      { kind: 'failed', sentence: 'Unichain didn’t answer, so nothing was rehearsed. Nothing was sent.' })
  })

  it('an endpoint that fails is passed over, and one endpoint serves the quote and the run', async () => {
    const log: Request[] = []
    const r = await rehearser(base, log, ['http://one'], ['http://one', 'http://two'])(ASK)
    assert.equal(r.url, 'http://two')
    assert.deepEqual([...new Set(log.map((q) => q.url.replace(/\/$/, '')))], ['http://two'])
  })

  it('a late answer, after the amount changed, is dropped', async () => {
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    const real = rehearser()
    const store = createRehearsals(async (ask) => (await held, real(ask)))
    const pressed = store.press(ASK)
    assert.equal(store.get().pending?.kind, 'rehearsal')
    store.changed({ ...ASK, amount: 2_000_000_000n })
    assert.equal(store.get().pending, null)
    release()
    await pressed
    assert.deepEqual([store.get().outcome, store.get().last, store.get().pending], [null, null, null])
  })

  it('a second press while one is under way runs nothing more, and a new amount clears the result', async () => {
    let runs = 0
    const real = rehearser()
    const store = createRehearsals((ask) => (runs++, real(ask)))
    const one = store.press(ASK)
    await store.press(ASK)
    await one
    assert.equal(runs, 1)
    store.changed({ ...ASK })
    assert.ok(store.get().outcome, 'the same amount typed again keeps it')
    store.changed(null)
    assert.equal(store.get().outcome, null)
  })
})

function input(s: { pending: ModelInput['pending']; last: ModelInput['last']; outcome: ModelInput['outcome'] }): ModelInput {
  return {
    zeroForOne: true, mode: 'in', text: '1,000', quote: quoteShown(), recordedAt: null, wallet: null, account: null,
    now: 1_797_900_000n, ...s,
  }
}

describe('test_P302_rehearsalOwner: a connected wallet', () => {
  const OWNER: Hex = '0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC'
  const holds = (over: Partial<WalletState> = {}) => walletState({
    balance: [5_000_000_000n, 0n], toPermit2: [1n << 255n, 0n],
    toRouter: [{ amount: 1n << 159n, expiration: Number(BLOCK_TIME) + 86_400, nonce: 1 }, { amount: 0n, expiration: 0, nonce: 0 }],
    estimate: () => 1_448_072n, ...over,
  })
  const world = (state: WalletState): World =>
    ({ ...base, wallet: () => state, swap: () => ({ logs: swapLogs({ ...TRADE, trader: OWNER }), gasUsed: 405_254n }) })

  it('with tokens and approvals: its real state, no mint, no approval, D-55’s limit', async () => {
    const log: Request[] = []
    const r = await rehearser(world(holds()), log)(ASK, OWNER)
    assert.equal(r.kind, 'done')
    const calls = callsOf(log)
    ;[LENS, QUOTER, UNIVERSAL_ROUTER, POOL_MANAGER].forEach((to, i) => same(calls[i]!.to, to))
    assert.equal(calls.length, 4)
    same(calls[2]!.from, OWNER)
    // max(1,448,072, 2,151,859 + 1,448,072).
    assert.equal(BigInt(calls[2]!.gas!), 3_599_931n)
    assert.equal(r.kind === 'done' && r.outcome.got, AT_1000.totalOut)
  })

  it('without the router’s permission it is the visitor’s run: nothing of the wallet’s is assumed', async () => {
    const log: Request[] = []
    const none = { amount: 0n, expiration: 0, nonce: 0 }
    await rehearser(world(holds({ toRouter: [none, none] })), log)(ASK, OWNER)
    assert.equal(callsOf(log).length, 7)
    same(callsOf(log)[5]!.from, VISITOR)
  })
})
