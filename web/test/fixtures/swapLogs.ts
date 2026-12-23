// The logs a swap leaves, built with the real ABI: the hook's ConfluenceSwap and the trader's two transfers.
import { encodeAbiParameters, encodeEventTopics, numberToHex, pad, toEventSelector } from 'viem'
import { hookEventsAbi } from '../../src/abi/hook.ts'
import { HOOK, POOL_ID, TOKENS } from '../../src/chain/constants.ts'
import type { Hex } from '../../src/chain/reader.ts'
import type { Log } from '../../src/swap/receipt.ts'
import { HASH } from './lens.ts'

export interface Swap { trader: Hex; zeroForOne: boolean; paid: bigint; got: bigint; legIn: bigint; legOut: bigint; status: number }

const ROUTER_SIDE: Hex = '0x1F98400000000000000000000000000000000004'
const transfer = (token: Hex, from: Hex, to: Hex, value: bigint): Log =>
  ({ address: token, topics: [toEventSelector('Transfer(address,address,uint256)'), pad(from), pad(to)], data: numberToHex(value, { size: 32 }) })

export function swapLogs({ trader, zeroForOne, paid, got, legIn, legOut, status }: Swap): Log[] {
  const [tokenIn, tokenOut] = zeroForOne ? [TOKENS[0], TOKENS[1]] : [TOKENS[1], TOKENS[0]]
  const event = hookEventsAbi.find((e) => e.name === 'ConfluenceSwap')!
  const data = encodeAbiParameters(event.inputs.filter((i) => !i.indexed), [
    zeroForOne, true, -paid, 276104, 276104, 1n << 96n, 1n, 3000,
    [{ strategyHash: HASH, amountIn: legIn, amountOut: legOut, status }],
  ] as never)
  return [
    transfer(tokenIn.address, trader, ROUTER_SIDE, paid),
    { address: HOOK, topics: encodeEventTopics({ abi: hookEventsAbi, eventName: 'ConfluenceSwap', args: { poolId: POOL_ID } }) as Hex[], data },
    transfer(tokenOut.address, ROUTER_SIDE, trader, got),
  ]
}
