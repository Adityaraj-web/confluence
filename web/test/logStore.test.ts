import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { listItems } from '../src/activity/list.ts'
import { decodeAnchor } from '../src/log/anchor.ts'
import { eventsOf, swapRows, type SwapRow } from '../src/log/row.ts'
import { createLogStore, type Recorded } from '../src/log/store.ts'
import { liveLine } from '../src/log/words.ts'
import type { MakerRead } from '../src/maker/model.ts'
import { Node, URLS, logsOf, wordOf, type Block } from './fixtures/node.ts'

const rowsOf = (blocks: Block[]): SwapRow[] => blocks.flatMap((b) => swapRows(eventsOf(logsOf(b))).map((r) => ({ ...r, clean: true })))
const recordOf = (blocks: Block[]): Recorded => ({
  readAt: { block: BigInt(blocks.at(-1)!.block + 5), timestamp: 1 },
  rows: rowsOf(blocks),
  anchors: new Map(blocks.map((b) => [BigInt(b.block), decodeAnchor(wordOf(b))])),
  registry: [],
})
const OLD: Block[] = [{ block: 100 }, { block: 120 }]
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ block: 200 + i * 3 }))

function start(node: Node, record = recordOf(OLD), hidden = () => false) {
  return createLogStore(record, { urls: URLS, fetchFn: node.fetchFn, hidden })
}
const blocks = (rows: SwapRow[]) => rows.map((r) => Number(r.block))

describe('test_P303_walk: the store', () => {
  it('the record first, newest on top, before anything is asked', () => {
    const store = start(new Node(OLD))
    assert.deepEqual(blocks(store.get().rows), [120, 100])
    assert.equal(store.get().phase, 'record')
    assert.equal(store.get().totals.swaps, 2)
  })

  it('with no endpoint answering it stays whole and says to which block', async () => {
    const node = new Node(OLD)
    for (const url of URLS) node.down.add(url)
    const store = start(node)
    await store.poll()
    assert.deepEqual([store.get().phase, store.get().completeTo.block, store.get().rows.length], ['noAnswer', 125n, 2])
  })

  it('newer swaps come in on top; the first catch-up is not "just now", a later swap is', async () => {
    const node = new Node([...OLD, { block: 200 }])
    const store = start(node)
    await store.poll()
    assert.deepEqual(blocks(store.get().rows), [200, 120, 100])
    assert.deepEqual([store.get().phase, store.get().found, store.get().arrived], ['upToDate', 1, null])
    assert.equal(store.get().totals.swaps, 3)
    node.blocks.push({ block: 300 })
    node.head = 310
    await store.poll()
    assert.equal(Number(store.get().arrived!.block), 300)
    assert.deepEqual(blocks(store.get().rows), [300, 200, 120, 100])
  })

  it('more than 100 newer: the totals stay the record’s, the next look does not read on, "more" does', async () => {
    const node = new Node([...OLD, ...many(105)])
    const store = start(node)
    await store.poll()
    assert.equal(store.get().phase, 'capped')
    assert.equal(store.get().rows.length, 102)
    assert.equal(store.get().totals.swaps, 2)
    assert.equal(store.get().gap, BigInt(200 + 5 * 3))
    const reads = node.count('eth_getLogs')
    await store.poll()
    assert.equal(node.count('eth_getLogs'), reads)
    assert.equal(store.get().phase, 'capped')
    await store.more()
    assert.deepEqual([store.get().phase, store.get().rows.length, store.get().totals.swaps, store.get().gap], ['upToDate', 107, 107, null])
  })

  it('a walk that fails half way leaves no hole: the next one reads the rest', async () => {
    const node = new Node([...OLD, { block: 200 }, { block: 210 }, { block: 220 }])
    for (const url of URLS) node.missing.set(url, new Set([210]))
    const store = start(node)
    await store.poll()
    assert.deepEqual([store.get().phase, blocks(store.get().rows), store.get().totals.swaps], ['noAnswer', [220, 120, 100], 2])
    node.missing.clear()
    node.blocks.push({ block: 230 })
    node.head = 240
    await store.poll()
    assert.deepEqual([store.get().phase, blocks(store.get().rows), store.get().totals.swaps], ['upToDate', [230, 220, 210, 200, 120, 100], 6])
  })

  it('a row the chain no longer has is dropped', async () => {
    const node = new Node([...OLD, { block: 200 }, { block: 210 }])
    const store = start(node)
    await store.poll()
    node.blocks = [...OLD, { block: 200 }, { block: 215 }]
    node.head = 225
    await store.poll()
    assert.deepEqual(blocks(store.get().rows), [215, 200, 120, 100])
    // And when nothing took its place.
    node.blocks = [...OLD, { block: 200 }]
    await store.poll()
    assert.deepEqual(blocks(store.get().rows), [200, 120, 100])
  })

  it('an endpoint that is behind takes nothing away', async () => {
    const node = new Node([...OLD, { block: 200 }])
    const store = start(node)
    await store.poll()
    for (const url of URLS) node.behind.set(url, node.head - 150)
    await store.poll()
    assert.deepEqual(blocks(store.get().rows), [200, 120, 100])
  })

  it('the registry is read once, and again with each new swap', async () => {
    const node = new Node(OLD)
    const store = start(node)
    const calls = () => node.log.filter((r) => r.method === 'eth_call').length
    await store.poll()
    assert.equal(calls(), 1)
    assert.deepEqual(store.get().registry, [])
    await store.poll()
    assert.equal(calls(), 1)
    node.blocks.push({ block: 200, leg: false })
    node.head = 210
    await store.poll()
    assert.equal(calls(), 2)
  })

  it('rows show as they are found, newest first, before the walk ends', async () => {
    const node = new Node([...OLD, { block: 200 }, { block: 210 }])
    const store = start(node)
    const seen: number[][] = []
    store.subscribe(() => seen.push(blocks(store.get().rows)))
    await store.poll()
    assert.deepEqual(seen[0], [210, 120, 100])
    assert.equal(store.get().arrived, null)
  })

  it('totals only ever go from one whole set to the next', async () => {
    const node = new Node([...OLD, { block: 200 }])
    const store = start(node)
    const seen: number[] = []
    store.subscribe(() => seen.push(store.get().totals.swaps))
    await store.poll()
    node.blocks.push({ block: 300 }, { block: 310 })
    node.head = 320
    await store.poll()
    assert.deepEqual(seen.filter((n, i) => n !== seen[i - 1]), [3, 5])
    assert.equal(Number(store.get().arrived!.block), 310)
  })

  it('a tick read that failed is asked again at each look, endpoint by endpoint; until then the totals wait', async () => {
    const node = new Node([...OLD, { block: 200 }])
    node.ticksFail = true
    const store = start(node)
    await store.poll()
    const before = store.get().totals
    assert.deepEqual([store.get().rows[0]!.clean, before.swaps], [null, 2])
    await store.poll()
    assert.deepEqual([store.get().rows[0]!.clean, store.get().totals.swaps], [null, 2])

    node.ticksFail = false
    // The first endpoint fails once more; the second answers.
    node.faults.push({ method: 'eth_call', fault: 503 })
    await store.poll()
    const after = store.get().totals
    assert.deepEqual([store.get().rows[0]!.clean, after.swaps], [true, 3])
    assert.ok(after.gain[1] > before.gain[1])
    assert.ok(node.log.some((r) => r.url === URLS[1] && r.method === 'eth_call' && r.block === 199))
    // And once it is known, it is not asked for again.
    const calls = node.count('eth_call')
    await store.poll()
    assert.equal(node.count('eth_call'), calls)
  })

  it('a swap that arrives is marked so the first time it is listed, not once the walk has ended', async () => {
    const node = new Node([...OLD])
    const store = start(node)
    await store.poll()
    const marked: (number | null)[] = []
    store.subscribe(() => {
      if (blocks(store.get().rows).includes(300)) marked.push(store.get().arrived && Number(store.get().arrived!.block))
    })
    node.blocks.push({ block: 200 }, { block: 300 })
    node.head = 310
    await store.poll()
    assert.ok(marked.length > 0)
    assert.deepEqual([...new Set(marked)], [300])
  })

  it('“Just now” gives way to “Up to date” at the next look that finds nothing new', async () => {
    const node = new Node([...OLD])
    const store = start(node)
    await store.poll()
    node.blocks.push({ block: 200 })
    node.head = 230
    await store.poll()
    assert.match(liveLine(store.get()).text, /^Just now: /)
    node.head = 1_200
    await store.poll()
    assert.equal(store.get().arrived, null)
    assert.equal(liveLine(store.get()).text, 'Up to date at block 1,198.')
  })

  // A node without the old state can answer an empty slot, which reads as "no swap before this".
  it('an empty slot at the head is not the pool’s start when the record holds swaps: the next endpoint is asked', async () => {
    const node = new Node([...OLD, { block: 200 }])
    node.empty.set(URLS[0]!, new Set([node.head - 2]))
    const store = start(node)
    await store.poll()
    assert.deepEqual([store.get().phase, blocks(store.get().rows)], ['upToDate', [200, 120, 100]])
    for (const url of URLS) node.empty.set(url, new Set([node.head - 2]))
    const none = start(node)
    await none.poll()
    assert.deepEqual([none.get().phase, blocks(none.get().rows), none.get().completeTo.block], ['noAnswer', [120, 100], 125n])
  })

  it('an empty slot half way down hides no swap', async () => {
    const node = new Node([...OLD, { block: 200 }, { block: 210 }])
    node.empty.set(URLS[0]!, new Set([199]))
    const store = start(node)
    await store.poll()
    assert.deepEqual([store.get().phase, blocks(store.get().rows), store.get().totals.swaps], ['upToDate', [210, 200, 120, 100], 4])
    for (const url of URLS) node.empty.set(url, new Set([199]))
    const none = start(node)
    await none.poll()
    assert.deepEqual([none.get().phase, blocks(none.get().rows), none.get().totals.swaps], ['noAnswer', [210, 120, 100], 2])
  })

  it('after a look that failed half way, the break’s button reads again', async () => {
    const node = new Node([...OLD, { block: 200 }, { block: 210 }])
    for (const url of URLS) node.missing.set(url, new Set([200]))
    const store = start(node)
    await store.poll()
    assert.deepEqual([store.get().phase, store.get().gap], ['noAnswer', 210n])
    node.missing.clear()
    await store.more()
    assert.deepEqual([store.get().phase, blocks(store.get().rows), store.get().gap], ['upToDate', [210, 200, 120, 100], null])
  })

  it('no break while a later look is still reading', async () => {
    const node = new Node([...OLD])
    const store = start(node)
    await store.poll()
    const drawn: string[] = []
    store.subscribe(() => drawn.push(...listItems(store.get(), { opened: { timestamp: 1 }, times: {} }, 25).map((i) => i.kind)))
    node.blocks.push({ block: 200 }, { block: 210 })
    node.head = 220
    await store.poll()
    assert.ok(drawn.includes('swap'))
    assert.equal(drawn.includes('gap'), false)
  })

  it('a swap found long after it happened is listed, not announced as just now', async () => {
    const node = new Node([...OLD])
    const store = start(node)
    await store.poll()
    const marked: unknown[] = []
    store.subscribe(() => marked.push(store.get().arrived))
    // As when a tab that was hidden for a quarter of an hour is shown.
    node.blocks.push({ block: 200 })
    node.head = 1_100
    await store.poll()
    assert.deepEqual(blocks(store.get().rows), [200, 120, 100])
    assert.deepEqual([...new Set(marked)], [null])
    assert.equal(liveLine(store.get()).text, 'Up to date at block 1,098.')
  })

  it('silence after a look that was answered still says the day', async () => {
    const node = new Node([...OLD])
    const store = start(node)
    await store.poll()
    for (const url of URLS) node.down.add(url)
    await store.poll()
    // The record was read at block 125 at time 1, and Unichain makes a block a second.
    assert.deepEqual(store.get().completeTo, { block: 128n, timestamp: 4 })
    assert.equal(liveLine(store.get()).text, 'Unichain didn’t answer. This is complete to block 128, 1 January.')
  })

  // What /maker adds: one read of the maker with each look.
  const read = (block: bigint): MakerRead => ({
    block, limits: [], balances: {}, sqrtPriceX96: 1n,
    registry: [{ maker: `0x${'11'.repeat(20)}`, strategyHash: `0x${'22'.repeat(32)}`, params: { feeE9: 1, bandBps: 1, driftTicks: 1, exclusive: true, salt: 0n } }],
  })

  it('the maker is read with each look, at the block the walk named; its registry is the page’s', async () => {
    const node = new Node([...OLD])
    const asked: (bigint | null)[] = []
    const store = createLogStore(recordOf(OLD), {
      urls: URLS, fetchFn: node.fetchFn, hidden: () => false, maker: async (at) => (asked.push(at), read(at!)),
    })
    assert.deepEqual([store.get().maker, store.get().makerSilent], [null, false])
    await store.poll()
    node.head = 400
    await store.poll()
    assert.deepEqual(asked, [BigInt(130 - 2), 398n])
    assert.deepEqual([store.get().maker!.block, store.get().completeTo.block], [398n, 398n])
    assert.equal(store.get().registry, store.get().maker!.registry)
    // The read holds the registry, so it is not asked for on its own.
    assert.equal(node.count('eth_call'), 0)
  })

  it('a maker read that fails is said, and the earlier one is kept with its block', async () => {
    const node = new Node([...OLD])
    let fails = true
    const store = createLogStore(recordOf(OLD), {
      urls: URLS, fetchFn: node.fetchFn, hidden: () => false,
      maker: async (at) => { if (fails) throw new Error('no answer'); return read(at!) },
    })
    await store.poll()
    assert.deepEqual([store.get().maker, store.get().makerSilent], [null, true])
    fails = false
    await store.poll()
    assert.deepEqual([store.get().maker!.block, store.get().makerSilent], [128n, false])
    fails = true
    node.head = 400
    await store.poll()
    assert.deepEqual([store.get().maker!.block, store.get().makerSilent], [128n, true])
  })

  it('with the walk unanswered the maker is still asked, with no block to name', async () => {
    const node = new Node(OLD)
    for (const url of URLS) node.down.add(url)
    const asked: (bigint | null)[] = []
    const store = createLogStore(recordOf(OLD), {
      urls: URLS, fetchFn: node.fetchFn, hidden: () => false,
      maker: async (at) => { asked.push(at); throw new Error('no answer') },
    })
    await store.poll()
    assert.deepEqual([asked, store.get().makerSilent], [[null], true])
  })

  it('`whole` never mixes a part: the rows of the last time everything down to the record was read', async () => {
    const node = new Node([...OLD, ...many(105)])
    const store = start(node)
    assert.deepEqual(blocks(store.get().whole), [120, 100])
    await store.poll()
    assert.equal(store.get().phase, 'capped')
    assert.deepEqual(blocks(store.get().whole), [120, 100])
    await store.more()
    assert.equal(store.get().whole.length, 107)
  })

  it('a hidden tab that is shown again looks at once, not at the next half minute', async (t) => {
    const node = new Node(OLD)
    const tab = new EventTarget()
    let hidden = true
    const store = createLogStore(recordOf(OLD), { urls: URLS, fetchFn: node.fetchFn, hidden: () => hidden, tab })
    const stop = store.start()
    // However the test ends, so that a failure does not leave the timer running.
    t.after(stop)
    const soon = () => new Promise((done) => setTimeout(done, 30))
    await soon()
    tab.dispatchEvent(new Event('visibilitychange'))
    await soon()
    assert.equal(node.log.length, 0, 'still hidden')
    hidden = false
    tab.dispatchEvent(new Event('visibilitychange'))
    await soon()
    assert.equal(node.count('eth_getStorageAt'), 1)
    stop()
    tab.dispatchEvent(new Event('visibilitychange'))
    await soon()
    assert.equal(node.count('eth_getStorageAt'), 1, 'stopped')
  })

  it('a hidden tab reads nothing', async () => {
    const node = new Node(OLD)
    const store = start(node, recordOf(OLD), () => true)
    const stop = store.start()
    await new Promise((done) => setTimeout(done, 20))
    stop()
    assert.equal(node.log.length, 0)
  })
})
