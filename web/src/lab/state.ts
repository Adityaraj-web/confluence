// A lab state in, storage overrides out: what the real contracts must hold for them to run the same swap (P3-04).
// Pure. The slots are each contract's own layout; all five of ours, the PoolManager and Aqua are immutable.
import { concatHex, encodeAbiParameters, keccak256, numberToHex, pad, toHex } from 'viem'
import {
  AQUA, GUARD, HOOK, PERMIT2, POOL_ID, POOL_KEY, POOL_MANAGER, POSITION, ROUTER, TOKENS, UNIVERSAL_ROUTER,
} from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'
import { VISITOR } from '../swap/calls.ts'
import { MAKER_PARAMS, PM_BALANCE, tickAt, type LabState } from './split.ts'

export { MAKER_PARAMS }

/** Addresses with no key: the last 20 bytes of keccak256("CONFLUENCE lab maker one") and so on. */
export const LAB_MAKERS = ['one', 'two', 'three', 'four', 'five', 'six']
  .map((n) => `0x${keccak256(toHex(`CONFLUENCE lab maker ${n}`)).slice(-40)}` as Hex)

export interface Params { feeE9: number; bandBps: number; driftTicks: number; exclusive: boolean; salt: bigint }

/** The hash of the maker's strategy: template T1's order, as StrategyTemplate.sol and MakerTraits.build make it. */
export function strategyHash(maker: Hex, p: Params): Hex {
  const args = concatHex([POOL_MANAGER, POOL_KEY.currency0, POOL_KEY.currency1, toHex(POOL_KEY.fee, { size: 3 }),
    toHex(POOL_KEY.tickSpacing, { size: 3 }), POOL_KEY.hooks, toHex(p.bandBps, { size: 2 }), toHex(p.driftTicks, { size: 2 }),
    toHex(p.exclusive ? 1 : 0, { size: 1 })])
  // salt (only when set), flat fee, XYC, then the guard through Extruction: [opcode][length][args].
  const program = concatHex([p.salt ? concatHex(['0x1408', toHex(p.salt, { size: 8 })]) : '0x', '0x1504',
    toHex(p.feeE9, { size: 4 }), '0x1100', '0x20', toHex(20 + (args.length - 2) / 2, { size: 1 }), GUARD, args])
  return keccak256(encodeAbiParameters(
    [{ type: 'tuple', components: [{ type: 'address' }, { type: 'uint256' }, { type: 'bytes' }] }],
    [[maker, 1n << 254n, program]],
  ))
}

const word = (v: bigint) => numberToHex(BigInt.asUintN(256, v), { size: 32 })
/** The slot of `mapping[key]` at `slot`. */
const at = (key: Hex | bigint, slot: Hex | bigint) => keccak256(concatHex([
  typeof key === 'bigint' ? word(key) : pad(key), typeof slot === 'bigint' ? word(slot) : slot,
]))
const next = (slot: Hex, n: number) => word(BigInt(slot) + BigInt(n))

/** v4-core StateLibrary: `pools` is at slot 6; then slot0, +3 liquidity, +4 ticks, +5 the tick bitmap. */
const POOL = at(POOL_ID, 6n)
const tickSlot = (tick: number) => at(BigInt(tick), next(POOL, 4))
const bitmapSlot = (position: number) => at(BigInt(position), next(POOL, 5))
/** ConfluenceHook: `_anchors` at slot 0, `_slots` (the registry, three words a maker) at slot 1. */
const ANCHOR = at(POOL_ID, 0n)
const REGISTRY = at(POOL_ID, 1n)
const ENTRIES = keccak256(REGISTRY)
/** Aqua: `_balances[maker][app][strategyHash][token]` at slot 0, amount and token count in one word. */
const aquaSlot = (maker: Hex, hash: Hex, token: Hex) => at(token, at(hash, at(ROUTER, at(maker, 0n))))
/** OpenZeppelin ERC20: balances at slot 0, allowances at slot 1. Permit2: allowances at slot 1. */
const balanceSlot = (who: Hex) => at(who, 0n)
const allowanceSlot = (owner: Hex, spender: Hex) => at(spender, at(owner, 1n))
const permitSlot = (owner: Hex, token: Hex, spender: Hex) => at(spender, at(token, at(owner, 1n)))

const ALL = (1n << 256n) - 1n

/** An anchor other than the one at rest; `block` must be the block the call runs in, or the hook moves it first. */
export interface Anchor { block: bigint; timestamp: number; snapTick: number; emaTickX: bigint }

export type Overrides = Record<Hex, { state?: Record<Hex, Hex>; stateDiff?: Record<Hex, Hex> }>

export function overrides(state: LabState, { makers = LAB_MAKERS, anchor }: { makers?: readonly Hex[]; anchor?: Anchor } = {}): Overrides {
  const words = new Map<Hex, Record<Hex, Hex>>()
  const set = (address: Hex, slot: Hex, value: bigint) => {
    if (!words.has(address)) words.set(address, {})
    words.get(address)![slot] = word(value)
  }
  const tick = tickAt(state.sqrtPriceX96)
  const { liquidity } = state

  set(POOL_MANAGER, POOL, state.sqrtPriceX96 | (BigInt.asUintN(24, BigInt(tick)) << 160n) | (BigInt(POOL_KEY.fee) << 208n))
  set(POOL_MANAGER, next(POOL, 3), liquidity)
  const bitmap = new Map<number, bigint>()
  for (const [end, net] of [[POSITION.lower, liquidity], [POSITION.upper, -liquidity]] as const) {
    set(POOL_MANAGER, tickSlot(end), liquidity | (BigInt.asUintN(128, net) << 128n))
    const compressed = end / POOL_KEY.tickSpacing
    const position = Math.floor(compressed / 256)
    bitmap.set(position, (bitmap.get(position) ?? 0n) | (1n << BigInt(compressed - position * 256)))
  }
  for (const [position, bits] of bitmap) set(POOL_MANAGER, bitmapSlot(position), bits)

  const rest = anchor ?? { block: 1n, timestamp: 1, snapTick: tick, emaTickX: BigInt(tick) << 16n }
  set(HOOK, ANCHOR, BigInt(rest.timestamp) | (rest.block << 40n) | (BigInt.asUintN(24, BigInt(rest.snapTick)) << 104n)
    | (BigInt.asUintN(56, rest.emaTickX) << 128n))
  set(HOOK, REGISTRY, BigInt(state.makers.length))
  state.makers.forEach((holding, i) => {
    const maker = makers[i]!
    const params = { ...MAKER_PARAMS, bandBps: state.bandBps }
    const hash = strategyHash(maker, params)
    set(HOOK, next(ENTRIES, 3 * i), BigInt(maker))
    set(HOOK, next(ENTRIES, 3 * i + 1), BigInt(params.feeE9) | (BigInt(params.bandBps) << 32n)
      | (BigInt(params.driftTicks) << 48n) | (BigInt(params.exclusive) << 64n) | (params.salt << 72n))
    set(HOOK, next(ENTRIES, 3 * i + 2), BigInt(hash))
    ;[holding.x, holding.y].forEach((amount, t) => {
      const token = TOKENS[t]!.address
      set(AQUA, aquaSlot(maker, hash, token), amount | (2n << 248n))
      set(token, balanceSlot(maker), amount)
      set(token, allowanceSlot(maker, AQUA), ALL)
    })
  })
  TOKENS.forEach(({ address }, t) => {
    set(address, balanceSlot(POOL_MANAGER), PM_BALANCE[t]!)
    set(address, balanceSlot(VISITOR), PM_BALANCE[t]!)
    set(address, allowanceSlot(VISITOR, PERMIT2), ALL)
    set(PERMIT2, permitSlot(VISITOR, address, UNIVERSAL_ROUTER), ((1n << 160n) - 1n) | (((1n << 47n) - 1n) << 160n))
  })
  // The PoolManager's storage is replaced, not patched: a position anyone added to the live pool, however far, is not
  // there (D-143). Every other contract keeps the rest of its storage.
  return Object.fromEntries([...words].map(([address, slots]) =>
    [address, address === POOL_MANAGER ? { state: slots } : { stateDiff: slots }]))
}
