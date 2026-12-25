// The log scan the record is written from, and that the walk is checked against (D-99). `history` uses it, and
// `watch`. Read-only.
import { createClient, http, numberToHex, type PublicClient } from 'viem'
import { getBlock, getBlockNumber, getTransactionReceipt } from 'viem/actions'
import { unichain } from 'viem/chains'
import type { Options } from '../src/chain/client.ts'
import { HEAD_LAG, HOOK, POOL_ID, POOL_MANAGER } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { ANCHOR_SLOT, decodeAnchor } from '../src/log/anchor.ts'
import { eventsOf, type RawLog, type RecordFile, type SwapRow } from '../src/log/row.ts'
import { walk } from '../src/log/walk.ts'

export type Entry = RecordFile['events'][number] & { tx: Hex }
export type ScanClient = Pick<PublicClient, 'request'> & Parameters<typeof getBlock>[0]

/** UNICHAIN_RPC_URL from the shell if set; it must serve old blocks and 1,000 of logs. */
export const scanClient = () => createClient({
  chain: unichain,
  transport: http(process.env.UNICHAIN_RPC_URL || 'https://mainnet.unichain.org', { retryCount: 7, retryDelay: 500, timeout: 20_000 }),
})

/** The pages' walk, from what the hook's slot held at block `head` down to block `from`. */
export async function walked(client: ScanClient, from: bigint, head: bigint, options?: Options): Promise<SwapRow[]> {
  const rows: SwapRow[] = []
  let next = decodeAnchor((await client.request({
    method: 'eth_getStorageAt', params: [HOOK, ANCHOR_SLOT, numberToHex(head)],
  }))!)
  for (;;) {
    const result = await walk({
      ...options,
      from: next,
      known: (anchor) => (anchor.block < from ? 'met' : null),
      onBlock: (step) => void rows.push(...step.rows),
    })
    if (result.end === 'met' || result.end === 'start') return rows
    if (result.end !== 'limit') throw new Error(`the walk stopped at block ${result.rest?.block}: no endpoint answered it`)
    next = result.rest!
  }
}

/** The endpoint serves 1,000 blocks of logs a request and limits the rate: four ranges at a time with a pause. */
const SPAN = 1_000n

/** The block the scan reads to: two behind the endpoint's head, as every read is (D-64). */
export const scanHead = async (client: ScanClient) =>
  getBlock(client, { blockNumber: (await getBlockNumber(client, { cacheTime: 0 })) - HEAD_LAG })

/** Every log the hook and the PoolManager hold for this pool: the other pools on the hook are not asked for. */
async function listed(client: ScanClient, from: bigint, to: bigint, pause: number) {
  const starts: bigint[] = []
  for (let at = from; at <= to; at += SPAN) starts.push(at)
  const all: RawLog[] = []
  for (let i = 0; i < starts.length; i += 4) {
    await new Promise((done) => setTimeout(done, pause))
    const pages = await Promise.all(starts.slice(i, i + 4).map((fromBlock) => {
      const last = fromBlock + SPAN - 1n
      return client.request({
        method: 'eth_getLogs',
        params: [{
          address: [HOOK, POOL_MANAGER], topics: [null, [POOL_ID]],
          fromBlock: numberToHex(fromBlock), toBlock: numberToHex(last < to ? last : to),
        }],
      })
    }))
    all.push(...(pages.flat() as RawLog[]))
  }
  return all
}

/** The record's entries from block `from` to block `to`. Each log is checked against its transaction's receipt. */
export async function scan(client: ScanClient, from: bigint, to: bigint, pause = 400): Promise<Entry[]> {
  const logs = await listed(client, from, to, pause)
  const at = (block: bigint, logIndex: number) => `${block} ${logIndex}`
  const listedAt = new Map(logs.map((l) => [at(BigInt(l.blockNumber), Number(l.logIndex)), l]))
  const receipts = new Map<Hex, Awaited<ReturnType<typeof getTransactionReceipt>>>()
  const found: Entry[] = []
  /** The ConfluenceSwap that waits for the PoolManager's Swap. */
  let open: Entry | null = null
  // The hook's events and the PoolManager's Swap, this pool's only, in log order.
  for (const event of eventsOf(logs)) {
    const hash = event.tx
    const receipt = receipts.get(hash) ?? (await getTransactionReceipt(client, { hash }))
    receipts.set(hash, receipt)
    const listedLog = listedAt.get(at(event.block, event.logIndex))!
    const log = receipt.logs.find((l) => l.logIndex === event.logIndex)
    if (!log || log.address.toLowerCase() !== listedLog.address.toLowerCase() || log.data !== listedLog.data ||
      log.topics.join() !== listedLog.topics.join() || receipt.blockNumber !== event.block)
      throw new Error(`${hash} log ${event.logIndex}: the receipt does not have the listed log`)
    if (event.name === 'Swap') {
      const { amount0, amount1, sqrtPriceX96 } = event.args
      const pool = { amount0: String(amount0), amount1: String(amount1), sqrtPriceX96: String(sqrtPriceX96) }
      if (open) {
        if (open.tx !== hash) throw new Error(`${open.tx}: no Swap after the ConfluenceSwap`)
        open.pool = pool
        open = null
      } else {
        // A swap the hook did not report (an amount past int128): an entry of its own.
        found.push({ name: 'Swap', block: Number(event.block), logIndex: event.logIndex, tx: hash, args: { poolId: POOL_ID, ...pool } })
      }
      continue
    }
    if (event.name === 'ConfluenceSwap' && open) throw new Error(`${open.tx}: no Swap after the ConfluenceSwap`)
    const entry: Entry = {
      name: event.name, block: Number(event.block), logIndex: event.logIndex, tx: hash, args: event.args,
    }
    if (event.name === 'ConfluenceSwap') open = entry
    found.push(entry)
  }
  if (open) throw new Error(`${open.tx}: no Swap after the ConfluenceSwap`)
  return found
}

/** What the scan found and what the walk found, over the same blocks. Null: they agree. */
export function disagreement(entries: readonly Entry[], rows: readonly SwapRow[]): string | null {
  // Swap by swap: a block can hold several.
  const name = (block: number, logIndex: number, tx: string) => `block ${block} log ${logIndex} of ${tx}`
  const scanned = entries.filter((e) => e.name === 'ConfluenceSwap' || e.name === 'Swap').map((e) => name(e.block, e.logIndex, e.tx))
  const walked = rows.map((r) => name(Number(r.block), r.logIndex, r.tx))
  const only = (mine: string[], theirs: string[]) => mine.filter((swap) => !new Set(theirs).has(swap))
  const [scanOnly, walkOnly] = [only(scanned, walked), only(walked, scanned)]
  if (!scanOnly.length && !walkOnly.length) return null
  return ['the walk and the scan disagree.', ...scanOnly.map((s) => ` only the scan: ${s}`), ...walkOnly.map((s) => ` only the walk: ${s}`)].join('\n')
}
