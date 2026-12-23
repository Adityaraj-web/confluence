// The presses that reach a wallet: claim, approve and swap. The wallet and the node are scripted, so every way of
// stopping can be checked for one thing: nothing was sent.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  decodeAbiParameters, decodeFunctionData, encodeErrorResult, hexToNumber, numberToHex, parseAbiParameters,
  toFunctionSelector,
} from 'viem'
import { faucetAbi } from '../src/abi/faucet.ts'
import { universalRouterAbi } from '../src/abi/universalRouter.ts'
import { atOneBlock } from '../src/chain/client.ts'
import { TOKENS, UNIVERSAL_ROUTER } from '../src/chain/constants.ts'
import type { Hex } from '../src/chain/reader.ts'
import type { Ask } from '../src/chain/swapReader.ts'
import { createFlow, PENDING_KEY } from '../src/swap/flow.ts'
import { createWallets } from '../src/swap/wallet.ts'
import { AT_1000, encodeLens, makerOut } from './fixtures/lens.ts'
import {
  answer, BLOCK_TIME, TEST_FAUCET, walletState, type Seen, type WalletState, type World,
} from './fixtures/rpc.ts'
import { swapLogs } from './fixtures/swapLogs.ts'

const OWNER: Hex = '0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC'
const HASH: Hex = `0x${'12'.repeat(32)}`
const ASK: Ask = { amount: 1_000_000_000n, mode: 'in', zeroForOne: true }
const MUMB = 1000n * 10n ** 18n
const revertOf = (signature: string): Hex => toFunctionSelector(signature)

const APPROVED = () => walletState({
  balance: [5_000_000_000n, 0n], toPermit2: [1n << 255n, 0n],
  estimate: (data) => (bounded(data) ? 1_448_072n : 408_469n),
})
/** Whether the router's exact-input call carries a bound (TAKE_ALL's least): the second estimate does not. */
function bounded(data: Hex): boolean {
  const [, inputs] = decodeFunctionData({ abi: universalRouterAbi, data }).args
  const [, params] = decodeAbiParameters(parseAbiParameters('bytes,bytes[]'), inputs.at(-1)!)
  return decodeAbiParameters(parseAbiParameters('address,uint256'), params[2]!)[1] !== 0n
}

interface Script {
  state: WalletState
  head: bigint
  /** The wallet's answers. */
  chainId: Hex
  accounts: Hex[]
  sent: { from: string; to: string; data: Hex; gas?: Hex }[]
  signed: string[]
  asked: string[]
  log: Seen[]
  /** What the quoter answers, a revert for the router, and a prompt the visitor turns down. */
  quoted: bigint
  /** The maker’s leg status, in the Lens’s answer and the run’s event. */
  maker: number
  swapReverts?: Hex
  refuse?: string
  /** What the wallet counts as this account's next nonce. */
  walletNonce: number
  mine(status?: '0x1' | '0x0'): void
}

function setup(state = APPROVED(), { storage = new Map<string, string>(), head = 67_200_000n } = {}) {
  const s: Script = {
    state, head, chainId: '0x82', accounts: [OWNER], sent: [], signed: [], asked: [], log: [], quoted: AT_1000.totalOut,
    walletNonce: state.nonce, maker: 0, mine: () => {},
  }
  const world: World = {
    lens: () => encodeLens(s.maker ? makerOut(AT_1000, s.maker) : AT_1000),
    quoter: () => ({ out: s.quoted }),
    slot0: () => ({ sqrtPriceX96: 1n << 96n, tick: 276104 }),
    wallet: () => s.state,
    swap: () => s.swapReverts
      ? { revert: s.swapReverts }
      : {
          logs: swapLogs({
            trader: OWNER, zeroForOne: true, paid: ASK.amount, got: AT_1000.totalOut,
            legIn: s.maker ? 0n : AT_1000.legIn, legOut: s.maker ? 0n : AT_1000.legOut, status: s.maker,
          }),
          gasUsed: 405_254n,
        },
  }
  const fetchFn: typeof fetch = async (_, init) => {
    const { id, method, params } = JSON.parse(String(init!.body))
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...answer(world, s.head, method, params ?? [], s.log) }),
      { headers: { 'content-type': 'application/json' } })
  }
  const provider = {
    async request({ method, params }: { method: string; params?: unknown[] }) {
      s.asked.push(method)
      if (method === s.refuse) throw Object.assign(new Error('User rejected'), { code: 4001 })
      if (method === 'eth_chainId') return s.chainId
      if (method === 'eth_accounts') return s.accounts
      if (method === 'eth_getTransactionCount') return numberToHex(s.walletNonce)
      if (method === 'eth_signTypedData_v4') {
        s.signed.push(params![1] as string)
        return `0x${'ab'.repeat(65)}`
      }
      if (method === 'eth_sendTransaction') {
        s.sent.push(params![0] as Script['sent'][number])
        return HASH
      }
      throw new Error(`the wallet was asked for ${method}`)
    },
  }
  s.mine = (status = '0x1') => {
    s.head += 3n
    s.state.receipts[HASH] = {
      transactionHash: HASH, status, blockNumber: numberToHex(s.head), gasUsed: numberToHex(405_254n),
      logs: swapLogs({
        trader: OWNER, zeroForOne: true, paid: ASK.amount, got: AT_1000.totalOut,
        legIn: AT_1000.legIn, legOut: AT_1000.legOut, status: 0,
      }),
    }
    s.head += 2n
  }
  const waiting: (() => void)[] = []
  const flow = createFlow({
    read: atOneBlock({ urls: ['http://node'], fetchFn }),
    faucet: TEST_FAUCET,
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => void storage.set(k, v),
      removeItem: (k) => void storage.delete(k),
    },
    // A clock far from the chain's: nothing dated may come from it.
    clock: () => 5n,
    sleep: () => new Promise<void>((done) => void waiting.push(done)),
  })
  /** Lets the receipt's poll run until `done`. */
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) {
      waiting.splice(0).forEach((w) => w())
      await new Promise((r) => setTimeout(r, 5))
    }
    assert.ok(done(), 'never happened')
  }
  return { s, flow, provider, storage, until }
}

async function connected(state?: WalletState) {
  const t = setup(state)
  await t.flow.connect(t.provider, OWNER)
  return t
}
/** As the page presses it: the quote on screen had the maker’s leg. */
const swap = (t: ReturnType<typeof setup>) => t.flow.swap(ASK, AT_1000.totalOut, true)
const call = (t: ReturnType<typeof setup>) => {
  const { args } = decodeFunctionData({ abi: universalRouterAbi, data: t.s.sent[0]!.data })
  return { commands: args[0], deadline: args[2] }
}

describe('test_P302_account', () => {
  it('reads the wallet at one block, with that block’s time', async () => {
    const t = await connected()
    const a = t.flow.get().account!
    assert.equal(a.block, t.s.head - 2n)
    assert.equal(a.time, BLOCK_TIME)
    assert.equal(a.eth, 10n ** 16n)
    assert.equal(a.tokens[0].balance, 5_000_000_000n)
    assert.deepEqual(a.faucet, { token: 1, amount: MUMB, claimableAt: 0n, stocked: true })
    assert.equal(new Set(t.s.log.filter((r) => r.method === 'eth_call').map((r) => r.block)).size, 1)
  })
})

describe('test_P302_send', () => {
  it('claim: simulated, checked, sent to the faucet with the wallet’s own gas, and followed', async () => {
    const t = await connected(walletState())
    const done = t.flow.claim()
    await t.until(() => t.s.sent.length === 1)
    assert.deepEqual(t.s.asked.slice(-3, -1).sort(), ['eth_accounts', 'eth_chainId'])
    assert.equal(t.s.sent[0]!.to, TEST_FAUCET)
    assert.equal(t.s.sent[0]!.gas, undefined)
    assert.equal(decodeFunctionData({ abi: faucetAbi, data: t.s.sent[0]!.data }).functionName, 'claim')
    assert.equal(t.flow.get().pending?.phase, 'sent')
    assert.ok(t.storage.get(PENDING_KEY))
    t.s.state.balance = [0n, MUMB]
    t.s.mine()
    await t.until(() => t.flow.get().pending === null)
    await done
    assert.equal(t.flow.get().account!.tokens[1].balance, MUMB)
    assert.equal(t.storage.get(PENDING_KEY), undefined)
  })

  it('approve: to the pay token, for Permit2, at the maximum', async () => {
    const t = await connected(walletState({ balance: [5_000_000_000n, 0n] }))
    void t.flow.approve(true)
    await t.until(() => t.s.sent.length === 1)
    assert.equal(t.s.sent[0]!.to, TOKENS[0].address)
    assert.ok(t.s.sent[0]!.data.endsWith('f'.repeat(64)))
  })

  it('swap: a signature, then G = max(est_bounded, minHookGas + est_unbounded), dated by the chain', async () => {
    const t = await connected()
    const done = swap(t)
    await t.until(() => t.s.sent.length === 1)
    assert.equal(t.s.signed.length, 1)
    const signed = JSON.parse(t.s.signed[0]!)
    assert.equal(signed.message.sigDeadline, String(BLOCK_TIME + 1800n))
    assert.equal(t.s.sent[0]!.to, UNIVERSAL_ROUTER)
    assert.equal(hexToNumber(t.s.sent[0]!.gas!), 2_151_859 + 408_469)
    assert.deepEqual(call(t), { commands: '0x0a10', deadline: BLOCK_TIME + 1200n })
    // Both estimates and the rehearsal at one block.
    const pinned = t.s.log.filter((r) => r.method === 'eth_estimateGas' || r.method === 'eth_simulateV1')
    assert.equal(pinned.length, 3)
    assert.equal(new Set(pinned.map((r) => r.block)).size, 1)
    t.s.mine()
    await t.until(() => t.flow.get().pending === null)
    await done
    const { outcome, last } = t.flow.get()
    assert.equal(last?.kind, 'swapped')
    assert.deepEqual([outcome!.sent, outcome!.hash, outcome!.got, outcome!.difference], [true, HASH, AT_1000.totalOut, 0n])
  })

  it('the router already permitted: no signature, one command', async () => {
    const state = APPROVED()
    state.toRouter[0] = { amount: 1n << 159n, expiration: Number(BLOCK_TIME) + 86_400, nonce: 1 }
    const t = await connected(state)
    void swap(t)
    await t.until(() => t.s.sent.length === 1)
    assert.equal(t.s.signed.length, 0)
    assert.equal(call(t).commands, '0x10')
  })

  it('stays pending until the reads are at or past the receipt’s block', async () => {
    const t = await connected()
    void swap(t)
    await t.until(() => t.s.sent.length === 1)
    t.s.mine()
    // The reads run two blocks behind the head, and the head has not moved on.
    t.s.head -= 2n
    await t.until(() => t.s.log.filter((r) => r.method === 'eth_getTransactionReceipt').length >= 1)
    for (let i = 0; i < 5; i++) await t.until(() => true)
    assert.equal(t.flow.get().pending?.phase, 'sent')
    t.s.head += 2n
    await t.until(() => t.flow.get().pending === null)
  })
})

describe('test_P302_nothingSent', () => {
  const nothing = (t: ReturnType<typeof setup>) => {
    assert.equal(t.s.sent.length, 0, 'sent something')
    assert.equal(t.flow.get().pending, null)
    return t.flow.get().last!
  }

  it('the signature turned down', async () => {
    const t = await connected()
    t.s.refuse = 'eth_signTypedData_v4'
    await swap(t)
    assert.equal(nothing(t).kind, 'refused')
  })

  it('the maker on screen is out by the press: not sent, though the price is within the limit', async () => {
    const t = await connected()
    t.s.maker = 2
    await swap(t)
    const last = nothing(t)
    assert.match(last.kind === 'failed' ? last.sentence : '', /maker.*Nothing was sent/i)
  })

  it('a screen without the maker sends without it', async () => {
    const t = await connected()
    t.s.maker = 2
    void t.flow.swap(ASK, AT_1000.totalOut, false)
    await t.until(() => t.s.sent.length === 1)
  })

  it('the price moved past the limit', async () => {
    const t = await connected()
    t.s.quoted = (AT_1000.totalOut * 99n) / 100n
    await swap(t)
    assert.equal(nothing(t).kind, 'moved')
  })

  it('the rehearsal fails', async () => {
    const t = await connected()
    t.s.swapReverts = revertOf('TransactionDeadlinePassed()')
    await swap(t)
    const last = nothing(t)
    assert.equal(last.kind, 'failed')
    assert.match(last.kind === 'failed' ? last.sentence : '', /deadline passed.*Nothing was sent/i)
  })

  it('the wallet on another network at the last moment', async () => {
    const t = await connected()
    t.s.chainId = '0x1'
    await swap(t)
    assert.match((nothing(t) as { sentence: string }).sentence, /another network/)
    await t.flow.claim()
    await t.flow.approve(true)
    nothing(t)
  })

  it('another account at the last moment', async () => {
    const t = await connected()
    t.s.accounts = [`0x${'99'.repeat(20)}`]
    await swap(t)
    assert.match((nothing(t) as { sentence: string }).sentence, /changed accounts/)
  })

  it('a wallet event while signing: the late signature is thrown away', async () => {
    const t = await connected()
    const { request } = t.provider
    t.provider.request = async (args) => {
      if (args.method === 'eth_signTypedData_v4') t.flow.walletChanged(OWNER)
      return request(args)
    }
    await swap(t)
    assert.equal(nothing(t).kind, 'failed')
  })

  it('the amount changed while checking: the press is dropped', async () => {
    const t = await connected()
    const done = swap(t)
    t.flow.changed({ ...ASK, amount: 2_000_000_000n })
    await done
    assert.equal(t.s.sent.length, 0)
    assert.equal(t.s.signed.length, 0)
  })

  it('claim turned down by the faucet’s own rule: no wallet prompt at all', async () => {
    const state = walletState()
    state.faucet.claimRevert = encodeErrorResult({ abi: faucetAbi, errorName: 'TooSoon', args: [BLOCK_TIME + 60n] })
    const t = await connected(state)
    await t.flow.claim()
    assert.match((nothing(t) as { sentence: string }).sentence, /already had today’s/)
    t.s.state.faucet.claimRevert = encodeErrorResult({ abi: faucetAbi, errorName: 'Empty', args: [TOKENS[1].address] })
    await t.flow.claim()
    assert.match((nothing(t) as { sentence: string }).sentence, /empty/)
  })
})

describe('test_P302_permitRetry', () => {
  it('someone used the signature first: the next press needs none', async () => {
    const state = APPROVED()
    const used = encodeErrorResult({
      abi: [{ type: 'error', name: 'ExecutionFailed', inputs: [{ name: 'i', type: 'uint256' }, { name: 'e', type: 'bytes' }] }],
      errorName: 'ExecutionFailed', args: [0n, revertOf('InvalidNonce()')],
    })
    let taken = false
    state.estimate = (data) => {
      if (taken) return bounded(data) ? 1_448_072n : 408_469n
      // Their transaction landed between the signature and this estimate.
      taken = true
      state.toRouter[0] = { amount: 1n << 159n, expiration: Number(BLOCK_TIME) + 86_400, nonce: 1 }
      return { revert: used }
    }
    const t = await connected(state)
    await swap(t)
    assert.equal(t.s.sent.length, 0)
    assert.match((t.flow.get().last as { sentence: string }).sentence, /already used.*asks only once/)
    assert.equal(t.flow.get().account!.tokens[0].toRouter.amount, 1n << 159n)
    void swap(t)
    await t.until(() => t.s.sent.length === 1)
    assert.equal(t.s.signed.length, 1, 'signed again')
    assert.equal(call(t).commands, '0x10')
  })
})

describe('test_P302_pendingKept', () => {
  it('a reload resumes the wait and offers no second send', async () => {
    const first = await connected()
    void swap(first)
    await first.until(() => first.s.sent.length === 1)

    const again = setup(APPROVED(), { storage: first.storage, head: first.s.head })
    await again.flow.connect(again.provider, OWNER)
    assert.deepEqual([again.flow.get().pending?.kind, again.flow.get().pending?.phase], ['swap', 'sent'])
    await again.flow.claim()
    await again.flow.approve(true)
    await swap(again)
    assert.equal(again.s.sent.length, 0)
    again.s.mine()
    await again.until(() => again.flow.get().pending === null)
    assert.equal(again.flow.get().outcome?.got, AT_1000.totalOut)
    assert.equal(again.storage.get(PENDING_KEY), undefined)
  })
})

const REPLACED = 'replaced'
/** Blocks pass while the receipt is polled. */
async function blocks(t: ReturnType<typeof setup>, n: number) {
  for (let i = 0; i < n; i++) {
    t.s.head += 1n
    const polls = t.s.log.filter((r) => r.method === 'eth_getTransactionReceipt').length
    await t.until(() => t.flow.get().pending === null || t.s.log.filter((r) => r.method === 'eth_getTransactionReceipt').length > polls)
  }
}

describe('test_P302_replaced', () => {
  const presses = {
    claim: [() => walletState(), (t: ReturnType<typeof setup>) => t.flow.claim()],
    approve: [() => walletState({ balance: [5_000_000_000n, 0n] }), (t: ReturnType<typeof setup>) => t.flow.approve(true)],
    swap: [APPROVED, swap],
  } as const

  for (const [kind, [state, press]] of Object.entries(presses)) {
    it(`${kind}: the nonce has passed and there is no receipt: unlock, say so, refresh`, async () => {
      const t = await connected(state())
      void press(t)
      await t.until(() => t.s.sent.length === 1)
      t.s.state.nonce = 8
      t.s.state.balance = [1n, 2n]
      await blocks(t, 20)
      const { pending, last, hash, account } = t.flow.get()
      assert.deepEqual([pending, last?.kind, hash], [null, REPLACED, null])
      assert.equal(t.storage.get(PENDING_KEY), undefined)
      await t.until(() => t.flow.get().account!.tokens[1].balance === 2n)
      assert.ok(account)
    })

    it(`${kind}: after a reload`, async () => {
      const first = await connected(state())
      void press(first)
      await first.until(() => first.s.sent.length === 1)
      const again = setup(state(), { storage: first.storage, head: first.s.head })
      again.s.state.nonce = 8
      await again.flow.connect(again.provider, OWNER)
      await blocks(again, 20)
      assert.equal(again.flow.get().last?.kind, REPLACED)
      assert.equal(again.flow.get().pending, null)
    })
  }

  const sentSwap = async () => {
    const t = await connected()
    void swap(t)
    await t.until(() => t.s.sent.length === 1)
    return t
  }

  it('a node whose receipts lag behind its count: the receipt comes, and nothing was called replaced', async () => {
    const t = await sentSwap()
    t.s.state.nonce = 8
    await blocks(t, 5)
    assert.equal(t.flow.get().pending?.phase, 'sent')
    t.s.mine()
    await t.until(() => t.flow.get().pending === null)
    assert.equal(t.flow.get().last?.kind, 'swapped')
  })

  it('a node that stands still: however long, it is not called replaced', async () => {
    const t = await sentSwap()
    t.s.state.nonce = 8
    for (let i = 0; i < 40; i++) await t.until(() => true)
    assert.equal(t.flow.get().pending?.phase, 'sent')
  })

  it('a node that is behind: an old count says nothing', async () => {
    const t = await sentSwap()
    t.s.state.nonce = 6
    await blocks(t, 30)
    assert.equal(t.flow.get().pending?.phase, 'sent')
  })

  it('others queued ahead that the wallet did not count: the transaction’s own nonce is what counts', async () => {
    const t = await connected()
    t.s.walletNonce = 5
    t.s.state.nonce = 5
    t.s.state.txs[HASH] = { nonce: '0x9' }
    void swap(t)
    await t.until(() => t.s.sent.length === 1)
    // The ones ahead are mined; this one, nonce 9, is still waiting.
    t.s.state.nonce = 9
    await blocks(t, 30)
    assert.equal(t.flow.get().pending?.phase, 'sent')
    assert.equal(JSON.parse(t.storage.get(PENDING_KEY)!).nonce, 9)
  })
})

describe('test_P302_repeats', () => {
  /** The wallet's events through wallet.ts into the flow, wired as SwapPage wires them. */
  async function wired() {
    const t = setup()
    const handlers: Record<string, (value: unknown) => void> = {}
    const window = new EventTarget()
    const wallets = createWallets({
      target: window, storage: null,
      connected: (provider, owner) => void t.flow.connect(provider, owner),
      changed: (owner) => t.flow.walletChanged(owner),
      disconnected: () => t.flow.disconnect(),
    })
    const { request } = t.provider
    let whileSigning = () => {}
    const provider = {
      request: async (args: { method: string; params?: unknown[] }) => {
        if (args.method === 'eth_requestAccounts') return t.s.accounts
        if (args.method === 'eth_signTypedData_v4') whileSigning()
        return request(args)
      },
      on: (event: string, handler: (value: never) => void) => void (handlers[event] = handler as (value: unknown) => void),
    }
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(Object.assign(
      new Event('eip6963:announceProvider'), { detail: { info: { uuid: '1', name: 'One', rdns: 'io.one' }, provider } })))
    wallets.start()
    await wallets.connect()
    await t.until(() => t.flow.get().account !== null)
    return { ...t, handlers, signing: (run: () => void) => (whileSigning = run) }
  }

  it('repeats while the wallet signs: the signature is kept and the swap is sent', async () => {
    const t = await wired()
    t.signing(() => {
      t.handlers.accountsChanged!([OWNER.toLowerCase()])
      t.handlers.chainChanged!('0x82')
    })
    void swap(t)
    await t.until(() => t.s.sent.length === 1)
    assert.equal(t.s.signed.length, 1)
  })

  it('a real change while the wallet signs still drops the press', async () => {
    for (const change of [['chainChanged', '0x1'], ['accountsChanged', [`0x${'99'.repeat(20)}`]]] as const) {
      const t = await wired()
      t.signing(() => t.handlers[change[0]]!(change[1]))
      await swap(t)
      assert.equal(t.s.sent.length, 0, change[0])
      assert.equal(t.flow.get().pending, null)
    }
  })

  it('the flow takes the same address in another case as the same account', async () => {
    const t = await connected()
    const lower = OWNER.toLowerCase() as Hex
    t.flow.walletChanged(lower)
    assert.ok(t.flow.get().account, 'the reading was thrown away')
    await t.flow.connect(t.provider, lower)
    assert.equal(t.flow.get().owner, OWNER)
  })
})

describe('test_P302_failedOnChain', () => {
  it('says why, keeps the transaction’s hash, and is not a result', async () => {
    const t = await connected()
    void swap(t)
    await t.until(() => t.s.sent.length === 1)
    t.s.swapReverts = revertOf('TransactionDeadlinePassed()')
    t.s.mine('0x0')
    await t.until(() => t.flow.get().pending === null)
    const { last, outcome } = t.flow.get()
    assert.equal(last?.kind, 'failed')
    assert.equal(last?.kind === 'failed' && last.hash, HASH)
    assert.equal(outcome, null)
    assert.equal(t.storage.get(PENDING_KEY), undefined)
  })
})
