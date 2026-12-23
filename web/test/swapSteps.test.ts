import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { plain } from '../src/chain/status.ts'
import { nextStep, type Account, type StepInput } from '../src/swap/steps.ts'

const holding = (balance: bigint, toPermit2: bigint) =>
  ({ balance, toPermit2, toRouter: { amount: 0n, expiration: 0, nonce: 0 } })

const ACCOUNT: Account = {
  block: 67_200_000n, time: 1_797_900_000n, eth: 10n ** 16n, baseFee: 500_000n, tip: 1_000_000n,
  tokens: [holding(5_000_000_000n, 1n << 200n), holding(10n ** 21n, 1n << 200n)],
  faucet: { token: 1, amount: 1000n * 10n ** 18n, claimableAt: 0n, stocked: true },
}
const READY: StepInput = {
  wallet: { chainId: 130 }, ask: { amount: 1_000_000_000n, mode: 'in', zeroForOne: true }, paid: 1_000_000_000n,
  account: ACCOUNT, now: 1_797_900_000n, pending: null, last: null,
}
const at = (over: Partial<StepInput>) => {
  const s = nextStep({ ...READY, ...over })
  return { step: s.step, button: s.button, line: plain(s.line), alt: s.alt, disabled: s.disabled, bad: s.bad }
}
const account = (over: Partial<Account>) => ({ account: { ...ACCOUNT, ...over } })

describe('test_P302_steps', () => {
  it('no wallet: rehearse', () => {
    const s = at({ wallet: null, account: null })
    assert.equal(s.button, 'Rehearse this swap')
    assert.equal(s.alt, 'connect')
    assert.equal(s.line, 'A rehearsal runs the real transaction on Unichain’s latest block. It needs no wallet and sends nothing.')
  })

  it('no wallet, rehearsed once', () => {
    const s = at({ wallet: null, account: null, last: { kind: 'rehearsed', baseFee: 500_000n, tip: 1_000_000n } })
    assert.equal(s.button, 'Rehearse it again')
    assert.equal(s.line, 'To swap for real, bring a wallet with a little ETH on Unichain. 0.00001 ETH is plenty.')
  })

  it('wrong network', () => {
    const s = at({ wallet: { chainId: 1 } })
    assert.deepEqual([s.step, s.button, s.line], ['switch', 'Switch to Unichain', 'Your wallet is on another network.'])
  })

  it('reading the wallet', () => {
    const s = at({ account: null })
    assert.deepEqual([s.step, s.disabled], ['wait', true])
  })

  it('not enough ETH: rehearse, and how much is plenty', () => {
    const s = at(account({ eth: 5_999_999_999_999n }))
    assert.deepEqual([s.step, s.button], ['rehearse', 'Rehearse this swap'])
    assert.equal(s.line, 'This wallet doesn’t have enough ETH on Unichain to pay for gas. 0.00001 ETH is plenty. How to get it')
  })

  it('too few tokens: claim the token the faucet gives', () => {
    const s = at(account({ tokens: [holding(0n, 0n), holding(10n ** 21n, 0n)] }))
    assert.deepEqual([s.step, s.button], ['claim', 'Get 1,000 test mMUMB'])
    assert.equal(s.line, 'Free, once a day. You pay only the gas.')
    assert.equal(s.alt, 'rehearse')
  })

  it('claimed today: one button, and the time (D-83)', () => {
    const s = at(account({
      tokens: [holding(0n, 0n), holding(0n, 0n)],
      faucet: { ...ACCOUNT.faucet!, claimableAt: 1_797_900_000n + 3600n },
    }))
    assert.deepEqual([s.step, s.button, s.alt], ['rehearse', 'Rehearse this swap', undefined])
    assert.match(s.line, /^You’ve had today’s test tokens\. The faucet opens again at .+\.$/)
  })

  it('no faucet, and an empty one', () => {
    const empty = { tokens: [holding(0n, 0n), holding(0n, 0n)] as Account['tokens'] }
    assert.equal(at(account({ ...empty, faucet: null })).line, 'This wallet holds less than that.')
    assert.equal(at(account({ ...empty, faucet: { ...ACCOUNT.faucet!, stocked: false } })).line, 'The faucet is empty right now.')
  })

  it('not approved', () => {
    const s = at(account({ tokens: [holding(5_000_000_000n, 999_999_999n), holding(0n, 0n)] }))
    assert.deepEqual([s.step, s.button, s.line], ['approve', 'Approve mUSDC', 'Once for each token.'])
  })

  it('ready: the wallet asks twice, or once when the router is already permitted', () => {
    assert.deepEqual([at({}).button, at({}).line], ['Swap', 'Your wallet asks for a signature, then the swap.'])
    const permitted = { ...holding(5_000_000_000n, 1n << 200n), toRouter: { amount: 1n << 159n, expiration: 2_000_000_000, nonce: 1 } }
    assert.equal(at(account({ tokens: [permitted, ACCOUNT.tokens[1]] })).line, 'Your wallet asks once, for the swap.')
  })

  it('asking, sent, and waiting too long', () => {
    const asking = (waited: bigint) => at({ pending: { kind: 'swap', phase: 'wallet', since: READY.now - waited } })
    assert.deepEqual([asking(0n).button, asking(0n).disabled, asking(0n).line], ['Confirm in your wallet', true, ''])
    assert.equal(asking(60n).line, 'Nothing showing? Open your wallet.')
    const sent = (waited: bigint) => at({ pending: { kind: 'swap', phase: 'sent', since: READY.now - waited } })
    assert.deepEqual([sent(0n).button, sent(0n).line], ['On its way', 'Sent. Waiting for the next block.'])
    assert.equal(sent(60n).line, 'Still waiting.')
    assert.deepEqual(at({ wallet: null, account: null, pending: { kind: 'rehearsal', phase: 'running', since: READY.now } }).button, 'Rehearsing')
  })

  it('swapped, turned down, price moved, failed', () => {
    assert.equal(at({ last: { kind: 'swapped' } }).button, 'Swap again')
    const refused = at({ last: { kind: 'refused' } })
    assert.deepEqual([refused.button, refused.line], ['Swap', 'You turned it down in your wallet. Nothing was sent.'])
    const moved = at({ last: { kind: 'moved' } })
    assert.deepEqual([moved.button, moved.bad], ['Swap at the new price', true])
    assert.equal(moved.line, 'The price moved past your limit. Nothing was sent.')
    const failed = at({ last: { kind: 'failed', sentence: 'The deadline passed.' } })
    assert.deepEqual([failed.button, failed.line, failed.bad], ['Swap', 'The deadline passed.', true])
  })

  it('turned down or failed at the claim or the approval: said there too', () => {
    const none = account({ tokens: [holding(0n, 0n), holding(0n, 0n)] })
    const claim = at({ ...none, last: { kind: 'refused' } })
    assert.deepEqual([claim.step, claim.line], ['claim', 'You turned it down in your wallet. Nothing was sent.'])
    const approve = at({
      ...account({ tokens: [holding(5_000_000_000n, 0n), holding(0n, 0n)] }),
      last: { kind: 'failed', sentence: 'The token refused the approval. Nothing was sent.' },
    })
    assert.deepEqual([approve.step, approve.line, approve.bad], ['approve', 'The token refused the approval. Nothing was sent.', true])
  })

  it('a failure takes the line where the step is a rehearsal', () => {
    const last = { kind: 'failed', sentence: 'The transaction failed.' } as const
    const nothing = { tokens: [holding(0n, 0n), holding(0n, 0n)] as Account['tokens'] }
    for (const over of [account({ eth: 0n }), account({ ...nothing, faucet: null }),
      account({ ...nothing, faucet: { ...ACCOUNT.faucet!, stocked: false } }),
      account({ ...nothing, faucet: { ...ACCOUNT.faucet!, claimableAt: 1_797_900_000n + 60n } })]) {
      const s = at({ ...over, last })
      assert.deepEqual([s.step, s.line, s.bad], ['rehearse', last.sentence, true])
    }
  })

  it('the faucet’s day is the chain’s, not this computer’s', () => {
    const faucet = { ...ACCOUNT.faucet!, claimableAt: 1_797_900_000n + 60n }
    const none = { tokens: [holding(0n, 0n), holding(0n, 0n)] as Account['tokens'], faucet }
    // The computer's clock is years past it; the chain's is not.
    assert.equal(at({ ...account(none), now: 4_000_000_000n }).step, 'rehearse')
    assert.equal(at({ ...account({ ...none, time: faucet.claimableAt }), now: 0n }).step, 'claim')
  })

  it('no amount: the button is there and does nothing', () => {
    assert.equal(at({ ask: null }).disabled, true)
  })

  it('5,000 random states: always exactly one step with a button', () => {
    let seed = 1
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const pick = <T>(...of: T[]) => of[random(of.length)]!
    for (let i = 0; i < 5000; i++) {
      const s = nextStep({
        wallet: pick(null, { chainId: 130 }, { chainId: 1 }),
        ask: pick(null, READY.ask),
        paid: pick(0n, 1_000_000_000n, 10n ** 30n),
        account: pick(null, ACCOUNT, { ...ACCOUNT, eth: 0n }, { ...ACCOUNT, faucet: null },
          { ...ACCOUNT, tokens: [holding(0n, 0n), holding(0n, 0n)] }),
        now: READY.now,
        pending: pick(null, { kind: 'claim', phase: 'sent', since: READY.now }),
        last: pick(null, { kind: 'swapped' }, { kind: 'refused' }, { kind: 'moved' }, { kind: 'replaced' },
          { kind: 'failed', sentence: 'x' }, { kind: 'rehearsed', baseFee: 500_000n, tip: 1_000_000n }),
      })
      assert.ok(['rehearse', 'switch', 'claim', 'approve', 'swap', 'wait'].includes(s.step))
      assert.ok(s.button.length > 0)
      if (s.step === 'wait') assert.equal(s.disabled, true)
    }
  })
})

describe('test_P302_replaced', () => {
  const REPLACED = 'This was replaced or cancelled in your wallet. Check your wallet’s activity.'
  const claimedToday = { ...ACCOUNT, tokens: [holding(0n, 0n), holding(0n, 0n)] as Account['tokens'],
    faucet: { ...ACCOUNT.faucet!, claimableAt: ACCOUNT.time + 100n } }

  it('is said at whatever step the chain now asks for, and never that nothing was sent', () => {
    for (const over of [{}, { wallet: null, account: null }, { wallet: { chainId: 1 } }, { account: null },
      { account: claimedToday }, account({ eth: 0n })]) {
      const s = at({ ...over, last: { kind: 'replaced' } })
      assert.deepEqual([s.line, s.bad], [REPLACED, true])
      assert.doesNotMatch(s.line, /nothing was sent/i)
    }
  })
})
