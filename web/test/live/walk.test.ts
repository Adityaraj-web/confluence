// The walk against Unichain as it is now, on each of its endpoints alone: down to the pool's start, the same rows
// as the record holds up to its block; and the pool alone against the Lens one block before. Read only.
// Run: pnpm --dir web run test:live
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, describe, it } from 'node:test'
import { readContract } from 'viem/actions'
import { lensAbi } from '../../src/abi/lens.ts'
import { atOneBlock } from '../../src/chain/client.ts'
import { LENS, POOL_KEY, WALK_ENDPOINTS } from '../../src/chain/constants.ts'
import { poolAlone } from '../../src/log/alone.ts'
import { sameAnchor } from '../../src/log/anchor.ts'
import { filledLegs, readRecord, type RecordFile, type SwapRow } from '../../src/log/row.ts'
import { walk, type Step } from '../../src/log/walk.ts'

const file = JSON.parse(readFileSync(new URL('../../src/data/history.json', import.meta.url), 'utf8')) as RecordFile
const record = readRecord(file)
const figures = (r: SwapRow) =>
  ({ block: r.block, tx: r.tx, paid: r.paid, got: r.got, makerIn: r.makerIn, makerOut: r.makerOut, clean: r.clean })
const seen: Record<string, string | number>[] = []

describe('test_P303_walkLive', () => {
  after(() => console.table(seen))

  for (const url of WALK_ENDPOINTS) {
    it(`${new URL(url).host}: down to the start, the record’s rows`, { timeout: 120_000 }, async () => {
      let requests = 0
      const counted: typeof fetch = (input, init) => (requests++, fetch(input, init))
      const steps: Step[] = []
      let from: Parameters<typeof walk>[0]['from']
      const started = performance.now()
      for (;;) {
        const result = await walk({ urls: [url], fetchFn: counted, from, known: () => null, onBlock: (s) => steps.push(s) })
        if (result.end === 'start') break
        assert.equal(result.end, 'limit', `the walk stopped at block ${result.rest?.block}`)
        from = result.rest!
      }
      seen.push({ endpoint: new URL(url).host, blocks: steps.length, requests, seconds: ((performance.now() - started) / 1000).toFixed(1) })
      const held = steps.filter((s) => s.anchor.block <= record.readAt.block)
      for (const step of held) assert.ok(sameAnchor(step.anchor, record.anchors.get(step.anchor.block)!), `block ${step.anchor.block}`)
      const rows = held.flatMap((s) => s.rows).sort((a, b) => Number(a.block - b.block) || a.logIndex - b.logIndex)
      assert.deepEqual(rows.map(figures), record.rows.map(figures))
    })

    it(`${new URL(url).host}: with nothing new, two requests`, async () => {
      let requests = 0
      const counted: typeof fetch = (input, init) => (requests++, fetch(input, init))
      let read = 0
      const result = await walk({
        urls: [url], fetchFn: counted, onBlock: () => read++,
        known: (next) => {
          const held = record.anchors.get(next.block)
          return held && sameAnchor(held, next) ? 'met' : null
        },
      })
      assert.equal(result.end, 'met')
      // A swap since the record was written costs two more requests, and the ticks two more if a leg filled.
      assert.ok(read > 0 || requests === 2, `${requests} requests for nothing new`)
      seen.push({ endpoint: `${new URL(url).host}, from the record`, blocks: read, requests, seconds: '' })
    })
  }
})

describe('test_P303_poolAloneLive', () => {
  it('equals the Lens one block before, to the wei, for every recorded swap with a leg', { timeout: 60_000 }, async () => {
    const legged = record.rows.filter((r) => filledLegs(r.legs).length > 0 && r.filledInFull)
    assert.ok(legged.length >= 5)
    const { value, url } = await atOneBlock({ urls: WALK_ENDPOINTS })(async (client) => {
      const quotes = []
      for (const r of legged) {
        const asked = r.exactIn ? -r.paid : r.got
        quotes.push(await readContract(client, {
          address: LENS, abi: lensAbi, functionName: 'quote', args: [POOL_KEY, r.zeroForOne, asked], blockNumber: r.block - 1n,
        }))
      }
      return quotes
    })
    legged.forEach((r, i) => {
      const lens = r.exactIn ? value[i]!.poolOnlyOut : value[i]!.poolOnlyIn
      assert.deepEqual(poolAlone(r), { kind: 'figure', amount: lens }, `block ${r.block}`)
      console.log(`  block ${r.block}: pool alone ${lens}, the same from ${new URL(url).host}`)
    })
  })
})
