// The live pool, registry and maker read two ways at one block: through the storage slots the lab writes (D-140,
// [VERIFY] 4) and through the contracts' getters. Read-only.
import assert from 'node:assert/strict'
import { concatHex, decodeFunctionResult, encodeFunctionData, numberToHex, type Abi } from 'viem'
import { aquaAbi } from '../../../src/abi/aqua.ts'
import { hookReadAbi } from '../../../src/abi/hook.ts'
import { atOneBlock } from '../../../src/chain/client.ts'
import { AQUA, HOOK, MAKER, POOL_ID, POOL_MANAGER, POSITION, ROUTER, STRATEGY, TOKENS } from '../../../src/chain/constants.ts'
import type { Hex } from '../../../src/chain/reader.ts'
import { decodeAnchor } from '../../../src/log/anchor.ts'
import type { LabState } from '../../../src/lab/split.ts'
import { overrides } from '../../../src/lab/state.ts'

const OPEN = 79228162514264337593543950336000000n

export async function liveState(url: string) {
  const { value, block } = await atOneBlock({ urls: [url], timeout: 30_000 })(async (client, at) => {
    const request = <T>(method: string, params: unknown[]) => client.request({ method, params } as never) as Promise<T>
    const tag = numberToHex(at)
    const call = (to: Hex, data: Hex) => request<Hex>('eth_call', [{ to, data }, tag])
    const get = async <T>(to: Hex, abi: Abi, functionName: string, args: unknown[]) =>
      decodeFunctionResult({ abi, functionName, data: await call(to, encodeFunctionData({ abi, functionName, args })) }) as T
    const read = (address: Hex, slot: Hex) => request<Hex>('eth_getStorageAt', [address, slot, tag])

    const state: LabState = { zeroForOne: true, amount: 1n, sqrtPriceX96: OPEN, liquidity: POSITION.liquidity, bandBps: 200, makers: [] }
    const slotsOf = (set: ReturnType<typeof overrides>, address: Hex) => Object.keys((set[address]!.state ?? set[address]!.stateDiff)!) as Hex[]
    const slot0 = await call(POOL_MANAGER, concatHex(['0x1e2eaeaf', slotsOf(overrides(state), POOL_MANAGER)[0]!]))
    state.sqrtPriceX96 = BigInt(slot0) & ((1n << 160n) - 1n)

    const registry = await get<readonly { maker: Hex; strategyHash: Hex; params: { bandBps: number } }[]>(HOOK, hookReadAbi, 'strategiesOf', [POOL_ID])
    if (registry.length !== 1 || registry[0]!.maker !== MAKER || registry[0]!.strategyHash !== STRATEGY)
      throw new Error('the registry is not the one demo maker')
    state.bandBps = registry[0]!.params.bandBps
    // The maker's balances in its strategy (Aqua), which the lab's maker holds exactly; its wallet may hold more.
    const [x, y] = await Promise.all(TOKENS.map(async (t) =>
      (await get<readonly [bigint, number]>(AQUA, aquaAbi, 'rawBalances', [MAKER, ROUTER, STRATEGY, t.address]))[0]))
    state.makers = [{ x: x!, y: y! }]
    const balances = Object.fromEntries(await Promise.all(TOKENS.map(async (t) =>
      [t.address, BigInt(await call(t.address, concatHex(['0x70a08231', numberToHex(BigInt(MAKER), { size: 32 })])))] as const)))

    const anchorSlot = slotsOf(overrides(state, { makers: [MAKER] }), HOOK)[0]!
    const anchor = decodeAnchor(await read(HOOK, anchorSlot))

    // Only what is the live pool's and the live maker's: not the PoolManager's balances or the visitor's, which the lab
    // makes up.
    const set = overrides(state, { makers: [MAKER] })
    const words: Record<string, Record<string, Hex>> = {}
    for (const address of [POOL_MANAGER, HOOK, AQUA, ...TOKENS.map((t) => t.address)]) {
      const slots = slotsOf(set, address)
      const own = TOKENS.some((t) => t.address === address) ? slots.slice(0, 2) : slots
      words[address] = Object.fromEntries(await Promise.all(own.map(async (s) => [s, await read(address, s)] as const)))
    }
    return { state, anchor, words, balances }
  })
  return { block: Number(block), ...value }
}

/** What a read of the chain says, as chain.json holds it: numbers as strings. */
export type Saved = {
  state: LabState
  anchor: { block: bigint | string; timestamp: number; snapTick: number; emaTickX: bigint | string }
  words: Record<string, Record<string, Hex>>
  balances: Record<string, bigint | string>
}

/** The slots and words `overrides` gives for the live state are the ones the chain holds. */
export function compareSlots({ state, anchor, words, balances }: Saved) {
  const got = overrides(state, {
    makers: [MAKER], anchor: { ...anchor, block: BigInt(anchor.block), emaTickX: BigInt(anchor.emaTickX) },
  })
  let [compared, held] = [0, 0]
  for (const [address, slots] of Object.entries(words)) {
    const set = got[address as Hex]!
    const written: Record<string, Hex> = (set.state ?? set.stateDiff)!
    const balance = balances[address]
    Object.entries(slots).forEach(([slot, value], i) => {
      assert.ok(slot in written, `${address}: the lab writes no slot ${slot}`)
      // A maker's wallet may hold more than its strategy's balance, which is what the lab's maker is given: the
      // token's balance slot is checked against `balanceOf`.
      if (balance !== undefined && i === 0) {
        assert.equal(BigInt(value), BigInt(balance), `${address}: not the balance slot`)
        held++
      } else {
        assert.equal(written[slot], value, `${address} ${slot}`)
        compared++
      }
    })
  }
  // Pool: slot0, liquidity, two ticks, two bitmap words; hook: anchor, length, three of the maker; Aqua two; each
  // token: the maker's allowance, and its balance.
  assert.deepEqual([compared, held], [6 + 5 + 2 + 2, 2])
}
