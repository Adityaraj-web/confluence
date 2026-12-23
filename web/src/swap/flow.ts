// The presses that reach a wallet: claim, approve and swap, and the wait for each receipt. No React and no DOM.
// A press takes a ticket; after every answer the ticket is checked, so a changed amount or wallet drops the press.
// The last thing before anything is sent is the wallet's own chain and account.
import { decodeErrorResult, encodeFunctionData, numberToHex } from 'viem'
import { faucetAbi } from '../abi/faucet.ts'
import { poolManagerAbi } from '../abi/poolManager.ts'
import { readAccountAt } from '../chain/accountReader.ts'
import type { Client, OneBlock } from '../chain/client.ts'
import { CHAIN_ID, POOL_MANAGER, TOKENS } from '../chain/constants.ts'
import { revertData, type Hex } from '../chain/reader.ts'
import { readSwapAt, SLOT0, tickOf, type Ask } from '../chain/swapReader.ts'
import {
  approveCall, boundFor, DEADLINE_SECONDS, permitMessage, permitTypedData, routerCall, unboundedFor, type PermitMessage,
} from './calls.ts'
import { gasLimit } from './gas.ts'
import type { Outcome } from './model.ts'
import { decodeSwap, failureWhy, outcomeSentence, WHY_SENTENCE, type Log, type Why } from './receipt.ts'
import type { Account, Last, Pending } from './steps.ts'

/** What an EIP-1193 wallet answers. */
export interface Provider { request(args: { method: string; params?: unknown[] }): Promise<unknown> }

export interface FlowState {
  owner: Hex | null
  account: Account | null
  pending: Pending | null
  last: Last | null
  outcome: Outcome | null
  /** The transaction being waited for. */
  hash: Hex | null
  /** The last swap's G, as handed to the wallet: `?debug` shows it, to compare with what the wallet says. */
  limit: bigint | null
  /** What the last claim gave, for the form to turn to it. */
  claimed: { token: 0 | 1; amount: bigint; hash: Hex } | null
}

export interface FlowDeps {
  read: OneBlock
  faucet?: Hex
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  /** Seconds, for how long something has been waited for. Nothing on the chain is dated by it. */
  clock(): bigint
  sleep(ms: number): Promise<void>
}

type Kind = 'claim' | 'approve' | 'swap'
/** A sent transaction, kept in sessionStorage so a reload goes on waiting for it (D-87). */
interface Sent {
  kind: Kind
  hash: Hex
  account: Hex
  to: Hex
  data: Hex
  zeroForOne: boolean
  mode: 'in' | 'out'
  /** What the quote on screen said when Swap was pressed. */
  quoted: string
  /** The sender's nonce: the wallet's count before sending, then the transaction's own once a node has shown it. */
  nonce?: number
}

interface Receipt { status: Hex; blockNumber: Hex; gasUsed: Hex; logs: Log[] }

export const PENDING_KEY = 'confluence.pending'
const POLL_MS = 1000
/** A replacement is believed only when the chain is this much further on and there is still no receipt, so a node
 *  whose receipts run behind its own count is not mistaken for one. */
export const REPLACED_BLOCKS = 10n
const NOTHING = 'Nothing was sent.'

/** Why a press stopped before anything was sent. */
class Stop extends Error {
  readonly last: Last | null
  constructor(last: Last | null) {
    super('stopped')
    this.last = last
  }
}
const stop = (sentence: string) => new Stop({ kind: 'failed', sentence: `${sentence} ${NOTHING}` })

const sameAccount = (a: Hex, b: Hex | null) => a.toLowerCase() === b?.toLowerCase()

const turnedDown = (error: unknown) => (error as { code?: number })?.code === 4001

function claimSentence(data: Hex): string {
  try {
    const { errorName } = decodeErrorResult({ abi: faucetAbi, data })
    if (errorName === 'TooSoon') return 'You’ve already had today’s test tokens.'
    if (errorName === 'Empty') return 'The faucet is empty right now.'
  } catch {
    // Not one of the faucet's errors.
  }
  return 'The faucet refused the claim.'
}

export function createFlow({ read, faucet, storage, clock, sleep }: FlowDeps) {
  let provider: Provider | null = null
  let state: FlowState = { owner: null, account: null, pending: null, last: null, outcome: null, hash: null, claimed: null, limit: null }
  let ticket = 0
  /** The wallet has the transaction: nothing on the page can take it back. */
  let sending = false
  /** No read older than this block is shown: the last receipt's. */
  let floor = 0n
  let asked: Ask | null = null
  const listeners = new Set<() => void>()

  const publish = (next: Partial<FlowState>) => {
    state = { ...state, ...next }
    listeners.forEach((l) => l())
  }

  const keep = (sent: Sent | null) => {
    try {
      if (sent) storage?.setItem(PENDING_KEY, JSON.stringify(sent))
      else storage?.removeItem(PENDING_KEY)
    } catch {
      // A browser with no storage: a reload forgets the wait.
    }
  }

  const kept = (): Sent | null => {
    try {
      const text = storage?.getItem(PENDING_KEY)
      return text ? (JSON.parse(text) as Sent) : null
    } catch {
      return null
    }
  }

  const readAccount = async (owner: Hex) =>
    (await read((client, block) => readAccountAt(client, block, owner, faucet))).value

  async function refresh() {
    const { owner } = state
    if (!owner) return
    try {
      const account = await readAccount(owner)
      if (owner === state.owner && account.block >= floor) publish({ account })
    } catch {
      // The last reading stays.
    }
  }

  const receiptOf = async (client: Client, hash: Hex) =>
    (await client.request({ method: 'eth_getTransactionReceipt', params: [hash] })) as unknown as Receipt | null

  const countOf = async (client: Client, account: Hex, tag: Hex | 'pending') =>
    Number(await client.request({ method: 'eth_getTransactionCount', params: [account, tag] }))

  /** The nonce the next transaction should get. The wallet knows its own queue; a node may know more. Too high only
   *  means a replacement goes unnoticed, so the higher of the two. */
  async function nextNonce(account: Hex): Promise<number | undefined> {
    const counts = await Promise.all([
      provider!.request({ method: 'eth_getTransactionCount', params: [account, 'pending'] }).then(Number, () => NaN),
      read((client) => countOf(client, account, 'pending')).then((r) => r.value, () => NaN),
    ])
    const known = counts.filter(Number.isInteger)
    return known.length ? Math.max(...known) : undefined
  }

  /** The receipt, or null once the transaction has been replaced or cancelled: the account's nonce has passed its own
   *  and, `REPLACED_BLOCKS` later, there is still no receipt. */
  async function waitFor(sent: Sent): Promise<{ receipt: Receipt } | { replacedBy: bigint }> {
    let own = false
    /** The block at which the nonce was first seen to have passed. */
    let passed: bigint | undefined
    for (;;) {
      await sleep(POLL_MS)
      const receipt = await read((client) => receiptOf(client, sent.hash)).then((r) => r.value, () => null)
      if (receipt) return { receipt }
      if (!own) {
        const tx = await read(async (client) =>
          (await client.request({ method: 'eth_getTransactionByHash', params: [sent.hash] })) as { nonce: Hex } | null)
          .then((r) => r.value, () => null)
        if (tx) {
          own = true
          sent = { ...sent, nonce: Number(tx.nonce) }
          keep(sent)
        }
      }
      const { nonce } = sent
      if (nonce === undefined) continue
      // The count at a named block, then the receipt again, from the same endpoint.
      const look = await read(async (client, block) => {
        if (await countOf(client, sent.account, numberToHex(block)) <= nonce) return { passed: false as const }
        return { passed: true as const, receipt: await receiptOf(client, sent.hash) }
      }).catch(() => null)
      if (!look) continue
      if (!look.value.passed) passed = undefined
      else if (look.value.receipt) return { receipt: look.value.receipt }
      else if (passed === undefined) passed = look.block
      else if (look.block >= passed + REPLACED_BLOCKS) return { replacedBy: look.block }
    }
  }

  /** Waits for the receipt, then for the reads to reach its block, and says what happened. */
  async function follow(sent: Sent) {
    const end = await waitFor(sent)
    if ('replacedBy' in end) {
      floor = end.replacedBy > floor ? end.replacedBy : floor
      keep(null)
      publish({ pending: null, hash: null, last: { kind: 'replaced' } })
      await refresh()
      return
    }
    const { receipt } = end
    const landed = BigInt(receipt.blockNumber)
    floor = landed > floor ? landed : floor
    for (;;) {
      try {
        const done = await settle(sent, receipt, landed)
        if (done) return
      } catch {
        // No endpoint answered; the receipt is in hand, so only the reads are waited for.
      }
      await sleep(POLL_MS)
    }
  }

  /** False while the reads are still behind the receipt's block. */
  async function settle(sent: Sent, receipt: Receipt, landed: bigint): Promise<boolean> {
    const at = await read(async (client, block) => {
      if (block < landed) return null
      const owner = state.owner
      const [account, slot0] = await Promise.all([
        owner ? readAccountAt(client, block, owner, faucet) : null,
        client.request({
          method: 'eth_call',
          params: [{ to: POOL_MANAGER, data: encodeFunctionData({ abi: poolManagerAbi, functionName: 'extsload', args: [SLOT0] }) }, numberToHex(block)],
        }),
      ])
      return { owner, account, tick: tickOf(slot0 as Hex) }
    })
    if (!at.value) return false

    const done: Partial<FlowState> = { pending: null, hash: null, last: null }
    if (at.value.account && at.value.owner === state.owner) done.account = at.value.account
    if (receipt.status !== '0x1') done.last = { kind: 'failed', sentence: await whyFailed(sent, landed), hash: sent.hash }
    else if (sent.kind === 'claim') done.claimed = claimedIn(sent, receipt)
    else if (sent.kind === 'swap') {
      const swapped = decodeSwap({ logs: receipt.logs, trader: sent.account, zeroForOne: sent.zeroForOne })
      if (swapped) {
        done.outcome = {
          ...swapped, sent: true, block: landed, hash: sent.hash, gasUsed: BigInt(receipt.gasUsed),
          difference: (sent.mode === 'in' ? swapped.got : swapped.paid) - BigInt(sent.quoted),
          tickAfter: at.value.tick, zeroForOne: sent.zeroForOne, mode: sent.mode,
        }
        done.last = { kind: 'swapped' }
      }
    }
    keep(null)
    publish(done)
    return true
  }

  function claimedIn(sent: Sent, receipt: Receipt): FlowState['claimed'] {
    for (const token of [0, 1] as const) {
      const log = receipt.logs.find((l) =>
        l.address.toLowerCase() === TOKENS[token].address.toLowerCase() && l.topics.length === 3
        && `0x${l.topics[2]!.slice(-40)}`.toLowerCase() === sent.account.toLowerCase())
      if (log) return { token, amount: BigInt(log.data), hash: sent.hash }
    }
    return null
  }

  /** A receipt carries no reason: the same call is asked again on the block before, then on its own. */
  async function whyFailed(sent: Sent, landed: bigint): Promise<string> {
    let data: Hex | undefined
    for (const block of [landed - 1n, landed]) {
      try {
        await read((client) => client.request({
          method: 'eth_call', params: [{ from: sent.account, to: sent.to, data: sent.data }, numberToHex(block)],
        }))
      } catch (error) {
        data = revertData(error)
        if (data) break
      }
    }
    if (sent.kind === 'claim' && data) return claimSentence(data)
    return WHY_SENTENCE[failureWhy(data)]
  }

  /** The last thing before sending: the wallet is still on Unichain, on the same account. */
  async function stillSame(mine: number, owner: Hex) {
    const [chain, accounts] = await Promise.all([
      provider!.request({ method: 'eth_chainId' }) as Promise<Hex>,
      provider!.request({ method: 'eth_accounts' }) as Promise<Hex[]>,
    ])
    live(mine)
    if (Number(chain) !== CHAIN_ID) throw stop('Your wallet is on another network.')
    if (accounts[0]?.toLowerCase() !== owner.toLowerCase()) throw stop('Your wallet changed accounts.')
  }

  const live = (mine: number) => {
    if (mine !== ticket) throw new Stop(null)
  }

  const phase = (kind: Kind, to: Pending['phase']) => publish({ pending: { kind, phase: to, since: clock() } })

  /** The last reads before sending, in this order: the nonce, then the wallet's chain and account. */
  async function beforeSend(mine: number, owner: Hex) {
    const nonce = await nextNonce(owner)
    live(mine)
    await stillSame(mine, owner)
    return nonce
  }

  async function send(sent: Omit<Sent, 'hash'>, gas?: bigint) {
    phase(sent.kind, 'wallet')
    sending = true
    if (gas !== undefined) publish({ limit: gas })
    let hash: Hex
    try {
      hash = (await provider!.request({
        method: 'eth_sendTransaction',
        params: [{ from: sent.account, to: sent.to, data: sent.data, value: '0x0', ...(gas === undefined ? {} : { gas: numberToHex(gas) }) }],
      })) as Hex
    } catch (error) {
      throw new Stop(turnedDown(error)
        ? { kind: 'refused' }
        : { kind: 'failed', sentence: 'Your wallet answered with an error. Check it before trying again.' })
    }
    const whole = { ...sent, hash }
    keep(whole)
    publish({ pending: { kind: sent.kind, phase: 'sent', since: clock() }, hash })
    await follow(whole)
  }

  /** One press at a time, and none while a transaction is out. */
  async function press(kind: Kind, run: (mine: number, owner: Hex) => Promise<void>) {
    const { owner } = state
    if (state.pending || !provider || !owner) return
    const mine = ++ticket
    sending = false
    publish({ last: null, outcome: null, claimed: null, pending: { kind, phase: 'running', since: clock() } })
    try {
      await run(mine, owner)
    } catch (error) {
      // A dropped press has already been cleared by what dropped it.
      if (mine !== ticket) return
      const last: Last | null = error instanceof Stop
        ? error.last
        : { kind: 'failed', sentence: `Unichain didn’t answer. ${NOTHING}` }
      publish({ pending: null, hash: null, last })
    } finally {
      if (mine === ticket) sending = false
    }
  }

  /** A simple call of the pay token or the faucet: asked first as an `eth_call`, then sent. */
  async function simple(kind: 'claim' | 'approve', mine: number, owner: Hex, call: { to: Hex; data: Hex }, zeroForOne: boolean) {
    const refusal = await read(async (client, block) => {
      try {
        await client.request({ method: 'eth_call', params: [{ from: owner, ...call }, numberToHex(block)] })
        return null
      } catch (error) {
        const data = revertData(error)
        if (!data) throw error
        return data
      }
    })
    live(mine)
    if (refusal.value) throw stop(kind === 'claim' ? claimSentence(refusal.value) : 'The token refused the approval.')
    const nonce = await beforeSend(mine, owner)
    await send({ kind, account: owner, ...call, zeroForOne, mode: 'in', quoted: '0', nonce })
  }

  /** What a reverted estimate or rehearsal means for the visitor. After a refused signature the allowance is read
   *  again: whoever sent it first left the router permitted (D-87). */
  async function reverted(why: Why, mine: number, owner: Hex, pay: 0 | 1, need: bigint): Promise<Stop> {
    if (why === 'bound') return new Stop({ kind: 'moved' })
    if (why === 'permit' || why === 'allowance') {
      const account = await readAccount(owner)
      live(mine)
      publish({ account })
      const { toRouter } = account.tokens[pay]
      if (toRouter.amount >= need && BigInt(toRouter.expiration) > account.time)
        return stop('Your signature was already used, and the router is permitted now. Press Swap again: your wallet asks only once.')
    }
    return stop(WHY_SENTENCE[why])
  }

  async function swapPress(mine: number, owner: Hex, ask: Ask, quoted: bigint, shownMaker: boolean) {
    const { amount, mode, zeroForOne } = ask
    const pay = zeroForOne ? 0 : 1
    const bound = boundFor(mode, quoted)
    const need = mode === 'in' ? amount : bound

    const account = await readAccount(owner)
    live(mine)
    const { toRouter } = account.tokens[pay]
    let permit: { message: PermitMessage; signature: Hex } | undefined
    // Missing, or about to lapse.
    if (toRouter.amount < need || BigInt(toRouter.expiration) <= account.time + 60n) {
      const message = permitMessage(TOKENS[pay].address, toRouter.nonce, account.time)
      phase('swap', 'wallet')
      let signature: Hex
      try {
        signature = (await provider!.request({
          method: 'eth_signTypedData_v4',
          params: [owner, JSON.stringify(permitTypedData(message), (_, v) => (typeof v === 'bigint' ? v.toString() : v))],
        })) as Hex
      } catch (error) {
        live(mine)
        throw turnedDown(error) ? new Stop({ kind: 'refused' }) : stop('Your wallet did not sign.')
      }
      live(mine)
      permit = { message, signature }
      phase('swap', 'running')
    }

    // The quote, both estimates and the rehearsal stand on one block of one endpoint (D-87).
    const { value: ready } = await read(async (client, block) => {
      const fresh = await readSwapAt(client, block, ask)
      if (fresh.lens.planCode === 6) throw new Error('the Lens ran out of gas')
      if (!fresh.quoter.ok) return { kind: 'moved' as const }
      if (mode === 'in' ? fresh.quoter.amount < bound : fresh.quoter.amount > bound) return { kind: 'moved' as const }
      // Dated after the signature, from this block.
      const deadline = fresh.timestamp + DEADLINE_SECONDS
      const call = routerCall({ mode, zeroForOne, amount, bound, deadline, permit })
      const unbounded = routerCall({ mode, zeroForOne, amount, bound: unboundedFor(mode), deadline, permit })
      const estimate = async (c: { to: Hex; data: Hex }) => BigInt(
        (await client.request({ method: 'eth_estimateGas', params: [{ from: owner, ...c }, numberToHex(block)] })) as Hex)
      try {
        const [estBounded, estUnbounded] = [await estimate(call), await estimate(unbounded)]
        const gas = gasLimit(estBounded, estUnbounded, fresh.lens.minHookGas)
        const [{ calls: [run] }] = (await client.request({
          method: 'eth_simulateV1',
          params: [{ blockStateCalls: [{ calls: [{ from: owner, ...call, gas: numberToHex(gas) }] }], validation: false }, numberToHex(block)],
        } as never)) as [{ calls: [{ status: Hex; returnData: Hex; logs: Log[]; error?: { data?: Hex } }] }]
        if (run.status !== '0x1')
          return { kind: 'reverted' as const, why: failureWhy(run.returnData !== '0x' ? run.returnData : run.error?.data) }
        const swapped = decodeSwap({ logs: run.logs, trader: owner, zeroForOne })
        if (!swapped) throw new Error('the simulated swap left no ConfluenceSwap')
        // A maker on the screen or in this block's quote, and none in the run: never sent without a word.
        const hadMaker = shownMaker || fresh.lens.legs.some((l) => l.status === 0)
        if (hadMaker && !swapped.legs.some((l) => l.status === 0))
          return { kind: 'skipped' as const, sentence: outcomeSentence(swapped.legs) || 'The maker is out of this swap.' }
        return { kind: 'ready' as const, call, gas }
      } catch (error) {
        const data = revertData(error)
        if (!data) throw error
        return { kind: 'reverted' as const, why: failureWhy(data) }
      }
    })
    live(mine)
    if (ready.kind === 'moved') throw new Stop({ kind: 'moved' })
    if (ready.kind === 'skipped') throw stop(ready.sentence)
    if (ready.kind === 'reverted') throw await reverted(ready.why, mine, owner, pay, need)
    const nonce = await beforeSend(mine, owner)
    await send({ kind: 'swap', account: owner, ...ready.call, zeroForOne, mode, quoted: quoted.toString(), nonce }, ready.gas)
  }

  /** Drops a press that has not reached the wallet's send. */
  function drop(sentence: string | null) {
    if (!state.pending || state.pending.phase === 'sent' || sending) return
    ticket++
    publish({ pending: null, hash: null, last: sentence ? { kind: 'failed', sentence: `${sentence} ${NOTHING}` } : null })
  }

  // A wait that a reload interrupted goes on.
  const waiting = kept()
  if (waiting) {
    sending = true
    state = { ...state, hash: waiting.hash, pending: { kind: waiting.kind, phase: 'sent', since: clock() } }
    void follow(waiting)
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async connect(wallet: Provider, owner: Hex) {
      provider = wallet
      if (!sameAccount(owner, state.owner)) publish({ owner, account: null })
      await refresh()
    },
    disconnect() {
      drop('Your wallet disconnected.')
      provider = null
      publish({ owner: null, account: null, ...(state.pending ? {} : { last: null, outcome: null }) })
    },
    /** The wallet said something changed: its account, or its network. */
    walletChanged(owner: Hex | null) {
      drop('Your wallet changed.')
      if (!owner) return this.disconnect()
      if (!sameAccount(owner, state.owner)) publish({ owner, account: null, ...(state.pending ? {} : { last: null, outcome: null }) })
      void refresh()
    },
    /** What is typed now. A result belongs to the amount it was for. */
    changed(ask: Ask | null) {
      if (ask === asked || (ask && asked && ask.amount === asked.amount && ask.mode === asked.mode && ask.zeroForOne === asked.zeroForOne))
        return
      asked = ask
      drop(null)
      if (!state.pending && (state.last || state.outcome)) publish({ last: null, outcome: null })
    },
    /** Another press (a rehearsal) takes the screen. */
    clear() {
      if (!state.pending && (state.last || state.outcome)) publish({ last: null, outcome: null })
    },
    refresh,
    claim: () => press('claim', (mine, owner) =>
      simple('claim', mine, owner, { to: faucet!, data: encodeFunctionData({ abi: faucetAbi, functionName: 'claim' }) }, true)),
    approve: (zeroForOne: boolean) => press('approve', (mine, owner) =>
      simple('approve', mine, owner, approveCall(TOKENS[zeroForOne ? 0 : 1].address), zeroForOne)),
    swap(ask: Ask, quoted: bigint, shownMaker: boolean) {
      asked = ask
      return press('swap', (mine, owner) => swapPress(mine, owner, ask, quoted, shownMaker))
    },
  }
}
export type Flow = ReturnType<typeof createFlow>
