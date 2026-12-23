// Writes src/data/history.json: the hook's events and, for the two live swaps with a maker's leg, what the trader
// paid and got and what the Lens said one block before. The logs are listed by `eth_getLogs` from the hook's deploy
// block, and every one is checked against its transaction's receipt (D-99). Read-only: nothing is signed or sent.
// Run: pnpm --dir web history   (UNICHAIN_RPC_URL from the shell if set; it must serve old blocks and 1,000 of logs)
import { writeFileSync } from 'node:fs'
import { createClient, decodeEventLog, http, toEventSelector } from 'viem'
import { getBlock, getLogs, getTransaction, getTransactionReceipt, readContract } from 'viem/actions'
import { unichain } from 'viem/chains'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import { hookEventsAbi } from '../src/abi/hook.ts'
import { lensAbi } from '../src/abi/lens.ts'
import { CHAIN_ID, HOOK, LENS, POOL_KEY, TOKENS } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'

const deployed = dep.contracts.hook.block
const rpc = process.env.UNICHAIN_RPC_URL || 'https://mainnet.unichain.org'
const client = createClient({ chain: unichain, transport: http(rpc, { retryCount: 7, retryDelay: 500, timeout: 20_000 }) })
const TRANSFER = toEventSelector('Transfer(address,address,uint256)')

function fail(why: string): never {
  console.error(why)
  process.exit(1)
}

/** The endpoint serves 1,000 blocks of logs a request and limits the rate: the hook's whole life, four ranges at a
 *  time with a pause between. */
const SPAN = 1_000n
const head = await getBlock(client)

async function listed() {
  const starts: bigint[] = []
  for (let from = BigInt(deployed); from <= head.number; from += SPAN) starts.push(from)
  const all: { blockNumber: bigint; logIndex: number; transactionHash: Hex }[] = []
  for (let i = 0; i < starts.length; i += 4) {
    await new Promise((done) => setTimeout(done, 400))
    const pages = await Promise.all(starts.slice(i, i + 4).map((fromBlock) => {
      const last = fromBlock + SPAN - 1n
      return getLogs(client, { address: HOOK, fromBlock, toBlock: last < head.number ? last : head.number })
    }))
    all.push(...pages.flat())
  }
  return all.sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex)
}

const events: { name: string; block: number; logIndex: number; tx: Hex; args: unknown }[] = []
for (const entry of await listed()) {
  const receipt = await getTransactionReceipt(client, { hash: entry.transactionHash })
  const log = receipt.logs.find((l) => l.logIndex === entry.logIndex)
  if (!log || log.address.toLowerCase() !== HOOK.toLowerCase() || receipt.blockNumber !== entry.blockNumber)
    fail(`${entry.transactionHash} log ${entry.logIndex}: the receipt does not have the listed log`)
  const { eventName, args } = decodeEventLog({ abi: hookEventsAbi, data: log.data, topics: log.topics, strict: true })
  events.push({ name: eventName, block: Number(entry.blockNumber), logIndex: entry.logIndex, tx: entry.transactionHash, args })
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
