// Every sentence of /xray. The 24 December swap's are the design reference's own; the rest are worked out from the
// traces.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { stepsOf, type StepId } from '../src/xray/steps.ts'
import { readTrace, type RawCall } from '../src/xray/trace.ts'
import { callsSummary, failedLine, headingOf, NO_STEPS, slipOf, stepName, sublineOf, tell, TOO_MANY, waitingLine, whoOf, WHY_NOT } from '../src/xray/words.ts'
import { frozenRecord } from './fixtures/frozen.ts'
import { simulated } from './fixtures/p304/loaded.ts'

const json = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
const ROWS = frozenRecord.rows
const rowOf = (start: string) => ROWS.find((r) => r.tx.startsWith(start))!

function recorded(start: string) {
  const row = rowOf(start)
  const trace = readTrace(json<RawCall>(`../public/traces/${row.tx}.json`))
  return { trace, rows: [row] }
}
const made = (name: 'three' | 'refused' | 'refused-out' | 'last-refused') =>
  simulated(name, json<RawCall>(`./fixtures/p304/${name}.json`))

/** Each step's name, large line and line under it. */
function told({ trace, rows }: ReturnType<typeof recorded>, hadMaker = true) {
  const swap = stepsOf(trace)!
  return swap.steps.map((step) => {
    const { head, under } = tell(step.id, swap, { rows, hadMaker })
    return [stepName(step.id, swap), head, under]
  })
}
const step = (data: ReturnType<typeof recorded>, id: StepId) => tell(id, stepsOf(data.trace)!, { rows: data.rows, hadMaker: true })

describe('test_P304_words', () => {
  it('the 24 December swap: the seven steps as the reference words them', () => {
    assert.deepEqual(told(recorded('0xbd479a51')), [
      ['Ask', 'Swap 250 mUSDC', 'The pool asks its hook first.'],
      ['Plan', '137.86 mUSDC to the maker, 112.14 mUSDC to the pool', 'The split that gives the best price, worked out on-chain.'],
      ['Borrow', 'The hook takes 137.86 mUSDC', 'On credit: now it owes the pool.'],
      // The reference says 0.12%: it cuts. The fill is 12.7 bps under, and /maker's dot says 0.13%, which the spec asks for.
      ['Guard', '0.13% under the opening price', 'The maker allows 2%. The fill goes on.'],
      ['Maker pays', '135.77 mMUMB from the maker’s own wallet', 'It gets 137.86 mUSDC for it.'],
      ['Pool fills', '112.14 mUSDC for 110.43 mMUMB', 'The rest, on the pool’s own curve.'],
      ['Settle', 'The trader pays 250 mUSDC and gets 246.2 mMUMB', 'Every debt is back to zero, or the whole swap would undo itself.'],
    ])
  })
  it('exact output', () => {
    const data = recorded('0xf2f1518a')
    assert.equal(step(data, 'ask').head, 'Get exactly 991.54 mMUMB')
    assert.match(step(data, 'plan').head, /^[\d,.]+ mMUMB from the maker, [\d,.]+ mMUMB from the pool$/)
  })
  it('no maker yet: three steps, in the singular and with the pool filling all', () => {
    const words = told(recorded('0x4847292f'), false)
    assert.deepEqual(words.map((w) => w[0]), ['Ask', 'Pool fills', 'Settle'])
    assert.equal(words[0]![2], 'The hook has no maker to ask.')
    assert.equal(words[1]![2], 'All of it, on the pool’s own curve.')
  })
  it('three makers: the plural', () => {
    const data = made('three')
    assert.equal(step(data, 'plan').head, '3,146.42 mUSDC to the makers, 853.58 mUSDC to the pool')
    assert.match(step(data, 'guard').head, /^\d\.\d\d% under the opening price$/)
    assert.equal(step(data, 'guard').under, 'Each maker allows 2%. Three fills go on.')
    assert.equal(stepName('pays', stepsOf(data.trace)!), 'Makers pay')
    assert.equal(step(data, 'pays').head, '3,104.52 mMUMB from their own wallets')
    assert.equal(step(data, 'pays').under, 'They get 3,146.42 mUSDC for it.')
  })
  it('refused: nothing leaves the wallet, and the hook hands back', () => {
    const data = made('refused')
    assert.deepEqual(step(data, 'guard'), { head: 'The guard refuses', under: 'Nothing leaves the maker’s wallet.' })
    assert.equal(stepName('back', stepsOf(data.trace)!), 'Hand back')
    assert.deepEqual(step(data, 'back'), { head: 'The hook hands back 2,400 mUSDC', under: 'Its debt is gone. The pool will fill all of it.' })
    assert.equal(step(data, 'pool').under, 'All of it, on the pool’s own curve.')
  })
  it('refused exact output: the input is what was approved, not the mMUMB asked of the maker', () => {
    const data = made('refused-out')
    assert.equal(step(data, 'ask').head, 'Get exactly 1,300 mMUMB')
    assert.equal(step(data, 'plan').head, '1,200 mMUMB from the maker, 100 mMUMB from the pool')
    assert.equal(step(data, 'back').head, 'The hook hands back 1,233.2 mUSDC')
  })
  it('some refused: how many went on, and the furthest fill from the opening price', () => {
    const data = made('last-refused')
    const { head, under } = step(data, 'guard')
    assert.equal(under, 'Each maker allows 2%. Two fills go on. The guard refuses one.')
    const swap = stepsOf(data.trace)!
    const furthest = Math.max(...swap.fills.map((f) => Math.abs(f.awayBps!)))
    assert.equal(head, `${(furthest / 100).toFixed(2)}% under the opening price`)
    assert.ok(furthest > 200, 'the furthest is the refused one')
    assert.equal(step(data, 'plan').head, '4,497.61 mUSDC to the makers, 100.01 mUSDC to the pool')
    assert.equal(step(data, 'pays').under, 'They get 2,097.61 mUSDC for it.')
  })
  it('while it loads, and when there is no replay', () => {
    const row = rowOf('0xbd479a51')
    assert.equal(waitingLine([row], 'asking'), '250 mUSDC for 246.2 mMUMB. Asking a node to replay it…')
    assert.equal(waitingLine([row], 'reading'), '250 mUSDC for 246.2 mMUMB. Reading its trace…')
    assert.equal(waitingLine([], 'looking'), 'Looking for the transaction…')
    assert.deepEqual(WHY_NOT, {
      silent: 'Only one free node replays swaps, and it didn’t answer.',
      doubted: 'The replay doesn’t match the receipt, so it isn’t shown.',
      unreached: 'Unichain didn’t answer.',
      absent: 'Unichain has no receipt for that transaction.',
      other: 'There’s no swap of this pool in that transaction.',
    })
    assert.equal(failedLine([row], 'silent'), '250 mUSDC for 246.2 mMUMB. Only one free node replays swaps, and it didn’t answer.')
    assert.equal(failedLine([row], 'doubted'), '250 mUSDC for 246.2 mMUMB. The replay doesn’t match the receipt, so it isn’t shown.')
    for (const kind of ['unreached', 'absent', 'other'] as const) assert.equal(failedLine([row], kind), WHY_NOT[kind])
    assert.equal(failedLine([], 'silent'), WHY_NOT.silent)
    assert.equal(NO_STEPS, 'This isn’t one swap through Uniswap’s router, so it isn’t cut into steps.')
    assert.equal(TOO_MANY, 'Too many calls to draw.')
  })
  it('the list of calls: its heading, singular and plural, and who each call went to', () => {
    assert.equal(callsSummary(54, null), 'All 54 calls')
    assert.equal(callsSummary(54, 5), '5 calls in this step')
    assert.equal(callsSummary(54, 1), '1 call in this step')
    assert.equal(callsSummary(54, 0), 'No calls in this step')
    const { calls } = recorded('0xf2181a61').trace
    const names = new Set(calls.map((c) => whoOf(c)))
    for (const name of ['Router', 'PoolManager', 'Hook', 'Splitter', 'Guard', 'Aqua', '1inch router', 'Permit2', 'mUSDC', 'mMUMB', 'ecrecover'])
      assert.ok(names.has(name), name)
    assert.equal(whoOf({ ...calls[0]!, to: '0x0000000000000000000000000000747261646572' }), 'the trader')
    assert.equal(whoOf({ ...calls[0]!, to: `0x${'12'.repeat(20)}` }), '0x1212…1212')
  })
  it('the heading, the line under it and the slip', () => {
    const row = rowOf('0xbd479a51')
    assert.equal(headingOf([row]), 'Inside the swap of 24 December')
    assert.equal(headingOf([]), 'Inside one swap')
    assert.equal(sublineOf([row]), '250 mUSDC for 246.2 mMUMB. Block 67,400,031, 21:39 UTC.')
    assert.deepEqual(slipOf(row).map((l) => [l.k, l.v]), [
      ['Paid', '250 mUSDC'], ['Got', '246.2 mMUMB'], ['from the maker', '135.77 mMUMB'], ['from the pool', '110.43 mMUMB'],
    ])
    const none = rowOf('0x4847292f')
    assert.deepEqual(slipOf(none).at(-1), { k: 'from the pool', v: 'all of it', c: 's' })
    const three = made('three').rows[0]!
    assert.deepEqual(slipOf(three).map((l) => l.k), ['Paid', 'Got', 'from maker 1', 'from maker 2', 'from maker 3', 'from the pool'])
  })
})
