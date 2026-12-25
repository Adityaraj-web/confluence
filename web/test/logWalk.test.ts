import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeAnchor, type Anchor } from '../src/log/anchor.ts'
import { walk, type Known, type Step, type WalkOptions } from '../src/log/walk.ts'
import { Node, URLS, wordOf, type Block } from './fixtures/node.ts'
import { patientWalk, RESUMES, slowness, watched } from './fixtures/resume.ts'

/** The record holds these blocks: the walk meets them by block, tick, EMA and time. */
const recordOf = (blocks: Block[]): Known => (next) =>
  blocks.some((b) => { const a = decodeAnchor(wordOf(b)); return a.block === next.block && a.snapTick === next.snapTick && a.emaTickX === next.emaTickX && a.timestamp === next.timestamp })
    ? 'met' : null

async function run(node: Node, options: Partial<WalkOptions> = {}) {
  const steps: Step[] = []
  const result = await walk({ urls: URLS, fetchFn: node.fetchFn, known: () => null, onBlock: (s) => steps.push(s), ...options })
  return { ...result, steps, blocks: steps.map((s) => Number(s.anchor.block)) }
}

const chain: Block[] = [{ block: 100 }, { block: 120 }, { block: 135 }]

describe('test_P303_walk', () => {
  it('walks back to the record and stops there', async () => {
    const node = new Node([...chain, { block: 150 }, { block: 170 }])
    const got = await run(node, { known: recordOf(chain) })
    assert.deepEqual(got.blocks, [170, 150])
    assert.equal(got.end, 'met')
    assert.equal(got.rest, null)
    assert.equal(got.at, BigInt(node.head - 2))
  })

  it('nothing new costs two requests: the head, and one slot', async () => {
    const node = new Node(chain)
    const got = await run(node, { known: recordOf(chain) })
    assert.equal(got.end, 'met')
    assert.deepEqual(node.log.map((r) => r.method), ['eth_blockNumber', 'eth_getStorageAt'])
  })

  it('with nothing known it reaches the pool’s start', async () => {
    const got = await run(new Node(chain))
    assert.deepEqual(got.blocks, [135, 120, 100])
    assert.equal(got.end, 'start')
  })

  it('a block whose log is missing moves to the next endpoint, which goes on from there', async () => {
    const node = new Node(chain)
    node.missing.set(URLS[0]!, new Set([120]))
    const got = await run(node)
    assert.deepEqual(got.blocks, [135, 120, 100])
    assert.ok(node.log.some((r) => r.url === URLS[1] && r.method === 'eth_getLogs' && r.block === 120))
    assert.equal(node.log.some((r) => r.url === URLS[1] && r.method === 'eth_getLogs' && r.block === 135), false)
  })

  it('missing everywhere: it stops, and says where to go on', async () => {
    const node = new Node(chain)
    for (const url of URLS) node.missing.set(url, new Set([120]))
    const got = await run(node)
    assert.deepEqual(got.blocks, [135])
    assert.equal(got.end, 'failed')
    assert.equal(got.rest!.block, 120n)
    node.missing.clear()
    const rest = await run(node, { from: got.rest! })
    assert.deepEqual(rest.blocks, [120, 100])
  })

  it('no endpoint answering', async () => {
    const node = new Node(chain)
    for (const url of URLS) node.down.add(url)
    const got = await run(node)
    assert.deepEqual([got.end, got.at, got.rest, got.blocks], ['failed', null, null, []])
  })

  it('two swaps in one block are two rows, in log order', async () => {
    const got = await run(new Node([{ block: 100, swaps: 2 }]))
    const [step] = got.steps
    assert.equal(step!.rows.length, 2)
    assert.ok(step!.rows[0]!.logIndex < step!.rows[1]!.logIndex)
  })

  it('a known block whose anchor differs was reorganised: it is read again', async () => {
    const node = new Node([{ block: 100 }, { block: 120, snapTick: 276_300 }])
    const got = await run(node, { known: recordOf([{ block: 100 }, { block: 120, snapTick: 276_000 }]) })
    assert.deepEqual(got.blocks, [120])
    assert.equal(got.end, 'met')
  })

  it('a jump over blocks already read costs no requests', async () => {
    const node = new Node([...chain, { block: 150 }])
    const at = (b: Block): Anchor => decodeAnchor(wordOf(b))
    // 135 is read already, and the block before it is 120.
    const got = await run(node, { known: (next) => (next.block === 135n ? at(chain[1]!) : next.block === 100n ? 'met' : null) })
    assert.deepEqual(got.blocks, [150, 120])
    assert.equal(got.end, 'met')
  })

  it('“stop” is a stop: the gap stays', async () => {
    const got = await run(new Node(chain), { known: (next) => (next.block === 120n ? 'stop' : null) })
    assert.deepEqual([got.blocks, got.end, got.rest!.block], [[135], 'stopped', 120n])
  })

  it('stops after 100 steps, and goes on from there when asked', async () => {
    const many = Array.from({ length: 130 }, (_, i) => ({ block: 100 + i * 3 }))
    const node = new Node(many)
    const got = await run(node)
    assert.equal(got.steps.length, 100)
    assert.equal(got.end, 'limit')
    const rest = await run(node, { from: got.rest! })
    assert.equal(rest.steps.length, 30)
    assert.equal(rest.end, 'start')
  })

  it('a read is at most 25 steps: 30 swaps take two heads', async () => {
    const node = new Node(Array.from({ length: 30 }, (_, i) => ({ block: 100 + i * 3 })))
    await run(node)
    assert.equal(node.count('eth_blockNumber'), 2)
  })

  it('a node that repeats a block does not loop', async () => {
    const node = new Node(chain)
    for (const url of URLS) node.stuck.set(url, wordOf(chain[2]!))
    const got = await run(node)
    assert.equal(got.end, 'failed')
    assert.ok(node.count('eth_getStorageAt') < 10)
  })

  it('an endpoint behind the record meets it at once', async () => {
    const node = new Node([...chain, { block: 150 }])
    node.behind.set(URLS[0]!, node.head - 140)
    const got = await run(node, { known: recordOf([...chain, { block: 150 }]) })
    assert.deepEqual([got.end, got.blocks], ['met', []])
  })

  it('a leg filled: the two bitmap words are read at the block before and at the block, two calls', async () => {
    const node = new Node([{ block: 100 }])
    const got = await run(node)
    assert.equal(got.steps[0]!.rows[0]!.clean, true)
    assert.deepEqual(node.log.filter((r) => r.method === 'eth_call').map((r) => r.block).sort(), [100, 99])
  })

  it('a foreign tick inside the range: not clean', async () => {
    const node = new Node([{ block: 100 }])
    node.ticks = [node.ticks[0] | (1n << BigInt(4600 - 17 * 256)), node.ticks[1]]
    assert.equal((await run(node)).steps[0]!.rows[0]!.clean, false)
  })

  it('a tick read that fails leaves the row without a verdict, and the walk goes on', async () => {
    const node = new Node(chain)
    node.ticksFail = true
    const got = await run(node)
    assert.deepEqual(got.blocks, [135, 120, 100])
    assert.equal(got.steps[0]!.rows[0]!.clean, null)
    assert.equal(got.end, 'start')
  })

  it('no leg filled: no tick is read', async () => {
    const node = new Node([{ block: 100, leg: false }])
    await run(node)
    assert.equal(node.count('eth_call'), 0)
  })
})

describe('test_P303_walk: the live test’s resume (D-122)', () => {
  const patient = async (node: Node, budget = { left: RESUMES }) => {
    const notes: string[] = []
    const blocks: number[] = []
    const result = await patientWalk({
      urls: [URLS[0]!], fetchFn: node.fetchFn, timeout: 50, known: () => null,
      onBlock: (s) => blocks.push(Number(s.anchor.block)),
    }, budget, (line) => notes.push(line))
    return { end: result.end, error: result.error, blocks, notes, left: budget.left }
  }
  const logsAsked = (node: Node, block: number) => node.log.filter((r) => r.method === 'eth_getLogs' && r.block === block).length

  for (const [name, fault] of [['slow', 'slow'], ['a dropped connection', 'drop'], ['429', 429], ['a 429 with an error body', 'limited'], ['503', 503]] as const) {
    it(`${name}: resumes from the last block that checked out, and gives the full list`, async () => {
      const node = new Node(chain)
      node.faults.push({ method: 'eth_getLogs', block: 120, fault })
      const got = await patient(node)
      assert.deepEqual([got.end, got.blocks, got.left], ['start', [135, 120, 100], 2])
      assert.equal(logsAsked(node, 135), 1)
      assert.equal(logsAsked(node, 120), 2)
      assert.equal(got.notes.length, 1)
      assert.match(got.notes[0]!, /a\.test from block 120 /)
    })
  }

  it('slow before the head is read: resumes from the head', async () => {
    const node = new Node(chain)
    node.faults.push({ method: 'eth_blockNumber', fault: 'slow' })
    const got = await patient(node)
    assert.deepEqual([got.end, got.blocks], ['start', [135, 120, 100]])
    assert.match(got.notes[0]!, /from the head /)
  })

  it('three resumes and no more, whatever walks they are spent on', async () => {
    const node = new Node(chain)
    const budget = { left: RESUMES }
    for (let i = 0; i < 3; i++) node.faults.push({ method: 'eth_getLogs', block: 120, fault: 503 })
    assert.equal((await patient(node, budget)).end, 'start')
    node.faults.push({ method: 'eth_getLogs', block: 120, fault: 503 })
    const got = await patient(node, budget)
    assert.deepEqual([got.end, got.blocks, got.notes, got.left], ['failed', [135], [], 0])
  })

  const wrong: [string, Node['faults'][number]][] = [
    ['a mismatched anchor', { method: 'eth_getLogs', block: 120, fault: 'wrongLogs' }],
    ['a 403', { method: 'eth_getLogs', block: 120, fault: 403 }],
    ['a broken body', { method: 'eth_getLogs', block: 120, fault: 'garbled' }],
    ['an error answered by the node', { method: 'eth_getLogs', block: 120, fault: 'rpcError' }],
  ]
  for (const [name, fault] of wrong) {
    it(`${name} is never retried`, async () => {
      const node = new Node(chain)
      node.faults.push(fault)
      const got = await patient(node)
      assert.deepEqual([got.end, got.blocks, got.notes, got.left], ['failed', [135], [], 3])
      assert.equal(logsAsked(node, 120), 1)
      assert.equal(slowness(got.error), null)
    })
  }

  // eth_blockNumber has no params, and the printed line must cope.
  for (const [name, method] of [['a request with params', 'eth_getLogs'], ['one with none', 'eth_blockNumber']] as const) {
    for (const [kind, fault] of [['a 429', 429], ['a dropped connection', 'drop'], ['a slow answer', 'slow']] as const) {
      it(`the live test’s printing leaves the error as it was: ${kind} on ${name}`, async () => {
        const node = new Node(chain)
        node.faults.push({ method, fault })
        const lines: string[] = []
        const result = await patientWalk({
          urls: [URLS[0]!], fetchFn: watched(URLS[0]!, () => {}, (line) => lines.push(line), node.fetchFn), timeout: 50,
          known: () => null, onBlock: () => {},
        }, { left: RESUMES }, () => {})
        assert.equal(result.end, 'start')
        assert.equal(lines.filter((l) => l.startsWith(`fault: a.test ${method} `)).length, 1)
      })
    }
  }

  it('a missing log is never retried', async () => {
    const node = new Node(chain)
    node.missing.set(URLS[0]!, new Set([120]))
    const got = await patient(node)
    assert.deepEqual([got.end, got.blocks, got.notes, got.left], ['failed', [135], [], 3])
    assert.equal(logsAsked(node, 120), 1)
  })
})
