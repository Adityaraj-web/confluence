// Every state of /swap, drawn by the page's own view from fixtures: `states.html?s=Name`. For the screenshots and the
// browser tests only; it is in neither page's build. The wallet's states are drawn here before the wallet exists (C3).
import { createRoot } from 'react-dom/client'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import type { Hex } from '../src/chain/reader.ts'
import { MAKER_OUT } from '../src/chain/status.ts'
import { useStill } from '../src/page/still.ts'
import { model, type ModelInput, type Outcome } from '../src/swap/model.ts'
import { decodeSwap, type Log } from '../src/swap/receipt.ts'
import type { Account, Holding } from '../src/swap/steps.ts'
import SwapView from '../src/swap/SwapView.tsx'
import '../src/swap/swap.css'
import receipts from '../test/fixtures/receipts.json' with { type: 'json' }
import { AT_1000, makerOut } from '../test/fixtures/lens.ts'
import { quoteShown } from '../test/fixtures/swap.ts'
import { STATES, type StateName } from './stateNames.ts'

const NOW = 1_797_900_000n
const holding = (balance: bigint, toPermit2: bigint): Holding =>
  ({ balance, toPermit2, toRouter: { amount: 0n, expiration: 0, nonce: 0 } })
const account = (over: Partial<Account> = {}): Account => ({
  block: 67_199_998n, time: NOW,
  eth: 10n ** 16n, baseFee: 500_000n, tip: 1_000_000n,
  tokens: [holding(1_000_000_000n, 1n << 200n), holding(1000n * 10n ** 18n, 1n << 200n)],
  faucet: { token: 1, amount: 1000n * 10n ** 18n, claimableAt: 0n, stocked: true },
  ...over,
})
const permitted = (balance: bigint): Holding =>
  ({ balance, toPermit2: 1n << 200n, toRouter: { amount: 1n << 159n, expiration: Number(NOW) + 86_400, nonce: 1 } })
const empty = () => account({ tokens: [holding(0n, 0n), holding(0n, 0n)] })

const swapped = decodeSwap({ logs: receipts.exactIn.receipt.logs as Log[], trader: dep.demo.trader as Hex, zeroForOne: true })!
const outcome = (sent: boolean): Outcome => ({
  ...swapped, sent, block: 67_228_041n, hash: sent ? receipts.exactIn.receipt.transactionHash : undefined,
  gasUsed: sent ? 405_254n : 407_501n, difference: 0n, tickAfter: 275995, zeroForOne: true, mode: 'in',
})

const wallet = { chainId: 130, account: dep.demo.trader }
const connected = { wallet, account: account() }
const base: ModelInput = {
  zeroForOne: true, mode: 'in', text: '1,000', quote: withFaucet(quoteShown()), recordedAt: null, wallet: null, account: null,
  pending: null, last: null, outcome: null, now: NOW,
}
const since = NOW

/** As the live quote reads it from a recorded faucet. */
function withFaucet(shown: ReturnType<typeof quoteShown>) {
  return { ...shown, answer: { ...shown.answer!, faucet: { token: 1 as const, amount: 1000n * 10n ** 18n, stocked: true } } }
}

const tooBig = { ...AT_1000, amount: 5_000_000_000n, totalIn: 1_684_281_016n }
const pastEnd = {
  ...AT_1000, amount: 1700n * 10n ** 18n, totalIn: 1_684_281_016n, totalOut: 1609843045918060772176n,
  legIn: 0n, legOut: 0n, status: 8, poolOnlyIn: 1_684_281_016n, poolOnlyOut: 1609843045918060772176n, poolExact: false,
}

const INPUTS: Record<StateName, Partial<ModelInput>> = {
  'No wallet': {},
  'Rehearsing': { pending: { kind: 'rehearsal', phase: 'running', since } },
  'Rehearsed': { outcome: outcome(false), last: { kind: 'rehearsed', baseFee: 500_000n, tip: 1_000_000n } },
  'Choose a wallet': { choices: [{ uuid: '1', name: 'Rabby Wallet', rdns: 'io.rabby' }, { uuid: '2', name: 'MetaMask', rdns: 'io.metamask' }] },
  'No wallet found': { noWallet: 'No wallet in this browser.' },
  'Wrong network': { wallet: { ...wallet, chainId: 1 }, account: account() },
  'No ETH': { wallet, account: account({ eth: 0n }) },
  'No tokens': { wallet, account: empty() },
  'Claimed today': { wallet, account: { ...empty(), faucet: { token: 1, amount: 1000n * 10n ** 18n, claimableAt: NOW + 86_000n, stocked: true } } },
  'Faucet empty': { wallet, account: { ...empty(), faucet: { token: 1, amount: 1000n * 10n ** 18n, claimableAt: 0n, stocked: false } } },
  'Reading the wallet': { wallet },
  'Permitted': { wallet, account: account({ tokens: [permitted(1_000_000_000n), holding(0n, 0n)] }) },
  'Checking': { ...connected, pending: { kind: 'swap', phase: 'running', since } },
  'Wallet not answering': { ...connected, pending: { kind: 'swap', phase: 'wallet', since }, now: since + 60n },
  'Still waiting': { ...connected, pending: { kind: 'swap', phase: 'sent', since }, now: since + 60n, hash: dep.demo.swaps.exactIn.tx },
  'Approve': { wallet, account: account({ tokens: [holding(1_000_000_000n, 0n), holding(0n, 0n)] }) },
  'Ready': connected,
  'In the wallet': { ...connected, pending: { kind: 'swap', phase: 'wallet', since } },
  'Sent': { ...connected, pending: { kind: 'swap', phase: 'sent', since }, hash: dep.demo.swaps.exactIn.tx },
  'Swapped': { ...connected, outcome: outcome(true), last: { kind: 'swapped' } },
  'Replaced': { ...connected, last: { kind: 'replaced' } },
  'Turned down': { ...connected, last: { kind: 'refused' } },
  'Price moved': { ...connected, last: { kind: 'moved' } },
  'Failed on chain': { ...connected, last: { kind: 'failed', sentence: 'The price moved past your limit.' } },
  // The longest sentences the page has.
  'Signature used': { ...connected, last: { kind: 'failed', sentence: 'Your signature was already used, and the router is permitted now. Press Swap again: your wallet asks only once. Nothing was sent.' } },
  'Maker skipped': { ...connected, last: { kind: 'failed', sentence: `${MAKER_OUT.underfunded} Nothing was sent.` } },
  'Holds less': { wallet, account: { ...empty(), faucet: null } },
  'Maker out': { quote: quoteShown('in', makerOut(AT_1000, 2)) },
  'Too much': { text: '5,000', quote: { ...quoteShown('in', tooBig, true, false), end: { true: 2_950_000_000n } } },
  'Exact output': { mode: 'out', text: '991.5499', quote: quoteShown('out') },
  'Past the end': { mode: 'out', text: '1,700', quote: quoteShown('out', pastEnd, true, false) },
}

const name = new URLSearchParams(location.search).get('s')
const state: StateName = STATES.find((s) => s === name) ?? 'No wallet'
const nothing = () => {}

export default function Gallery() {
  const { still, paused, toggle } = useStill()
  return (
    <SwapView m={model({ ...base, ...INPUTS[state] })} still={still} paused={paused} on={{
      onPay: nothing, onGet: nothing, onTidy: nothing, onFlip: nothing, onStep: nothing, onAlt: nothing,
      onConnect: nothing, onChoose: nothing, onUseAll: nothing, onPause: toggle,
    }} />
  )
}

createRoot(document.getElementById('root')!).render(<Gallery />)
