import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeFunctionData, type Hex } from 'viem'
import { aquaAbi } from '../src/abi/aqua.ts'
import { AQUA, MAKER, STRATEGY, TOKENS } from '../src/chain/constants.ts'
import { createMakerReader } from '../src/maker/makerReader.ts'
import { Node, URLS } from './fixtures/node.ts'

const PARAMS = { feeE9: 3_000_000, bandBps: 200, driftTicks: 300, exclusive: true, salt: 0n }
const node = () => {
  const made = new Node([{ block: 100 }], 200)
  made.registered = [{ maker: MAKER, strategyHash: STRATEGY, params: PARAMS }]
  return made
}
const reader = (n: Node) => createMakerReader({ urls: URLS, fetchFn: n.fetchFn })
const calls = (n: Node) => n.log.filter((r) => r.method === 'eth_call')

describe('test_P303_makerRead: one read, one block, one endpoint', () => {
  it('strategiesOf, makerLimits, the maker’s two Aqua balances and slot0, at the block named', async () => {
    const n = node()
    const read = await reader(n)(150n)
    assert.equal(read.block, 150n)
    assert.deepEqual(read.registry, [{ maker: MAKER, strategyHash: STRATEGY, params: PARAMS }])
    assert.deepEqual(read.limits, [{ strategyHash: STRATEGY, in: n.takes.in, status: [0, 0] }])
    assert.deepEqual(read.balances, { [STRATEGY.toLowerCase()]: n.balances })
    assert.equal(read.sqrtPriceX96, n.price)
    assert.equal(calls(n).length, 5)
    assert.deepEqual([...new Set(calls(n).map((r) => `${r.url} ${r.block}`))], [`${URLS[0]} 150`])
    const tokens = calls(n).map((r) => r.params![0] as { to: Hex; data: Hex }).filter((c) => c.to.toLowerCase() === AQUA.toLowerCase())
      .map((c) => decodeFunctionData({ abi: aquaAbi, data: c.data }).args[3].toLowerCase())
    assert.deepEqual(tokens, TOKENS.map((t) => t.address.toLowerCase()))
  })

  it('with no block named, at the endpoint’s head less two', async () => {
    const n = node()
    assert.equal((await reader(n)(null)).block, 198n)
  })

  it('an endpoint that does not answer: the next one reads it all', async () => {
    const n = node()
    n.down.add(URLS[0]!)
    const read = await reader(n)(150n)
    assert.deepEqual([read.block, [...new Set(calls(n).map((r) => r.url))]], [150n, [URLS[1]]])
  })

  it('none answers it: it throws', async () => {
    const n = node()
    n.makerFails = true
    await assert.rejects(reader(n)(150n))
  })
})
