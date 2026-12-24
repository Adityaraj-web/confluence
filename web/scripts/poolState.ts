// What `pool` and `watch` read of the demo pool, and what would put it back (poolAdvice.ts). Read-only.
import { encodePacked, keccak256, numberToHex } from 'viem'
import { readContract } from 'viem/actions'
import { aquaAbi } from '../src/abi/aqua.ts'
import { hookReadAbi } from '../src/abi/hook.ts'
import { lensAbi } from '../src/abi/lens.ts'
import { poolManagerAbi } from '../src/abi/poolManager.ts'
import { atOneBlock } from '../src/chain/client.ts'
import {
  AQUA, HOOK, LENS, MAKER, POOL_ID, POOL_KEY, POOL_MANAGER, ROUTER, STRATEGY, TOKENS,
} from '../src/chain/constants.ts'
import { tickOf } from '../src/chain/swapReader.ts'
import record from '../src/data/recorded.json' with { type: 'json' }
import { advise, totalFor, type PoolState } from './poolAdvice.ts'

/** The maker's band and drift, as registered (deployments/unichain.json, demo.maker.params). */
const BAND_BPS = 200
const DRIFT_TICKS = 300
export const CENTRE_TICK = 276_324

/** At one block, at `url` if one is given: the pool, the maker, and at most one swap that puts the pool back. */
export const readPool = (url?: string) => atOneBlock(url ? { urls: [url] } : {})(async (client, blockNumber) => {
  const pool = BigInt(keccak256(encodePacked(['bytes32', 'uint256'], [POOL_ID, 6n])))
  const word = (offset: bigint) => readContract(client, {
    address: POOL_MANAGER, abi: poolManagerAbi, functionName: 'extsload',
    args: [numberToHex(pool + offset, { size: 32 })], blockNumber,
  })
  const balance = (token: `0x${string}`) => readContract(client, {
    address: AQUA, abi: aquaAbi, functionName: 'rawBalances', args: [MAKER, ROUTER, STRATEGY, token], blockNumber,
  }).then(([raw]) => raw)
  const [slot0, liquidity, anchor, limits, usdc, mumb] = await Promise.all([
    word(0n),
    word(3n),
    readContract(client, { address: HOOK, abi: hookReadAbi, functionName: 'anchorOfX', args: [POOL_ID], blockNumber }),
    readContract(client, { address: LENS, abi: lensAbi, functionName: 'makerLimits', args: [POOL_KEY], blockNumber }),
    balance(TOKENS[0].address),
    balance(TOKENS[1].address),
  ])
  const mine = limits.find((l) => l.strategyHash.toLowerCase() === STRATEGY.toLowerCase())
  if (!mine) throw new Error('the demo strategy is not registered')
  const codes = [mine.zeroForOne.statusIn, mine.oneForZero.statusIn]
  const [snapTick, emaTickX] = anchor
  const state: PoolState = {
    sqrtPriceX96: BigInt(slot0) & ((1n << 160n) - 1n),
    tick: tickOf(slot0),
    active: BigInt(liquidity) & ((1n << 128n) - 1n),
    position: {
      liquidity: BigInt(record.liquidity), lower: Number(record.ticks[0]!.tick), upper: Number(record.ticks[1]!.tick),
    },
    maker: { usdc, mumb },
    status: codes.includes(0) ? 0 : codes[0]!,
    bandBps: BAND_BPS,
    driftTicks: DRIFT_TICKS,
    gapTicks: Math.abs(snapTick - Number(emaTickX) / 65_536),
    centreTick: CENTRE_TICK,
  }
  const makerTick = Math.round(Math.log((Number(mumb) / Number(usdc))) / Math.log(1.0001))

  let advice = advise(state)
  if (advice.kind === 'recentre') {
    const { zeroForOne, poolShare } = advice
    const amount = await totalFor(poolShare, async (total) => (await readContract(client, {
      address: LENS, abi: lensAbi, functionName: 'quote', args: [POOL_KEY, zeroForOne, -total], blockNumber,
    })).poolIn)
    advice = { kind: 'repair', zeroForOne, amount }
  }
  return { state, makerTick, advice }
})
