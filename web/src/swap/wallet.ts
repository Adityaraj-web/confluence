// The browser's wallets, found with EIP-6963 (D-73: no wallet library). The one used is remembered by name and comes
// back with `eth_accounts`, which never prompts. No React here.
import { CHAIN_ID, ENDPOINTS } from '../chain/constants.ts'
import type { Hex } from '../chain/reader.ts'
import type { Provider } from './flow.ts'

export interface WalletProvider extends Provider {
  on?(event: string, handler: (value: never) => void): void
  removeListener?(event: string, handler: (value: never) => void): void
}
export interface Found { info: { uuid: string; name: string; rdns: string }; provider: WalletProvider }

export interface WalletState {
  found: Found['info'][]
  owner: Hex | null
  chainId: number | null
  /** Several were found and one has not been picked. */
  choosing: boolean
  /** A connection was asked for and there is no wallet. */
  none: boolean
}

export interface WalletDeps {
  target: EventTarget
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  connected(provider: Provider, owner: Hex): void
  /** The account, or the network, is no longer what it was. */
  changed(owner: Hex): void
  disconnected(): void
}

export const WALLET_KEY = 'confluence.wallet'
const HEX_CHAIN = `0x${CHAIN_ID.toString(16)}`
const UNICHAIN = {
  chainId: HEX_CHAIN,
  chainName: 'Unichain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: [ENDPOINTS[2]!],
  blockExplorerUrls: ['https://uniscan.xyz'],
}

export function createWallets({ target, storage, connected, changed, disconnected }: WalletDeps) {
  const found = new Map<string, Found>()
  let current: WalletProvider | null = null
  let detach = () => {}
  let state: WalletState = { found: [], owner: null, chainId: null, choosing: false, none: false }
  const listeners = new Set<() => void>()

  const publish = (next: Partial<WalletState>) => {
    state = { ...state, ...next }
    listeners.forEach((l) => l())
  }

  const remembered = () => {
    try {
      return storage?.getItem(WALLET_KEY) ?? null
    } catch {
      return null
    }
  }
  const remember = (rdns: string | null) => {
    try {
      if (rdns) storage?.setItem(WALLET_KEY, rdns)
      else storage?.removeItem(WALLET_KEY)
    } catch {
      // No storage: the wallet is asked for again next time.
    }
  }

  function disconnect() {
    if (!current) return
    detach()
    current = null
    remember(null)
    publish({ owner: null, chainId: null, choosing: false })
    disconnected()
  }

  function follow(provider: WalletProvider) {
    const onAccounts = (accounts: Hex[]) => {
      const owner = accounts[0]
      if (!owner) return disconnect()
      // Some wallets say it again on unlock. A repeat is no change, and must not drop a press.
      if (owner.toLowerCase() === state.owner?.toLowerCase()) return
      publish({ owner })
      changed(owner)
    }
    const onChain = (chain: string) => {
      if (Number(chain) === state.chainId) return
      publish({ chainId: Number(chain) })
      if (state.owner) changed(state.owner)
    }
    const onGone = () => disconnect()
    provider.on?.('accountsChanged', onAccounts)
    provider.on?.('chainChanged', onChain)
    provider.on?.('disconnect', onGone)
    detach = () => {
      provider.removeListener?.('accountsChanged', onAccounts)
      provider.removeListener?.('chainChanged', onChain)
      provider.removeListener?.('disconnect', onGone)
    }
  }

  async function open(rdns: string, method: 'eth_requestAccounts' | 'eth_accounts' = 'eth_requestAccounts') {
    const wallet = found.get(rdns)
    if (!wallet) return
    publish({ choosing: false })
    try {
      const accounts = (await wallet.provider.request({ method })) as Hex[]
      const owner = accounts[0]
      if (!owner) return
      const chainId = Number(await wallet.provider.request({ method: 'eth_chainId' }))
      detach()
      current = wallet.provider
      follow(current)
      remember(rdns)
      publish({ owner, chainId, none: false })
      connected(current, owner)
    } catch {
      // Turned down, or the wallet failed: the page stays as it was.
    }
  }

  function announced(event: Event) {
    const wallet = (event as CustomEvent<Found>).detail
    if (!wallet?.info?.rdns || found.has(wallet.info.rdns)) return
    found.set(wallet.info.rdns, wallet)
    publish({ found: [...found.values()].map((w) => w.info), none: false })
    if (wallet.info.rdns === remembered() && !current) void open(wallet.info.rdns, 'eth_accounts')
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** Asks the wallets to announce themselves. Returns the way to stop listening. */
    start() {
      target.addEventListener('eip6963:announceProvider', announced)
      target.dispatchEvent(new Event('eip6963:requestProvider'))
      return () => target.removeEventListener('eip6963:announceProvider', announced)
    },
    async connect() {
      if (found.size === 0) return publish({ none: true })
      if (found.size > 1) return publish({ choosing: true })
      await open([...found.keys()][0]!)
    },
    open: (rdns: string) => open(rdns),
    async switchChain() {
      if (!current) return
      const change = () => current!.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: HEX_CHAIN }] })
      try {
        await change().catch(async (error: { code?: number }) => {
          if (error.code !== 4902) throw error
          await current!.request({ method: 'wallet_addEthereumChain', params: [UNICHAIN] })
          await change()
        })
        publish({ chainId: Number(await current.request({ method: 'eth_chainId' })) })
      } catch {
        // Turned down: still on the other network.
      }
    },
    disconnect,
  }
}
export type Wallets = ReturnType<typeof createWallets>
