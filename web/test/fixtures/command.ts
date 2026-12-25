// /docs' command read back from its own text, as a shell would hand it to cast.
import assert from 'node:assert/strict'
import type { Hex } from '../../src/chain/reader.ts'

export function readCommand(command: string) {
  // The shell joins a line that ends in a backslash to the next.
  const one = command.replace(/\\\n\s*/g, '')
  const m = /^cast call (0x[0-9a-fA-F]{40}) "([^"]+)" "([^"]+)" --rpc-url (\S+)$/.exec(one)
  assert.ok(m, `not the command: ${one}`)
  const [, to, signature, args, rpc] = m as unknown as [string, Hex, string, string, string]
  const a = /^\(\((0x[0-9a-fA-F]{40}),(0x[0-9a-fA-F]{40}),(\d+),(\d+),(0x[0-9a-fA-F]{40})\),(true|false),(\d+),(0x[0-9a-fA-F]*)\)$/.exec(args)
  assert.ok(a, `not the arguments: ${args}`)
  const [, currency0, currency1, fee, tickSpacing, hooks, zeroForOne, exactAmount, hookData] = a as unknown as string[]
  return {
    to, signature, rpc,
    params: {
      poolKey: { currency0: currency0 as Hex, currency1: currency1 as Hex, fee: Number(fee), tickSpacing: Number(tickSpacing), hooks: hooks as Hex },
      zeroForOne: zeroForOne === 'true', exactAmount: BigInt(exactAmount!), hookData: hookData as Hex,
    },
  }
}
