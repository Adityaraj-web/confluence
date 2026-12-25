// A wallet in the browser, announced by EIP-6963 and answered from here: every request is recorded, a sent
// transaction changes the mocked chain as the real one would, and a prompt can be turned down or left open.
import type { Page } from '@playwright/test'
import { decodeFunctionData, numberToHex } from 'viem'
import { universalRouterAbi } from '../src/abi/universalRouter.ts'
import { TOKENS, UNIVERSAL_ROUTER } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import { BLOCK_TIME, TEST_FAUCET } from '../test/fixtures/rpc.ts'
import type { Chain } from './chain.ts'

export const OWNER: Hex = '0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC'
export interface Sent { from: Hex; to: Hex; data: Hex; gas?: Hex; hash: Hex }

const transfer = (token: Hex, from: Hex, to: Hex, value: bigint) => ({
  address: token,
  topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', `0x${from.slice(2).padStart(64, '0')}`, `0x${to.slice(2).padStart(64, '0')}`],
  data: numberToHex(value, { size: 32 }),
})

export class MockWallet {
  chainId = '0x1'
  accounts: Hex[] = [OWNER]
  asked: string[] = []
  sent: Sent[] = []
  signed = 0
  /** A method whose prompt is turned down. */
  refuse: string | null = null
  /** A method that is never answered: a wallet whose prompt nobody sees. */
  silent: string | null = null
  /** Sent transactions stay pending until `land` is called. */
  slow = false
  private chain: Chain

  constructor(chain: Chain) {
    this.chain = chain
  }

  async attach(page: Page, { name = 'Mock Wallet', rdns = 'test.mock' } = {}) {
    await page.exposeFunction(`__wallet_${rdns.replace('.', '_')}`, (method: string, params?: unknown[]) => this.answer(method, params))
    await page.addInitScript(({ name, rdns }) => {
      const handlers: Record<string, ((v: unknown) => void)[]> = {}
      const call = (window as unknown as Record<string, (m: string, p?: unknown[]) => Promise<{ result?: unknown; code?: number }>>)
      const provider = {
        async request({ method, params }: { method: string; params?: unknown[] }) {
          const r = await call[`__wallet_${rdns.replace('.', '_')}`]!(method, params)
          if (r.code) throw Object.assign(new Error('refused'), { code: r.code })
          if (method === 'wallet_switchEthereumChain') handlers.chainChanged?.forEach((h) => h('0x82'))
          return r.result
        },
        on: (event: string, handler: (v: unknown) => void) => void (handlers[event] ??= []).push(handler),
        removeListener: (event: string, handler: (v: unknown) => void) =>
          void (handlers[event] = (handlers[event] ?? []).filter((h) => h !== handler)),
      }
      const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
        detail: { info: { uuid: rdns, name, rdns }, provider },
      }))
      window.addEventListener('eip6963:requestProvider', announce)
    }, { name, rdns })
  }

  private answer(method: string, params?: unknown[]): Promise<never> | { result?: unknown; code?: number } {
    this.asked.push(method)
    if (method === this.silent) return new Promise<never>(() => {})
    if (method === this.refuse) return { code: 4001 }
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: this.accounts }
    if (method === 'eth_chainId') return { result: this.chainId }
    if (method === 'eth_getTransactionCount') return { result: numberToHex(this.chain.wallet.nonce) }
    if (method === 'wallet_switchEthereumChain') {
      this.chainId = '0x82'
      return { result: null }
    }
    if (method === 'eth_signTypedData_v4') {
      this.signed++
      return { result: `0x${'ab'.repeat(65)}` }
    }
    if (method === 'eth_sendTransaction') {
      const tx = params![0] as Omit<Sent, 'hash'>
      const hash: Hex = `0x${String(this.sent.length + 1).padStart(64, '0')}`
      this.sent.push({ ...tx, hash })
      this.chain.wallet.txs[hash] = { nonce: numberToHex(this.chain.wallet.nonce) }
      if (!this.slow) this.land(hash)
      return { result: hash }
    }
    return { code: -32601 }
  }

  /** Mines the transaction: the wallet's state changes and the reads move past its block. */
  land(hash: Hex, status: '0x1' | '0x0' = '0x1') {
    const tx = this.sent.find((t) => t.hash === hash)!
    const w = this.chain.wallet
    const token = TOKENS.findIndex((t) => t.address.toLowerCase() === tx.to.toLowerCase())
    let logs: unknown[] = []
    if (tx.to.toLowerCase() === TEST_FAUCET) {
      const next = w.faucet.next
      const amount = 1000n * 10n ** BigInt(TOKENS[next].decimals)
      w.balance[next] += amount
      w.faucet.claimableAt = BLOCK_TIME + 86_400n
      logs = [transfer(TOKENS[next].address, TEST_FAUCET, tx.from, amount)]
    } else if (token >= 0) w.toPermit2[token as 0 | 1] = 1n << 255n
    else if (tx.to === UNIVERSAL_ROUTER) {
      const { args: [commands] } = decodeFunctionData({ abi: universalRouterAbi, data: tx.data })
      const run = this.chain.run(tx.data, tx.from)
      logs = run.logs
      const i = run.zeroForOne ? 0 : 1
      w.balance[i] -= run.paid
      w.balance[1 - i as 0 | 1] += run.got
      if (commands === '0x0a10') w.toRouter[i] = { amount: (1n << 160n) - 1n, expiration: Number(BLOCK_TIME) + 2_592_000, nonce: 1 }
    }
    this.chain.head += 3n
    w.nonce++
    w.receipts[hash] = {
      transactionHash: hash, status, blockNumber: numberToHex(this.chain.head), gasUsed: numberToHex(405_254n),
      logs: status === '0x1' ? logs : [],
    }
    this.chain.head += 2n
  }
}
