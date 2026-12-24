// The live walk test's patience (D-122). A walk that stopped because an endpoint was slow or gone goes on from the
// last block that checked out, through the page's own walk. Anything else is an answer, and is never asked again.
import { walk, type WalkOptions, type WalkResult } from '../../src/log/walk.ts'

/** For each endpoint. */
export const RESUMES = 3

interface Fault { name?: string; status?: number; message?: string; cause?: unknown }

/** Why an error is slowness: a timeout, a dropped connection, a 429 or a 5xx. Null: anything else. */
export function slowness(error: unknown): string | null {
  for (let e = error as Fault | undefined; e; e = e.cause as Fault | undefined) {
    if (e.name === 'TimeoutError') return 'no answer in time'
    if (e.status !== undefined) return e.status === 429 || e.status >= 500 ? `HTTP ${e.status}` : null
    // fetch's own two ways of saying the connection broke; a broken body in a whole reply is a SyntaxError.
    if (e.name === 'TypeError' && /^(fetch failed|terminated)$/.test(e.message ?? '')) return 'the connection dropped'
  }
  return null
}

export async function patientWalk(
  options: WalkOptions, budget: { left: number }, note: (line: string) => void,
): Promise<WalkResult> {
  let from = options.from
  for (;;) {
    const result = await walk({ ...options, from })
    const why = result.end === 'failed' ? slowness(result.error) : null
    if (!why || budget.left === 0) return result
    budget.left--
    from = result.rest ?? from
    const host = new URL(options.urls![0]!).host
    note(`resume: ${host} from ${from ? `block ${from.block}` : 'the head'} after ${why}; ${budget.left} left`)
  }
}

/** fetch, counted, with every fault printed: the walk itself says only that it stopped. */
export function watched(
  url: string, count: () => void, print: (line: string) => void, inner: typeof fetch = fetch,
): typeof fetch {
  const host = new URL(url).host
  return async (input, init) => {
    count()
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: unknown[] }
    const started = performance.now()
    const fault = (what: string) => print(
      `fault: ${host} ${method} ${JSON.stringify(params ?? []).slice(0, 120)} after ${Math.round(performance.now() - started)} ms: ${what}`)
    try {
      const response = await inner(input, init)
      const body = await response.clone().text()
      if (!response.ok || body.includes('"error"')) fault(`HTTP ${response.status} ${body.slice(0, 200)}`)
      return response
    } catch (error) {
      const { name, message, cause } = error as Error & { cause?: { code?: string } }
      fault(`${name} ${message} ${cause?.code ?? ''}`)
      throw error
    }
  }
}
