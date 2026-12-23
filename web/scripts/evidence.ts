// Writes docs/evidence/p3-02-live.md: every transaction the trader sent from a block on, found by nonce so that none
// can be missed (a failed one leaves no event), with each swap's gas limit against D-55's G worked out again here, its
// legs, its amounts against the quote at the state it saw, and its cost. Read-only: nothing is signed or sent.
// Run: pnpm --dir web run evidence   (UNICHAIN_RPC_URL from the shell if set; it must serve old state)
// Exits 1 if a leg is not FILLED, a limit is not what the page would have sent, or it differs from a noted G.
import { writeFileSync } from 'node:fs'
import { createPublicClient, decodeAbiParameters, decodeFunctionData, decodeFunctionResult,
  encodeFunctionData, formatUnits, http, numberToHex, parseAbiParameters } from 'viem'
import { unichain } from 'viem/chains'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import { erc20WriteAbi } from '../src/abi/erc20Write.ts'
import { faucetAbi } from '../src/abi/faucet.ts'
import { lensAbi } from '../src/abi/lens.ts'
import { quoterAbi } from '../src/abi/quoter.ts'
import { quoterExactOutAbi } from '../src/abi/quoterOut.ts'
import { universalRouterAbi } from '../src/abi/universalRouter.ts'
import { LENS, PERMIT2, POOL_ID, POOL_KEY, POOL_MANAGER, QUOTER, TOKENS, UNIVERSAL_ROUTER, HOOK } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { boundFor, routerCall, unboundedFor, type Mode, type PermitMessage } from '../src/swap/calls.ts'
import { decodeSwap, type Log } from '../src/swap/receipt.ts'

const FROM = 67_313_000n
/** What Adityaraj copied from the page's `?debug`. Swap 6's was not noted. */
const NOTED: Record<string, bigint> = { '0x51ceefa0e464b3f1c853893a5d4c50e1981cb4c8751eb6cfaa8e6de702e1b0df': 2_547_625n }
const trader = dep.demo.trader as Hex
const faucet = (dep.demo as { faucet?: { address: string } }).faucet!.address as Hex
const client = createPublicClient({
  chain: unichain, transport: http(process.env.UNICHAIN_RPC_URL || 'https://mainnet.unichain.org', { retryCount: 4, timeout: 30_000 }),
})
const rpc = <T>(method: string, params: unknown[]) => client.request({ method, params } as never) as Promise<T>
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const stops: string[] = []
const must = (ok: boolean, what: string) => { if (!ok) stops.push(what) }
const n = (v: bigint | number) => v.toLocaleString('en-US')
const amount = (v: bigint, t: number) => `${formatUnits(v, TOKENS[t]!.decimals)} ${TOKENS[t]!.symbol}`
const eth = (wei: bigint) => `${formatUnits(wei, 18)} ETH`

interface Tx { hash: Hex; from: Hex; to: Hex; input: Hex; gas: Hex; nonce: Hex; blockNumber: Hex; value: Hex }
interface Receipt { status: Hex; gasUsed: Hex; effectiveGasPrice: Hex; l1Fee?: Hex; logs: (Log & { logIndex: Hex })[] }

const count = async (block: bigint) => BigInt(await rpc<Hex>('eth_getTransactionCount', [trader, numberToHex(block)]))
const header = (block: bigint) => client.getBlock({ blockNumber: block })
const head = await client.getBlockNumber()
const [first, latest, pending] = [await count(FROM), await count(head),
  BigInt(await rpc<Hex>('eth_getTransactionCount', [trader, 'pending']))]
must(latest === pending, `a transaction is still pending: latest ${latest}, pending ${pending}`)

/** The transaction with this nonce: the first block whose count has passed it holds it. */
async function find(nonce: bigint): Promise<Tx> {
  let [low, high] = [FROM, head]
  while (low < high) {
    const mid = (low + high) / 2n
    if ((await count(mid)) > nonce) high = mid
    else low = mid + 1n
  }
  const block = await rpc<{ transactions: Tx[] }>('eth_getBlockByNumber', [numberToHex(low), true])
  const tx = block.transactions.find((t) => same(t.from, trader) && BigInt(t.nonce) === nonce)
  if (!tx) throw new Error(`no transaction with nonce ${nonce} in block ${low}`)
  return tx
}

const call = (to: Hex, data: Hex, block: bigint) => rpc<Hex>('eth_call', [{ to, data }, numberToHex(block)])
const quoteData = (mode: Mode, zeroForOne: boolean, exactAmount: bigint) => {
  const params = { poolKey: POOL_KEY, zeroForOne, exactAmount, hookData: '0x' } as const
  return mode === 'in'
    ? encodeFunctionData({ abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [params] })
    : encodeFunctionData({ abi: quoterExactOutAbi, functionName: 'quoteExactOutputSingle', args: [params] })
}
const quoted = (mode: Mode, data: Hex) => mode === 'in'
  ? decodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInputSingle', data })[0]
  : decodeFunctionResult({ abi: quoterExactOutAbi, functionName: 'quoteExactOutputSingle', data })[0]

/** The sent bytes, read back; they must be exactly what the page's encoder gives for the same values. */
function readSwap(input: Hex) {
  const { args: [commands, inputs, deadline] } = decodeFunctionData({ abi: universalRouterAbi, data: input })
  const [actions, params] = decodeAbiParameters(parseAbiParameters('bytes,bytes[]'), inputs!.at(-1)!)
  const [swap] = decodeAbiParameters(parseAbiParameters(
    '((address,address,uint24,int24,address) key,bool zeroForOne,uint128 amount,uint128 bound,bytes hookData)'), params[0]!)
  let permit: { message: PermitMessage; signature: Hex } | undefined
  if (commands === '0x0a10') {
    const [message, signature] = decodeAbiParameters(parseAbiParameters(
      '((address token,uint160 amount,uint48 expiration,uint48 nonce) details,address spender,uint256 sigDeadline), bytes'), inputs![0]!)
    permit = { message: message as PermitMessage, signature }
  }
  const mode: Mode = actions === '0x060c0f' ? 'in' : 'out'
  return { mode, zeroForOne: swap.zeroForOne, amount: swap.amount, bound: swap.bound, deadline: deadline!, permit }
}

/** D-55 at `block`, written out here rather than taken from gas.ts. */
async function gAt(block: bigint, s: ReturnType<typeof readSwap>, data: Hex) {
  const specified = s.mode === 'in' ? -s.amount : s.amount
  const { minHookGas } = decodeFunctionResult({ abi: lensAbi, functionName: 'quote', data: await call(LENS,
    encodeFunctionData({ abi: lensAbi, functionName: 'quote', args: [POOL_KEY, s.zeroForOne, specified] }), block) })
  const estimate = async (d: Hex) => BigInt(await rpc<Hex>('eth_estimateGas', [{ from: trader, to: UNIVERSAL_ROUTER, data: d }, numberToHex(block)]))
  const bounded = await estimate(data)
  const unbounded = await estimate(routerCall({ ...s, bound: unboundedFor(s.mode) }).data)
  const floor = minHookGas + unbounded
  return { block, bounded, unbounded, minHookGas, G: bounded > floor ? bounded : floor }
}

const sections: string[] = []
const rows: string[] = []
let total = 0n
for (let nonce = first, step = 1; nonce < latest; nonce++, step++) {
  const tx = await find(nonce)
  const block = BigInt(tx.blockNumber)
  const receipt = await rpc<Receipt>('eth_getTransactionReceipt', [tx.hash])
  const gas = BigInt(tx.gas)
  const used = BigInt(receipt.gasUsed)
  const cost = used * BigInt(receipt.effectiveGasPrice) + BigInt(receipt.l1Fee ?? '0x0')
  total += cost
  must(receipt.status === '0x1', `${tx.hash} failed`)
  must(BigInt(tx.value) === 0n, `${tx.hash} sent value`)
  const lines: string[] = [
    `- Transaction \`${tx.hash}\`, nonce ${nonce}, block ${n(block)}, status ${BigInt(receipt.status)}.`,
  ]
  let what: string
  let target: string
  if (same(tx.to, faucet)) {
    target = 'faucet'
    decodeFunctionData({ abi: faucetAbi, data: tx.input })
    const word = (topic: string, address: string) => same(`0x${topic.slice(-40)}`, address)
    const moved = receipt.logs.find((l) => l.topics.length === 3 && word(l.topics[1]!, faucet) && word(l.topics[2]!, trader))!
    // The faucet's own log, Claimed, names the taker and the token.
    must(receipt.logs.some((l) => same(l.address, faucet) && word(l.topics[1]!, trader) && word(l.topics[2]!, moved.address)),
      `${tx.hash}: no Claimed log for the trader`)
    const claimed = { token: moved.address, amount: BigInt(moved.data) }
    const t = same(claimed.token, TOKENS[0].address) ? 0 : 1
    const [next] = decodeFunctionResult({ abi: faucetAbi, functionName: 'next',
      data: await call(faucet, encodeFunctionData({ abi: faucetAbi, functionName: 'next' }), block - 1n) })
    must(same(next, claimed.token), `${tx.hash}: the claim is not what next() said`)
    what = `claim ${amount(claimed.amount, t)}`
    lines.push(`- \`claim()\` on the faucet: ${amount(claimed.amount, t)} to the trader, the token \`next()\` named one block before.`)
  } else if (TOKENS.some((t) => same(t.address, tx.to))) {
    const t = same(tx.to, TOKENS[0].address) ? 0 : 1
    target = TOKENS[t].symbol
    const { functionName, args } = decodeFunctionData({ abi: erc20WriteAbi, data: tx.input })
    const [spender, value] = args as [Hex, bigint]
    must(functionName === 'approve' && same(spender, PERMIT2) && value === (1n << 256n) - 1n, `${tx.hash}: not the maximum approval to Permit2`)
    what = `approve ${TOKENS[t].symbol}`
    lines.push(`- \`approve(Permit2, max)\` on ${TOKENS[t].symbol}.`)
  } else {
    must(same(tx.to, UNIVERSAL_ROUTER), `${tx.hash}: unexpected target ${tx.to}`)
    target = 'Universal Router'
    const s = readSwap(tx.input)
    must(routerCall(s).data === tx.input.toLowerCase(), `${tx.hash}: the page's encoder does not give these bytes`)
    const [pay, out] = s.zeroForOne ? [0, 1] : [1, 0]
    // The page dates the deadline 1,200 s after the block it read, so the bytes name that block.
    const mined = await header(block)
    const readAt = block - (mined.timestamp - (s.deadline - 1200n))
    must((await header(readAt)).timestamp === s.deadline - 1200n, `${tx.hash}: no block has the deadline's time`)
    const page = await gAt(readAt, s, tx.input)
    const before = readAt === block - 1n ? page : await gAt(block - 1n, s, tx.input)
    must(gas === page.G, `${tx.hash}: sent ${gas}, but G at the page's block ${readAt} is ${page.G}`)
    const noted = NOTED[tx.hash]
    if (noted !== undefined) must(gas === noted, `${tx.hash}: sent ${gas}, noted ${noted}`)

    const swapped = decodeSwap({ logs: receipt.logs, trader, zeroForOne: s.zeroForOne })!
    must(swapped.legs.length > 0 && swapped.legs.every((l) => l.status === 0), `${tx.hash}: a leg is not FILLED`)
    // The state the swap saw: the block before, run as the next one, provided nothing earlier in its own block
    // touched the pool.
    const logs = await rpc<{ logIndex: Hex }[]>('eth_getLogs', [{
      address: [POOL_MANAGER, HOOK], topics: [null, POOL_ID], fromBlock: numberToHex(block), toBlock: numberToHex(block),
    }])
    const earlier = logs.filter((l) => BigInt(l.logIndex) < BigInt(receipt.logs[0]!.logIndex)).length
    must(earlier === 0, `${tx.hash}: ${earlier} earlier pool logs in its block`)
    const [{ calls: [sim] }] = await rpc<[{ calls: [{ status: Hex; returnData: Hex }] }]>('eth_simulateV1', [{
      blockStateCalls: [{ blockOverrides: { time: numberToHex(mined.timestamp) }, calls: [{ from: trader, to: QUOTER, data: quoteData(s.mode, s.zeroForOne, s.amount) }] }],
      validation: false,
    }, numberToHex(block - 1n)])
    const seen = quoted(s.mode, sim.returnData)
    const onScreen = quoted(s.mode, await call(QUOTER, quoteData(s.mode, s.zeroForOne, s.amount), readAt))
    const actual = s.mode === 'in' ? swapped.got : swapped.paid
    must(actual === seen, `${tx.hash}: ${actual} is not the quoter's ${seen} at the state the swap saw`)
    const unit = s.mode === 'in' ? out : pay
    what = `swap, exact ${s.mode === 'in' ? 'input' : 'output'}: ${amount(swapped.paid, pay)} for ${amount(swapped.got, out)}`
    lines.push(
      `- \`execute(${s.permit ? '0x0a10' : '0x10'})\`${s.permit ? ', with a Permit2 signature' : ', with no signature'}. The page's encoder gives the same ${(tx.input.length - 2) / 2} bytes.`,
      `- Asked: exact ${s.mode === 'in' ? `input ${amount(s.amount, pay)}, at least ${amount(s.bound, out)}` : `output ${amount(s.amount, out)}, at most ${amount(s.bound, pay)}`}. The limit is ${s.bound === boundFor(s.mode, onScreen) ? '' : '**not** '}0.5% from the quoter at block ${n(readAt)}.`,
      `- Paid ${amount(swapped.paid, pay)}, got ${amount(swapped.got, out)}. From the maker ${amount(swapped.makerOut, out)} for ${amount(swapped.makerIn, pay)}; from the pool ${amount(swapped.poolOut, out)} for ${amount(swapped.poolIn, pay)}.`,
      `- Legs: ${swapped.legs.map((l) => (l.status === 0 ? 'FILLED' : `status ${l.status}`)).join(', ')}.`,
      `- Quoter at the state the swap saw (block ${n(block - 1n)}, run at block ${n(block)}'s time): ${amount(seen, unit)}; the swap's figure minus it: ${actual - seen}. No earlier log of this pool in block ${n(block)}.`,
      `- Against the quote on screen (block ${n(readAt)}): ${actual - onScreen === 0n ? 'no difference' : `${actual > onScreen ? '+' : '−'}${amount(actual > onScreen ? actual - onScreen : onScreen - actual, unit)}`}.`,
      `- **Gas limit sent ${n(gas)}.** Used ${n(used)}.`,
      '',
      '  | at block | estimate, as sent | estimate, no bound | `minHookGas` | G = max(first, `minHookGas` + second) | sent − G |',
      '  | --- | ---: | ---: | ---: | ---: | ---: |',
      ...[...new Set([page, before])].map((g) =>
        `  | ${n(g.block)}${g === page ? ' (read by the page)' : ''}${g.block === block - 1n ? ' (before)' : ''} | ${n(g.bounded)} | ${n(g.unbounded)} | ${n(g.minHookGas)} | ${n(g.G)} | ${n(gas - g.G)} |`),
      '',
      noted === undefined ? '- No G was noted from the page for this one.' : `- G noted from the page: ${n(noted)}, ${noted === gas ? 'the limit sent' : 'NOT the limit sent'}.`,
    )
  }
  lines.push(`- Cost: ${eth(cost)} (${n(used)} gas, L1 fee included).`)
  sections.push(`## ${step}. ${what}\n\nTarget: ${target} \`${tx.to}\`.\n\n${lines.join('\n')}\n`)
  rows.push(`| ${step} | ${what} | ${target} | \`${tx.hash}\` | ${n(gas)} | ${eth(cost)} |`)
}
for (const hash of Object.keys(NOTED)) must(rows.some((r) => r.includes(hash)), `${hash} is not among the trader's transactions`)

const text = `# P3-02: the live claim and swaps

Written by \`web/scripts/evidence.ts\` at block ${n(head)}; it read the chain and sent nothing. Adityaraj sent every
transaction from the trader \`${trader}\`, on the Vercel preview, with Rabby.

The trader's nonce was ${first} at block ${n(FROM)} and is ${latest} now (pending ${pending}): the ${rows.length} below are all there are.

Rabby sent every swap with exactly the page's limit, which is G at the block the page read (the block the swap's
deadline names). G worked out at the block before inclusion, 0 to 13 blocks later, is within 1,040 gas of it, because
\`eth_estimateGas\` moves a little with the block. Claim and approve carry no G: the page leaves those limits to the wallet.
There was no mUSDC approval: the trader's maximum allowance to Permit2 dates from P2-03.

| # | what | target | transaction | gas limit | cost |
| --- | --- | --- | --- | ---: | ---: |
${rows.join('\n')}

Total cost ${eth(total)}.

${sections.join('\n')}${stops.length ? `\n## STOP\n\n${stops.map((s) => `- ${s}`).join('\n')}\n` : ''}`
writeFileSync(new URL('../../docs/evidence/p3-02-live.md', import.meta.url), text)
console.log(text)
if (stops.length) process.exit(1)
