import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { decodeAnchor } from '../src/log/anchor.ts'
import { eventsOf, registryRows, swapRows, type Ev, type RawLog } from '../src/log/row.ts'
import type { Hex } from '../src/chain/reader.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const walk = read('./fixtures/walk.json') as { blocks: { block: number; word: Hex; prevWord: Hex; logs: RawLog[] }[] }
const history = read('./fixtures/history-p302.json')
const event = (name: string, block: number) => history.events.find((e: { name: string; block: number }) => e.name === name && e.block === block)

describe('test_P303_anchorWord: the hook’s first slot, from six real blocks', () => {
  for (const { block, word, prevWord } of walk.blocks) {
    it(`block ${block}: the tick, EMA, block and timestamp the log holds`, () => {
      const anchor = decodeAnchor(word)
      const logged = event('AnchorUpdated', block).args
      assert.equal(anchor.block, BigInt(block))
      assert.equal(anchor.snapTick, logged.snapTick)
      assert.equal(anchor.emaTickX, BigInt(logged.emaTickX))
      assert.equal(anchor.timestamp, logged.timestamp)
      assert.ok(decodeAnchor(prevWord).block < BigInt(block))
    })
  }

  it('a negative tick keeps its sign', () => {
    const word = (BigInt.asUintN(24, -5n) << 104n) | (BigInt.asUintN(56, -327_680n) << 128n) | (7n << 40n) | 9n
    const anchor = decodeAnchor(`0x${word.toString(16).padStart(64, '0')}`)
    assert.deepEqual(anchor, { timestamp: 9, block: 7n, snapTick: -5, emaTickX: -327_680n })
  })
})

describe('test_P303_rows: the six live swaps from their raw logs', () => {
  const rows = swapRows(eventsOf(walk.blocks.flatMap((b) => b.logs)))

  it('one row a swap, each with its block’s time', () => {
    assert.deepEqual(rows.map((r) => Number(r.block)), walk.blocks.map((b) => b.block).sort((a, b) => a - b))
    for (const r of rows) assert.equal(r.timestamp, event('AnchorUpdated', Number(r.block)).args.timestamp)
  })

  it('paid and got are the pool’s part plus the filled legs, and match what was asked', () => {
    for (const r of rows) {
      const asked = BigInt(event('ConfluenceSwap', Number(r.block)).args.amountSpecified)
      assert.equal(r.exactIn ? -r.paid : r.got, asked, `block ${r.block}`)
      assert.equal(r.paid, r.poolIn + r.makerIn)
      assert.equal(r.got, r.poolOut + r.makerOut)
      assert.equal(r.filledInFull, true)
    }
  })

  for (const which of ['exactIn', 'exactOut']) {
    it(`${which}: the figures of history.json and deployments/unichain.json`, () => {
      const demo = history.demo[which]
      const row = rows.find((r) => r.tx === demo.tx)!
      assert.equal(row.paid, BigInt(demo.amountIn))
      assert.equal(row.got, BigInt(demo.amountOut))
      assert.equal(row.makerIn, BigInt(demo.legIn))
      assert.equal(row.makerOut, BigInt(demo.legOut))
      const text = readFileSync(new URL('../../deployments/unichain.json', import.meta.url), 'utf8')
      const recorded = JSON.parse(text.replace(/:\s*(\d{16,})(?=\s*[,}\]])/g, ': "$1"')).demo.swaps[which]
      assert.equal(row.paid, BigInt(recorded.paid))
      assert.equal(row.got, BigInt(recorded.got))
    })
  }

  it('a ConfluenceSwap with no Swap after it is refused', () => {
    const logs = walk.blocks[0]!.logs.slice(0, -1)
    assert.throws(() => swapRows(eventsOf(logs)), /no Swap/)
  })

  it('a Swap with no ConfluenceSwap before it is a row the pool filled alone', () => {
    const logs = walk.blocks[0]!.logs
    const [row] = swapRows(eventsOf([logs[0]!, logs[2]!]))
    assert.equal(row!.before, null)
    assert.deepEqual(row!.legs, [])
    assert.equal(row!.makerIn, 0n)
    assert.equal(row!.paid, row!.poolIn)
  })

  it('logs of another pool or another contract are left out', () => {
    const [first] = walk.blocks[0]!.logs
    const other = { ...first!, topics: [first!.topics[0]!, `0x${'11'.repeat(32)}` as Hex] }
    const stranger = { ...first!, address: `0x${'22'.repeat(20)}` as Hex }
    assert.deepEqual(eventsOf([other, stranger]), [])
  })
})

describe('test_P303_churn', () => {
  const MAKER = '0xe4B6175C1549A20c57919c0EC776f50907FC61DD' as Hex
  const HASH = `0x${'aa'.repeat(32)}` as Hex
  const params = { feeE9: 3_000_000, bandBps: 200, driftTicks: 300 }
  const DAY = 86_400
  let n = 0
  const ev = (block: number, name: 'MakerRegistered' | 'MakerUnregistered' | 'MakerEvicted', tx = `0x${++n}` as Hex): Ev => ({
    block: BigInt(block), logIndex: ++n, tx, name,
    args: { maker: MAKER, strategyHash: HASH, params, reason: 2 },
  } as Ev)
  const run = (events: Ev[], times: Record<string, number>) => registryRows(events, times).map((r) => [r.what, r.again])

  it('one eviction', () => {
    assert.deepEqual(run([ev(1, 'MakerRegistered'), ev(2, 'MakerEvicted')], { 1: 0, 2: 60 }), [['joins', false], ['evicted', false]])
  })

  it('two evictions in a day: the second says so, and the maker is "back" between them', () => {
    const events = [ev(1, 'MakerRegistered'), ev(2, 'MakerEvicted'), ev(3, 'MakerRegistered'), ev(4, 'MakerEvicted')]
    assert.deepEqual(run(events, { 1: 0, 2: 60, 3: 120, 4: 60 + DAY }), [['joins', false], ['evicted', false], ['back', false], ['evicted', true]])
  })

  it('two evictions a week apart are not churn', () => {
    const events = [ev(1, 'MakerRegistered'), ev(2, 'MakerEvicted'), ev(3, 'MakerRegistered'), ev(4, 'MakerEvicted')]
    assert.deepEqual(run(events, { 1: 0, 2: 60, 3: 120, 4: 7 * DAY }).at(-1), ['evicted', false])
  })

  it('unregister and register in one transaction is one change of rules; a second within a day is marked', () => {
    const events = [ev(1, 'MakerRegistered'), ev(2, 'MakerUnregistered', '0xc1'), ev(2, 'MakerRegistered', '0xc1'),
      ev(3, 'MakerUnregistered', '0xc2'), ev(3, 'MakerRegistered', '0xc2'), ev(4, 'MakerUnregistered')]
    assert.deepEqual(run(events, { 1: 0, 2: 60, 3: 120, 4: 180 }),
      [['joins', false], ['changes', false], ['changes', true], ['leaves', false]])
  })
})
