// The whole path on a local fork of Unichain: claim, approve, sign, swap, swap back and one exact output, through the
// page as it is. The three public endpoints are answered by anvil, and the wallet is anvil's own unlocked test
// account (a published key). Nothing here reaches a live network except anvil's reads of the pinned block.
// The faucet is deployed on the fork from its artifact; its stock is minted as the tokens' deployer, impersonated.
import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import {
  decodeAbiParameters, decodeFunctionData, decodeFunctionResult, encodeDeployData, encodeFunctionData, hexToNumber,
  numberToHex, parseAbiParameters,
} from 'viem'
import dep from '../../../deployments/unichain.json' with { type: 'json' }
import { erc20WriteAbi } from '../../src/abi/erc20Write.ts'
import { lensAbi } from '../../src/abi/lens.ts'
import { universalRouterAbi } from '../../src/abi/universalRouter.ts'
import { CENTRE_SQRT_PRICE, ENDPOINTS, LENS, POOL_ID, POOL_KEY, POOL_MANAGER, TOKENS } from '../../src/chain/constants.ts'
import type { Hex } from '../../src/chain/reader.ts'
import { gasLimit } from '../../src/swap/gas.ts'
import { decodeSwap, type Log } from '../../src/swap/receipt.ts'
import { testDeployments } from '../deployments.ts'

/** As contracts/faucet/TestTokenFaucet.t.sol: before any faucet, the deployer's nonce at 22. */
const FORK_BLOCK = 67_292_800
const NODE = 'http://127.0.0.1:8546'
const SITE = 'http://localhost:4179'
/** anvil's first two published test accounts. */
const DEPLOYER_ACCOUNT: Hex = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const TRADER: Hex = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const CLAIMS = 1_000n

let anvil: ChildProcess
let server: ViteDevServer
let faucet: Hex

async function rpc<T = Hex>(method: string, params: unknown[] = []): Promise<T> {
  const response = await fetch(NODE, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const { result, error } = (await response.json()) as { result: T; error?: { message: string } }
  if (error) throw new Error(`${method}: ${error.message}`)
  return result
}

interface Receipt { status: Hex; contractAddress: Hex | null; logs: Log[]; gasUsed: Hex; blockNumber: Hex }
async function mined(hash: Hex): Promise<Receipt> {
  for (let i = 0; i < 300; i++) {
    const receipt = await rpc<Receipt | null>('eth_getTransactionReceipt', [hash])
    if (receipt) return receipt
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`no receipt for ${hash}`)
}

test.beforeAll(async () => {
  const url = process.env.UNICHAIN_RPC_URL
  if (!url) throw new Error('UNICHAIN_RPC_URL is not set: set -a; . ../.env; set +a')
  // Its output can carry the node's URL, so none of it is kept.
  anvil = spawn('anvil', ['--fork-url', url, '--fork-block-number', `${FORK_BLOCK}`, '--block-time', '1', '--port', '8546'],
    { stdio: 'ignore' })
  for (let i = 0; ; i++) {
    try {
      await rpc('eth_chainId')
      break
    } catch (error) {
      if (i > 300) throw error
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  expect(hexToNumber(await rpc('eth_chainId'))).toBe(130)
  // On a live chain these addresses carry delegated code; here they are plain accounts.
  for (const account of [DEPLOYER_ACCOUNT, TRADER]) await rpc('anvil_setCode', [account, '0x'])

  const artifact = JSON.parse(readFileSync(
    new URL('../../../contracts/out-faucet/TestTokenFaucet.sol/TestTokenFaucet.json', import.meta.url), 'utf8'))
  const data = encodeDeployData({
    abi: artifact.abi, bytecode: artifact.bytecode.object,
    args: [POOL_MANAGER, POOL_ID, TOKENS[0].address, TOKENS[1].address, 1000n * 10n ** 6n, 1000n * 10n ** 18n, BigInt(CENTRE_SQRT_PRICE)],
  })
  faucet = (await mined(await rpc('eth_sendTransaction', [{ from: DEPLOYER_ACCOUNT, data }]))).contractAddress!
  const owner = dep.deployer as Hex
  await rpc('anvil_impersonateAccount', [owner])
  await rpc('anvil_setBalance', [owner, numberToHex(10n ** 18n)])
  for (const token of TOKENS) {
    const mint = encodeFunctionData({
      abi: erc20WriteAbi, functionName: 'mint', args: [faucet, CLAIMS * 1000n * 10n ** BigInt(token.decimals)],
    })
    await mined(await rpc('eth_sendTransaction', [{ from: owner, to: token.address, data: mint }]))
  }
  await rpc('anvil_stopImpersonatingAccount', [owner])
  // The page reads two blocks behind the head.
  await rpc('anvil_mine', ['0x3'])

  process.env.CONFLUENCE_DEPLOYMENTS = testDeployments(faucet, 'fork')
  const root = fileURLToPath(new URL('../..', import.meta.url))
  server = await createServer({ root, logLevel: 'warn', server: { port: 4179, strictPort: true } })
  await server.listen()
})

test.afterAll(async () => {
  await server?.close()
  anvil?.kill()
})

interface Asked { method: string; params: unknown[]; result?: unknown }

/** The public endpoints, answered by anvil, with every exchange kept. */
async function attach(page: Page, log: Asked[]) {
  const hosts = ENDPOINTS.map((u) => new URL(u).host)
  await page.route((url) => url.hostname !== 'localhost', async (route) => {
    if (!hosts.includes(new URL(route.request().url()).host)) return route.abort()
    const body = route.request().postData()!
    const response = await fetch(NODE, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    const text = await response.text()
    const { method, params } = JSON.parse(body)
    log.push({ method, params: params ?? [], result: JSON.parse(text).result })
    await route.fulfill({ body: text, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } })
  })
}

/** A wallet whose keys are anvil's: it sends and signs with the unlocked test account. */
async function wallet(page: Page, sent: Hex[]) {
  await page.exposeFunction('__anvil', async (method: string, params: unknown[] = []) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [TRADER]
    const result = await rpc(method, params)
    if (method === 'eth_sendTransaction') sent.push(result)
    return result
  })
  await page.addInitScript(() => {
    const provider = {
      request: ({ method, params }: { method: string; params?: unknown[] }) =>
        (window as unknown as { __anvil(m: string, p?: unknown[]): Promise<unknown> }).__anvil(method, params),
      on: () => {},
      removeListener: () => {},
    }
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
      detail: { info: { uuid: 'anvil', name: 'Anvil test account', rdns: 'test.anvil' }, provider },
    })))
  })
}

/** The quote's `minHookGas` at a block, asked of the Lens itself. */
async function minHookGas(data: Hex, block: Hex): Promise<bigint> {
  const [, inputs] = decodeFunctionData({ abi: universalRouterAbi, data }).args
  const [actions, params] = decodeAbiParameters(parseAbiParameters('bytes,bytes[]'), inputs.at(-1)!)
  const [swap] = decodeAbiParameters(parseAbiParameters(
    '((address,address,uint24,int24,address) key,bool zeroForOne,uint128 amount,uint128 bound,bytes hookData)'), params[0]!)
  const specified = actions === '0x060c0f' ? -swap.amount : swap.amount
  const call = encodeFunctionData({ abi: lensAbi, functionName: 'quote', args: [POOL_KEY, swap.zeroForOne, specified] })
  const answer = await rpc('eth_call', [{ to: LENS, data: call }, block])
  return decodeFunctionResult({ abi: lensAbi, functionName: 'quote', data: answer }).minHookGas
}

const units = (value: bigint, token: number) => {
  const d = TOKENS[token]!.decimals
  const text = value.toString().padStart(d + 1, '0')
  return `${text.slice(0, -d)}.${text.slice(-d)} ${TOKENS[token]!.symbol}`
}
const nameOf = (address: string) =>
  address.toLowerCase() === faucet.toLowerCase() ? 'faucet'
    : TOKENS.find((t) => t.address.toLowerCase() === address.toLowerCase())?.symbol ?? 'Universal Router'

test('the whole path on the fork', async ({ page }) => {
  const log: Asked[] = []
  const sent: Hex[] = []
  const rows: string[] = []
  await attach(page, log)
  await wallet(page, sent)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${SITE}/swap`)
  const go = page.locator('.go')
  const slip = page.locator('#slip')
  await expect(page.locator('.stamp')).toContainText('Read from the contract')
  await expect(page.locator('.faucet')).toContainText('that’s what the faucet gives')
  await page.locator('#wallet').click()

  /** Presses the main button once it says `text`, and reports the transaction it led to. */
  async function send(text: string | RegExp) {
    await expect(go).toHaveText(text)
    await expect(go).not.toHaveAttribute('aria-disabled', 'true')
    const button = (await go.textContent())!
    const before = sent.length
    const asked = log.length
    await go.click()
    await expect.poll(() => sent.length).toBe(before + 1)
    const hash = sent[before]!
    const receipt = await mined(hash)
    expect(receipt.status, `${button} failed`).toBe('0x1')
    const tx = await rpc<{ to: Hex; gas: Hex; input: Hex }>('eth_getTransactionByHash', [hash])
    const target = nameOf(tx.to)
    let gas = `wallet’s own: ${hexToNumber(tx.gas).toLocaleString('en-US')}`
    let legs = '-'
    let amounts = 'the maximum, to Permit2'
    if (target === 'faucet') {
      const transfer = receipt.logs.find((l) => l.topics.length === 3)!
      amounts = `got ${units(BigInt(transfer.data), TOKENS.findIndex((t) => t.address.toLowerCase() === transfer.address.toLowerCase()))}`
    }
    if (target === 'Universal Router') {
      const estimates = log.slice(asked).filter((r) => r.method === 'eth_estimateGas')
      expect(estimates, 'two estimates').toHaveLength(2)
      const block = (estimates[0]!.params as [unknown, Hex])[1]
      const G = gasLimit(BigInt(estimates[0]!.result as Hex), BigInt(estimates[1]!.result as Hex), await minHookGas(tx.input, block))
      expect(BigInt(tx.gas), 'the limit sent is G').toBe(G)
      gas = `G ${G.toLocaleString('en-US')} = sent ${hexToNumber(tx.gas).toLocaleString('en-US')} (used ${hexToNumber(receipt.gasUsed).toLocaleString('en-US')})`
      const [, inputs] = decodeFunctionData({ abi: universalRouterAbi, data: tx.input }).args
      const zeroForOne = decodeSwap({ logs: receipt.logs, trader: TRADER, zeroForOne: true })!.paid > 0n
      const swapped = decodeSwap({ logs: receipt.logs, trader: TRADER, zeroForOne })!
      expect(swapped.legs.map((l) => l.status), 'every leg filled').toEqual(swapped.legs.map(() => 0))
      legs = swapped.legs.map((l) => (l.status === 0 ? 'FILLED' : `status ${l.status}`)).join(', ')
      const [a, b] = zeroForOne ? [0, 1] : [1, 0]
      amounts = `paid ${units(swapped.paid, a)}, got ${units(swapped.got, b)}, of which the maker ${units(swapped.makerOut, b)}${inputs.length === 2 ? ' (with a permit)' : ''}`
    }
    rows.push(`| ${rows.length + 1} | ${button} | ${target} | ${gas} | ${legs} | ${amounts} |`)
  }

  await send('Get 1,000 test mMUMB')
  await send('Approve mMUMB')
  await send('Swap')
  await expect(slip.locator('h2')).toHaveText('Swapped')

  // Swap back everything received.
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  await page.getByRole('button', { name: 'Use all' }).click()
  await send('Approve mUSDC')
  await send('Swap')
  await expect(slip.locator('h2')).toHaveText('Swapped')

  // One exact output: the other way again, asking for 100 mUSDC.
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  await page.locator('#b').fill('100')
  await expect(slip).toContainText('You pay at most')
  await send('Swap')
  await expect(slip.locator('h2')).toHaveText('Swapped')
  await expect(slip).toContainText('You paid')

  console.log(['', `Fork of Unichain at block ${FORK_BLOCK}, faucet ${faucet}, trader ${TRADER}`, '',
    '| # | button | target | gas limit | legs | amounts |', '| --- | --- | --- | --- | --- | --- |', ...rows, ''].join('\n'))
  expect(sent).toHaveLength(6)
})
