// Writes this folder's fixtures from the live chain. Read-only: eth_call, getStorageAt, receipts and drpc's replays;
// nothing is signed or sent. Run from web/: node --import tsx test/fixtures/p304/make.ts [receipts traces out last lens chain demo]
//   receipts.json  the recorded swaps' receipt logs, traders' addresses replaced
//   three.json, refused.json  debug_traceCall of two swaps that never happened: three makers, and a fill the guard
//                  refuses (only the splitter is replaced, by a stub that plans too much: D-146)
//   refused-out.json  the same for exact output (part `out`)
//   last-refused.json  three makers, of which only the last is refused (part `last`)
//   lens.json      60 lab states and the Lens's answers
//   chain.json     the live state, the words its storage slots held, and what `balanceOf` said
//   v1-demo.json   the reference model's integer solve of the v1 demo vectors (the committed ones are real numbers)
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { concatHex, decodeFunctionResult, encodeFunctionData, numberToHex } from 'viem'
import deployments from '../../../../deployments/unichain.json' with { type: 'json' }
import { lensAbi } from '../../../src/abi/lens.ts'
import {
  ENDPOINTS, LENS, POOL_KEY, POSITION, TOKENS, TRACE_ENDPOINT,
} from '../../../src/chain/constants.ts'
import type { Hex } from '../../../src/chain/reader.ts'
import { split, tickAt, type LabState } from '../../../src/lab/split.ts'
import { overrides, type Anchor } from '../../../src/lab/state.ts'
import { routerCall, VISITOR } from '../../../src/swap/calls.ts'
import { trim, type RawCall } from '../../../src/xray/trace.ts'
import { recordedSwaps, traced } from '../../../scripts/traces.ts'
import { liveState } from './live.ts'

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

/** drpc's replay of the router's swap on a lab state; `code` replaces one contract. Exact input takes the state's
 *  amount; exact output asks for `out` with no more than `bound` in. */
async function replayed(state: LabState, code?: { address: Hex; code: Hex }, out?: { amount: bigint; bound: bigint }) {
  const stateOverrides = overrides(state) as Record<string, object>
  if (code) stateOverrides[code.address] = { code: code.code }
  const call = out ? { mode: 'out' as const, ...out } : { mode: 'in' as const, amount: state.amount, bound: 0n }
  const raw = await ask(TRACE_ENDPOINT, 'debug_traceCall', [
    { from: VISITOR, gas: numberToHex(8_000_000), ...routerCall({ ...call, zeroForOne: state.zeroForOne, deadline: 4_000_000_000n }) },
    await head(), { tracer: 'callTracer', tracerConfig: { withLog: true }, stateOverrides },
  ]) as RawCall
  return trim(raw)
}

/** A splitter that answers with these legs, whatever it is asked (D-146): `specified` is the maker's part of the
 *  swap's own amount, `other` the other side of it. The hook's checks on a plan pass; the router and the guard are the
 *  real ones. */
function planning(exactIn: boolean, amount: bigint, legs: { specified: bigint; other: bigint }[]) {
  const six = (f: (leg: { specified: bigint; other: bigint }) => bigint) => Array.from({ length: 6 }, (_, i) => (legs[i] ? f(legs[i]!) : 0n))
  const sum = (f: (leg: { specified: bigint; other: bigint }) => bigint) => legs.reduce((total, leg) => total + f(leg), 0n)
  const poolIn = amount - sum((l) => l.specified)
  // Plan: poolIn, status[6], amountIn[6], amountOut[6], capMin[6], capIn[6], poolOut, poolOnlyOut, tail, walked, truncated.
  const words = [poolIn, ...six(() => 0n), ...six((l) => (exactIn ? l.specified : l.other)), ...six((l) => (exactIn ? l.other : l.specified)),
    ...six(() => 1n), ...six((l) => l.specified), 0n, exactIn ? 0n : sum((l) => l.other), 0n, amount, 1n << 8n]
  if (words.length !== 36) throw new Error(`a plan of ${words.length} words`)
  const { splitter, splitterOut } = deployments.contracts
  // Returns the 36 words that follow it: CODECOPY from byte 12, RETURN.
  return {
    address: (exactIn ? splitter : splitterOut).address as Hex,
    code: concatHex(['0x610480600c5f396104805ff3', ...words.map((w) => numberToHex(w, { size: 32 }))]),
  }
}

/** What a maker with `holding` gives for `amount` mUSDC, the fee taken off first. */
const given = (holding: { x: bigint; y: bigint }, amount: bigint) => {
  const net = (amount * 997n) / 1000n
  return (net * holding.y) / (holding.x + net)
}

if (wanted('traces')) {
  save('three.json', await replayed(opening(4_000_000_000n, [stock(100_000n), stock(100_000n), stock(100_000n)])))
  // A plan the guard must refuse: 2,400 mUSDC to a maker whose limit allows about 2,000.
  const [amount, leg, one] = [2_500_000_000n, 2_400_000_000n, stock(100_000n)]
  save('refused.json', await replayed(opening(amount, [one]), planning(true, amount, [{ specified: leg, other: given(one, leg) }])))
}

if (wanted('out')) {
  // Exact output: 1,300 mMUMB asked, 1,200 of it from a maker whose limit allows about 1,000.
  const [asked, leg, one] = [1_300n * 10n ** 18n, 1_200n * 10n ** 18n, stock(50_000n)]
  const net = (one.x * leg) / (one.y - leg) + 1n
  const input = (net * 1000n) / 997n + 1n
  save('refused-out.json', await replayed(
    opening(0n, [one]), planning(false, asked, [{ specified: leg, other: input }]), { amount: asked, bound: 10_000n * 10n ** 6n },
  ))
}

if (wanted('last')) {
  // Three makers: two planned as the contracts fill them in three.json, the third 2,400 mUSDC, past its limit.
  const [one, fair, leg] = [stock(100_000n), 1_048_808_076n, 2_400_000_000n]
  const amount = 2n * fair + leg + 100_000_000n
  const legs = [fair, fair, leg].map((specified) => ({ specified, other: given(one, specified) }))
  save('last-refused.json', await replayed(opening(amount, [one, one, one]), planning(true, amount, legs)))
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
  const live = await liveState(ENDPOINTS[1]!)
  console.log(`live state at block ${live.block}`)
  save('chain.json', live)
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
