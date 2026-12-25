// One read of the maker for /maker, at one block and one endpoint: `strategiesOf`, the Lens's `makerLimits`, each
// maker's two Aqua balances and the pool's slot0. Read only.
import { readContract } from 'viem/actions'
import { aquaAbi } from '../abi/aqua.ts'
import { hookReadAbi } from '../abi/hook.ts'
import { lensLimitsAbi } from '../abi/lens.ts'
import { extsloadManyAbi } from '../abi/poolLog.ts'
import { atOneBlock, type Options } from '../chain/client.ts'
import { AQUA, HOOK, LENS, POOL_ID, POOL_KEY, POOL_MANAGER, ROUTER, TOKENS, WALK_ENDPOINTS } from '../chain/constants.ts'
import type { Pair } from '../log/sums.ts'
import { SLOT0 } from '../log/walk.ts'
import type { MakerRead } from './model.ts'

/** The read is made at the block asked for, so that the books can compare with the rows the walk reached there; with
 *  none, at the endpoint's own head. An endpoint that does not have the block fails, and the next one is asked. */
export function createMakerReader({ urls = WALK_ENDPOINTS, fetchFn, timeout }: Options = {}) {
  const read = atOneBlock({ urls, fetchFn, timeout })
  return async (at: bigint | null): Promise<MakerRead> => (await read(async (client, head) => {
    const blockNumber = at ?? head
    const [registry, limits, [slot0]] = await Promise.all([
      readContract(client, { address: HOOK, abi: hookReadAbi, functionName: 'strategiesOf', args: [POOL_ID], blockNumber }),
      readContract(client, { address: LENS, abi: lensLimitsAbi, functionName: 'makerLimits', args: [POOL_KEY], blockNumber }),
      readContract(client, { address: POOL_MANAGER, abi: extsloadManyAbi, functionName: 'extsload', args: [[SLOT0]], blockNumber }),
    ])
    const balances = await Promise.all(registry.map(async (s) => {
      const held = await Promise.all(TOKENS.map(async (token) => (await readContract(client, {
        address: AQUA, abi: aquaAbi, functionName: 'rawBalances', args: [s.maker, ROUTER, s.strategyHash, token.address], blockNumber,
      }))[0]))
      return [s.strategyHash.toLowerCase(), held as Pair] as const
    }))
    return {
      block: blockNumber,
      registry,
      limits: limits.map((l) => ({
        strategyHash: l.strategyHash,
        in: [l.zeroForOne.maxIn, l.oneForZero.maxIn] as Pair,
        status: [l.zeroForOne.statusIn, l.oneForZero.statusIn] as [number, number],
      })),
      balances: Object.fromEntries(balances),
      sqrtPriceX96: BigInt(slot0!) & ((1n << 160n) - 1n),
    }
  })).value
}
