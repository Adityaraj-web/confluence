// The walk: from the head back through the blocks that hold a swap. The hook's slot names the latest one, and the
// same slot read just before that block names the one before. A block's logs are believed only if they agree with
// the slot; when an endpoint fails, the next one goes on from the last block that checked out (P3-03).
import { keccak256, encodeAbiParameters, numberToHex } from 'viem'
import { readContract } from 'viem/actions'
import { extsloadManyAbi } from '../abi/poolLog.ts'
import { atOneBlock, type Client, type Options } from '../chain/client.ts'
import { HOOK, POOL_ID, POOL_MANAGER, WALK_ENDPOINTS } from '../chain/constants.ts'
import { onlyEnds, TICK_WORDS } from './alone.ts'
import { ANCHOR_SLOT, decodeAnchor, type Anchor } from './anchor.ts'
import { eventsOf, filledLegs, swapRows, type Ev, type RawLog, type SwapRow } from './row.ts'

/** One read, at one endpoint and its head, is at most this many steps; the whole walk this many. */
export const READ_STEPS = 25
export const WALK_STEPS = 100

/** v4-core StateLibrary: a pool's state is at keccak256(poolId, 6), its tick bitmap the mapping five slots on. */
const POOL_SLOT = BigInt(keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [POOL_ID, 6n])))
/** The pool's slot0, for a read with the same array `extsload` as the bitmap's. */
export const SLOT0 = numberToHex(POOL_SLOT, { size: 32 })
export const BITMAP_SLOTS = TICK_WORDS.map((word) =>
  keccak256(encodeAbiParameters([{ type: 'int16' }, { type: 'uint256' }], [word, POOL_SLOT + 5n])))

export interface Step {
  anchor: Anchor
  /** The anchor of the swap block before this one. */
  prev: Anchor
  events: Ev[]
  rows: SwapRow[]
}

/** What the caller already has of the block an anchor names. 'met': this and everything before. 'stop': leave the
 *  rest. An anchor: this block is read, go on at that one. Null: read it. */
export type Known = (next: Anchor) => 'met' | 'stop' | Anchor | null

export interface WalkOptions extends Options {
  known: Known
  /** `head` is the block the walk named, null for one that goes on `from` an anchor. */
  onBlock(step: Step, head: bigint | null): void
  /** Go on from here instead of from the head. */
  from?: Anchor
  /** The caller holds swaps: no walk reaches an empty slot without meeting them, so whoever answers one is wrong. */
  mustMeet?: boolean
}

export type End = 'met' | 'start' | 'stopped' | 'limit' | 'failed'

export interface WalkResult {
  end: End
  /** The block the head was read at; null when no head was read. */
  at: bigint | null
  /** What the hook's slot held there. */
  head: Anchor | null
  /** Where to go on: the first block not read. */
  rest: Anchor | null
  client: Client | null
  /** What stopped a walk that failed. */
  error?: unknown
}

const word = async (client: Client, block: bigint) =>
  decodeAnchor((await client.request({ method: 'eth_getStorageAt', params: [HOOK, ANCHOR_SLOT, numberToHex(block)] }))!)

/** An empty slot says there was no swap yet. */
function held(anchor: Anchor, block: bigint, mustMeet: boolean) {
  if (mustMeet && anchor.block === 0n) throw new Error(`block ${block}: the hook's slot is empty`)
  return anchor
}

/** Whether the position's range held no other tick just before the block and just after it. */
async function ticksAt(client: Client, block: bigint): Promise<boolean> {
  const words = await Promise.all([block - 1n, block].map((blockNumber) => readContract(client, {
    address: POOL_MANAGER, abi: extsloadManyAbi, functionName: 'extsload', args: [BITMAP_SLOTS], blockNumber,
  })))
  return words.every((answer) => onlyEnds(answer.map(BigInt)))
}

/** A filled leg and no verdict on the ticks: its figure, and so the totals, are not known yet. */
export const ticksUnread = (row: SwapRow) => row.clean === null && filledLegs(row.legs).length > 0

/** The ticks of a block again, after a read that failed: each endpoint in turn. Null: none answered. */
export async function rereadTicks(block: bigint, { urls = WALK_ENDPOINTS, fetchFn, timeout }: Options = {}) {
  try {
    return (await atOneBlock({ urls, fetchFn, timeout })((client) => ticksAt(client, block))).value
  } catch {
    return null
  }
}

async function readBlock(client: Client, anchor: Anchor, mustMeet: boolean): Promise<Step> {
  const hex = numberToHex(anchor.block)
  const [logs, prev] = await Promise.all([
    client.request({
      method: 'eth_getLogs',
      params: [{ address: [HOOK, POOL_MANAGER], topics: [null, [POOL_ID]], fromBlock: hex, toBlock: hex }],
    }),
    word(client, anchor.block - 1n),
  ])
  const events = eventsOf(logs as RawLog[])
  const updated = events.find((e) => e.name === 'AnchorUpdated')
  if (!updated || updated.block !== anchor.block || updated.args.snapTick !== anchor.snapTick ||
    updated.args.emaTickX !== anchor.emaTickX || updated.args.timestamp !== anchor.timestamp)
    throw new Error(`block ${anchor.block}: the logs do not match the hook's slot`)
  const rows = swapRows(events)
  if (rows.length === 0) throw new Error(`block ${anchor.block}: the slot names it, and its logs hold no swap`)
  held(prev, anchor.block - 1n, mustMeet)
  if (prev.block >= anchor.block) throw new Error(`block ${anchor.block}: the block before it is not lower`)
  if (rows.some((r) => filledLegs(r.legs).length > 0)) {
    // A failed read does not stop the walk: the row has no figure until the read is asked again.
    const clean = await ticksAt(client, anchor.block).catch(() => null)
    for (const r of rows) r.clean = clean
  }
  return { anchor, prev, events, rows }
}

export async function walk({
  urls = WALK_ENDPOINTS, fetchFn, timeout, known, onBlock, from, mustMeet = false,
}: WalkOptions): Promise<WalkResult> {
  const read = atOneBlock({ urls, fetchFn, timeout })
  const got: Omit<WalkResult, 'end' | 'rest'> = { at: null, head: null, client: null }
  let next: Anchor | null = from ?? null
  let end: End | null = null
  let steps = 0
  while (end === null) {
    try {
      await read(async (client, head) => {
        if (!next) {
          next = held(await word(client, head), head, mustMeet)
          got.at = head
          got.head = next
          got.client = client
        }
        for (let i = 0; i < READ_STEPS; i++) {
          for (;;) {
            if (next.block === 0n) return void (end = 'start')
            const have: ReturnType<Known> = known(next)
            if (have === 'met') return void (end = 'met')
            if (have === 'stop') return void (end = 'stopped')
            if (!have) break
            if (have.block >= next.block) throw new Error(`block ${next.block}: the block before it is not lower`)
            next = have
          }
          if (steps === WALK_STEPS) return void (end = 'limit')
          const step: Step = await readBlock(client, next, mustMeet)
          steps++
          got.client = client
          onBlock(step, got.at)
          next = step.prev
        }
      })
    } catch (error) {
      end = 'failed'
      got.error = error
    }
  }
  // The assignments are inside the read's closure, which the compiler does not follow.
  const how = end as End
  return { ...got, end: how, rest: how === 'met' || how === 'start' ? null : next }
}
