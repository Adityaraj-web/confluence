import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseAmount } from '../src/chain/format.ts'
import { plain } from '../src/chain/status.ts'
import { model, type ModelInput } from '../src/swap/model.ts'
import { decodeSwap, type Log } from '../src/swap/receipt.ts'
import receipts from './fixtures/receipts.json' with { type: 'json' }
import dep from '../../deployments/unichain.json' with { type: 'json' }
import type { Hex } from '../src/chain/reader.ts'
import { quoteShown } from './fixtures/swap.ts'

const input = (over: Partial<ModelInput> = {}): ModelInput => ({
  zeroForOne: true, mode: 'in', text: '1,000', quote: quoteShown(), recordedAt: null, wallet: null, account: null,
  pending: null, last: null, outcome: null, now: 1_797_900_000n, ...over,
})

describe('what the swap page shows', () => {
  it('a live exact-input quote: the amounts, the two labels, the line and the slip', () => {
    const m = model(input())
    assert.equal(m.pay.text, '1,000')
    assert.equal(m.get.text, '970.0274')
    assert.deepEqual([m.reach.maker, m.reach.pool], ['550.94', '449.06'])
    assert.ok(Math.abs(m.reach.share - 0.55094) < 1e-5)
    assert.equal(plain(m.gain), '6.39 more than the pool alone would give: a 0.66% better price.')
    assert.deepEqual(m.slip.rows.map((r) => [r.label, r.value]), [
      ['You get at least', '965.1773 mMUMB'],
      ['Price, fees included', '0.9700 mMUMB per mUSDC'],
      ['Gas', 'under 0.000001 ETH'],
    ])
    assert.equal(m.slip.stamp, 'Read from the contract on Unichain at block 67,229,725.')
    assert.equal(m.step.button, 'Rehearse this swap')
    assert.equal(m.step.disabled, false)
  })

  it('exact output: what is paid is rounded up, and the bound is the most to pay', () => {
    const m = model(input({ mode: 'out', text: '991.549859869719173233', quote: quoteShown('out') }))
    assert.equal(m.pay.text, '1,022.3108')
    assert.equal(m.get.text, '991.549859869719173233')
    assert.equal(m.slip.rows[0]!.label, 'You pay at most')
    assert.equal(m.slip.rows[0]!.value, '1,027.4224 mUSDC')
    const sum = parseAmount(m.reach.maker!, 6)! + parseAmount(m.reach.pool!, 6)!
    assert.equal(sum, parseAmount(m.pay.text, 6))
  })

  it('an answer about the other direction is not shown', () => {
    const m = model(input({ zeroForOne: false }))
    assert.equal(m.get.text, '')
    assert.equal(m.step.disabled, true)
    assert.deepEqual(m.slip.rows, [])
  })

  it('a rehearsal says nothing was sent; a swap links to its transaction; the parts add up', () => {
    const swapped = decodeSwap({ logs: receipts.exactIn.receipt.logs as Log[], trader: dep.demo.trader as Hex, zeroForOne: true })!
    const outcome = {
      ...swapped, sent: false, block: 67_228_041n, gasUsed: 407_501n, difference: 0n, tickAfter: 275995,
      zeroForOne: true, mode: 'in' as const,
    }
    const m = model(input({ outcome }))
    assert.equal(m.slip.head, 'Rehearsed')
    assert.equal(m.slip.stamp, 'Run at block 67,228,041. Nothing was sent.')
    assert.deepEqual(m.slip.rows.map((r) => r.value),
      ['991.5498 mMUMB', '546.6538', '444.8960', '0', '407,501'])
    assert.equal(m.slip.link, undefined)
    assert.equal(m.slip.activity, undefined, 'nothing was sent, so there is nothing to see in Activity')
    assert.deepEqual([m.ruler.tick, m.ruler.rehearsed], [276104, 275995])
    const sent = model(input({ outcome: { ...outcome, sent: true, hash: '0xabc', difference: -5n * 10n ** 17n } }))
    assert.equal(sent.slip.head, 'Swapped')
    assert.equal(sent.slip.link, 'https://uniscan.xyz/tx/0xabc')
    assert.equal(sent.slip.rows[3]!.value, '−0.5')
    assert.deepEqual([sent.ruler.tick, sent.ruler.rehearsed], [275995, null])
  })
})

describe('test_P302_staleQuote: the answer on screen is for another amount than the one typed', () => {
  const stale = () => model(input({ text: '2,000' }))

  it('Rehearse waits: same label, nothing may be pressed, and it is not drawn as refused', () => {
    const m = stale()
    assert.equal(m.step.button, 'Rehearse this swap')
    assert.equal(m.step.waiting, true)
    assert.equal(m.step.disabled, true)
    assert.equal(model(input()).step.waiting, false)
  })

  it('the two labels stay the old amount’s split: never a new amount with an old maker’s part', () => {
    const m = stale()
    assert.deepEqual([m.reach.maker, m.reach.pool], ['550.94', '449.06'])
  })

  it('Swap waits too, for a connected wallet', () => {
    const holding = { balance: 10n ** 24n, toPermit2: 1n << 200n, toRouter: { amount: 0n, expiration: 0, nonce: 0 } }
    const account = { block: 1n, time: 1_797_900_000n, eth: 10n ** 16n, baseFee: 500_000n, tip: 1_000_000n, tokens: [holding, holding] as [typeof holding, typeof holding], faucet: null }
    const m = model(input({ text: '2,000', wallet: { chainId: 130, account: dep.demo.trader }, account }))
    assert.equal(m.step.button, 'Swap')
    assert.equal(m.step.waiting, true)
  })

  it('after a reversal, until the other direction is answered, it waits and does not look refused', () => {
    const m = model(input({ zeroForOne: false }))
    assert.equal(m.step.waiting, true)
  })

  it('test_P302_faucetLine: from next(), with no wallet; nothing without a faucet', () => {
    const shown = quoteShown()
    const withFaucet = { ...shown, answer: { ...shown.answer!, faucet: { token: 1 as const, amount: 10n ** 21n, stocked: true } } }
    assert.equal(model(input({ quote: withFaucet })).note, 'It’s short of mMUMB, so that’s what the faucet gives.')
    assert.equal(model(input()).note, null)
    const empty = { ...shown, answer: { ...shown.answer!, faucet: { token: 1 as const, amount: 10n ** 21n, stocked: false } } }
    assert.equal(model(input({ quote: empty })).note, null)
  })

  it('a swap’s receipt: the block and the link, and nothing said when the maker filled', () => {
    const swapped = decodeSwap({ logs: receipts.exactIn.receipt.logs as Log[], trader: dep.demo.trader as Hex, zeroForOne: true })!
    const hash = dep.demo.swaps.exactIn.tx
    const m = model(input({ outcome: {
      ...swapped, sent: true, block: 67_228_041n, hash, gasUsed: 405_254n, difference: 0n, tickAfter: 275995,
      zeroForOne: true, mode: 'in',
    }, last: { kind: 'swapped' } }))
    assert.equal(m.slip.head, 'Swapped')
    assert.equal(m.slip.stamp, 'In block 67,228,041.')
    assert.equal(m.slip.link, `https://uniscan.xyz/tx/${hash}`)
    assert.equal(m.slip.activity, `/activity?tx=${hash}`)
    // Under the button too, for one column.
    assert.deepEqual(m.brief, { text: 'You got 991.5498 mMUMB.', link: `https://uniscan.xyz/tx/${hash}` })
  })

  it('while the wallet is open the form is locked; once sent there is a link', () => {
    const asking = model(input({ pending: { kind: 'swap', phase: 'wallet', since: 1_797_900_000n } }))
    assert.equal(asking.locked, true)
    const sent = model(input({ pending: { kind: 'swap', phase: 'sent', since: 1_797_900_000n }, hash: '0xabc' }))
    assert.equal(sent.locked, false)
    assert.equal(sent.step.link, 'https://uniscan.xyz/tx/0xabc')
  })

  it('several wallets take the main button’s place; with none, the line says so', () => {
    const choices = [{ uuid: 'a', name: 'One', rdns: 'io.one' }]
    assert.deepEqual(model(input({ choices })).choices, choices)
    assert.equal(model(input()).choices, null)
    const none = model(input({ noWallet: 'No wallet in this browser.' }))
    assert.deepEqual([plain(none.alert), plain(none.step.line)], ['No wallet in this browser.', ''])
  })

  it('test_P302_staleQuote: Swap never takes its limit from the recorded quote', () => {
    const holding = { balance: 10n ** 24n, toPermit2: 1n << 200n, toRouter: { amount: 0n, expiration: 0, nonce: 0 } }
    const account = { block: 1n, time: 1_797_900_000n, eth: 10n ** 16n, baseFee: 500_000n, tip: 1_000_000n, tokens: [holding, holding] as [typeof holding, typeof holding], faucet: null }
    const m = model(input({ recordedAt: 1_797_935_593, wallet: { chainId: 130, account: dep.demo.trader }, account }))
    assert.deepEqual([m.step.button, m.step.waiting], ['Swap', true])
    // A rehearsal reads its own quote, so it need not wait.
    assert.equal(model(input({ recordedAt: 1_797_935_593 })).step.waiting, false)
  })

  it('test_P305_waiting: on a low window a long wait is said in the alert’s place; an alert already there stays', () => {
    const since = 1_797_900_000n
    const late = (over: Partial<ModelInput>) => {
      const m = model(input({ wallet: { chainId: 130, account: dep.demo.trader }, now: since + 60n, ...over }))
      return [plain(m.alert), plain(m.step.line)]
    }
    const sent = { kind: 'swap', phase: 'sent', since } as const
    const asked = { kind: 'swap', phase: 'wallet', since } as const
    assert.deepEqual(late({ pending: sent, low: true }), ['Still waiting.', ''])
    assert.deepEqual(late({ pending: asked, low: true }), ['Nothing showing? Open your wallet.', ''])
    assert.deepEqual(late({ pending: sent }), ['', 'Still waiting.'])
    // Before the minute is up there is nothing to raise.
    assert.deepEqual(late({ pending: sent, low: true, now: since + 59n }), ['', 'Sent. Waiting for the next block.'])
    assert.deepEqual(late({ pending: sent, low: true, wallet: null, noWallet: 'No wallet in this browser.' }),
      ['No wallet in this browser.', 'Still waiting.'])
  })
})
