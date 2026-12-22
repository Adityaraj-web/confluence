// Writes src/data/recorded.json: the live pool and its quotes, all read at one block. The page's first paint uses it,
// and reference/test_live_quote.py rebuilds its quotes from the stored state. Read-only: nothing is signed or sent.
// Run: pnpm --dir web record
import { writeFileSync } from 'node:fs'
import { encodePacked, keccak256, numberToHex } from 'viem'
import { getBlock, getChainId, multicall, readContract } from 'viem/actions'
import { aquaAbi } from '../src/abi/aqua.ts'
import { erc20Abi } from '../src/abi/erc20.ts'
import { hookReadAbi } from '../src/abi/hook.ts'
import { lensAbi } from '../src/abi/lens.ts'
import { poolManagerAbi } from '../src/abi/poolManager.ts'
import { atOneBlock, type Client } from '../src/chain/client.ts'
import {
  AQUA, CHAIN_ID, HOOK, LENS, POOL_ID, POOL_KEY, POOL_MANAGER, ROUTER, TOKENS,
} from '../src/chain/constants.ts'
import { readLadderAt, readQuoteAt, type Hex } from '../src/chain/reader.ts'

const out = new URL('../src/data/recorded.json', import.meta.url)

/** v4's storage: StateLibrary's offsets from the pool's slot. */
const slot = (n: bigint): Hex => numberToHex(n, { size: 32 })
const mapping = (key: bigint, base: bigint): bigint =>
  BigInt(keccak256(encodePacked(['int256', 'bytes32'], [key, slot(base)])))
const POOL_SLOT = BigInt(keccak256(encodePacked(['bytes32', 'bytes32'], [POOL_ID, slot(6n)])))

const load = (client: Client, blockNumber: bigint, slots: bigint[]) =>
  multicall(client, {
    contracts: slots.map((s) =>
      ({ address: POOL_MANAGER, abi: poolManagerAbi, functionName: 'extsload', args: [slot(s)] }) as const),
    allowFailure: false,
    blockNumber,
  }).then((words) => words.map((w) => BigInt(w)))

async function readPool(client: Client, blockNumber: bigint) {
  const [slot0Word, liquidityWord] = await load(client, blockNumber, [POOL_SLOT, POOL_SLOT + 3n])
  const slot0 = {
    sqrtPriceX96: slot0Word! & ((1n << 160n) - 1n),
    tick: Number(BigInt.asIntN(24, slot0Word! >> 160n)),
    protocolFee: Number((slot0Word! >> 184n) & 0xffffffn),
    lpFee: Number((slot0Word! >> 208n) & 0xffffffn),
  }
  const liquidity = liquidityWord! & ((1n << 128n) - 1n)

  // Every word of the tick bitmap, so no initialised tick is missed.
  const spacing = POOL_KEY.tickSpacing
  const words = Array.from({ length: 2 * Math.ceil(887272 / spacing / 256) }, (_, i) =>
    i - Math.ceil(887272 / spacing / 256))
  const bitmaps = await load(client, blockNumber, words.map((w) => mapping(BigInt(w), POOL_SLOT + 5n)))
  const initialised = words.flatMap((word, i) =>
    Array.from({ length: 256 }, (_, bit) => bit)
      .filter((bit) => (bitmaps[i]! >> BigInt(bit)) & 1n)
      .map((bit) => (word * 256 + bit) * spacing))
  const infos = await load(client, blockNumber, initialised.map((t) => mapping(BigInt(t), POOL_SLOT + 4n)))
  const ticks = initialised.map((tick, i) => ({ tick, liquidityNet: BigInt.asIntN(128, infos[i]! >> 128n) }))

  const active = ticks.filter((t) => t.tick <= slot0.tick).reduce((sum, t) => sum + t.liquidityNet, 0n)
  if (active !== liquidity) throw new Error(`the ticks give liquidity ${active}, the pool says ${liquidity}`)
  return { slot0, liquidity, ticks }
}

const { value, block } = await atOneBlock()(async (client, blockNumber) => {
  const chainId = await getChainId(client)
  if (chainId !== CHAIN_ID) throw new Error(`chain ${chainId}, expected ${CHAIN_ID}`)
  const { timestamp } = await getBlock(client, { blockNumber })
  const [snapTick, emaTickX, fresh] = await readContract(client, {
    address: HOOK, abi: hookReadAbi, functionName: 'anchorOfX', args: [POOL_ID], blockNumber,
  })
  const makerLimits = await readContract(client, {
    address: LENS, abi: lensAbi, functionName: 'makerLimits', args: [POOL_KEY], blockNumber,
  })
  const tokens = TOKENS.map((t) => t.address)
  const balances = (owner: Hex) =>
    Promise.all(tokens.map((address) =>
      readContract(client, { address, abi: erc20Abi, functionName: 'balanceOf', args: [owner], blockNumber })))

  const quotes: Record<string, unknown> = {}
  const ladders: Record<string, unknown> = {}
  let strategies: Awaited<ReturnType<typeof readQuoteAt>>['strategies'] = []
  for (const [direction, zeroForOne] of [['zeroForOne', true], ['oneForZero', false]] as const) {
    const amount = 1_000n * 10n ** BigInt(TOKENS[zeroForOne ? 0 : 1].decimals)
    const q = await readQuoteAt(client, blockNumber, amount, zeroForOne)
    if (!q.quoter.ok) throw new Error(`the pool cannot quote ${amount}`)
    strategies = q.strategies
    quotes[direction] = { amount, lens: q.lens, quoterOut: q.quoter.amountOut }
    ladders[direction] = await readLadderAt(client, blockNumber, zeroForOne)
  }

  const makers = await Promise.all(strategies.map(async ({ maker, strategyHash }) => ({
    maker,
    strategyHash,
    aqua: await Promise.all(tokens.map((token) =>
      readContract(client, {
        address: AQUA, abi: aquaAbi, functionName: 'rawBalances', args: [maker, ROUTER, strategyHash, token], blockNumber,
      }).then(([balance]) => balance))),
    wallet: await balances(maker),
    allowance: await Promise.all(tokens.map((address) =>
      readContract(client, { address, abi: erc20Abi, functionName: 'allowance', args: [maker, AQUA], blockNumber }))),
  })))

  return {
    schema: 'confluence-web-recorded/1',
    chainId,
    block: blockNumber,
    timestamp,
    pool: { id: POOL_ID, key: POOL_KEY },
    ...(await readPool(client, blockNumber)),
    anchor: { snapTick, emaTickX, fresh },
    strategies,
    makerLimits,
    makers,
    poolManagerBalance: await balances(POOL_MANAGER),
    quotes,
    ladders,
  }
})

writeFileSync(out, JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1) + '\n')
console.log(`wrote src/data/recorded.json at block ${block}`)
