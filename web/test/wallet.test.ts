// EIP-6963 wallets: found, chosen, remembered, switched to Unichain and followed.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Hex } from '../src/chain/reader.ts'
import { createWallets, WALLET_KEY, type Found } from '../src/swap/wallet.ts'

const OWNER: Hex = '0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC'

function fake(rdns: string, { chainId = '0x82', accounts = [OWNER] as Hex[], known = true } = {}) {
  const asked: { method: string; params?: unknown[] }[] = []
  const handlers: Record<string, (value: unknown) => void> = {}
  let chain = chainId
  let there = known
  const found: Found = {
    info: { uuid: rdns, name: rdns.toUpperCase(), rdns },
    provider: {
      async request(args) {
        asked.push(args)
        if (args.method === 'eth_requestAccounts' || args.method === 'eth_accounts') return accounts
        if (args.method === 'eth_chainId') return chain
        if (args.method === 'wallet_switchEthereumChain') {
          if (!there) throw Object.assign(new Error('unknown chain'), { code: 4902 })
          chain = '0x82'
          handlers.chainChanged?.(chain)
          return null
        }
        if (args.method === 'wallet_addEthereumChain') {
          there = true
          return null
        }
        throw new Error(args.method)
      },
      on: (event, handler) => void (handlers[event] = handler as (value: unknown) => void),
      removeListener: (event) => void delete handlers[event],
    },
  }
  return { found, asked, handlers }
}

function setup(wallets: Found[], remembered?: string) {
  const window = new EventTarget()
  const storage = new Map<string, string>(remembered ? [[WALLET_KEY, remembered]] : [])
  const heard: (Hex | null)[] = []
  // As the extensions do: announce when asked.
  window.addEventListener('eip6963:requestProvider', () =>
    wallets.forEach((w) => window.dispatchEvent(Object.assign(new Event('eip6963:announceProvider'), { detail: w }))))
  const store = createWallets({
    target: window,
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => void storage.set(k, v),
      removeItem: (k) => void storage.delete(k),
    },
    connected: (_, owner) => void heard.push(owner),
    changed: (owner) => void heard.push(owner),
    disconnected: () => void heard.push(null),
  })
  return { store, storage, heard }
}
const settle = () => new Promise((r) => setTimeout(r, 5))

describe('test_P302_wallets', () => {
  it('none in the browser: says so', async () => {
    const t = setup([])
    t.store.start()
    await t.store.connect()
    assert.equal(t.store.get().none, true)
  })

  it('one: connects and remembers it', async () => {
    const one = fake('io.one')
    const t = setup([one.found])
    t.store.start()
    await t.store.connect()
    assert.deepEqual([t.store.get().owner, t.store.get().chainId], [OWNER, 130])
    assert.equal(t.storage.get(WALLET_KEY), 'io.one')
    assert.deepEqual(t.heard, [OWNER])
  })

  it('several: one button each, and the one pressed', async () => {
    const [a, b] = [fake('io.a'), fake('io.b')]
    const t = setup([a.found, b.found])
    t.store.start()
    await t.store.connect()
    assert.equal(t.store.get().choosing, true)
    assert.equal(a.asked.length + b.asked.length, 0)
    await t.store.open('io.b')
    assert.deepEqual([t.store.get().choosing, t.store.get().owner, t.storage.get(WALLET_KEY)], [false, OWNER, 'io.b'])
    assert.equal(a.asked.length, 0)
  })

  it('a remembered wallet comes back without asking', async () => {
    const one = fake('io.one')
    const t = setup([one.found], 'io.one')
    t.store.start()
    await settle()
    assert.equal(t.store.get().owner, OWNER)
    assert.ok(!one.asked.some((r) => r.method === 'eth_requestAccounts'))
  })

  it('a remembered wallet that no longer shares an account stays off', async () => {
    const one = fake('io.one', { accounts: [] })
    const t = setup([one.found], 'io.one')
    t.store.start()
    await settle()
    assert.equal(t.store.get().owner, null)
  })

  it('switching adds Unichain to a wallet that does not know it', async () => {
    const one = fake('io.one', { chainId: '0x1', known: false })
    const t = setup([one.found])
    t.store.start()
    await t.store.connect()
    assert.equal(t.store.get().chainId, 1)
    await t.store.switchChain()
    assert.equal(t.store.get().chainId, 130)
    const added = one.asked.find((r) => r.method === 'wallet_addEthereumChain')!.params![0] as Record<string, unknown>
    assert.deepEqual([added.chainId, added.chainName], ['0x82', 'Unichain'])
  })

  it('follows the wallet, and forgets it on disconnect', async () => {
    const one = fake('io.one')
    const t = setup([one.found])
    t.store.start()
    await t.store.connect()
    one.handlers.chainChanged!('0x1')
    assert.equal(t.store.get().chainId, 1)
    const other = `0x${'99'.repeat(20)}`
    one.handlers.accountsChanged!([other])
    assert.equal(t.store.get().owner, other)
    one.handlers.accountsChanged!([])
    assert.deepEqual([t.store.get().owner, t.storage.get(WALLET_KEY)], [null, undefined])
    await t.store.connect()
    t.store.disconnect()
    assert.deepEqual([t.store.get().owner, t.storage.get(WALLET_KEY)], [null, undefined])
    assert.deepEqual(t.heard.at(-1), null)
  })
})

describe('test_P302_repeats', () => {
  const connect = async () => {
    const one = fake('io.one')
    const t = setup([one.found])
    t.store.start()
    await t.store.connect()
    t.heard.length = 0
    return { ...t, one }
  }

  it('the same account and the same chain again, as some wallets send on unlock: nothing is heard', async () => {
    const t = await connect()
    for (const account of [OWNER, OWNER.toLowerCase(), `0x${OWNER.slice(2).toUpperCase()}`]) t.one.handlers.accountsChanged!([account])
    for (const chain of ['0x82', '0x0082']) t.one.handlers.chainChanged!(chain)
    assert.deepEqual(t.heard, [])
    assert.equal(t.store.get().owner, OWNER)
  })

  it('a real change is still heard', async () => {
    const t = await connect()
    t.one.handlers.chainChanged!('0x1')
    t.one.handlers.chainChanged!('0x82')
    const other = `0x${'99'.repeat(20)}` as Hex
    t.one.handlers.accountsChanged!([other])
    assert.deepEqual(t.heard, [OWNER, OWNER, other])
  })
})
