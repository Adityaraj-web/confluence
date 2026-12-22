// Fallback per READ, not per request. One endpoint serves a whole read: it names its head, and every call of that
// read goes to it at head - 2. So no endpoint is ever asked for a block it has not seen (viem's `fallback`
// transport would send a call pinned to one node's block to another).
// Only the actions that are used: a full public client would bring every action viem has into the page.
import { createClient, http } from 'viem'
import { getBlockNumber } from 'viem/actions'
import { unichain } from 'viem/chains'
import { ENDPOINTS, HEAD_LAG, TIMEOUT_MS } from './constants.ts'

export interface Options { urls?: string[]; fetchFn?: typeof fetch; timeout?: number }

export interface Read<T> { value: T; block: bigint; url: string }

const connect = (url: string, timeout: number, fetchFn?: typeof fetch) =>
  createClient({ chain: unichain, transport: http(url, { retryCount: 0, timeout, fetchFn }) })

export type Client = ReturnType<typeof connect>

export type OneBlock = <T>(read: (client: Client, block: bigint) => Promise<T>) => Promise<Read<T>>

export function atOneBlock({ urls = ENDPOINTS, fetchFn, timeout = TIMEOUT_MS }: Options = {}): OneBlock {
  const endpoints = urls.map((url) => ({ url, client: connect(url, timeout, fetchFn) }))
  /** The endpoint that answered last. It is asked first until it fails. */
  let current = 0
  return async (read) => {
    let failure: unknown
    for (let i = 0; i < endpoints.length; i++) {
      const index = (current + i) % endpoints.length
      const { url, client } = endpoints[index]!
      try {
        const block = (await getBlockNumber(client, { cacheTime: 0 })) - HEAD_LAG
        const value = await read(client, block)
        current = index
        return { value, block, url }
      } catch (error) {
        failure = error
      }
    }
    throw failure
  }
}
