// The mocked chain for the browser tests: the reader's scripted node (test/fixtures/rpc.ts) behind page.route, on the
// three endpoints' addresses. It can hold an answer back, fail an endpoint and change under the page. Nothing else
// leaves the machine.
import type { Page } from '@playwright/test'
import { decodeAbiParameters, decodeFunctionData, parseAbiParameters } from 'viem'
import { universalRouterAbi } from '../src/abi/universalRouter.ts'
import type { Hex } from '../src/chain/reader.ts'
import { ENDPOINTS, WALK_ENDPOINTS } from '../src/chain/constants.ts'
import { encodeLens, quoterTooBig, type Fill } from '../test/fixtures/lens.ts'
import { answer, walletState, type Seen, type WalletState, type World } from '../test/fixtures/rpc.ts'
import { swapLogs } from '../test/fixtures/swapLogs.ts'
import type { Node } from '../test/fixtures/node.ts'
import { FROZEN_TEXT } from '../test/fixtures/frozen.ts'

export const HEAD = 67_200_000n
/** What the page shows for a read at HEAD: two blocks behind it. */
export const READ_AT = '67,199,998'
export const RECORDED_AT = '67,187,234'

export interface Shape extends Partial<Fill> {
  /** Makers' part of the fill, in percent. */
  maker?: number
  /** What V4Quoter says, when it is not the Lens's total. */
  quoter?: bigint | 'tooBig'
}
export type Shapes = (tokens: number, zeroForOne: boolean) => Shape

const unit = (zeroForOne: boolean) => ({ in: zeroForOne ? 10n ** 6n : 10n ** 18n, out: zeroForOne ? 10n ** 18n : 10n ** 6n })

/** A pool that gives 0.975 per token, 0.965 alone, with the maker filling 55%: unlike the recorded one on purpose. */
function fill(amount: bigint, zeroForOne: boolean, { maker = 55, quoter, ...over }: Shape): Fill & { quoter: bigint | 'tooBig' } {
  const u = unit(zeroForOne)
  const even = (amount * u.out) / u.in
  const totalOut = (even * 975n) / 1000n
  const totalIn = over.totalIn ?? amount
  const out: Fill = {
    status: 0, poolOnlyIn: amount, poolOnlyOut: (even * 965n) / 1000n, poolExact: true, planCode: 0, totalOut,
    legIn: (totalIn * BigInt(maker)) / 100n, legOut: (totalOut * BigInt(maker)) / 100n,
    ...over, amount, totalIn,
  }
  return { ...out, quoter: quoter ?? out.totalOut }
}

/** The maker is out with this status: the pool fills everything, at its own figure. */
export const out = (status: number, amount: bigint): Shape =>
  ({ status, legIn: 0n, legOut: 0n, totalOut: (((amount * 10n ** 12n) * 965n) / 1000n) })

/** Asking for `ask`: what it costs at 0.975 out per token in, and 0.965 alone. */
function outFill(ask: bigint, zeroForOne: boolean, shapes: Shapes): Fill & { quoter: bigint | 'tooBig' } {
  const u = unit(zeroForOne)
  const tokens = Number(ask / u.out)
  const { maker = 55, quoter, ...over } = shapes(tokens, zeroForOne)
  const even = (ask * u.in) / u.out
  const totalIn = over.totalIn ?? (even * 1000n) / 975n
  const fill: Fill = {
    status: 0, poolOnlyIn: (even * 1000n) / 965n, poolOnlyOut: ask, poolExact: true, planCode: 0, totalIn,
    legIn: (totalIn * BigInt(maker)) / 100n, legOut: (ask * BigInt(maker)) / 100n,
    ...over, amount: ask, totalOut: over.totalOut ?? ask,
  }
  return { ...fill, quoter: quoter ?? fill.totalIn }
}

/** The amount and direction in the router's calldata. */
function askOfCall(data: Hex): { amount: bigint; zeroForOne: boolean; exactIn: boolean } {
  const [, inputs] = decodeFunctionData({ abi: universalRouterAbi, data }).args
  const [actions, params] = decodeAbiParameters(parseAbiParameters('bytes,bytes[]'), inputs.at(-1)!)
  const [swap] = decodeAbiParameters(parseAbiParameters(
    '((address,address,uint24,int24,address) poolKey,bool zeroForOne,uint128 amount,uint128 bound,bytes hookData)'), params[0]!)
  return { amount: swap.amount, zeroForOne: swap.zeroForOne, exactIn: actions === '0x060c0f' }
}

function world(shapes: Shapes, wallet: () => WalletState): World {
  const at = (amount: bigint, zeroForOne: boolean) =>
    fill(amount, zeroForOne, shapes(Number(amount / unit(zeroForOne).in), zeroForOne))
  return {
    wallet,
    lens: (amount, zeroForOne) => encodeLens(at(amount, zeroForOne)),
    quoter: (amount, zeroForOne) => {
      const q = at(amount, zeroForOne).quoter
      return q === 'tooBig' ? { revert: quoterTooBig() } : { out: q }
    },
    // The swap page: exact output at the same price, and where the pool stands.
    lensOut: (ask, zeroForOne) => encodeLens(outFill(ask, zeroForOne, shapes)),
    quoterOut: (ask, zeroForOne) => {
      const f = outFill(ask, zeroForOne, shapes)
      return f.quoter === 'tooBig' ? { revert: quoterTooBig() } : { in: f.quoter }
    },
    slot0: () => ({ sqrtPriceX96: 78361599562334048374370274547203943n, tick: 276104 }),
    slot0After: () => ({ sqrtPriceX96: 77970000000000000000000000000000000n, tick: 275995 }),
    // The router's swap inside a rehearsal: the same figures the quote gave.
    swap: (data, from) => {
      const { amount, zeroForOne, exactIn } = askOfCall(data)
      const f = exactIn ? fill(amount, zeroForOne, shapes(Number(amount / unit(zeroForOne).in), zeroForOne))
        : outFill(amount, zeroForOne, shapes)
      return {
        logs: swapLogs({
          trader: from as Hex, zeroForOne, paid: f.totalIn, got: f.totalOut, legIn: f.legIn, legOut: f.legOut, status: f.status,
        }),
        gasUsed: 407_501n,
      }
    },
  }
}

export interface Request extends Seen { url: string }

export class Chain {
  head = HEAD
  log: Request[] = []
  /** Endpoints that answer 502. */
  down = new Set<string>()
  /** Endpoints that never answer. */
  silent = new Set<string>()
  /** What a connected wallet's reads find, the faucet's included. */
  wallet: WalletState = walletState({ estimate: () => 1_448_072n })
  private shapes: Shapes
  private held: { match: (r: Request) => boolean; released: Promise<void> }[] = []

  constructor(shapes: Shapes = () => ({})) {
    this.shapes = shapes
  }

  /** What the router's call does: its logs and what moved. */
  run(data: Hex, from: Hex) {
    const { amount, zeroForOne, exactIn } = askOfCall(data)
    const f = exactIn ? fill(amount, zeroForOne, this.shapes(Number(amount / unit(zeroForOne).in), zeroForOne))
      : outFill(amount, zeroForOne, this.shapes)
    const logs = swapLogs({
      trader: from, zeroForOne, paid: f.totalIn, got: f.totalOut, legIn: f.legIn, legOut: f.legOut, status: f.status,
    })
    return { logs, zeroForOne, paid: f.totalIn, got: f.totalOut }
  }

  change(shapes: Shapes) {
    this.shapes = shapes
  }

  /** Holds back the answers to matching calls until the returned function is called. */
  hold(match: (r: Request) => boolean): () => void {
    let release!: () => void
    this.held.push({ match, released: new Promise<void>((done) => { release = done }) })
    return release
  }

  /** eth_calls seen: quoter calls, single Lens reads, or ladder chunks. */
  count(what: 'quote' | 'chunk'): number {
    return this.log.filter((r) => r.method === 'eth_call' && (what === 'chunk' ? r.amounts.length === 30
      : r.to === '0xf885781cb68a0be66aa2ac7eda5fe72bde7da907')).length
  }

  async attach(page: Page) {
    const endpoints = ENDPOINTS.map((url) => new URL(url).host)
    await page.route((url) => url.hostname !== 'localhost', async (route) => {
      const host = new URL(route.request().url()).host
      const url = ENDPOINTS[endpoints.indexOf(host)]
      if (!url) return route.abort()
      if (this.silent.has(url)) return
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
      if (this.down.has(url)) return route.fulfill({ status: 502, body: 'down', headers })
      const { id, method, params } = route.request().postDataJSON()
      const seen: Seen[] = []
      const reply = answer(world(this.shapes, () => this.wallet), this.head, method, params ?? [], seen)
      const request: Request = { ...seen[0]!, url }
      this.log.push(request)
      await Promise.all(this.held.filter((h) => h.match(request)).map((h) => h.released))
      await route.fulfill({ json: { jsonrpc: '2.0', id, ...reply }, headers })
    })
  }
}

/** The walk's and the maker's endpoints (`eth_getStorageAt`, `eth_getLogs`, Tenderly among them), answered by the
 *  walk's scripted node. `hold` may keep an answer waiting. */
/** Gives the built pages the frozen record in place of the committed one, which grows. Returns how often it was asked. */
export async function serveFrozen(page: Page) {
  let served = 0
  await page.route('**/assets/history-*.json', (route) => {
    served++
    return route.fulfill({ contentType: 'application/json', body: FROZEN_TEXT })
  })
  return () => served
}

export async function attachLog(page: Page, node: Node, hold?: (method: string, params: unknown[]) => Promise<unknown>) {
  const endpoints = new Map(WALK_ENDPOINTS.map((url) => [new URL(url).host, url]))
  await page.route((url) => url.hostname !== 'localhost', async (route) => {
    const url = endpoints.get(new URL(route.request().url()).host)
    if (!url) return route.abort()
    const body = route.request().postData()!
    const { method, params } = JSON.parse(body)
    await hold?.(method, params)
    const answered = await node.fetchFn(url, { method: 'POST', body })
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }
    await route.fulfill({ status: answered.status, body: await answered.text(), headers })
  })
}

/** Makes the page think its tab is hidden or shown. */
export const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
