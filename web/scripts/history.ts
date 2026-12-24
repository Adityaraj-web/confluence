// Writes src/data/history.json, the record the activity and maker pages draw first: the hook's events with the
// pool's part of each swap, each maker's starting balances, the registry, and for the two live swaps with a maker's
// leg what the trader paid and got and what the Lens said one block before. The logs are listed by `eth_getLogs`
// and each is checked against its transaction's receipt (D-99). Then the pages' walk is run over the same blocks:
// nothing is written unless both find the same swap blocks. Read-only: nothing is signed or sent.
// Run: pnpm --dir web history          (continues from the record's block)
//      pnpm --dir web history --full   (from the hook's deploy block)
// UNICHAIN_RPC_URL from the shell if set; it must serve old blocks and 1,000 of logs.
import { readFileSync, writeFileSync } from 'node:fs'
import { createClient, decodeEventLog, http, numberToHex, toEventSelector } from 'viem'
import { getBlock, getLogs, getTransaction, getTransactionReceipt, readContract } from 'viem/actions'
import { unichain } from 'viem/chains'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import { aquaAbi } from '../src/abi/aqua.ts'
import { hookEventsAbi, hookReadAbi } from '../src/abi/hook.ts'
import { lensAbi } from '../src/abi/lens.ts'
import { AQUA, CHAIN_ID, HOOK, LENS, POOL_ID, POOL_KEY, ROUTER, TOKENS } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { ANCHOR_SLOT, decodeAnchor } from '../src/log/anchor.ts'
import { eventsOf, filledLegs, readRecord, type RawLog, type RecordFile, type SwapRow } from '../src/log/row.ts'
import { books, difference, type Pair } from '../src/log/sums.ts'
import { walk } from '../src/log/walk.ts'

const FILE = new URL('../src/data/history.json', import.meta.url)
const deployed = dep.contracts.hook.block
const rpc = process.env.UNICHAIN_RPC_URL || 'https://mainnet.unichain.org'
const client = createClient({ chain: unichain, transport: http(rpc, { retryCount: 7, retryDelay: 500, timeout: 20_000 }) })
const TRANSFER = toEventSelector('Transfer(address,address,uint256)')

function fail(why: string): never {
  console.error(why)
  process.exit(1)
}

type Entry = RecordFile['events'][number] & { tx: Hex }
type Old = RecordFile & { demo: unknown }
const old = JSON.parse(readFileSync(FILE, 'utf8')) as Old
/** A record without these fields is from before P3-03 and is read again from the start. */
const full = process.argv.includes('--full') || !old.makers
const from = BigInt(full ? deployed : old.readAt.block + 1)

/** The endpoint serves 1,000 blocks of logs a request and limits the rate: four ranges at a time with a pause. */
const SPAN = 1_000n
const head = await getBlock(client)

async function listed() {
  const starts: bigint[] = []
  for (let at = from; at <= head.number; at += SPAN) starts.push(at)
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

const receipts = new Map<Hex, Awaited<ReturnType<typeof getTransactionReceipt>>>()
async function receiptOf(hash: Hex) {
  const held = receipts.get(hash) ?? (await getTransactionReceipt(client, { hash }))
  receipts.set(hash, held)
  return held
}

const found: Entry[] = []
for (const entry of await listed()) {
  const receipt = await receiptOf(entry.transactionHash)
  const log = receipt.logs.find((l) => l.logIndex === entry.logIndex)
  if (!log || log.address.toLowerCase() !== HOOK.toLowerCase() || receipt.blockNumber !== entry.blockNumber)
    fail(`${entry.transactionHash} log ${entry.logIndex}: the receipt does not have the listed log`)
  const { eventName, args } = decodeEventLog({ abi: hookEventsAbi, data: log.data, topics: log.topics, strict: true })
  const event: Entry = { name: eventName, block: Number(entry.blockNumber), logIndex: entry.logIndex, tx: entry.transactionHash, args }
  if (eventName === 'ConfluenceSwap') {
    // The PoolManager's Swap for this pool that follows it in the same receipt.
    const after = eventsOf(receipt.logs as unknown as RawLog[]).find((e) => e.name === 'Swap' && e.logIndex > entry.logIndex)
    if (after?.name !== 'Swap') fail(`${entry.transactionHash}: no Swap after the ConfluenceSwap`)
    const { amount0, amount1, sqrtPriceX96 } = after.args
    event.pool = { amount0: String(amount0), amount1: String(amount1), sqrtPriceX96: String(sqrtPriceX96) }
  }
  found.push(event)
}

// The walk, from what the hook's slot held at the scan's head down to where this scan started.
const walked: SwapRow[] = []
let next = decodeAnchor((await client.request({
  method: 'eth_getStorageAt', params: [HOOK, ANCHOR_SLOT, numberToHex(head.number)],
}))!)
for (;;) {
  const result = await walk({
    from: next,
    known: (anchor) => (anchor.block < from ? 'met' : null),
    onBlock: (step) => void walked.push(...step.rows),
  })
  if (result.end === 'met' || result.end === 'start') break
  if (result.end !== 'limit') fail(`the walk stopped at block ${result.rest?.block}: no endpoint answered it`)
  next = result.rest!
}
const blocksOf = (blocks: number[]) => [...new Set(blocks)].sort((a, b) => a - b).join(' ')
const scanned = blocksOf(found.filter((e) => e.name === 'ConfluenceSwap').map((e) => e.block))
const walkedBlocks = blocksOf(walked.map((r) => Number(r.block)))
if (scanned !== walkedBlocks) fail(`the walk and the scan disagree.\n scan: ${scanned}\n walk: ${walkedBlocks}`)
console.log(`walk and scan agree: ${walkedBlocks ? walkedBlocks.split(' ').length : 0} swap blocks from ${from} to ${head.number}`)

// Whether the position's range was free of other ticks, as the walk read it.
for (const event of found) {
  const row = walked.find((r) => r.tx === event.tx && r.logIndex === event.logIndex)
  if (!event.pool || !row || filledLegs(row.legs).length === 0) continue
  if (row.clean === null) fail(`block ${event.block}: the tick bitmap could not be read`)
  event.pool.clean = row.clean
}

const events = [...(full ? [] : (old.events as Entry[])), ...found]
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v))) as T

const times: Record<string, number> = full ? {} : { ...old.times }
for (const e of events.filter((e) => e.name.startsWith('Maker')))
  times[e.block] ??= Number((await getBlock(client, { blockNumber: BigInt(e.block) })).timestamp)

const initBlock = dep.demo.pool.initBlock
const opened = full ? { block: initBlock, timestamp: Number((await getBlock(client, { blockNumber: BigInt(initBlock) })).timestamp) } : old.opened

const balancesAt = async (maker: Hex, strategyHash: Hex, blockNumber: bigint): Promise<Pair> => {
  const [a, b] = await Promise.all(TOKENS.map(async (token) => (await readContract(client, {
    address: AQUA, abi: aquaAbi, functionName: 'rawBalances', args: [maker, ROUTER, strategyHash, token.address], blockNumber,
  }))[0]))
  return [a!, b!]
}

const registry = json(await readContract(client, {
  address: HOOK, abi: hookReadAbi, functionName: 'strategiesOf', args: [POOL_ID], blockNumber: head.number,
}))

const makers: RecordFile['makers'] = full ? {} : { ...old.makers }
for (const e of events.filter((e) => e.name === 'MakerRegistered')) {
  const { maker, strategyHash } = json(e.args) as { maker: Hex; strategyHash: Hex }
  if (makers[strategyHash]) continue
  const [a, b] = await balancesAt(maker, strategyHash, BigInt(e.block))
  // A fill later in the same block is not part of what the maker brought.
  const start: Pair = [a, b]
  for (const swap of events.filter((s) => s.name === 'ConfluenceSwap' && s.block === e.block && s.logIndex > e.logIndex)) {
    const args = json(swap.args) as { zeroForOne: boolean; legs: { strategyHash: Hex; amountIn: string; amountOut: string; status: number }[] }
    for (const leg of args.legs.filter((l) => l.status === 0 && l.strategyHash === strategyHash)) {
      start[args.zeroForOne ? 0 : 1] -= BigInt(leg.amountIn)
      start[args.zeroForOne ? 1 : 0] += BigInt(leg.amountOut)
    }
  }
  makers[strategyHash] = { maker, block: e.block, balances: start.map(String) }
}

/** The first swap of this kind with a maker's leg filled: what the trader paid and got, and the Lens before it. */
async function demoSwap(exactIn: boolean) {
  const event = events.find((e) => {
    const a = e.args as { exactIn?: boolean; legs?: readonly { status: number }[] }
    return e.name === 'ConfluenceSwap' && a.exactIn === exactIn && a.legs!.some((l) => l.status === 0)
  }) ?? fail(`no filled ${exactIn ? 'exact-in' : 'exact-out'} swap in the logs`)
  const { zeroForOne, amountSpecified, legs } = event.args as {
    zeroForOne: boolean; amountSpecified: bigint; legs: readonly { amountIn: bigint; amountOut: bigint; status: number }[]
  }
  const [receipt, transaction, block] = await Promise.all([
    receiptOf(event.tx),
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
  if ((exactIn ? -amountIn : amountOut) !== BigInt(amountSpecified)) fail(`${event.tx}: the transfers do not match the event`)
  const filled = legs.filter((l) => l.status === 0)
  const before = await readContract(client, {
    address: LENS, abi: lensAbi, functionName: 'quote', args: [POOL_KEY, zeroForOne, BigInt(amountSpecified)],
    blockNumber: BigInt(event.block - 1),
  })
  return {
    tx: event.tx, block: event.block, timestamp: Number(block.timestamp), zeroForOne,
    amountIn, amountOut,
    legIn: filled.reduce((sum, l) => sum + BigInt(l.amountIn), 0n),
    legOut: filled.reduce((sum, l) => sum + BigInt(l.amountOut), 0n),
    gasLimit: Number(transaction.gas), gasUsed: Number(receipt.gasUsed),
    before: {
      block: event.block - 1,
      totalIn: before.totalIn, totalOut: before.totalOut, poolOnlyIn: before.poolOnlyIn, poolOnlyOut: before.poolOnlyOut,
    },
  }
}

const history = json({
  schema: 'confluence-web-history/1',
  chainId: CHAIN_ID,
  hook: HOOK,
  readAt: { block: Number(head.number), timestamp: Number(head.timestamp) },
  events,
  makers,
  registry,
  times,
  opened,
  demo: full ? { exactIn: await demoSwap(true), exactOut: await demoSwap(false) } : old.demo,
})

// The books, for each maker registered now.
const record = readRecord(history as unknown as RecordFile)
for (const slot of record.registry) {
  const brought = record.makers[slot.strategyHash]
  if (!brought) fail(`${slot.strategyHash}: registered, and no MakerRegistered in the record`)
  const chain = await balancesAt(slot.maker, slot.strategyHash, head.number)
  const [a, b] = difference(books(brought.balances, slot.strategyHash, record.rows, head.number), chain)
  console.log(a === 0n && b === 0n
    ? `books of ${slot.maker}: they add up to the last digit`
    : `books of ${slot.maker}: it holds ${a} ${TOKENS[0].symbol} and ${b} ${TOKENS[1].symbol} units beyond what the swaps explain`)
}

writeFileSync(FILE, JSON.stringify(history, null, 1) + '\n')
console.log(`wrote src/data/history.json: ${events.length} events, ${record.rows.length} swaps, read at block ${head.number}`)
