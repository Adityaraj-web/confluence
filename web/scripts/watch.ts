// The check run by hand (D-103). It says in a sentence each: the log scan since the record and the walk disagree; a
// maker churned (D-48); the demo pool needs a repair; more than 25 swaps are not in the record. Exit 0: all clear.
// 1: a problem. 2: something was NOT CHECKED, which is not a pass. Read-only: nothing is signed or sent.
// Run: pnpm --dir web watch
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { getBlock } from 'viem/actions'
import type { Options } from '../src/chain/client.ts'
import { TOKENS } from '../src/chain/constants.ts'
import { trimmed } from '../src/chain/format.ts'
import { readRecord, registryRows, type RecordFile, type RegistryRow } from '../src/log/row.ts'
import type { Advice } from './poolAdvice.ts'
import { readPool } from './poolState.ts'
import { disagreement, scan, scanClient, scanHead, walked, type Entry, type ScanClient } from './scan.ts'

/** Past this many swaps the record is read again. */
const UNRECORDED = 25
const DAY = 86_400

export interface Check {
  client: ScanClient
  file: RecordFile
  walk?: Options
  pool: () => Promise<Advice>
  print: (line: string) => void
  /** Between the scan's requests, in milliseconds. */
  pause?: number
}

/** A maker evicted twice within a day, or out and in again twice within a day (D-48). What the record already holds
 *  is said only while it is less than a day old, or every run would say it for ever. */
function churn(rows: readonly RegistryRow[], times: Record<string, number>, recorded: bigint, now: number) {
  const said: string[] = []
  const left = new Set<string>()
  const last = new Map<string, number>()
  for (const row of rows) {
    const maker = row.maker.toLowerCase()
    const evicted = row.what === 'evicted'
    // One transaction or two.
    const replaced = row.what === 'changes' || (row.what === 'back' && left.has(maker))
    if (row.what === 'leaves') left.add(maker)
    else left.delete(maker)
    const time = times[String(row.block)]
    if (!(evicted || replaced) || time === undefined) continue
    const key = `${evicted} ${maker}`
    const before = last.get(key)
    last.set(key, time)
    if (before === undefined || time - before > DAY || (row.block <= recorded && now - time > DAY)) continue
    said.push(`Maker ${row.maker} ${evicted ? 'was evicted' : 'took its strategy off and put one back'} twice within 24 hours, the second time at block ${row.block}.`)
  }
  return said
}

const why = (error: unknown) => (error as { shortMessage?: string }).shortMessage ?? (error as Error).message

export async function check({ client, file, walk, pool, print, pause }: Check): Promise<0 | 1 | 2> {
  let problems = 0
  let unread = 0
  const problem = (line: string) => { problems++; print(line) }
  const notChecked = (what: string, reason: string) => { unread++; print(`NOT CHECKED: ${what} (${reason})`) }

  const from = BigInt(file.readAt.block + 1)
  let read: { head: Awaited<ReturnType<typeof scanHead>>; found: Entry[] } | null = null
  try {
    const head = await scanHead(client)
    read = { head, found: await scan(client, from, head.number, pause) }
  } catch (error) {
    notChecked(`the swaps and the makers since block ${file.readAt.block}`, why(error))
  }

  if (read) {
    const { head, found } = read
    const swaps = found.filter((e) => e.name === 'ConfluenceSwap' || e.name === 'Swap').length
    print(`Blocks ${from} to ${head.number}: ${swaps} swaps since the record.`)
    if (swaps > UNRECORDED) problem(`${swaps} swaps are not in the record yet. Run: pnpm --dir web history`)

    try {
      const apart = disagreement(found, await walked(client, from, head.number, walk))
      if (apart) problem(apart)
      else print('The walk and the log scan agree.')
    } catch (error) {
      notChecked('the walk against the log scan', why(error))
    }

    try {
      const times = { ...file.times }
      for (const e of found.filter((e) => e.name.startsWith('Maker')))
        times[e.block] ??= Number((await getBlock(client, { blockNumber: BigInt(e.block) })).timestamp)
      const record = readRecord({ ...file, events: [...file.events, ...found], times })
      const churned = churn(registryRows(record.events, record.times), record.times, BigInt(file.readAt.block), Number(head.timestamp))
      churned.forEach(problem)
      if (!churned.length) print('No maker churned.')
    } catch (error) {
      notChecked('whether a maker churned', why(error))
    }
  }

  try {
    const advice = await pool()
    if (advice.kind === 'repair') {
      const pay = TOKENS[advice.zeroForOne ? 0 : 1]
      problem(`The demo pool needs repair: swap ${trimmed(advice.amount, pay.decimals, pay.decimals)} ${pay.symbol}. Run: pnpm --dir web pool`)
    } else if (advice.kind === 'unknown') notChecked('the demo pool', advice.why)
    else print('The demo pool needs no repair.')
  } catch (error) {
    notChecked('the demo pool', why(error))
  }

  if (problems) return 1
  if (unread) return 2
  print('All clear.')
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await check({
    client: scanClient(),
    file: JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as RecordFile,
    pool: async () => (await readPool(process.env.POOL_RPC_URL)).value.advice,
    print: (line) => console.log(line),
  })
}
