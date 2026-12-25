// Writes this folder's fixtures from the live chain. Read-only: eth_call, getStorageAt, receipts and drpc's replays;
// nothing is signed or sent. Run from web/: node --import tsx test/fixtures/p304/make.ts [receipts traces lens chain demo]
//   receipts.json  the recorded swaps' receipt logs, traders' addresses replaced
//   three.json, refused.json  debug_traceCall of two swaps that never happened: three makers, and a fill the guard
//                  refuses (only the splitter is replaced, by a stub that plans too much: D-146)
//   lens.json      60 lab states and the Lens's answers
//   chain.json     the live state, the words its storage slots held, and what `balanceOf` said
//   v1-demo.json   the reference model's integer solve of the v1 demo vectors (the committed ones are real numbers)
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { concatHex, decodeFunctionResult, encodeFunctionData, numberToHex } from 'viem'
import deployments from '../../../../deployments/unichain.json' with { type: 'json' }
import { aquaAbi } from '../../../src/abi/aqua.ts'
import { hookReadAbi } from '../../../src/abi/hook.ts'
import { lensAbi } from '../../../src/abi/lens.ts'
import {
  AQUA, ENDPOINTS, HOOK, LENS, MAKER, POOL_ID, POOL_KEY, POOL_MANAGER, POSITION, ROUTER, STRATEGY, TOKENS, TRACE_ENDPOINT,
} from '../../../src/chain/constants.ts'
import type { Hex } from '../../../src/chain/reader.ts'
import { decodeAnchor } from '../../../src/log/anchor.ts'
import { split, tickAt, type LabState } from '../../../src/lab/split.ts'
import { overrides, type Anchor } from '../../../src/lab/state.ts'
import { routerCall, VISITOR } from '../../../src/swap/calls.ts'
import { trim, type RawCall } from '../../../src/xray/trace.ts'
import { recordedSwaps, traced } from '../../../scripts/traces.ts'

const OPEN = 79228162514264337593543950336000000n
const parts = process.argv.slice(2)
const wanted = (part: string) => parts.length === 0 || parts.includes(part)
const save = (file: string, value: unknown) => {
  writeFileSync(new URL(file, import.meta.url), JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v), 1) + '\n')
  console.log(`wrote ${file}`)
}

async function ask(url: string, method: string, params: unknown[]) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000),
    })
    const answer = await response.json() as { result?: unknown; error?: { message: string } }
    if (answer.result !== undefined && answer.result !== null) return answer.result
    if (attempt === 4) throw new Error(`${new URL(url).host} ${method}: ${answer.error?.message ?? 'nothing'}`)
    await new Promise((done) => setTimeout(done, 1_000 * (attempt + 1)))
  }
}
const head = async () => numberToHex(BigInt(await ask(TRACE_ENDPOINT, 'eth_blockNumber', []) as Hex) - 2n)

if (wanted('receipts')) {
  const logs: Record<string, unknown> = {}
  for (const tx of recordedSwaps()) logs[tx] = (await traced(tx)).receipt
  save('receipts.json', logs)
}

const stock = (n: bigint) => ({ x: n * 10n ** 6n, y: n * 10n ** 18n })
const opening = (amount: bigint, makers: LabState['makers']): LabState =>
  ({ zeroForOne: true, amount, sqrtPriceX96: OPEN, liquidity: POSITION.liquidity, bandBps: 200, makers })

if (wanted('traces')) {
  const at = await head()
  const replayed = async (state: LabState, code?: { address: Hex; code: Hex }) => {
    const stateOverrides = overrides(state) as Record<string, object>
    if (code) stateOverrides[code.address] = { code: code.code }
    const raw = await ask(TRACE_ENDPOINT, 'debug_traceCall', [
      {
        from: VISITOR, gas: numberToHex(8_000_000),
        ...routerCall({ mode: 'in', zeroForOne: state.zeroForOne, amount: state.amount, bound: 0n, deadline: 4_000_000_000n }),
      },
      at, { tracer: 'callTracer', tracerConfig: { withLog: true }, stateOverrides },
    ]) as RawCall
    return trim(raw)
  }
  save('three.json', await replayed(opening(4_000_000_000n, [stock(100_000n), stock(100_000n), stock(100_000n)])))

  // A plan the guard must refuse: 2,400 mUSDC to a maker whose limit allows about 2,000.
  const amount = 2_500_000_000n
  const leg = 2_400_000_000n
  const net = (leg * 997n) / 1000n
  const one = stock(100_000n)
  const out = (net * one.y) / (one.x + net)
  const none = [0n, 0n, 0n, 0n, 0n]
  // Plan: poolIn, status[6], amountIn[6], amountOut[6], capMin[6], capIn[6], poolOut, poolOnlyOut, tail, walked, truncated.
  const plan = [amount - leg, 0n, ...none, leg, ...none, out, ...none, 1n, ...none, leg, ...none, 0n, 0n, 0n, amount, 1n << 8n]
  if (plan.length !== 36) throw new Error(`a plan of ${plan.length} words`)
  // Returns the 36 words that follow it: CODECOPY from byte 12, RETURN.
  const stub = concatHex(['0x610480600c5f396104805ff3', ...plan.map((w) => numberToHex(w, { size: 32 }))])
  save('refused.json', await replayed(opening(amount, [one]), { address: deployments.contracts.splitter.address as Hex, code: stub }))
}

if (wanted('lens')) {
  let seed = 11n
  const rnd = (n: number) => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n)
    return Number((seed >> 33n) % BigInt(n))
  }
  const candidate = () => {
    const zeroForOne = rnd(2) === 0
    const unit = 10n ** BigInt(TOKENS[zeroForOne ? 0 : 1].decimals)
    const kind = rnd(4)
    const depth = BigInt([200, 1000, 5000, 200 + rnd(4800)][rnd(4)]!)
    const state: LabState = {
      zeroForOne, amount: BigInt([1 + rnd(100), 50 + rnd(9950), 3000 + rnd(30000), 50 + rnd(1000)][rnd(4)]!) * unit,
      sqrtPriceX96: OPEN, liquidity: (POSITION.liquidity * depth) / 1000n, bandBps: 50 * (1 + rnd(10)),
      makers: Array.from({ length: rnd(7) }, () => {
        const s = BigInt([rnd(12) === 0 ? 0 : 1 + rnd(50), 500 + rnd(5000), 5000 + rnd(295000), 100000][rnd(4)]!)
        // Half are at the pool's price; the rest up to 6% away from it on one side.
        const skew = kind === 1 ? BigInt(940 + rnd(121)) : 1000n
        return { x: s * 10n ** 6n, y: (s * 10n ** 18n * skew) / 1000n }
      }),
    }
    const tick = tickAt(OPEN)
    const emaTickX = kind === 2 ? (BigInt(tick) << 16n) + BigInt(rnd(900) - 450) * 65536n : null
    return { state, emaTickX }
  }
  // Twin makers whose reserve divides by the fee's 997: their shares are whole numbers as real numbers, so these two
  // states alone show which way the solve rounds its sums (S2 up: each share one unit short, the pool takes the rest).
  const twins = (count: number, amount: bigint) => ({
    state: {
      ...opening(amount, Array.from({ length: count }, () => ({ x: 997n * 10n ** 8n, y: (997n * 10n ** 20n * 103n) / 100n }))),
      bandBps: 500,
    },
    emaTickX: null,
  })
  // Chosen so that every status the port can give is there, in both directions.
  const chosen: ReturnType<typeof candidate>[] = [twins(2, 2_000_000n), twins(3, 30_000_000n)]
  const seen = new Map<number, number>()
  for (let tried = 0; chosen.length < 60; tried++) {
    if (tried === 4_000) throw new Error(`after ${tried} states: ${[...seen].map(([s, n]) => `${s}: ${n}`).join(', ')}, ${chosen.length} chosen`)
    const c = candidate()
    const statuses = split(c.state, c.emaTickX ?? undefined).legs.map((l) => l.status)
    const rare = statuses.some((s) => (seen.get(s) ?? 0) < 6)
    if (!rare && chosen.length >= 40 && [0, 2, 3, 4, 5, 8].some((s) => (seen.get(s) ?? 0) < 6)) continue
    for (const s of new Set(statuses)) seen.set(s, (seen.get(s) ?? 0) + 1)
    chosen.push(c)
  }
  const at = await head()
  const now = Number((await ask(TRACE_ENDPOINT, 'eth_getBlockByNumber', [at, false]) as { timestamp: Hex }).timestamp)
  const answered: unknown[] = []
  for (let i = 0; i < chosen.length; i += 3) {
    answered.push(...await Promise.all(chosen.slice(i, i + 3).map(async ({ state, emaTickX }, j) => {
      // A drifted anchor must be this block's, or the hook moves it before the swap.
      const anchor: Anchor | undefined = emaTickX === null ? undefined
        : { block: BigInt(at), timestamp: now, snapTick: tickAt(state.sqrtPriceX96), emaTickX }
      const data = encodeFunctionData({ abi: lensAbi, functionName: 'quote', args: [POOL_KEY, state.zeroForOne, -state.amount] })
      const raw = await ask(ENDPOINTS[j]!, 'eth_call', [{ to: LENS, data }, at, overrides(state, { anchor })]) as Hex
      const lens = decodeFunctionResult({ abi: lensAbi, functionName: 'quote', data: raw })
      return {
        state, emaTickX,
        lens: {
          totalIn: lens.totalIn, totalOut: lens.totalOut, poolIn: lens.poolIn, poolOut: lens.poolOut, poolOnlyOut: lens.poolOnlyOut,
          legs: lens.legs.map(({ amountIn, amountOut, status }) => ({ amountIn: String(amountIn), amountOut: String(amountOut), status })),
        },
      }
    })))
  }
  console.log(`statuses, by states holding one: ${[...seen].sort().map(([s, n]) => `${s}: ${n}`).join(', ')}; block ${Number(at)}`)
  save('lens.json', answered)
}

if (wanted('chain')) {
  const at = await head()
  const read = async (address: Hex, slot: Hex) => await ask(ENDPOINTS[1]!, 'eth_getStorageAt', [address, slot, at]) as Hex
  const call = async (to: Hex, data: Hex) => await ask(ENDPOINTS[1]!, 'eth_call', [{ to, data }, at]) as Hex
  const slot0 = await call(POOL_MANAGER, concatHex(['0x1e2eaeaf', overridesSlot0()]))
  const readContract = async (block: Hex, to: Hex, abi: typeof aquaAbi, name: 'rawBalances', args: readonly [Hex, Hex, Hex, Hex]) =>
    decodeFunctionResult({ abi, functionName: name, data: await ask(ENDPOINTS[1]!, 'eth_call', [{ to, data: encodeFunctionData({ abi, functionName: name, args }) }, block]) as Hex })
  const registry = decodeFunctionResult({
    abi: hookReadAbi, functionName: 'strategiesOf',
    data: await call(HOOK, encodeFunctionData({ abi: hookReadAbi, functionName: 'strategiesOf', args: [POOL_ID] })),
  })
  if (registry.length !== 1 || registry[0]!.maker !== MAKER) throw new Error('the registry is not the one demo maker')
  // The maker's balances in its strategy (Aqua), which the lab's maker holds exactly; its wallet may hold more.
  const virtual = await Promise.all(TOKENS.map(async (t) => (await readContract(at, AQUA, aquaAbi, 'rawBalances',
    [MAKER, ROUTER, STRATEGY, t.address]) as [bigint, number])[0]))
  const balances = Object.fromEntries(await Promise.all(TOKENS.map(async (t) =>
    [t.address, BigInt(await call(t.address, concatHex(['0x70a08231', numberToHex(BigInt(MAKER), { size: 32 })])))] as const)))
  const state: LabState = {
    zeroForOne: true, amount: 1n, sqrtPriceX96: BigInt(slot0) & ((1n << 160n) - 1n), liquidity: POSITION.liquidity,
    bandBps: registry[0]!.params.bandBps, makers: [{ x: virtual[0]!, y: virtual[1]! }],
  }
  // The anchor's word, at ConfluenceHook's slot 0 for this pool.
  const set = overrides(state, { makers: [MAKER] })
  const slotsOf = (address: Hex) => Object.keys((set[address]!.state ?? set[address]!.stateDiff)!) as Hex[]
  const anchorSlot = slotsOf(HOOK)[0]!
  const anchor = decodeAnchor(await read(HOOK, anchorSlot))
  // Only what is the live pool's and the live maker's: not the PoolManager's balances or the visitor's, which the lab
  // makes up.
  const own = new Map<Hex, Hex[]>([[POOL_MANAGER, slotsOf(POOL_MANAGER)], [HOOK, slotsOf(HOOK)], [AQUA, slotsOf(AQUA)],
    ...TOKENS.map((t) => [t.address, slotsOf(t.address).slice(0, 2)] as [Hex, Hex[]])])
  const words: Record<string, Record<string, Hex>> = {}
  for (const [address, slots] of own) words[address] = Object.fromEntries(await Promise.all(slots.map(async (s) => [s, await read(address, s)])))
  console.log(`live state at block ${Number(at)}: ${STRATEGY === registry[0]!.strategyHash ? 'the recorded strategy' : 'ANOTHER strategy'}`)
  save('chain.json', { block: Number(at), state, anchor, words, balances })
}

function overridesSlot0(): Hex {
  const set = overrides({ zeroForOne: true, amount: 1n, sqrtPriceX96: OPEN, liquidity: 1n, bandBps: 200, makers: [] })
  return Object.keys(set[POOL_MANAGER]!.state!)[0] as Hex
}

if (wanted('demo')) {
  const root = fileURLToPath(new URL('../../../../reference', import.meta.url))
  const code = `
import json, waterfill as wf
from waterfill import Venue
out = []
for c in json.load(open('../contracts/test/vectors/v1_demo.json'))['cases']:
    p, q = c['poolVenue'], c['priya']
    venues = [Venue(int(p['x']), int(p['y']), p['feeE9'], int(p['capIn'])), Venue(int(q['x']), int(q['y']), q['feeE9'], None)]
    out.append({'name': c['name'], 'alloc': [str(a) for a in wf.solve_exact_in_int(venues, int(c['amount']))]})
print(json.dumps(out))
`
  const out = execFileSync('python3', ['-c', code], { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
  save('v1-demo.json', JSON.parse(String(out)))
}
