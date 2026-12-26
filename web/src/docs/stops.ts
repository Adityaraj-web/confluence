// The six stops of /docs, in the order the money moves: their words, their contracts, and the amounts of the swap of
// 21 December. The two splitters' addresses are read here: in constants.ts they would be in every page's script.
import deployments from '../../../deployments/unichain.json' with { type: 'json' }
import { shortAddress } from '../activity/address.ts'
import { AQUA, GUARD, HOOK, POOL_MANAGER, ROUTER, TOKENS, UNIVERSAL_ROUTER } from '../chain/constants.ts'
import { cut, trimmed } from '../chain/format.ts'
import { exactIn } from '../data/demo.ts'

const UNISCAN = 'https://uniscan.xyz'
const [MUSDC, MMUMB] = TOKENS

/** To the nearest cent, as the amounts in Home's scene are. */
const cents = (value: bigint, decimals: number) => cut(value + 5n * 10n ** BigInt(decimals - 3), decimals, 2)

/** What is written on the water: what goes in, what each water takes and gives, and what comes out. */
export const WATER = {
  paid: trimmed(exactIn.amountIn, MUSDC.decimals, 2),
  got: cents(exactIn.amountOut, MMUMB.decimals),
  makerIn: cents(exactIn.legIn, MUSDC.decimals),
  poolIn: cents(exactIn.amountIn - exactIn.legIn, MUSDC.decimals),
  makerOut: cents(exactIn.legOut, MMUMB.decimals),
  poolOut: cents(exactIn.amountOut - exactIn.legOut, MMUMB.decimals),
}
/** The chart's name, for a screen reader: what goes in and what comes out. */
export const chartLabel = (paid: string, got: string) =>
  `The swap of 21 December as a chart: ${paid} ${MUSDC.symbol} divides between a maker’s wallet and the pool, and comes out as one payment of ${got} ${MMUMB.symbol}.`

/** The maker's part of the swap, 0 to 1: the jade water's share of the river. */
export const SHARE = Number((exactIn.legIn * 1_000_000n) / exactIn.amountIn) / 1_000_000
const MORE = cut(exactIn.amountOut - exactIn.poolOnlyOut, MMUMB.decimals, 2)

export interface Link { name: string; value: string; short: string; href: string }
export interface Stop { name: string; heading: string; text: string; links: Link[] }

const contract = (name: string, address: string): Link =>
  ({ name, value: address, short: shortAddress(address), href: `${UNISCAN}/address/${address}` })
const { splitter, splitterOut } = deployments.contracts

export const STOPS: Stop[] = [
  {
    name: 'You pay', heading: `You pay ${WATER.paid} ${MUSDC.symbol}`,
    text: 'Through any Uniswap router. Nothing extra to send.',
    links: [contract('Universal Router', UNIVERSAL_ROUTER)],
  },
  {
    name: 'The hook', heading: 'The hook finds the best split',
    text: 'It weighs the maker against the pool, then sends each its part.',
    links: [
      contract('ConfluenceHook', HOOK),
      contract('ConfluenceSplitter, exact input', splitter.address),
      contract('ConfluenceSplitterOut, exact output', splitterOut.address),
    ],
  },
  {
    name: 'The guard', heading: 'The maker’s guard checks the price',
    text: 'More than 2% from the price the block opened at, and the fill is refused.',
    links: [contract('BandGuardV2', GUARD)],
  },
  {
    name: 'The maker', heading: 'The maker pays from their own wallet',
    text: 'The tokens stay there until this moment. 1inch Aqua moves them.',
    links: [contract('Aqua', AQUA), contract('AquaSwapVMRouter', ROUTER)],
  },
  {
    name: 'The pool', heading: 'The pool fills the rest',
    text: 'An ordinary Uniswap v4 pool, at its own price.',
    links: [contract('PoolManager', POOL_MANAGER)],
  },
  {
    name: 'You get', heading: 'You get one payment',
    text: `${WATER.got} ${MMUMB.symbol}: ${MORE} more than the pool alone would give.`,
    links: [{ name: 'The swap of 21 December', value: exactIn.tx, short: shortAddress(exactIn.tx), href: `${UNISCAN}/tx/${exactIn.tx}` }],
  },
]
