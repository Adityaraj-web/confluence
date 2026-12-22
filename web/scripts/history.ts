// Writes src/data/history.json: the hook's events and, for the two live swaps with a maker's leg, what the trader
// paid and got and what the Lens said one block before. The explorer only lists the logs; every log is checked
// against its transaction's receipt from an RPC, which has no range limit (D-58). Read-only: nothing is signed or
// sent. The site never calls the explorer.
// Run: pnpm --dir web history   (UNICHAIN_RPC_URL from the shell if set; the RPC must serve the swaps' old blocks)
import { writeFileSync } from 'node:fs'
import { createClient, decodeEventLog, http, toEventSelector } from 'viem'
import { getBlock, getTransaction, getTransactionReceipt, readContract } from 'viem/actions'
import { unichain } from 'viem/chains'
import { hookEventsAbi } from '../src/abi/hook.ts'
import { lensAbi } from '../src/abi/lens.ts'
import { CHAIN_ID, HOOK, LENS, POOL_KEY, TOKENS } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'

const EXPLORER = `https://unichain.blockscout.com/api/v2/addresses/${HOOK}/logs`
const rpc = process.env.UNICHAIN_RPC_URL || 'https://mainnet.unichain.org'
const client = createClient({ chain: unichain, transport: http(rpc, { retryCount: 3, timeout: 20_000 }) })
const TRANSFER = toEventSelector('Transfer(address,address,uint256)')

interface Listed { block_number: number; index: number; transaction_hash: Hex }

function fail(why: string): never {
  console.error(why)
  process.exit(1)
}

async function listed(): Promise<Listed[]> {
  const all: Listed[] = []
  let query = ''
  for (let page = 0; page < 20; page++) {
    const response = await fetch(EXPLORER + query)
    if (!response.ok) fail(`the explorer answered ${response.status}`)
    const { items, next_page_params } = (await response.json()) as { items: Listed[]; next_page_params: Record<string, string> | null }
    all.push(...items)
    if (!next_page_params) return all.sort((a, b) => a.block_number - b.block_number || a.index - b.index)
    query = `?${new URLSearchParams(next_page_params)}`
  }
  return fail('more than 20 pages of logs: history.ts needs another look')
}

const events: { name: string; block: number; logIndex: number; tx: Hex; args: unknown }[] = []
for (const entry of await listed()) {
  const receipt = await getTransactionReceipt(client, { hash: entry.transaction_hash })
  const log = receipt.logs.find((l) => l.logIndex === entry.index)
  if (!log || log.address.toLowerCase() !== HOOK.toLowerCase() || Number(receipt.blockNumber) !== entry.block_number)
    fail(`${entry.transaction_hash} log ${entry.index}: the receipt does not have the explorer's log`)
  const { eventName, args } = decodeEventLog({ abi: hookEventsAbi, data: log.data, topics: log.topics, strict: true })
  events.push({ name: eventName, block: entry.block_number, logIndex: entry.index, tx: entry.transaction_hash, args })
}

/** The first swap of this kind with a maker's leg filled. */
async function swap(exactIn: boolean) {
  const event = events.find((e) => {
    const a = e.args as { exactIn?: boolean; legs?: readonly { status: number }[] }
    return e.name === 'ConfluenceSwap' && a.exactIn === exactIn && a.legs!.some((l) => l.status === 0)
  }) ?? fail(`no filled ${exactIn ? 'exact-in' : 'exact-out'} swap in the logs`)
  const { zeroForOne, amountSpecified, legs } = event.args as {
    zeroForOne: boolean; amountSpecified: bigint; legs: readonly { amountIn: bigint; amountOut: bigint; status: number }[]
  }
  const [receipt, transaction, block] = await Promise.all([
    getTransactionReceipt(client, { hash: event.tx }),
    getTransaction(client, { hash: event.tx }),
    getBlock(client, { blockNumber: BigInt(event.block) }),
  ])
  const [tokenIn, tokenOut] = zeroForOne ? [TOKENS[0], TOKENS[1]] : [TOKENS[1], TOKENS[0]]
  const trader = transaction.from.toLowerCase()
  const moved = (token: Hex, side: 1 | 2) =>
    receipt.logs
      .filter((l) => l.address.toLowerCase() === token.toLowerCase() && l.topics[0] === TRANSFER)
      .filter((l) => `0x${l.topics[side]!.slice(-40)}` === trader)
      .reduce((sum, l) => sum + BigInt(l.data), 0n)
  const amountIn = moved(tokenIn.address, 1)
  const amountOut = moved(tokenOut.address, 2)
  if ((exactIn ? -amountIn : amountOut) !== amountSpecified) fail(`${event.tx}: the transfers do not match the event`)
  const filled = legs.filter((l) => l.status === 0)
  const before = await readContract(client, {
    address: LENS, abi: lensAbi, functionName: 'quote', args: [POOL_KEY, zeroForOne, amountSpecified],
    blockNumber: BigInt(event.block - 1),
  })
  return {
    tx: event.tx, block: event.block, timestamp: Number(block.timestamp), zeroForOne,
    amountIn, amountOut,
    legIn: filled.reduce((sum, l) => sum + l.amountIn, 0n),
    legOut: filled.reduce((sum, l) => sum + l.amountOut, 0n),
    gasLimit: Number(transaction.gas), gasUsed: Number(receipt.gasUsed),
    before: {
      block: event.block - 1,
      totalIn: before.totalIn, totalOut: before.totalOut, poolOnlyIn: before.poolOnlyIn, poolOnlyOut: before.poolOnlyOut,
    },
  }
}

const demo = { exactIn: await swap(true), exactOut: await swap(false) }
const head = await getBlock(client)
const history = {
  schema: 'confluence-web-history/1',
  chainId: CHAIN_ID,
  hook: HOOK,
  readAt: { block: Number(head.number), timestamp: Number(head.timestamp) },
  events,
  demo,
}
writeFileSync(
  new URL('../src/data/history.json', import.meta.url),
  JSON.stringify(history, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1) + '\n',
)
console.log(`wrote src/data/history.json: ${events.length} events, read at block ${head.number}`)
