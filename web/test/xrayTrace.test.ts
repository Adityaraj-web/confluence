// The traces of the recorded swaps, as committed, and four made by drpc's debug_traceCall for states that never happened
// (test/fixtures/p304/make.ts). The recorded swaps' figures are compared with the frozen record.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { toFunctionSelector, toEventSelector } from 'viem'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import { HOOK, POOL_ID, POOL_MANAGER, ROUTER, UNIVERSAL_ROUTER } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { netOfFee, bandAt, execPrice, awayBps } from '../src/chain/guard.ts'
import { filledLegs } from '../src/log/row.ts'
import { debtsOf } from '../src/xray/debts.ts'
import { FUNCTIONS, GUARD_ERRORS, PRECOMPILES } from '../src/xray/names.ts'
import { stepsOf, type StepId } from '../src/xray/steps.ts'
import { believe, readTrace, TRADER_MARK, type Call, type RawCall, type RawLog } from '../src/xray/trace.ts'
import { frozenRecord } from './fixtures/frozen.ts'

const json = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
const ROWS = frozenRecord.rows
const raw = (tx: string) => json<RawCall>(`../public/traces/${tx}.json`)
const receipts = json<Record<string, RawLog[]>>('./fixtures/p304/receipts.json')
const three = json<RawCall>('./fixtures/p304/three.json')
const refused = json<RawCall>('./fixtures/p304/refused.json')
const refusedOut = json<RawCall>('./fixtures/p304/refused-out.json')
const lastRefused = json<RawCall>('./fixtures/p304/last-refused.json')
const ALL = [...ROWS.map((r) => [r.tx, raw(r.tx)] as const), ['three', three], ['refused', refused], ['refused-out', refusedOut],
  ['last-refused', lastRefused]] as const

const exactIn = ROWS.filter((r) => r.exactIn && filledLegs(r.legs).length > 0).at(-1)!
const exactOut = ROWS.find((r) => !r.exactIn)!
const noMaker = ROWS.find((r) => r.legs.length === 0)!

const unlockOf = (calls: Call[]) => calls.find((c) => c.to === POOL_MANAGER.toLowerCase() && c.selector === '0x48c89491')!
const copy = <T>(v: T): T => structuredClone(v)
/** A copy with its `nth` call to the router failed, as a refused fill stands in a trace. */
const failing = (traced: RawCall, nth: number) => {
  const out = copy(traced)
  let seen = 0
  const walk = (c: RawCall) => {
    if (c.to?.toLowerCase() === ROUTER.toLowerCase() && FUNCTIONS[c.input.slice(0, 10) as Hex]?.startsWith('swap(') && seen++ === nth)
      c.error = 'execution reverted'
    c.calls?.forEach(walk)
  }
  walk(out)
  assert.ok(seen > nth, 'no such router call')
  return out
}

describe('test_P304_places', () => {
  it('each call has one place, spans hold the calls inside, and every place is in exactly one step', () => {
    assert.equal(ROWS.length, 7)
    for (const [name, traced] of ALL) {
      const trace = readTrace(traced)
      const own = trace.calls.map((c) => c.place)
      assert.equal(new Set(own).size, own.length, `${name}: two calls in one place`)
      for (const c of trace.calls) {
        assert.ok(c.end >= c.place && c.end < trace.places, `${name}: a span out of range`)
        if (!c.parent) continue
        assert.equal(c.depth, c.parent.depth + 1)
        assert.ok(c.place > c.parent.place && c.end <= c.parent.end, `${name}: a call outside its caller's span`)
      }
      const swap = stepsOf(trace)!
      const held = new Array<StepId | null>(trace.places).fill(null)
      for (const step of swap.steps)
        for (const [from, to] of step.stretches)
          for (let at = from; at <= to; at++) {
            assert.equal(held[at], null, `${name}: place ${at} is in two steps`)
            held[at] = step.id
          }
      assert.ok(!held.includes(null), `${name}: place ${held.indexOf(null)} is in no step`)
      assert.equal(swap.steps.reduce((sum, s) => sum + s.gas, 0n), unlockOf(trace.calls).gas, `${name}: the steps' gas is not unlock's`)
    }
  })
  it('the pool’s swap gets four places after its last inner call', () => {
    const trace = readTrace(raw(exactIn.tx))
    const swap = trace.calls.find((c) => c.pool !== undefined)!
    const inner = Math.max(...trace.calls.filter((c) => c !== swap && c.place > swap.place && c.place <= swap.end).map((c) => c.place))
    assert.equal(swap.pool, inner + 1)
    assert.equal(swap.end, inner + 4)
    assert.equal(trace.places, trace.calls.length + 4)
  })
})

describe('test_P304_debts', () => {
  it('every trace ends at zero, and the router’s 14 answers are the figures worked out', () => {
    let checks = 0
    for (const [name, traced] of ALL) {
      const debts = debtsOf(readTrace(traced))
      assert.deepEqual(debts.open, [], `${name}: a debt is left`)
      for (const c of debts.checks) assert.equal(c.said, c.worked, `${name}: exttload at place ${c.place}`)
      if (ROWS.some((r) => r.tx === name)) checks += debts.checks.length
    }
    assert.equal(checks, 14)
  })
  it('the hook owes what it borrowed until its own settle', () => {
    const debts = debtsOf(readTrace(raw(exactIn.tx)))
    const [first] = debts.moves
    assert.equal(first!.why, 'take')
    assert.equal(first!.by, -exactIn.makerIn)
    assert.ok(debts.moves.every((m, i) => i === 0 || m.place >= debts.moves[i - 1]!.place), 'moves out of order')
    // The hook's two, then what `swap` returns and what `beforeSwap` did when it does, then the router's two.
    assert.deepEqual(debts.moves.map((m) => m.why), ['take', 'settle', 'swap', 'swap', 'hook', 'hook', 'settle', 'take'])
    assert.deepEqual(debts.moves[1]!.by, exactIn.makerOut)
    assert.deepEqual(debts.moves.filter((m) => m.why === 'hook').map((m) => m.owes), [0n, 0n])
  })
})

describe('test_P304_steps', () => {
  const ids = (traced: RawCall) => stepsOf(readTrace(traced))!.steps.map((s) => s.id)

  it('exact input: the seven steps, and the amounts are the record’s', () => {
    assert.deepEqual(ids(raw(exactIn.tx)), ['ask', 'plan', 'borrow', 'guard', 'pays', 'pool', 'settle'])
    const swap = stepsOf(readTrace(raw(exactIn.tx)))!
    assert.equal(swap.paid, exactIn.paid)
    assert.equal(swap.got, exactIn.got)
    assert.equal(swap.exactIn, true)
    const legs = filledLegs(exactIn.legs)
    assert.deepEqual(swap.fills.map((f) => [f.amountIn, f.amountOut, f.ok]), legs.map((l) => [l.amountIn, l.amountOut, true]))
    // The guard's figure is the dot /maker draws: the fill net of the fee, against the opening price.
    const band = bandAt(exactIn.snapTick, swap.fills[0]!.bandBps)
    const exec = execPrice(band, exactIn.zeroForOne, netOfFee(legs[0]!.amountIn, 3_000_000), legs[0]!.amountOut)
    assert.equal(swap.fills[0]!.awayBps, awayBps(band, exec))
  })
  it('every recorded swap’s amounts are its row’s', () => {
    for (const row of ROWS) {
      const swap = stepsOf(readTrace(raw(row.tx)))!
      assert.deepEqual([swap.paid, swap.got, swap.zeroForOne, swap.exactIn], [row.paid, row.got, row.zeroForOne, row.exactIn], row.tx)
      assert.deepEqual(swap.fills.map((f) => [f.amountIn, f.amountOut]), filledLegs(row.legs).map((l) => [l.amountIn, l.amountOut]), row.tx)
    }
  })
  it('exact output', () => {
    assert.deepEqual(ids(raw(exactOut.tx)), ['ask', 'plan', 'borrow', 'guard', 'pays', 'pool', 'settle'])
    assert.equal(stepsOf(readTrace(raw(exactOut.tx)))!.exactIn, false)
  })
  it('no maker: only what happened is listed', () => {
    assert.deepEqual(ids(raw(noMaker.tx)), ['ask', 'pool', 'settle'])
  })
  it('three makers: Guard and Maker pays cover three stretches each', () => {
    const swap = stepsOf(readTrace(three))!
    assert.deepEqual(swap.steps.map((s) => s.id), ['ask', 'plan', 'borrow', 'guard', 'pays', 'pool', 'settle'])
    assert.equal(swap.fills.length, 3)
    for (const id of ['guard', 'pays']) assert.equal(swap.steps.find((s) => s.id === id)!.stretches.length, 3)
  })
  it('refused: Hand back instead of Maker pays, and it is the guard that refused', () => {
    const swap = stepsOf(readTrace(refused))!
    assert.deepEqual(swap.steps.map((s) => s.id), ['ask', 'plan', 'borrow', 'guard', 'back', 'pool', 'settle'])
    assert.deepEqual(swap.fills.map((f) => [f.ok, f.amountOut]), [[false, 0n]])
    assert.match(swap.fills[0]!.refusal!, /^BandExceeded\(/)
    assert.ok(Math.abs(swap.fills[0]!.awayBps!) > swap.fills[0]!.bandBps)
  })
  it('a refused fill’s input is what the hook approved for it, in both modes', () => {
    // For exact output the router's `amount` is the output, so it is not the input.
    assert.ok(exactOut.tx.startsWith('0xf2f1518a'))
    assert.equal(stepsOf(readTrace(failing(raw(exactOut.tx), 0)))!.fills[0]!.amountIn, 557041657n)

    const swap = stepsOf(readTrace(refusedOut))!
    assert.equal(swap.exactIn, false)
    assert.deepEqual(swap.steps.map((s) => s.id), ['ask', 'plan', 'borrow', 'guard', 'back', 'pool', 'settle'])
    assert.match(swap.fills[0]!.refusal!, /^BandExceeded\(/)
    // The plan's words: the pool's part, six statuses, then the six legs' inputs.
    const plan = readTrace(refusedOut).calls.find((c) => FUNCTIONS[c.selector]?.startsWith('planExactOut('))!
    assert.equal(swap.fills[0]!.amountIn, BigInt(`0x${plan.output.slice(2 + 64 * 7, 2 + 64 * 8)}`))
  })
  it('some refused: its guard stretch ends with its own reset, and what the hook pays afterwards is Maker pays', () => {
    for (const traced of [failing(three, 2), lastRefused]) {
      const { calls } = readTrace(traced)
      const swap = stepsOf(readTrace(traced))!
      assert.deepEqual(swap.fills.map((f) => f.ok), [true, true, false])
      assert.deepEqual(swap.steps.map((s) => s.id), ['ask', 'plan', 'borrow', 'guard', 'pays', 'pool', 'settle'])
      const stretches = (id: StepId) => swap.steps.find((s) => s.id === id)!.stretches
      const named = (c: Call, name: string) => FUNCTIONS[c.selector]?.startsWith(`${name}(`) === true
      const byHook = (name: string, after: number) => calls.filter((c) => c.from === HOOK.toLowerCase() && named(c, name) && c.place > after)
      const third = calls.filter((c) => c.to === ROUTER.toLowerCase() && named(c, 'swap'))[2]!
      const [reset] = byHook('approve', third.end)
      assert.equal(stretches('guard').at(-1)![1], reset!.place)
      for (const call of [...byHook('sync', reset!.place), ...byHook('settle', reset!.place)])
        assert.ok(stretches('pays').some(([a, b]) => call.place >= a && call.place <= b), `place ${call.place} is not in Maker pays`)
    }
    const pays = stepsOf(readTrace(failing(three, 2)))!.steps.find((s) => s.id === 'pays')!
    assert.ok(pays.stretches.some(([a, b]) => a <= 87 && 87 <= b), 'the hook’s settle at place 87')
  })
  it('a refusal that is not the guard’s is not called one', () => {
    const other = copy(refused)
    const spoil = (c: RawCall) => {
      if (c.error) c.output = '0xdeadbeef'
      c.calls?.forEach(spoil)
    }
    spoil(other)
    assert.equal(stepsOf(readTrace(other))!.fills[0]!.refusal, null)
  })
  it('a trace that does not fit has no steps: another router, two swaps', () => {
    const elsewhere = copy(raw(exactIn.tx))
    assert.equal(elsewhere.to!.toLowerCase(), UNIVERSAL_ROUTER.toLowerCase())
    elsewhere.to = `0x${'12'.repeat(20)}`
    assert.equal(stepsOf(readTrace(elsewhere)), null)
    const twice = copy(raw(exactIn.tx))
    const unlock = twice.calls!.find((c) => c.input.startsWith('0x48c89491'))!
    unlock.calls![0]!.calls!.push(copy(unlock.calls![0]!.calls![0]!))
    assert.equal(stepsOf(readTrace(twice)), null)
    assert.ok(debtsOf(readTrace(twice)).moves.length > 0, 'the debts are still worked out')
  })
})

describe('test_P304_believed', () => {
  const tx = exactIn.tx
  const verdict = (traced: RawCall, logs: RawLog[]) => {
    const trace = readTrace(traced)
    return believe(trace, debtsOf(trace), logs)
  }
  it('every committed trace is believed against its receipt', () => {
    for (const row of ROWS) assert.equal(verdict(raw(row.tx), receipts[row.tx]!), null, row.tx)
  })
  it('one log missing, one changed, one more', () => {
    const logs = receipts[tx]!
    assert.equal(verdict(raw(tx), logs.slice(1)), 'logs')
    const changed = copy(logs)
    changed[2]!.data = `${changed[2]!.data.slice(0, -1)}${changed[2]!.data.endsWith('0') ? '1' : '0'}` as Hex
    assert.equal(verdict(raw(tx), changed), 'logs')
    assert.equal(verdict(raw(tx), [...logs, logs[0]!]), 'logs')
    assert.equal(verdict(raw(tx), [logs[1]!, logs[0]!, ...logs.slice(2)]), 'logs', 'order counts')
  })
  it('a debt left over', () => {
    const owing = copy(raw(tx))
    const spoil = (c: RawCall) => {
      // The hook's take, one unit more.
      if (c.input.startsWith('0x0b0d9c09')) c.input = `${c.input.slice(0, -2)}${c.input.endsWith('ff') ? 'fe' : 'ff'}` as Hex
      else c.calls?.forEach(spoil)
    }
    spoil(owing)
    assert.equal(verdict(owing, receipts[tx]!), 'debts')
  })
  it('an answer of the pool’s that the figures do not give', () => {
    const lied = copy(raw(tx))
    const spoil = (c: RawCall) => {
      if (c.input.startsWith('0xf135baaa')) c.output = `0x${'0'.repeat(63)}1`
      c.calls?.forEach(spoil)
    }
    spoil(lied)
    assert.equal(verdict(lied, receipts[tx]!), 'exttload')
  })
  it('another pool’s swap', () => {
    const swapTopic = toEventSelector('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)')
    const other = `0x${'77'.repeat(32)}` as Hex
    const move = (logs: RawLog[]) => logs.map((l) => (l.topics[0] === swapTopic && l.topics[1] === POOL_ID.toLowerCase()
      ? { ...l, topics: [l.topics[0], other, ...l.topics.slice(2)] } : l))
    const traced = copy(raw(tx))
    const walk = (c: RawCall) => {
      if (c.logs) c.logs = move(c.logs) as RawCall['logs']
      c.calls?.forEach(walk)
    }
    walk(traced)
    assert.equal(verdict(traced, move(receipts[tx]!)), 'swap')
  })
})

describe('test_P304_names', () => {
  it('every call in every trace has a name, and each name hashes to its selector', () => {
    for (const [name, traced] of ALL)
      for (const call of readTrace(traced).calls) {
        if (BigInt(call.to) < 0x10000n) assert.ok(PRECOMPILES[call.to], `${name}: the precompile ${call.to}`)
        else assert.ok(FUNCTIONS[call.selector], `${name}: ${call.selector} at ${call.to}`)
      }
    for (const [selector, signature] of [...Object.entries(FUNCTIONS), ...Object.entries(GUARD_ERRORS)])
      assert.equal(toFunctionSelector(signature), selector, signature)
  })
})

describe('test_P304_noTrader', () => {
  const trader = dep.demo.trader.slice(2).toLowerCase()
  // The first swap was sent by the deployer, who is also the maker.
  const deployer = dep.deployer.slice(2).toLowerCase()
  const KEEP = new Set(['type', 'from', 'to', 'input', 'output', 'gasUsed', 'error', 'logs', 'calls'])
  /** Every committed trace, not only the frozen seven: `history` adds one with each swap. */
  const committed = readdirSync(new URL('../public/traces/', import.meta.url)).map((name) => name.replace(/\.json$/, ''))

  it('no committed trace holds a trader’s address or what gives it back; the marker stands in its place', () => {
    for (const row of ROWS) assert.ok(committed.includes(row.tx), `${row.tx}: no trace`)
    for (const tx of committed) {
      const text = readFileSync(new URL(`../public/traces/${tx}.json`, import.meta.url), 'utf8').toLowerCase()
      assert.ok(!text.includes(trader), `${tx}: the demo trader`)
      if (tx === noMaker.tx) assert.ok(!text.includes(deployer), `${tx}: the deployer`)
      const traced = raw(tx)
      assert.equal(traced.from, TRADER_MARK, `${tx}: its sender`)
      const walk = (c: RawCall) => {
        for (const key of Object.keys(c)) assert.ok(KEEP.has(key), `${tx}: kept ${key}`)
        if (c.to && BigInt(c.to) === 1n) assert.equal(c.input.slice(2 + 128), '0'.repeat(128), `${tx}: a signature`)
        c.calls?.forEach(walk)
      }
      walk(traced)
    }
    const fixtures = readFileSync(new URL('./fixtures/p304/receipts.json', import.meta.url), 'utf8').toLowerCase()
    assert.ok(!fixtures.includes(trader), 'the receipt fixtures hold the trader')
  })
})
