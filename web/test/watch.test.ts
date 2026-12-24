import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createClient, encodeAbiParameters, encodeEventTopics, http } from 'viem'
import { unichain } from 'viem/chains'
import type { Advice } from '../scripts/poolAdvice.ts'
import { check } from '../scripts/watch.ts'
import { hookEventsAbi } from '../src/abi/hook.ts'
import { HOOK, POOL_ID } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import type { RecordFile } from '../src/log/row.ts'
import { logsOf, Node, txOf, URLS, type Block } from './fixtures/node.ts'

const file = JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as RecordFile
const TOP = file.readAt.block
const MAKER = `0x${'ab'.repeat(20)}` as Hex
const HASH = `0x${'cd'.repeat(32)}` as Hex
const PARAMS = { feeE9: 3_000_000, bandBps: 200, driftTicks: 300, exclusive: true, salt: 0n }

type Name = 'MakerRegistered' | 'MakerUnregistered' | 'MakerEvicted'

/** A registry event as the hook logs it, in a transaction of its own unless one is named. */
function registry(name: Name, block: number, tx = txOf(block, 50), logIndex = 50) {
  const event = hookEventsAbi.find((e) => e.name === name)!
  const rest = event.inputs.filter((p) => !('indexed' in p && p.indexed))
  const values = name === 'MakerRegistered' ? [HASH, PARAMS, 1n] : name === 'MakerEvicted' ? [HASH, 1] : [HASH]
  return {
    address: HOOK as Hex,
    topics: encodeEventTopics({ abi: hookEventsAbi, eventName: name, args: { poolId: POOL_ID, maker: MAKER } }) as Hex[],
    data: encodeAbiParameters(rest, values as never),
    blockNumber: `0x${block.toString(16)}` as Hex, transactionHash: tx, logIndex: `0x${logIndex.toString(16)}` as Hex,
  }
}

interface Run { blocks?: Block[]; extra?: Node['extra']; advice?: Advice['kind'] | 'unread'; down?: boolean; record?: RecordFile; head?: number }

async function run({ blocks = [], extra = [], advice = 'fine', down, record = file, head = TOP + 100 }: Run = {}) {
  const node = new Node(blocks, head)
  node.extra = extra
  if (down) for (const url of URLS) node.down.add(url)
  const said: string[] = []
  const code = await check({
    client: createClient({ chain: unichain, transport: http(URLS[0], { fetchFn: node.fetchFn, retryCount: 0 }) }),
    file: record,
    walk: { urls: URLS, fetchFn: node.fetchFn },
    pool: async () => {
      if (advice === 'unread') throw new Error('no answer')
      if (advice === 'repair') return { kind: 'repair', zeroForOne: true, amount: 12_500_000n }
      return { kind: advice } as Advice
    },
    print: (line) => void said.push(line),
    pause: 0,
  })
  return { code, said: said.join('\n') }
}

const after = (...offsets: number[]) => offsets.map((o) => ({ block: TOP + o }))

describe('test_P303_watch', () => {
  it('all clear: exit 0, and it says what it looked at', async () => {
    const { code, said } = await run({ blocks: after(10, 20) })
    assert.equal(code, 0, said)
    assert.match(said, /2 swaps/)
    assert.match(said, /All clear\.$/)
  })

  it('a swap only the scan finds: exit 1', async () => {
    // Logs at a block the hook's slot does not name: the walk passes it by.
    const unnamed = logsOf({ block: TOP + 15 }).slice(1)
    const { code, said } = await run({ blocks: after(10, 20), extra: unnamed })
    assert.equal(code, 1, said)
    assert.match(said, /the walk and the scan disagree/)
    assert.match(said, new RegExp(`only the scan: block ${TOP + 15} `))
  })

  it('more than 25 swaps not in the record: exit 1, and the command to run is named', async () => {
    const many = (n: number) => after(...Array.from({ length: n }, (_, i) => 10 + i * 2))
    assert.equal((await run({ blocks: many(25) })).code, 0)
    const { code, said } = await run({ blocks: many(26) })
    assert.equal(code, 1, said)
    assert.match(said, /26 swaps are not in the record/)
    assert.match(said, /pnpm --dir web history/)
  })

  it('a maker evicted twice in a day: exit 1; once: exit 0', async () => {
    const once = [registry('MakerRegistered', TOP + 1), registry('MakerEvicted', TOP + 2)]
    assert.equal((await run({ extra: once })).code, 0)
    const twice = [...once, registry('MakerRegistered', TOP + 3), registry('MakerEvicted', TOP + 4)]
    const { code, said } = await run({ extra: twice })
    assert.equal(code, 1, said)
    assert.match(said, new RegExp(`${MAKER} was evicted twice within 24 hours`, 'i'))
  })

  it('a maker out and in twice in a day, in one transaction each or in two: exit 1', async () => {
    const swapped = (block: number) => [
      registry('MakerUnregistered', block, txOf(block, 50), 50), registry('MakerRegistered', block, txOf(block, 50), 51),
    ]
    const first = registry('MakerRegistered', TOP + 1)
    assert.equal((await run({ extra: [first, ...swapped(TOP + 2)] })).code, 0, 'once is a change of rules')
    const inOne = await run({ extra: [first, ...swapped(TOP + 2), ...swapped(TOP + 3)] })
    assert.equal(inOne.code, 1, inOne.said)
    assert.match(inOne.said, /took its strategy off and put one back twice within 24 hours/)
    const inTwo = await run({ extra: [
      first, registry('MakerUnregistered', TOP + 2), registry('MakerRegistered', TOP + 3),
      registry('MakerUnregistered', TOP + 4), registry('MakerRegistered', TOP + 5),
    ] })
    assert.equal(inTwo.code, 1, inTwo.said)
  })

  it('churn that is long past and already in the record is not said for ever', async () => {
    const old = TOP - 500_000
    const entry = (name: Name, block: number) => ({
      name, block, logIndex: 1, tx: txOf(block), args: { poolId: POOL_ID, maker: MAKER, strategyHash: HASH, reason: 1,
        params: { ...PARAMS, salt: '0' } },
    })
    const record: RecordFile = {
      ...file,
      events: [entry('MakerRegistered', old), entry('MakerEvicted', old + 1), entry('MakerRegistered', old + 2),
        entry('MakerEvicted', old + 3), ...file.events],
      times: { ...file.times, ...Object.fromEntries([0, 1, 2, 3].map((i) => [old + i, file.readAt.timestamp - 500_000 + i])) },
    }
    const { code, said } = await run({ record })
    assert.equal(code, 0, said)
    // Recorded and less than a day old at the head the node answers: still said.
    const now = 1_790_000_000 + TOP + 98
    const recent: RecordFile = {
      ...record,
      times: { ...record.times, ...Object.fromEntries([0, 1, 2, 3].map((i) => [old + i, now - 3600 + i])) },
    }
    assert.equal((await run({ record: recent })).code, 1)
  })

  it('the pool needs repair: exit 1; a pool only off centre does not', async () => {
    const { code, said } = await run({ advice: 'repair' })
    assert.equal(code, 1, said)
    assert.match(said, /needs repair: swap 12\.5 mUSDC/)
    assert.match(said, /pnpm --dir web pool/)
    assert.equal((await run({ advice: 'recentre' })).code, 0)
    assert.equal((await run({ advice: 'wait' })).code, 0)
  })

  it('no endpoint answers: exit 2, and it says NOT CHECKED, never that all is clear', async () => {
    const { code, said } = await run({ down: true, advice: 'unread' })
    assert.equal(code, 2, said)
    assert.match(said, /NOT CHECKED/)
    assert.doesNotMatch(said, /All clear/)
  })

  it('one part unread is not a pass, and a problem found beside it is exit 1', async () => {
    const unread = await run({ advice: 'unread' })
    assert.equal(unread.code, 2, unread.said)
    assert.match(unread.said, /NOT CHECKED: the demo pool/)
    const both = await run({ advice: 'repair', down: true })
    assert.equal(both.code, 1, both.said)
    assert.match(both.said, /NOT CHECKED/)
  })
})
