// Read-only, against Unichain (P3-04): the committed traces are what drpc replays now; lab states run on the real
// contracts give the browser's figures on each endpoint; the slots the lab writes hold what the getters say; and a
// position a stranger added, near or far, is not in the lab's pool. Nothing is signed or sent.
// Run: pnpm --dir web run test:live
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, describe, it } from 'node:test'
import { concatHex, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, numberToHex, type Hex } from 'viem'
import { lensAbi } from '../../src/abi/lens.ts'
import { atOneBlock } from '../../src/chain/client.ts'
import { ENDPOINTS, LENS, POOL_ID, POOL_KEY, POOL_MANAGER, POSITION, TOKENS } from '../../src/chain/constants.ts'
import { check } from '../../src/lab/run.ts'
import { split, tickAt, type LabState } from '../../src/lab/split.ts'
import { overrides, type Overrides } from '../../src/lab/state.ts'
import { VISITOR } from '../../src/swap/calls.ts'
import { recordedSwaps, traced, traceFile } from '../../scripts/traces.ts'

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

/** The Lens on a lab state, at one endpoint. */
async function lensOn(url: string, state: LabState, stateOverrides: Overrides) {
  const { value } = await atOneBlock({ urls: [url], timeout: 30_000 })(async (client, at) => {
    const data = encodeFunctionData({ abi: lensAbi, functionName: 'quote', args: [POOL_KEY, state.zeroForOne, -state.amount] })
    return (await client.request({
      method: 'eth_call', params: [{ from: VISITOR, to: LENS, data }, numberToHex(at), stateOverrides],
    } as never)) as Hex
  })
  return decodeFunctionResult({ abi: lensAbi, functionName: 'quote', data: value })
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

  for (const [name, away] of [['a stranger’s tick near the position', 20], ['one 30 bitmap words away', 30 * 256]] as const)
    it(`${name} would change the answer; the replaced storage holds none`, async (t) => {
      if (offline) return t.skip('no network')
      const upper = POSITION.lower - away * POOL_KEY.tickSpacing
      const lower = upper - 20 * POOL_KEY.tickSpacing
      assert.ok(upper <= tickAt(state.sqrtPriceX96))
      const port = split(state)
      const clean = await lensOn(ENDPOINTS[0]!, state, overrides(state))
      const strange = await lensOn(ENDPOINTS[0]!, state, withStranger(overrides(state), lower, upper))
      console.log(`${name}: ${port.paid} in the port and in the lab’s pool (${clean.totalIn}), ${strange.totalIn} with it`)
      assert.equal(clean.totalIn, port.paid)
      assert.equal(clean.totalOut, port.got)
      assert.notEqual(strange.totalOut, port.got)
    })
})
