// Read-only, against Unichain (P3-04): the committed traces are what drpc replays now; lab states run on the real
// contracts give the browser's figures on each endpoint; the slots the lab writes hold what the getters say; and a
// position a stranger added, near or far, is not in the lab's pool. Nothing is signed or sent.
// Run: pnpm --dir web run test:live
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, describe, it } from 'node:test'
import { concatHex, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, numberToHex, type Hex } from 'viem'
import { hookReadAbi } from '../../src/abi/hook.ts'
import { atOneBlock } from '../../src/chain/client.ts'
import { ENDPOINTS, HOOK, POOL_ID, POOL_KEY, POOL_MANAGER, POSITION, TOKENS } from '../../src/chain/constants.ts'
import { check, requestOf } from '../../src/lab/run.ts'
import { split, tickAt, type LabState } from '../../src/lab/split.ts'
import { overrides, type Overrides } from '../../src/lab/state.ts'
import { VISITOR } from '../../src/swap/calls.ts'
import { decodeSwap, type Log } from '../../src/swap/receipt.ts'
import { recordedSwaps, traced, traceFile } from '../../scripts/traces.ts'
import { compareSlots, liveState } from '../fixtures/p304/live.ts'

const OPEN = 79228162514264337593543950336000000n
let offline = false
before(async () => {
  await atOneBlock()(async () => 0).catch((e: Error) => { offline = true; console.log(`no network: ${e.message.split('\n')[0]}`) })
})

describe('test_P304_liveTraces', () => {
  it('each committed trace equals drpc’s now, after trimming', async (t) => {
    if (offline) return t.skip('no network')
    const txs = recordedSwaps()
    for (const tx of txs) {
      const committed = JSON.parse(readFileSync(traceFile(tx), 'utf8'))
      assert.deepEqual((await traced(tx)).trace, committed, tx)
    }
    console.log(`${txs.length} traces equal`)
  })
})

/** A seeded generator, so that a failure can be run again. */
function seeded(seed: bigint) {
  return (n: number) => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n)
    return Number((seed >> 33n) % BigInt(n))
  }
}

function states(count: number): LabState[] {
  const rnd = seeded(BigInt(process.env.LAB_SEED ?? 7))
  return Array.from({ length: count }, (_, i) => {
    const zeroForOne = i % 2 === 0
    const unit = 10n ** BigInt(TOKENS[zeroForOne ? 0 : 1].decimals)
    return {
      zeroForOne, amount: BigInt(50 + rnd(9950)) * unit, sqrtPriceX96: OPEN,
      liquidity: (POSITION.liquidity * BigInt([200, 1000, 5000, 200 + rnd(4800)][rnd(4)]!)) / 1000n,
      bandBps: 50 * (1 + rnd(10)),
      makers: Array.from({ length: i % 4 }, () => {
        const stock = BigInt(5_000 + rnd(295_000))
        return { x: stock * 10n ** 6n, y: stock * 10n ** 18n }
      }),
    }
  })
}

describe('test_P304_liveLab', () => {
  for (const url of ENDPOINTS)
    it(`30 lab states run on the real contracts give the port’s figures, on ${new URL(url).host}`, async (t) => {
      if (offline) return t.skip('no network')
      const all = states(30)
      let equal = 0
      let block = 0n
      for (let i = 0; i < all.length; i += 3)
        await Promise.all(all.slice(i, i + 3).map(async (state, j) => {
          let got = await check(state, split(state), { urls: [url], timeout: 30_000 })
          // A rate limit is not an answer: ask again, a little later.
          for (let attempt = 1; got.kind === 'silent' && attempt <= 3; attempt++) {
            await new Promise((done) => setTimeout(done, 2_000 * attempt))
            got = await check(state, split(state), { urls: [url], timeout: 30_000 })
          }
          assert.equal(got.kind, 'equal', `state ${i + j} (${state.makers.length} makers, ${state.amount} in): ${got.kind}`)
          if (got.kind === 'equal') [equal, block] = [equal + 1, got.block]
        }))
      console.log(`${equal}/30 equal, last block ${block}`)
      assert.equal(equal, 30)
    })
})

/** The real router's swap on a lab state, with the storage the caller gives. */
async function runOn(url: string, state: LabState, stateOverrides: Overrides) {
  const { value } = await atOneBlock({ urls: [url], timeout: 30_000 })(async (client, at) => {
    const request = requestOf(state)
    request.blockStateCalls[0]!.stateOverrides = stateOverrides
    const [{ calls }] = (await client.request({ method: 'eth_simulateV1', params: [request, numberToHex(at)] } as never)) as
      [{ calls: { status: Hex; logs: Log[] }[] }]
    assert.equal(calls[0]!.status, '0x1', 'the swap did not go through')
    return decodeSwap({ logs: calls[0]!.logs, trader: VISITOR, zeroForOne: state.zeroForOne })!
  })
  return value
}

describe('test_P304_liveStranger', () => {
  const state: LabState = { zeroForOne: true, amount: 10_000_000_000n, sqrtPriceX96: OPEN, liquidity: POSITION.liquidity, bandBps: 200, makers: [] }
  const word = (v: bigint) => numberToHex(BigInt.asUintN(256, v), { size: 32 })
  const pool = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [POOL_ID, 6n]))
  const slot = (key: bigint, offset: bigint) => keccak256(concatHex([word(key), word(BigInt(pool) + offset)]))
  /** The pool as it would be with a second position [lower, upper] of the same depth. */
  const withStranger = (overridden: Overrides, lower: number, upper: number) => {
    const manager = { ...overridden[POOL_MANAGER]!.state! }
    const depth = POSITION.liquidity
    for (const [tick, net] of [[lower, depth], [upper, -depth]] as const) {
      manager[slot(BigInt(tick), 4n)] = word(depth | (BigInt.asUintN(128, net) << 128n))
      const compressed = tick / POOL_KEY.tickSpacing
      const position = BigInt(Math.floor(compressed / 256))
      const at = slot(position, 5n)
      manager[at] = word(BigInt(manager[at] ?? 0n) | (1n << (BigInt(compressed) - position * 256n)))
    }
    return { ...overridden, [POOL_MANAGER]: { state: manager } }
  }

  // A position can be added by anyone. What stands for "no one else's" is that the PoolManager's storage is replaced:
  // every word the lab does not write reads as zero. Its owner, at slot 0, is such a word, and is not zero on chain.
  for (const url of ENDPOINTS)
    it(`${new URL(url).host} replaces the PoolManager’s storage rather than patching it`, async (t) => {
      if (offline) return t.skip('no network')
      const extsload = { to: POOL_MANAGER, data: concatHex(['0x1e2eaeaf', word(0n)]) }
      const { value } = await atOneBlock({ urls: [url], timeout: 30_000 })(async (client, at) => {
        const real = await client.request({ method: 'eth_call', params: [extsload, numberToHex(at)] } as never) as Hex
        const [{ calls }] = await client.request({
          method: 'eth_simulateV1',
          params: [{ blockStateCalls: [{ stateOverrides: overrides(state), calls: [extsload] }] }, numberToHex(at)],
        } as never) as [{ calls: { returnData: Hex }[] }]
        return { real, under: calls[0]!.returnData }
      })
      assert.notEqual(BigInt(value.real), 0n)
      assert.equal(BigInt(value.under), 0n)
    })

  // The real swap walks on past the planner's sixteen steps, so this is the router's run and not the Lens's quote.
  for (const [name, away] of [['a stranger’s tick near the position', 20], ['one 30 bitmap words away', 30 * 256]] as const)
    it(`${name} would let more through; the lab’s pool holds none`, async (t) => {
      if (offline) return t.skip('no network')
      const upper = POSITION.lower - away * POOL_KEY.tickSpacing
      const lower = upper - 20 * POOL_KEY.tickSpacing
      assert.ok(upper <= tickAt(state.sqrtPriceX96))
      const port = split(state)
      const clean = await runOn(ENDPOINTS[0]!, state, overrides(state))
      const strange = await runOn(ENDPOINTS[0]!, state, withStranger(overrides(state), lower, upper))
      console.log(`${name}: ${clean.paid} goes through in the lab’s pool (the port: ${port.paid}), ${strange.paid} with it`)
      assert.equal(clean.paid, port.paid)
      assert.equal(clean.got, port.got)
      assert.ok(strange.paid > port.paid)
    })
})

describe('test_P304_liveSlots', () => {
  it('the live pool, registry and maker, read through the slots the lab writes, equal their getters', async (t) => {
    if (offline) return t.skip('no network')
    const live = await liveState(ENDPOINTS[1]!)
    compareSlots(live)
    // The anchor's word, against the getter at the block that recorded it, when it returns the stored values.
    const { value } = await atOneBlock({ urls: [ENDPOINTS[1]!], timeout: 30_000 })(async (client) =>
      (await client.request({
        method: 'eth_call',
        params: [{ to: HOOK, data: encodeFunctionData({ abi: hookReadAbi, functionName: 'anchorOfX', args: [POOL_ID] }) }, numberToHex(live.anchor.block)],
      } as never)) as Hex)
    const [snapTick, emaTickX, fresh] = decodeFunctionResult({ abi: hookReadAbi, functionName: 'anchorOfX', data: value })
    assert.deepEqual([snapTick, emaTickX, fresh], [live.anchor.snapTick, live.anchor.emaTickX, true])
    console.log(`slots and getters agree at block ${live.block}; the anchor was recorded at ${live.anchor.block}`)
  })
})
