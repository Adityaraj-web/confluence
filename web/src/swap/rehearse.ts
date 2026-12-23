// The rehearsal: the real router call, run by `eth_simulateV1` on a block for an address that holds nothing until the
// simulation gives it what it needs. Nothing is signed or sent. The quote and the run are one endpoint and one block
// (D-87); the Lens and the quoter are asked again inside the simulation, so they stand on the block the swap runs in.
import { decodeFunctionResult, encodeFunctionData, numberToHex } from 'viem'
import { lensAbi } from '../abi/lens.ts'
import { poolManagerAbi } from '../abi/poolManager.ts'
import { quoterAbi } from '../abi/quoter.ts'
import { quoterExactOutAbi } from '../abi/quoterOut.ts'
import { atOneBlock, type Client, type Options } from '../chain/client.ts'
import { LENS, POOL_KEY, POOL_MANAGER, QUOTER, TOKEN_DEPLOYER, TOKENS } from '../chain/constants.ts'
import { toLensQuote, type Hex } from '../chain/reader.ts'
import { readSwapAt, SLOT0, tickOf, type Ask, type SwapQuote } from '../chain/swapReader.ts'
import {
  boundFor, DEADLINE_SECONDS, exactApproveCall, mintCall, routerAllowanceCall, routerCall, VISITOR,
} from './calls.ts'
import { rehearsalGas } from './gas.ts'
import type { Outcome } from './model.ts'
import { decodeSwap, failureWhy, type Log, type Why } from './receipt.ts'

export type Rehearsal = { block: bigint; url: string } & (
  | { kind: 'done'; outcome: Outcome; quoter: bigint; lens: SwapQuote; baseFee: bigint; tip: bigint }
  | { kind: 'failed'; why: Why }
  /** The quote itself says the amount can't be filled: there is nothing to run. */
  | { kind: 'unfillable' }
)

interface Result { status: Hex; returnData: Hex; gasUsed: Hex; logs: Log[]; error?: { data?: Hex } }
interface Call { from: Hex; to: Hex; data: Hex; gas?: Hex }

function quoteCalls({ amount, mode, zeroForOne }: Ask): Call[] {
  const params = { poolKey: POOL_KEY, zeroForOne, exactAmount: amount, hookData: '0x' } as const
  return [
    {
      from: VISITOR, to: LENS,
      data: encodeFunctionData({ abi: lensAbi, functionName: 'quote', args: [POOL_KEY, zeroForOne, mode === 'in' ? -amount : amount] }),
    },
    {
      from: VISITOR, to: QUOTER,
      data: mode === 'in'
        ? encodeFunctionData({ abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [params] })
        : encodeFunctionData({ abi: quoterExactOutAbi, functionName: 'quoteExactOutputSingle', args: [params] }),
    },
  ]
}

async function rehearseAt(client: Client, block: bigint, ask: Ask): Promise<Rehearsal> {
  const read = await readSwapAt(client, block, ask)
  // The plan ran out of gas inside the call (PlanSkip.GAS): a failed read.
  if (read.lens.planCode === 6) throw new Error('the Lens ran out of gas')
  if (!read.quoter.ok) return { kind: 'unfillable', block, url: '' }

  const { amount, mode, zeroForOne } = ask
  const bound = boundFor(mode, read.quoter.amount)
  const paid = mode === 'in' ? amount : bound
  const deadline = read.timestamp + DEADLINE_SECONDS
  const token = TOKENS[zeroForOne ? 0 : 1].address
  const calls: Call[] = [
    ...quoteCalls(ask),
    { from: TOKEN_DEPLOYER, ...mintCall(token, VISITOR, paid) },
    { from: VISITOR, ...exactApproveCall(token, paid) },
    { from: VISITOR, ...routerAllowanceCall(token, paid, deadline) },
    { from: VISITOR, ...routerCall({ mode, zeroForOne, amount, bound, deadline }), gas: numberToHex(rehearsalGas(read.lens.minHookGas)) },
    { from: VISITOR, to: POOL_MANAGER, data: encodeFunctionData({ abi: poolManagerAbi, functionName: 'extsload', args: [SLOT0] }) },
  ]
  const [{ calls: results }] = (await client.request({
    method: 'eth_simulateV1',
    params: [{ blockStateCalls: [{ calls }], validation: false, traceTransfers: false }, numberToHex(block)],
  } as never)) as [{ calls: Result[] }]
  const [lensResult, quoterResult, ...rest] = results as [Result, Result, Result, Result, Result, Result, Result]
  const [mint, approve, allowance, swap, slot0] = rest
  // Anything but the swap failing means the node did not run what was asked.
  for (const r of [lensResult, quoterResult, mint, approve, allowance, slot0])
    if (r.status !== '0x1') throw new Error('a rehearsal’s setup call failed')

  if (swap.status !== '0x1')
    return { kind: 'failed', block, url: '', why: failureWhy(swap.returnData !== '0x' ? swap.returnData : swap.error?.data) }

  const lens = decodeFunctionResult({ abi: lensAbi, functionName: 'quote', data: lensResult.returnData })
  const [quoted] = mode === 'in'
    ? decodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInputSingle', data: quoterResult.returnData })
    : decodeFunctionResult({ abi: quoterExactOutAbi, functionName: 'quoteExactOutputSingle', data: quoterResult.returnData })
  const swapped = decodeSwap({ logs: swap.logs, trader: VISITOR, zeroForOne })
  if (!swapped) throw new Error('the simulated swap left no ConfluenceSwap')
  return {
    kind: 'done', block, url: '',
    outcome: {
      ...swapped, sent: false, block, gasUsed: BigInt(swap.gasUsed),
      difference: (mode === 'in' ? swapped.got : swapped.paid) - quoted,
      tickAfter: tickOf(slot0.returnData), zeroForOne, mode,
    },
    quoter: quoted,
    lens: { ...toLensQuote(lens), minHookGas: lens.minHookGas },
    baseFee: read.baseFee,
    tip: read.tip,
  }
}

/** Rejects when no endpoint answers. */
export function createRehearser(options: Options = {}): (ask: Ask) => Promise<Rehearsal> {
  const read = atOneBlock(options)
  return async (ask) => {
    const { value, url } = await read((client, block) => rehearseAt(client, block, ask))
    return { ...value, url }
  }
}
