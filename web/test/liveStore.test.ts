import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import type { ChainReader } from '../src/chain/reader.ts'
import { recorded } from '../src/data/recorded.ts'
import { createLiveStore, EVERY_MS } from '../src/page/liveStore.ts'

/** The store only asks a document whether it is hidden and to be told when that changes. */
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} } as unknown as Document

const settle = () => new Promise((done) => setImmediate(done))

describe('test_P301_fallback', () => {
  it('a failed look at the ladder does not mark a quote that just arrived', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const amount = 1_111_000_000n // between two ladder steps
    const rung = recorded.ladders.true.find((r) => r.amount === 1_100_000_000n)!
    let checksFail = false
    const reader: ChainReader = {
      async quote(asked) {
        if (asked !== amount && checksFail) throw new Error('every endpoint is down')
        const quoter = recorded.quotes.true.quoter
        return { block: 100n, url: 'x', lens: asked === amount ? rung.lens : recorded.ladders.true.find((r) => r.amount === asked)!.lens, quoter, strategies: recorded.strategies }
      },
      async ladder(zeroForOne) {
        return { block: 100n, url: 'x', rungs: recorded.ladders[`${zeroForOne}`] }
      },
    }
    const store = createLiveStore(reader, recorded, { amount, zeroForOne: true })
    const stop = store.start()
    await settle()
    assert.equal(store.get().live, true)
    checksFail = true
    mock.timers.tick(EVERY_MS) // the re-read: the quote answers, the look at the nearest step does not
    await settle()
    assert.equal(store.get().failed, false)
    stop()
    mock.timers.reset()
  })
})
