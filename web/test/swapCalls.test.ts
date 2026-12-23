import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeFunctionData, keccak256, toHex } from 'viem'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import { universalRouterAbi } from '../src/abi/universalRouter.ts'
import { PERMIT2, TOKENS, UNIVERSAL_ROUTER } from '../src/chain/constants.ts'
import { approveCall, boundFor, permitMessage, permitTypedData, routerCall, VISITOR } from '../src/swap/calls.ts'
import { gasCost, gasLimit, noEthBelow, plentyWei, rehearsalGas } from '../src/swap/gas.ts'
import receipts from './fixtures/receipts.json' with { type: 'json' }

const live = (kind: 'exactIn' | 'exactOut') => receipts[kind].tx.input as `0x${string}`
const deadlineOf = (data: `0x${string}`) => decodeFunctionData({ abi: universalRouterAbi, data }).args![2] as bigint

describe('test_P302_routerCall', () => {
  it('exact in: the bytes of P2-03’s live swap', () => {
    const call = routerCall({
      mode: 'in', zeroForOne: true, amount: 1_000_000_000n, bound: 986592110570370577366n, deadline: deadlineOf(live('exactIn')),
    })
    assert.equal(call.data, live('exactIn'))
    assert.equal(call.to, UNIVERSAL_ROUTER)
  })

  it('exact out: the bytes of P2-03’s live swap', () => {
    const call = routerCall({
      mode: 'out', zeroForOne: true, amount: 991549859869719173233n, bound: 1016118412n, deadline: deadlineOf(live('exactOut')),
    })
    assert.equal(call.data, live('exactOut'))
  })

  it('the bound is 0.5% from the quote', () => {
    assert.equal(boundFor('in', 970027437255456339666n), 970027437255456339666n * 9950n / 10000n)
    assert.equal(boundFor('out', 1022310748n), 1022310748n * 10050n / 10000n)
  })
})

describe('test_P302_permit', () => {
  const NOW = 1_797_900_000n
  const message = permitMessage(TOKENS[0].address, 3, NOW)

  it('the typed data: Permit2’s domain has no version', () => {
    const typed = permitTypedData(message)
    assert.deepEqual(typed.domain, { name: 'Permit2', chainId: 130, verifyingContract: PERMIT2 })
    assert.equal(typed.primaryType, 'PermitSingle')
    assert.deepEqual(typed.types.PermitSingle.map((f) => `${f.type} ${f.name}`),
      ['PermitDetails details', 'address spender', 'uint256 sigDeadline'])
    assert.deepEqual(typed.types.PermitDetails.map((f) => `${f.type} ${f.name}`),
      ['address token', 'uint160 amount', 'uint48 expiration', 'uint48 nonce'])
    assert.deepEqual(typed.types.EIP712Domain.map((f) => f.name), ['name', 'chainId', 'verifyingContract'])
  })

  it('the nonce, the maximum amount, 30 days, a signature good for 30 minutes, the router as spender', () => {
    assert.deepEqual(message, {
      details: { token: TOKENS[0].address, amount: (1n << 160n) - 1n, expiration: Number(NOW) + 30 * 86400, nonce: 3 },
      spender: UNIVERSAL_ROUTER, sigDeadline: NOW + 1800n,
    })
  })

  it('command 0x10 alone, or 0x0a before it', () => {
    const swap = { mode: 'in', zeroForOne: true, amount: 5n, bound: 4n, deadline: NOW } as const
    const commands = (data: `0x${string}`) => decodeFunctionData({ abi: universalRouterAbi, data }).args![0]
    assert.equal(commands(routerCall(swap).data), '0x10')
    const signature = `0x${'11'.repeat(65)}` as const
    const signed = routerCall({ ...swap, permit: { message, signature } })
    assert.equal(commands(signed.data), '0x0a10')
    const inputs = decodeFunctionData({ abi: universalRouterAbi, data: signed.data }).args![1] as readonly string[]
    assert.equal(inputs.length, 2)
    assert.ok(inputs[0]!.includes('11'.repeat(65)))
  })
})

describe('test_P302_gasLimit', () => {
  it('D-55 on P2-03’s live figures', () => {
    assert.equal(gasLimit(1_448_072n, 408_469n, 2_151_859n), 2_560_328n)
    assert.equal(gasLimit(1_444_393n, 391_591n, 2_149_804n), 2_541_395n)
    assert.equal(gasLimit(3_000_000n, 1n, 2n), 3_000_000n)
  })

  it('a rehearsal without an estimate: 3,000,000, or minHookGas + 500,000 if that is more (D-79)', () => {
    assert.equal(rehearsalGas(2_151_413n), 3_000_000n)
    assert.equal(rehearsalGas(2_957_790n), 3_457_790n)
  })

  it('the ETH figures follow the live fee (D-78)', () => {
    assert.equal(noEthBelow(500_000n, 1_000_000n), 6_000_000_000_000n)
    assert.equal(plentyWei(500_000n, 1_000_000n), 10n ** 13n)
    // Base fee 28,322,248 wei, as read on Dec 22.
    assert.equal(noEthBelow(28_322_248n, 1_000_000n), 172_933_488_000_000n)
    assert.equal(plentyWei(28_322_248n, 1_000_000n), 2n * 10n ** 14n)
    assert.equal(gasCost(500_000n, 1_000_000n), 675_000_000_000n)
  })
})

describe('test_P302_targetsArePinned', () => {
  it('a call goes to the router or the pay token, and nothing passed in can change that', () => {
    const extra = { to: '0x000000000000000000000000000000000000dEaD', spender: '0x000000000000000000000000000000000000dEaD' }
    const swap = { ...extra, mode: 'in', zeroForOne: false, amount: 1n, bound: 0n, deadline: 1n } as const
    assert.equal(routerCall(swap).to, dep.demo && UNIVERSAL_ROUTER)
    assert.equal(UNIVERSAL_ROUTER, '0xEf740bf23aCaE26f6492B10de645D6B98dC8Eaf3')
    assert.equal(PERMIT2, '0x000000000022D473030F116dDEE9F6B43aC78BA3')
    for (const token of TOKENS) {
      const call = approveCall(token.address)
      assert.equal(call.to, token.address)
      assert.ok(call.data.startsWith('0x095ea7b3'))
      assert.ok(call.data.toLowerCase().includes(PERMIT2.slice(2).toLowerCase()))
      assert.ok(call.data.endsWith('f'.repeat(64)))
    }
    assert.equal(permitTypedData(permitMessage(TOKENS[1].address, 0, 1n)).message.spender, UNIVERSAL_ROUTER)
  })

  it('the rehearsal’s visitor is derived, not chosen', () => {
    assert.equal(VISITOR, `0x${keccak256(toHex('CONFLUENCE rehearsal visitor')).slice(-40)}`)
  })
})
