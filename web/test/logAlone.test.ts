import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { alonePath, onlyEnds, poolAlone } from '../src/log/alone.ts'
import { eventsOf, swapRows, type RawLog, type SwapRow } from '../src/log/row.ts'
import { CENTRE_SQRT_PRICE, POSITION } from '../src/chain/constants.ts'
import { recorded } from '../src/data/recorded.ts'
import raw from '../src/data/recorded.json' with { type: 'json' }

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const walk = read('./fixtures/walk.json') as { blocks: { block: number; logs: RawLog[] }[] }
const lens = read('./fixtures/alone.json') as {
  swaps: { block: number; poolOnlyIn: string; poolOnlyOut: string }[]
  edges: { zeroForOne: boolean; spec: string; sqrtPriceX96: string; liquidity: string; fee: number; crosses: number; poolOnlyIn: string; poolOnlyOut: string }[]
}
const rows = swapRows(eventsOf(walk.blocks.flatMap((b) => b.logs))).map((r) => ({ ...r, clean: true }))
const legged = rows.filter((r) => r.legs.length > 0)

describe('test_P303_poolAlone', () => {
  it('the position constant is the record’s', () => {
    assert.deepEqual([POSITION.lower, POSITION.upper], [...recorded.range])
    assert.equal(POSITION.liquidity, BigInt(raw.liquidity))
    assert.ok(CENTRE_SQRT_PRICE > 0)
  })

  it('equals the Lens one block before, to the wei, for all five swaps with a leg', () => {
    assert.equal(legged.length, 5)
    for (const row of legged) {
      const want = lens.swaps.find((s) => BigInt(s.block) === row.block)!
      assert.deepEqual(poolAlone(row), { kind: 'figure', amount: BigInt(row.exactIn ? want.poolOnlyOut : want.poolOnlyIn) }, `block ${row.block}`)
    }
  })

  for (const e of lens.edges) {
    const spec = BigInt(e.spec)
    it(`across tick ${e.crosses}, ${e.zeroForOne ? 'down' : 'up'}, ${spec < 0n ? 'exact in' : 'exact out'} ${e.spec}: the Lens’s wei`, () => {
      const before = { sqrtPriceX96: BigInt(e.sqrtPriceX96), liquidity: BigInt(e.liquidity), fee: e.fee }
      const path = alonePath(before, e.zeroForOne, spec < 0n, spec < 0n ? -spec : spec)
      assert.equal(path.dry, false)
      assert.equal(path.amount, BigInt(spec < 0n ? e.poolOnlyOut : e.poolOnlyIn))
    })
  }

  const base = legged.find((r) => r.exactIn)!
  const none = (change: Partial<SwapRow>) => assert.deepEqual(poolAlone({ ...base, ...change }), { kind: 'none' })

  it('no figure for a partial fill', () => none({ filledInFull: false }))
  it('no figure when no leg filled', () => none({ legs: base.legs.map((l) => ({ ...l, status: 2 })) }))
  it('no figure with foreign liquidity at the price', () => none({ before: { ...base.before!, liquidity: POSITION.liquidity + 1n } }))
  it('no figure with a foreign tick inside the range', () => none({ clean: false }))
  it('no figure when the ticks could not be read', () => none({ clean: null }))
  it('no figure for a lone pool swap', () => none({ before: null }))

  it('a path past the position’s end would have run dry', () => {
    assert.deepEqual(poolAlone({ ...base, paid: 10_000_000_000n }), { kind: 'dry' })
    const out = legged.find((r) => !r.exactIn)!
    assert.deepEqual(poolAlone({ ...out, got: 100_000n * 10n ** 18n }), { kind: 'dry' })
  })

  it('a price outside the position gives no figure', () =>
    none({ before: { ...base.before!, sqrtPriceX96: 1n << 96n } }))
})

describe('test_P303_poolAlone: the two bitmap words', () => {
  const bit = (compressed: number) => 1n << BigInt(compressed - Math.floor(compressed / 256) * 256)
  const ends: [bigint, bigint] = [bit(4595), bit(4615)]

  it('only the two ends: free', () => assert.equal(onlyEnds(ends), true))
  it('a tick inside the range, either word', () => {
    assert.equal(onlyEnds([ends[0] | bit(4600), ends[1]]), false)
    assert.equal(onlyEnds([ends[0], ends[1] | bit(4610)]), false)
    assert.equal(onlyEnds([ends[0] | bit(4596), ends[1]]), false)
    assert.equal(onlyEnds([ends[0], ends[1] | bit(4614)]), false)
  })
  it('ticks outside the range do not count', () =>
    assert.equal(onlyEnds([ends[0] | bit(4352) | bit(4594), ends[1] | bit(4616) | bit(4863)]), true))
  it('an answer without both words is not free', () => assert.equal(onlyEnds([ends[0]]), false))
})
