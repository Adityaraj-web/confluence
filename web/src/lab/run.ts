// The check (D-140): the real router call, run by `eth_simulateV1` on the real contracts with the lab's state written
// over their storage, at one endpoint's head less two. Nothing is signed or sent.
import { numberToHex } from 'viem'
import { atOneBlock, type Options } from '../chain/client.ts'
import { decodeSwap, type Log, type Swapped } from '../swap/receipt.ts'
import { routerCall, VISITOR } from '../swap/calls.ts'
import type { Hex } from '../chain/reader.ts'
import type { LabState, Split } from './split.ts'
import { overrides } from './state.ts'

/** Fixed: the lab states nothing about gas. Far more than three legs need. */
const GAS = 8_000_000n
const FAR = 4_000_000_000n

export type Checked =
  | { kind: 'equal'; block: bigint }
  /** `contracts` is null when the swap did not go through at all. */
  | { kind: 'differs'; block: bigint; contracts: Swapped | null }
  | { kind: 'silent' }

/** Equal means every leg, the pool's part, what was paid and what was got. */
export const sameAs = (split: Split, contracts: Swapped) =>
  split.paid === contracts.paid && split.got === contracts.got
  && split.poolIn === contracts.poolIn && split.poolOut === contracts.poolOut
  && split.legs.length === contracts.legs.length
  && split.legs.every((l, i) => {
    const c = contracts.legs[i]!
    return l.amountIn === c.amountIn && l.amountOut === c.amountOut && l.status === c.status
  })

export const requestOf = (state: LabState) => ({
  blockStateCalls: [{
    stateOverrides: overrides(state),
    calls: [{
      from: VISITOR, gas: numberToHex(GAS),
      ...routerCall({ mode: 'in', zeroForOne: state.zeroForOne, amount: state.amount, bound: 0n, deadline: FAR }),
    }],
  }],
  validation: false,
})

/** An endpoint that does not answer passes it to the next; a wrong answer is never asked again elsewhere. */
export async function check(state: LabState, split: Split, options?: Options): Promise<Checked> {
  try {
    const { value, block } = await atOneBlock(options)(async (client, at) => {
      const [{ calls }] = (await client.request({
        method: 'eth_simulateV1', params: [requestOf(state), numberToHex(at)],
      } as never)) as [{ calls: { status: Hex; logs: Log[] }[] }]
      const [swap] = calls
      if (!swap) throw new Error('the simulation answered no call')
      if (swap.status !== '0x1') return null
      const found = decodeSwap({ logs: swap.logs, trader: VISITOR, zeroForOne: state.zeroForOne })
      if (!found) throw new Error('the simulated swap left no ConfluenceSwap')
      return found
    })
    if (value && sameAs(split, value)) return { kind: 'equal', block }
    return { kind: 'differs', block, contracts: value }
  } catch {
    return { kind: 'silent' }
  }
}
