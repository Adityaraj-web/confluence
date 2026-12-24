import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { limits } from '../src/maker/channel.ts'
import { makerView, readMaker } from '../src/maker/model.ts'
import type { Hex } from '../src/chain/reader.ts'
import { readRecord, type Ev, type RecordFile } from '../src/log/row.ts'
import { maker, OTHERS, type MakerStateName } from './fixtures/logStates.ts'

const record = readRecord(JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as RecordFile)
const view = (name: MakerStateName, choice: string | null = null) => {
  const { state, read } = maker(record, name)
  return makerView(state, record, read, choice)
}

describe('test_P303_makerStates: what /maker says', () => {
  it('in: what it can take, its six fills, books that add up', () => {
    const v = view('In')
    assert.deepEqual([v.places, v.since], [1, 'since 21 December 2026'])
    assert.deepEqual(v.take, { out: false, pay: 'mUSDC', sides: [{ shown: '2,067', fraction: 1, why: '' }, { shown: '1,985', fraction: v.take!.sides[1]!.fraction, why: '' }] })
    assert.ok(v.take!.sides[1]!.fraction > 0.95 && v.take!.sides[1]!.fraction < 0.97)
    assert.equal(v.fills.length, 6)
    assert.deepEqual(v.books!.verdict, { ok: true, text: 'It adds up to the last digit.' })
    assert.deepEqual(v.books!.rows.map((r) => r[0]), ['Brought', 'Took in', 'Gave out', 'So it should hold', 'On chain now'])
    assert.equal(v.books!.rows[3]![1], '100,687.398974')
    assert.equal(v.books!.rows[4]![2], '99,322.958256601375204856')
    assert.deepEqual(v.rules, [['Fee', '0.30%'], ['Limit, from the opening price', '2%'], ['Pauses if the price runs', '3%'],
      ['Can be filled by', 'Confluence only'], ['Times evicted', '0']])
  })

  it('each fill is at its price net of the fee, as the guard measured it', () => {
    // In bps from the block's opening price: the reference's five, and the swap of C4.
    assert.deepEqual(view('In').fills.map((f) => Math.round(f.away)), [-55, -55, 56, -5, 6, -13])
  })

  it('out for its price: nothing either way, a cross at the bank for each swap it missed', () => {
    const v = view('Out, for its price')
    assert.equal(v.take!.out, true)
    assert.deepEqual(v.take!.sides.map((s) => [s.shown, s.why]), [['0', 'The price is outside the maker’s limit.'], ['0', 'The price is outside the maker’s limit.']])
    assert.deepEqual(v.fills.filter((f) => f.out).map((f) => Math.abs(f.away)), [200, 200])
    assert.equal(v.count, 6)
  })

  it('out for drift, and out one way only', () => {
    assert.equal(view('Out, price running').take!.sides[0]!.why, 'The price moved too fast for the maker.')
    const one = view('One direction out').take!
    assert.deepEqual([one.out, one.sides[0]!.shown, one.sides[1]!.shown, one.sides[1]!.why],
      [false, '2,067', '0', 'The maker can’t cover a fill.'])
  })

  it('several: a place and a choice each; a maker new since the record has no books', () => {
    const v = view('Three makers')
    assert.equal(v.places, 3)
    assert.equal(v.picks.length, 3)
    const other = view('Three makers', OTHERS[0]!)
    assert.equal(other.address, OTHERS[0])
    assert.equal(other.since, 'registered after 24 December 2026')
    assert.equal(other.books, null)
    assert.equal(other.fills.length, 0)
  })

  it('none', () => {
    const v = view('No maker')
    assert.deepEqual([v.places, v.address, v.take, v.books, v.rules], [0, null, null, null, []])
  })

  it('forty-four fills: the newest forty are drawn, all are counted', () => {
    const v = view('Forty fills')
    assert.equal(v.fills.length, 40)
    assert.ok(v.count > 40)
  })

  it('a maker that has closed its strategy holds nothing, and has no price of its own', () => {
    const { state, read } = maker(record, 'In')
    const hash = record.registry[0]!.strategyHash.toLowerCase()
    for (const balances of [[0n, 0n], [0n, 1n], [1n, 0n]] as [bigint, bigint][]) {
      const v = makerView(state, record, { ...read!, balances: { [hash]: balances } }, null)
      assert.equal(v.prices, null, String(balances))
    }
  })

  it('a maker that changed its rules is not linked to the registration of the old ones', () => {
    const { state, read } = maker(record, 'In')
    const [old] = record.registry
    const changed = { ...old!, strategyHash: `0x${'cd'.repeat(32)}` as Hex }
    const now = { ...state, registry: [changed] }
    assert.equal(makerView(now, record, read, null).registration, null)
    const event = state.events.find((e) => e.name === 'MakerRegistered')!
    const tx = `0x${'ab'.repeat(32)}` as Hex
    const again = { ...event, tx, args: { ...event.args, strategyHash: changed.strategyHash } } as Ev
    assert.equal(makerView({ ...now, events: [...state.events, again] }, record, read, null).registration, tx)
  })

  it('books that differ say by how much', () => {
    assert.deepEqual(view('Books don’t match').books!.verdict, { ok: false, text: 'It holds 25 mUSDC more than these swaps explain.' })
  })

  it('before the maker is read: no figure from the chain, and no verdict on the books', () => {
    const v = view('Reading')
    assert.deepEqual([v.take, v.prices, v.books!.verdict], [null, null, null])
    assert.equal(v.books!.rows.length, 4)
  })

  it('the books compare only when the page is complete to the block the maker was read at', () => {
    const { state, read } = maker(record, 'In')
    const behind = { ...state, completeTo: { block: read!.block - 1n, timestamp: null } }
    assert.equal(makerView(behind, record, read, null).books!.verdict, null)
  })

  it('a swap of 1,000 pays a token the maker takes now: mUSDC when it takes both, and none when neither', () => {
    assert.equal(view('In').take!.pay, 'mUSDC')
    assert.equal(view('One direction out').take!.pay, 'mUSDC')
    assert.equal(view('Out, for its price').take!.pay, null)
    const { state, read } = maker(record, 'One direction out')
    const [limit] = read!.limits
    // The other way round: only mMUMB is taken.
    const other = { ...read!, limits: [{ ...limit!, in: [0n, limit!.in[0]] as [bigint, bigint], status: [4, 0] as [number, number] }] }
    assert.equal(makerView(state, record, other, null).take!.pay, 'mMUMB')
  })

  it('a read that fails is said: with no earlier one, and with one by its block', () => {
    assert.equal(view('In').silence, null)
    const before = maker(record, 'Reading')
    assert.equal(makerView({ ...before.state, makerSilent: true }, record, null, null).silence, 'Unichain didn’t answer.')
    const { state, read } = maker(record, 'In')
    const v = makerView({ ...state, makerSilent: true }, record, read, null)
    assert.equal(v.silence, 'Unichain didn’t answer. This is the maker at block 67,400,788.')
    assert.equal(v.take!.sides[0]!.shown, '2,067')
    assert.equal(v.books!.verdict!.ok, true)
  })

  it('a walk that stopped is said, unless the maker’s own silence already is', () => {
    const { state, read } = maker(record, 'In')
    const stopped = { ...state, phase: 'noAnswer' as const, completeTo: { block: 67_353_846n, timestamp: null } }
    assert.equal(makerView(stopped, record, read, null).line, 'Unichain didn’t answer. This is complete to block 67,353,846.')
    assert.equal(makerView({ ...stopped, makerSilent: true }, record, read, null).line, null)
    assert.equal(view('In').line, null)
  })

  it('fills, fees and books are of the last whole set of rows, never of a part', () => {
    const forty = maker(record, 'Forty fills')
    const { state, read } = maker(record, 'In')
    // Newer swaps are in the list, but the walk has not reached the record yet.
    const part = { ...state, rows: forty.state.rows, gap: forty.state.rows.at(-7)!.block, phase: 'record' as const }
    const v = makerView(part, record, read, null)
    assert.equal(v.count, 6)
    assert.deepEqual(v.fees, makerView(state, record, read, null).fees)
    // And the read it holds still compares: those rows reached its block.
    assert.equal(v.books!.verdict!.ok, true)
  })

  it('?maker= is read strictly', () => {
    assert.equal(readMaker(`?maker=${OTHERS[0]}`), OTHERS[0]!.toLowerCase())
    for (const search of ['', '?maker=0x12', `?maker=${OTHERS[0]}0`, `?maker=${OTHERS[0]!.slice(2)}`])
      assert.equal(readMaker(search), null, search)
  })
})

describe('test_P303_channel: the limit’s two banks', () => {
  const fill = (away: number, out = false) => ({ tx: '0x01' as const, time: 1_797_900_000, size: 1000, away, out })
  const draw = (fills: ReturnType<typeof fill>[]) => limits(fills, 200, false)

  it('a fill at the opening price is in the middle, one at the limit is on a bank', () => {
    const [mid, high, low] = draw([fill(0), fill(200), fill(-200)]).dots
    assert.equal((high!.y + low!.y) / 2, mid!.y)
    assert.ok(high!.y < mid!.y && mid!.y < low!.y)
  })

  it('a missed fill is a cross, not a dot; a dot links to its swap and says its price', () => {
    const drawn = draw([fill(-54.6), fill(200, true)])
    assert.deepEqual([drawn.dots.length, drawn.crosses.length], [1, 1])
    assert.equal(drawn.dots[0]!.href, '/activity?tx=0x01')
    assert.equal(drawn.dots[0]!.label, '1,000 mUSDC, 0.55% under the opening price')
  })
})
