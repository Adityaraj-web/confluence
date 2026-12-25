// The hook's first slot is its anchor of the latest swap (ConfluenceHook `_anchors`, AnchorLib.Anchor). The walk
// reads it at old blocks: it names the block of the swap before.
import { encodeAbiParameters, keccak256 } from 'viem'
import { POOL_ID } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'

export const ANCHOR_SLOT = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [POOL_ID, 0n]))

export interface Anchor { timestamp: number; block: bigint; snapTick: number; emaTickX: bigint }

/** bits 0-39 lastTimestamp | 40-103 lastBlock | 104-127 snapTick | 128-183 emaTickX */
export function decodeAnchor(word: Hex): Anchor {
  const v = BigInt(word)
  return {
    timestamp: Number(BigInt.asUintN(40, v)),
    block: BigInt.asUintN(64, v >> 40n),
    snapTick: Number(BigInt.asIntN(24, v >> 104n)),
    emaTickX: BigInt.asIntN(56, v >> 128n),
  }
}

export const sameAnchor = (a: Anchor, b: Anchor) =>
  a.block === b.block && a.snapTick === b.snapTick && a.emaTickX === b.emaTickX && a.timestamp === b.timestamp
