// The rehearsal against Unichain as it is now: both directions, both modes, on each endpoint, with no wallet. Read
// only: eth_call, eth_getBlockByNumber and eth_simulateV1. Prints what it saw.
import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { ENDPOINTS, TOKENS } from '../../src/chain/constants.ts'
import { cut } from '../../src/chain/format.ts'
import type { Ask } from '../../src/chain/swapReader.ts'
import { createRehearser } from '../../src/swap/rehearse.ts'

const ASKS: Ask[] = [
  { amount: 1_000n * 10n ** 6n, mode: 'in', zeroForOne: true },
  { amount: 1_000n * 10n ** 18n, mode: 'in', zeroForOne: false },
  { amount: 1_000n * 10n ** 18n, mode: 'out', zeroForOne: true },
  { amount: 1_000n * 10n ** 6n, mode: 'out', zeroForOne: false },
]

const rows: Record<string, string | number>[] = []

describe('test_P302_rehearsalLive', () => {
  after(() => console.table(rows))

  for (const url of ENDPOINTS)
    for (const ask of ASKS) {
      const [pay, out] = ask.zeroForOne ? [TOKENS[0], TOKENS[1]] : [TOKENS[1], TOKENS[0]]
      const typed = ask.mode === 'in' ? pay : out
      const answered = ask.mode === 'in' ? out : pay
      const name = `${ask.mode === 'in' ? 'pay' : 'get'} ${cut(ask.amount, typed.decimals, 0)} ${typed.symbol}`
      const host = new URL(url).host

      it(`${host}: ${name}`, async () => {
        const r = await createRehearser({ urls: [url] })(ask)
        assert.equal(r.kind, 'done', r.kind === 'failed' ? r.why : r.kind)
        assert.ok(r.kind === 'done')
        const lens = ask.mode === 'in' ? r.lens.totalOut : r.lens.totalIn
        const rehearsed = ask.mode === 'in' ? r.outcome.got : r.outcome.paid
        rows.push({
          endpoint: host, swap: name, block: Number(r.block), answer: answered.symbol,
          quoter: String(r.quoter), lens: String(lens), rehearsed: String(rehearsed),
          leg: r.outcome.legs.map((l) => (l.status === 0 ? 'FILLED' : l.status)).join(), gas: Number(r.outcome.gasUsed),
        })
        assert.equal(lens, r.quoter, 'the Lens and the quoter differ')
        assert.equal(rehearsed, r.quoter, 'the rehearsed amount differs')
        // The amount that was typed is the amount that moved.
        assert.equal(ask.mode === 'in' ? r.outcome.paid : r.outcome.got, ask.amount)
      })
    }
})
