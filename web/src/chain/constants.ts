// Every address the page reads, and where each comes from. Ours come from deployments/unichain.json (the hook is
// pinned there: it never comes from a URL, an input or an RPC answer, and the Lens trusts it).
import deployments from '../../../deployments/unichain.json' with { type: 'json' }
import type { Hex } from './reader.ts'

const { contracts, demo } = deployments

export const CHAIN_ID = 130
export const HOOK = contracts.hook.address as Hex
export const LENS = contracts.lens.address as Hex
export const GUARD = contracts.bandGuard.address as Hex
export const POOL_ID = demo.pool.id as Hex
export const MAKER = demo.maker.address as Hex
/** Deployed the test tokens and is the only account that may mint them. A rehearsal mints as it, in simulation only. */
export const TOKEN_DEPLOYER = deployments.deployer as Hex
export const STRATEGY = demo.maker.strategyHash as Hex

/** The price the pool was opened at, which the faucet and the ruler call its centre. */
export const CENTRE_SQRT_PRICE = Number(demo.pool.sqrtPriceX96)
export const FAUCET = (demo as { faucet?: { address: string } }).faucet?.address as Hex | undefined

export const TOKENS = [
  { symbol: 'mUSDC', decimals: 6, address: demo.pool.currency0 as Hex },
  { symbol: 'mMUMB', decimals: 18, address: demo.pool.currency1 as Hex },
] as const

export const POOL_KEY = {
  currency0: TOKENS[0].address,
  currency1: TOKENS[1].address,
  fee: demo.pool.fee,
  tickSpacing: demo.pool.tickSpacing,
  hooks: HOOK,
} as const

/** Uniswap's V4Quoter on Unichain (docs/DECISIONS.md D-52). */
export const QUOTER: Hex = '0xF885781cB68A0BE66AA2AC7eDa5Fe72Bde7dA907'
/** Uniswap's v4 PoolManager on Unichain (D-33). */
export const POOL_MANAGER: Hex = '0x1F98400000000000000000000000000000000004'
/** 1inch's Aqua registry and AquaSwapVMRouter v1.0.2 (CLAUDE.md, pinned facts). */
export const AQUA: Hex = '0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a'
export const ROUTER: Hex = '0x111111338c5091E8440b67B168bAe16a668AC0De'

/** Public endpoints without a key, fastest first (P3-01 plan, measured 22 December 2026). */
export const ENDPOINTS = [
  'https://unichain-rpc.publicnode.com',
  'https://unichain.drpc.org',
  'https://mainnet.unichain.org',
]
/** The walk of /activity and /maker reads old state, which publicnode refuses without a token (P3-03 plan). */
export const WALK_ENDPOINTS = [
  'https://unichain.drpc.org',
  'https://mainnet.unichain.org',
  'https://gateway.tenderly.co/public/unichain',
]
/** The pool's one position. A constant, so that a page can draw it without carrying recorded.json (D-110);
 *  a test keeps it equal to the record. */
export const POSITION = { lower: 275_700, upper: 276_900, liquidity: 81_385_316_166_712_666n } as const
/** The only free endpoint that replays a transaction (P3-04). It is asked for nothing else by /xray. */
export const TRACE_ENDPOINT = 'https://unichain.drpc.org'
/** Receipts, block logs and headers for /xray: never the endpoint that answers the replay (D-138, D-150). */
export const RECEIPT_ENDPOINTS = [
  'https://mainnet.unichain.org',
  'https://unichain-rpc.publicnode.com',
  'https://gateway.tenderly.co/public/unichain',
]
/** A request with no answer in this time counts as failed. */
export const TIMEOUT_MS = 6_000
/** Read this far behind an endpoint's head: heads differ by a block between endpoints. */
export const HEAD_LAG = 2n

/** The ladder: 50 to 3,000 of the input token in steps of 50, read in Multicall3 chunks of 30. */
export const LADDER_STEP = 50
export const LADDER_RUNGS = 60
export const LADDER_CHUNK = 30

/** Uniswap's Universal Router and Permit2 on Unichain, as contracts/script/DemoV2.s.sol uses them (both live P2-03
 *  swaps went through them). Only the swap page sends to them. */
export const UNIVERSAL_ROUTER: Hex = '0xEf740bf23aCaE26f6492B10de645D6B98dC8Eaf3'
export const PERMIT2: Hex = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
