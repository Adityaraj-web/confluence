// Read-only, against Unichain (P3-05): the command /docs prints, its own text made with viem, gives what the Lens
// gives at the same block, to the wei. Skipped with no network. Nothing is signed or sent.
import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { decodeFunctionResult, encodeFunctionData } from 'viem'
import { call, readContract } from 'viem/actions'
import { lensAbi } from '../../src/abi/lens.ts'
import { quoterAbi } from '../../src/abi/quoter.ts'
import { atOneBlock } from '../../src/chain/client.ts'
import { LENS } from '../../src/chain/constants.ts'
import { COMMAND } from '../../src/docs/quote.ts'
import { readCommand } from '../fixtures/command.ts'

const { to, rpc, params } = readCommand(COMMAND)
const read = atOneBlock({ urls: [rpc] })
let offline = false
before(async () => {
  await read(async () => 0).catch((e: Error) => { offline = true; console.log(`no network: ${e.message.split('\n')[0]}`) })
})

describe('test_P305_quoteLive', () => {
  it('the command’s call equals the Lens’s totalOut at the same block', async (t) => {
    if (offline) return t.skip('no network')
    const data = encodeFunctionData({ abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [params] })
    const { value, block } = await read(async (client, at) => ({
      answer: await call(client, { to, data, blockNumber: at }),
      lens: await readContract(client, {
        address: LENS, abi: lensAbi, functionName: 'quote',
        args: [params.poolKey, params.zeroForOne, -params.exactAmount], blockNumber: at,
      }),
    }))
    const [amountOut] = decodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInputSingle', data: value.answer.data! })
    console.log(`  block ${block}: the command ${amountOut}, the Lens ${value.lens.totalOut}`)
    assert.equal(amountOut, value.lens.totalOut)
  })
})
