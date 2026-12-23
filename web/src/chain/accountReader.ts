// What a connected wallet holds and what the faucet would give it, all at one block, with that block's time (D-87).
// The reads are for the swap page only; the home page's bundle does not carry them.
import { numberToHex } from 'viem'
import { readContract } from 'viem/actions'
import { erc20Abi } from '../abi/erc20.ts'
import { faucetAbi } from '../abi/faucet.ts'
import { permit2Abi } from '../abi/permit2.ts'
import type { Account, Holding } from '../swap/steps.ts'
import type { Client } from './client.ts'
import { PERMIT2, TOKENS, UNIVERSAL_ROUTER } from './constants.ts'
import type { Hex } from './reader.ts'

/** Which token the faucet gives next, and whether it holds one claim of it. */
export interface FaucetNext { token: 0 | 1; amount: bigint; stocked: boolean }

export async function readFaucetNext(client: Client, blockNumber: bigint, faucet: Hex): Promise<FaucetNext> {
  const [address, amount] = await readContract(client, { address: faucet, abi: faucetAbi, functionName: 'next', blockNumber })
  const token = address.toLowerCase() === TOKENS[0].address.toLowerCase() ? 0 : 1
  const held = await readContract(client, {
    address: TOKENS[token].address, abi: erc20Abi, functionName: 'balanceOf', args: [faucet], blockNumber,
  })
  return { token, amount, stocked: held >= amount }
}

async function readHolding(client: Client, blockNumber: bigint, owner: Hex, token: Hex): Promise<Holding> {
  const [balance, toPermit2, { amount, expiration, nonce }] = await Promise.all([
    readContract(client, { address: token, abi: erc20Abi, functionName: 'balanceOf', args: [owner], blockNumber }),
    readContract(client, { address: token, abi: erc20Abi, functionName: 'allowance', args: [owner, PERMIT2], blockNumber }),
    readContract(client, {
      address: PERMIT2, abi: permit2Abi, functionName: 'allowance', args: [owner, token, UNIVERSAL_ROUTER], blockNumber,
    }),
  ])
  return { balance, toPermit2, toRouter: { amount, expiration, nonce } }
}

export async function readAccountAt(client: Client, blockNumber: bigint, owner: Hex, faucet?: Hex): Promise<Account> {
  const [eth, header, tip, first, second, next, claimableAt] = await Promise.all([
    client.request({ method: 'eth_getBalance', params: [owner, numberToHex(blockNumber)] }),
    client.request({ method: 'eth_getBlockByNumber', params: [numberToHex(blockNumber), false] }),
    client.request({ method: 'eth_maxPriorityFeePerGas' }),
    readHolding(client, blockNumber, owner, TOKENS[0].address),
    readHolding(client, blockNumber, owner, TOKENS[1].address),
    faucet ? readFaucetNext(client, blockNumber, faucet) : null,
    faucet ? readContract(client, { address: faucet, abi: faucetAbi, functionName: 'claimableAt', args: [owner], blockNumber }) : null,
  ])
  return {
    block: blockNumber,
    time: BigInt(header!.timestamp),
    eth: BigInt(eth),
    baseFee: BigInt(header!.baseFeePerGas!),
    tip: BigInt(tip),
    tokens: [first, second],
    faucet: next ? { ...next, claimableAt: claimableAt! } : null,
  }
}
