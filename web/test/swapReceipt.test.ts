import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { encodeAbiParameters, encodeEventTopics, parseAbiParameters, toFunctionSelector } from 'viem'
import { hookEventsAbi } from '../src/abi/hook.ts'
import { HOOK, POOL_ID, TOKENS } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { decodeSwap, failureWhy, outcomeSentence, type Log } from '../src/swap/receipt.ts'
import receipts from './fixtures/receipts.json' with { type: 'json' }

// The record's large numbers would lose digits as JSON numbers, so they are quoted before parsing.
const record = JSON.parse(
  readFileSync(new URL('../../deployments/unichain.json', import.meta.url), 'utf8').replace(/:\s*(\d{16,})/g, ':"$1"'),
) as { demo: { trader: Hex; swaps: Record<'exactIn' | 'exactOut', Record<string, string | number>> } }

const TRADER = record.demo.trader
const of = (kind: 'exactIn' | 'exactOut') =>
  decodeSwap({ logs: receipts[kind].receipt.logs as Log[], trader: TRADER, zeroForOne: true })

describe('test_P302_receipt', () => {
  for (const kind of ['exactIn', 'exactOut'] as const) {
    it(`${kind}: the live receipt decodes to the record’s figures`, () => {
      const r = of(kind)
      const want = record.demo.swaps[kind]
      assert.ok(r)
      assert.equal(r.paid, BigInt(want.paid!))
      assert.equal(r.got, BigInt(want.got!))
      assert.equal(r.makerIn, BigInt(want.legIn!))
      assert.equal(r.makerOut, BigInt(want.legOut!))
      assert.equal(r.poolIn, r.paid - r.makerIn)
      assert.equal(r.poolOut, r.got - r.makerOut)
      assert.deepEqual(r.legs.map((l) => l.status), [0])
    })
  }

  it('a leg with status 6 says the gas limit was too low, and counts as the pool’s', () => {
    const logs = structuredClone(receipts.exactIn.receipt.logs) as Log[]
    const i = logs.findIndex((l) => l.address.toLowerCase() === HOOK.toLowerCase() && l.topics[0] ===
      encodeEventTopics({ abi: hookEventsAbi, eventName: 'ConfluenceSwap' })[0])
    const leg = { maker: TRADER, strategyHash: POOL_ID, amountIn: 0n, amountOut: 0n, status: 6 }
    const inputs = hookEventsAbi[0].inputs.filter((p) => !('indexed' in p && p.indexed))
    logs[i] = {
      ...logs[i]!,
      data: encodeAbiParameters(inputs, [true, true, -1_000_000_000n, 276104, 276104, 1n, 1n, 3000, [leg]] as never),
    }
    const r = decodeSwap({ logs, trader: TRADER, zeroForOne: true })!
    assert.deepEqual([r.makerIn, r.makerOut], [0n, 0n])
    assert.equal(outcomeSentence(r.legs), 'The gas limit was too low for the maker’s part, so the pool filled it all.')
  })

  it('a filled swap has no sentence; a skipped maker says why', () => {
    assert.equal(outcomeSentence(of('exactIn')!.legs), '')
    const leg = { maker: TRADER, strategyHash: POOL_ID, amountIn: 0n, amountOut: 0n }
    assert.equal(outcomeSentence([{ ...leg, status: 2 }]), 'The price is outside the maker’s limit, so the pool fills all of it.')
  })

  it('no ConfluenceSwap of our hook and pool: nothing is made up', () => {
    const others = (receipts.exactIn.receipt.logs as Log[]).filter((l) => l.address.toLowerCase() !== HOOK.toLowerCase())
    assert.equal(decodeSwap({ logs: others, trader: TRADER, zeroForOne: true }), null)
    const forged = (receipts.exactIn.receipt.logs as Log[]).map((l) =>
      l.address.toLowerCase() === HOOK.toLowerCase() ? { ...l, address: TOKENS[0].address } : l)
    assert.equal(decodeSwap({ logs: forged, trader: TRADER, zeroForOne: true }), null)
  })

  it('a failure’s reason, from its revert data', () => {
    const data = (signature: string) =>
      `${toFunctionSelector(signature)}${encodeAbiParameters(parseAbiParameters('uint256'), [1n]).slice(2)}` as Hex
    assert.equal(failureWhy(data('V4TooLittleReceived(uint256,uint256)')), 'bound')
    assert.equal(failureWhy(data('V4TooMuchRequested(uint256,uint256)')), 'bound')
    assert.equal(failureWhy(data('TransactionDeadlinePassed()')), 'deadline')
    assert.equal(failureWhy(data('AllowanceExpired(uint256)')), 'allowance')
    assert.equal(failureWhy(data('InsufficientAllowance(uint256)')), 'allowance')
    assert.equal(failureWhy(data('InvalidNonce()')), 'permit')
    assert.equal(failureWhy(undefined), 'other')
    // The router wraps a failed command's reason: ExecutionFailed(index, inner). Command 0 of 0x0a10 is the permit.
    const wrapped = (index: bigint, inner: Hex) =>
      `${toFunctionSelector('ExecutionFailed(uint256,bytes)')}${encodeAbiParameters(parseAbiParameters('uint256,bytes'), [index, inner]).slice(2)}` as Hex
    assert.equal(failureWhy(wrapped(0n, data('InvalidSigner()'))), 'permit')
    assert.equal(failureWhy(wrapped(0n, '0x8baa579f')), 'permit')
  })
})
