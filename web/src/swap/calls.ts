// The calls the swap page makes, as bytes. Pure. Every target and spender is a constant here: nothing from the URL,
// the wallet or a node's answer can change where a call goes.
import { encodeAbiParameters, encodeFunctionData, parseAbiParameters } from 'viem'
import { erc20WriteAbi } from '../abi/erc20Write.ts'
import { permit2Abi } from '../abi/permit2.ts'
import { universalRouterAbi } from '../abi/universalRouter.ts'
import { CHAIN_ID, PERMIT2, POOL_KEY, UNIVERSAL_ROUTER } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'

export type Mode = 'in' | 'out'

export const MAX_UINT160 = (1n << 160n) - 1n
const MAX_UINT128 = (1n << 128n) - 1n
const MAX_UINT256 = (1n << 256n) - 1n
/** Fixed: 0.5% (D-76). */
export const SLIPPAGE_BPS = 50n
export const DEADLINE_SECONDS = 1200n
const PERMIT_SECONDS = 30n * 86_400n
const SIGNATURE_SECONDS = 1800n
/** A rehearsal without a wallet: an address with no key, the last 20 bytes of
 *  keccak256("CONFLUENCE rehearsal visitor"). test_P302_targetsArePinned derives it again. */
export const VISITOR: Hex = '0xc4d3399c81a25271825f50b8e8ed82e6f97797f3'

/** The least to receive (exact in) or the most to pay (exact out), 0.5% from the quote. */
export const boundFor = (mode: Mode, quoted: bigint): bigint =>
  mode === 'in' ? (quoted * (10_000n - SLIPPAGE_BPS)) / 10_000n : (quoted * (10_000n + SLIPPAGE_BPS)) / 10_000n

/** No bound at all, for D-55's second estimate (as DemoV2 builds it). */
export const unboundedFor = (mode: Mode): bigint => (mode === 'in' ? 0n : MAX_UINT128)

export interface PermitMessage {
  details: { token: Hex; amount: bigint; expiration: number; nonce: number }
  spender: Hex
  sigDeadline: bigint
}

export const permitMessage = (token: Hex, nonce: number, now: bigint): PermitMessage => ({
  details: { token, amount: MAX_UINT160, expiration: Number(now + PERMIT_SECONDS), nonce },
  spender: UNIVERSAL_ROUTER,
  sigDeadline: now + SIGNATURE_SECONDS,
})

/** EIP-712 for `eth_signTypedData_v4`. Permit2's domain has no version. */
export const permitTypedData = (message: PermitMessage) => ({
  domain: { name: 'Permit2', chainId: CHAIN_ID, verifyingContract: PERMIT2 },
  primaryType: 'PermitSingle' as const,
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    PermitSingle: [
      { name: 'details', type: 'PermitDetails' },
      { name: 'spender', type: 'address' },
      { name: 'sigDeadline', type: 'uint256' },
    ],
    PermitDetails: [
      { name: 'token', type: 'address' },
      { name: 'amount', type: 'uint160' },
      { name: 'expiration', type: 'uint48' },
      { name: 'nonce', type: 'uint48' },
    ],
  },
  message,
})

export interface SwapCall {
  mode: Mode
  zeroForOne: boolean
  /** Exact in: what is paid. Exact out: what is received. */
  amount: bigint
  /** Exact in: the least received. Exact out: the most paid. */
  bound: bigint
  deadline: bigint
  permit?: { message: PermitMessage; signature: Hex }
}

const SWAP_PARAMS = parseAbiParameters(
  '((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 amount,uint128 bound,bytes hookData)',
)
const PAIR = parseAbiParameters('address,uint256')
const V4_INPUT = parseAbiParameters('bytes,bytes[]')
const PERMIT_INPUT = parseAbiParameters(
  '((address token,uint160 amount,uint48 expiration,uint48 nonce) details,address spender,uint256 sigDeadline), bytes',
)

/** Universal Router `execute`: the v4 swap (command 0x10), with the signed permit (0x0a) before it. The actions are
 *  SWAP_EXACT_IN_SINGLE or OUT_SINGLE, SETTLE_ALL, TAKE_ALL, as DemoV2._swapCall. `hookData` is empty. */
export function routerCall({ mode, zeroForOne, amount, bound, deadline, permit }: SwapCall): { to: Hex; data: Hex } {
  const [cin, cout] = zeroForOne ? [POOL_KEY.currency0, POOL_KEY.currency1] : [POOL_KEY.currency1, POOL_KEY.currency0]
  const exactIn = mode === 'in'
  const v4 = encodeAbiParameters(V4_INPUT, [
    exactIn ? '0x060c0f' : '0x080c0f',
    [
      encodeAbiParameters(SWAP_PARAMS, [{ poolKey: POOL_KEY, zeroForOne, amount, bound, hookData: '0x' }]),
      encodeAbiParameters(PAIR, [cin, exactIn ? amount : bound]),
      encodeAbiParameters(PAIR, [cout, exactIn ? bound : amount]),
    ],
  ])
  const inputs = permit
    ? [encodeAbiParameters(PERMIT_INPUT, [permit.message, permit.signature]), v4]
    : [v4]
  const data = encodeFunctionData({
    abi: universalRouterAbi, functionName: 'execute', args: [permit ? '0x0a10' : '0x10', inputs, deadline],
  })
  return { to: UNIVERSAL_ROUTER, data }
}

/** The token's approval to Permit2, for the maximum: once for each token. */
export const approveCall = (token: Hex): { to: Hex; data: Hex } => ({
  to: token,
  data: encodeFunctionData({ abi: erc20WriteAbi, functionName: 'approve', args: [PERMIT2, MAX_UINT256] }),
})

/** A rehearsal's stand-ins for what a wallet would already have: tokens, and the two approvals for exactly `amount`. */
export const mintCall = (token: Hex, to: Hex, amount: bigint): { to: Hex; data: Hex } => ({
  to: token,
  data: encodeFunctionData({ abi: erc20WriteAbi, functionName: 'mint', args: [to, amount] }),
})
export const exactApproveCall = (token: Hex, amount: bigint): { to: Hex; data: Hex } => ({
  to: token,
  data: encodeFunctionData({ abi: erc20WriteAbi, functionName: 'approve', args: [PERMIT2, amount] }),
})
export const routerAllowanceCall = (token: Hex, amount: bigint, deadline: bigint): { to: Hex; data: Hex } => ({
  to: PERMIT2,
  data: encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [token, UNIVERSAL_ROUTER, amount, Number(deadline)] }),
})
