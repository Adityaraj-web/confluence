// Read-only, against Unichain: at one block the Lens, V4Quoter and the ladder give the same numbers. Skipped with no
// network. Run: pnpm --dir web run test:live
import assert from 'node:assert/strict'
import { before, describe, it, type TestContext } from 'node:test'
import { atOneBlock } from '../../src/chain/client.ts'
import { TOKENS } from '../../src/chain/constants.ts'
import { cut } from '../../src/chain/format.ts'
import { sliderEnd } from '../../src/chain/quote.ts'
import { readLadderAt, readQuoteAt } from '../../src/chain/reader.ts'

const read = atOneBlock()
let offline = false
before(async () => {
  await read(async () => 0).catch((e: Error) => { offline = true; console.log(`no network: ${e.message.split('\n')[0]}`) })
})

async function check(t: TestContext, zeroForOne: boolean) {
  if (offline) return t.skip('no network')
  const [pay, get] = zeroForOne ? [TOKENS[0], TOKENS[1]] : [TOKENS[1], TOKENS[0]]
  const unit = 10n ** BigInt(pay.decimals)
  // Only reads in here: atOneBlock tries another endpoint when anything throws.
  const { value, block, url } = await read(async (client, at) => {
    const ladder = await readLadderAt(client, at, zeroForOne)
    const end = sliderEnd(ladder)
    const amounts = [50n * unit, 1000n * unit, 2000n * unit, end]
    const quotes = []
    for (const amount of amounts) quotes.push({ amount, ...(await readQuoteAt(client, at, amount, zeroForOne)) })
    return { ladder, end, quotes }
  })
  console.log(`block ${block}, ${new URL(url).host}, ${pay.symbol} in, the ladder fills up to ${cut(value.end, pay.decimals, 0)}`)
  for (const { amount, lens, quoter } of value.quotes) {
    console.log(`  ${cut(amount, pay.decimals, 0).padStart(5)}: total ${lens.totalOut} (${cut(lens.totalOut, get.decimals, 4)} ${get.symbol}), ` +
      `pool alone ${lens.poolOnlyOut} from ${lens.poolOnlyIn}, legs ${lens.legs.map((l) => `${l.status}:${l.amountOut}`).join(' ')}`)
    assert.ok(quoter.ok, `V4Quoter has no answer for ${amount}`)
    assert.equal(quoter.amountOut, lens.totalOut, `V4Quoter and the Lens differ for ${amount} at ${block}`)
    assert.equal(lens.totalIn, amount)
    assert.equal(lens.poolExact, true)
    const rung = value.ladder.find((r) => r.amount === amount)!
    assert.deepEqual(rung.lens, lens, `the ladder and a single quote differ for ${amount} at ${block}`)
  }
}

describe('test_P301_liveReadOnly', () => {
  it('the Lens, V4Quoter and the ladder agree at one block, mUSDC in', (t) => check(t, true))
  it('the Lens, V4Quoter and the ladder agree at one block, mMUMB in', (t) => check(t, false))
})
