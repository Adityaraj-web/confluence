// The maker's read against Unichain, on each of the walk's endpoints alone. Read only.
// Run: pnpm --dir web run test:live
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { WALK_ENDPOINTS } from '../../src/chain/constants.ts'
import { readRecord, type RecordFile } from '../../src/log/row.ts'
import { books } from '../../src/log/sums.ts'
import { createMakerReader } from '../../src/maker/makerReader.ts'

const record = readRecord(JSON.parse(readFileSync(new URL('../../src/data/history.json', import.meta.url), 'utf8')) as RecordFile)

describe('test_P303_makerReadLive', () => {
  for (const url of WALK_ENDPOINTS) {
    it(`${new URL(url).host}: at the record’s block the books add up; at the head every maker has limits`, { timeout: 60_000 }, async () => {
      const read = createMakerReader({ urls: [url] })
      const then = await read(record.readAt.block)
      assert.equal(then.block, record.readAt.block)
      for (const slot of record.registry) {
        const hash = slot.strategyHash.toLowerCase()
        const brought = record.makers[slot.strategyHash]!
        assert.deepEqual(then.balances[hash], books(brought.balances, slot.strategyHash, record.rows, then.block).should)
      }
      const now = await read(null)
      assert.ok(now.block > record.readAt.block)
      assert.deepEqual(now.limits.map((l) => l.strategyHash), now.registry.map((s) => s.strategyHash))
      assert.ok(now.sqrtPriceX96 > 0n)
    })
  }
})
