// The log scan the record is written from, and that the walk is checked against (D-99). `history` uses it, and
// `watch`. Read-only.
import { decodeEventLog, type PublicClient } from 'viem'
import { getBlock, getLogs, getTransactionReceipt } from 'viem/actions'
import { hookEventsAbi } from '../src/abi/hook.ts'
import { HOOK } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { eventsOf, type RawLog, type RecordFile, type SwapRow } from '../src/log/row.ts'

export type Entry = RecordFile['events'][number] & { tx: Hex }
export type ScanClient = Pick<PublicClient, 'request'> & Parameters<typeof getBlock>[0]

/** The endpoint serves 1,000 blocks of logs a request and limits the rate: four ranges at a time with a pause. */
const SPAN = 1_000n

/** The block the scan reads to. */
export const scanHead = (client: ScanClient) => getBlock(client)

async function listed(client: ScanClient, from: bigint, to: bigint, pause: number) {
  const starts: bigint[] = []
  for (let at = from; at <= to; at += SPAN) starts.push(at)
  const all: { blockNumber: bigint; logIndex: number; transactionHash: Hex }[] = []
  for (let i = 0; i < starts.length; i += 4) {
    await new Promise((done) => setTimeout(done, pause))
    const pages = await Promise.all(starts.slice(i, i + 4).map((fromBlock) => {
      const last = fromBlock + SPAN - 1n
      return getLogs(client, { address: HOOK, fromBlock, toBlock: last < to ? last : to })
    }))
    all.push(...pages.flat())
  }
  return all.sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex)
}

/** The record's entries from block `from` to block `to`. Each log is checked against its transaction's receipt. */
export async function scan(client: ScanClient, from: bigint, to: bigint, pause = 400): Promise<Entry[]> {
  const receipts = new Map<Hex, Awaited<ReturnType<typeof getTransactionReceipt>>>()
  const found: Entry[] = []
  for (const entry of await listed(client, from, to, pause)) {
    const hash = entry.transactionHash
    const receipt = receipts.get(hash) ?? (await getTransactionReceipt(client, { hash }))
    receipts.set(hash, receipt)
    const log = receipt.logs.find((l) => l.logIndex === entry.logIndex)
    if (!log || log.address.toLowerCase() !== HOOK.toLowerCase() || receipt.blockNumber !== entry.blockNumber)
      throw new Error(`${hash} log ${entry.logIndex}: the receipt does not have the listed log`)
    const { eventName, args } = decodeEventLog({ abi: hookEventsAbi, data: log.data, topics: log.topics, strict: true })
    const event: Entry = { name: eventName, block: Number(entry.blockNumber), logIndex: entry.logIndex, tx: hash, args }
    if (eventName === 'ConfluenceSwap') {
      // The PoolManager's Swap for this pool that follows it in the same receipt.
      const after = eventsOf(receipt.logs as unknown as RawLog[]).find((e) => e.name === 'Swap' && e.logIndex > entry.logIndex)
      if (after?.name !== 'Swap') throw new Error(`${hash}: no Swap after the ConfluenceSwap`)
      const { amount0, amount1, sqrtPriceX96 } = after.args
      event.pool = { amount0: String(amount0), amount1: String(amount1), sqrtPriceX96: String(sqrtPriceX96) }
    }
    found.push(event)
  }
  return found
}

/** What the scan found and what the walk found, over the same blocks. Null: they agree. */
export function disagreement(entries: readonly Entry[], rows: readonly SwapRow[]): string | null {
  const blocksOf = (blocks: number[]) => [...new Set(blocks)].sort((a, b) => a - b).join(' ')
  const scanned = blocksOf(entries.filter((e) => e.name === 'ConfluenceSwap').map((e) => e.block))
  const walked = blocksOf(rows.map((r) => Number(r.block)))
  return scanned === walked ? null : `the walk and the scan disagree.\n scan: ${scanned}\n walk: ${walked}`
}
