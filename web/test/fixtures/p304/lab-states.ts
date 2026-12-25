// Every state of /lab, as a start, what is then set, and what the contracts answer: for the gallery the screenshots and
// the browser tests draw. The reference's states, plus those it has none for.
import type { RecordFile } from '../../../src/log/row.ts'
import { readRecord } from '../../../src/log/row.ts'
import type { Check } from '../../../src/lab/LabPage.tsx'
import {
  addMaker, opening, startFrom, takeOut, withAmount, withBand, withDepth, withStock, type Lab, type Start,
} from '../../../src/lab/model.ts'

export const BLOCK = 67_438_513n

export const STATES = [
  'Opening day', 'From 24 December', 'Paying mMUMB', 'Three makers', 'At the limit', 'Tight limit', 'Higher up',
  'Thin pool', 'No maker', 'Too much', 'Too much, no maker', 'Outside the limit', 'Too small', 'One takes nothing',
  'Paying mMUMB, three makers', 'Every digit', 'Checking', 'No answer', 'Contracts differ', 'Not let through', 'Past the slider', 'Under the slider',
] as const
export type StateName = (typeof STATES)[number]

export function given(name: StateName, file: RecordFile): { start: Start; initial: Lab; check: Check } {
  const record = readRecord(file)
  const from = (prefix: string) => startFrom(record, record.rows.find((r) => r.tx.startsWith(prefix))!.tx)!
  const open = opening()
  let start = open
  const usdc = (lab: Lab, n: number) => withAmount(lab, BigInt(n) * 1_000_000n)
  const mumb = (lab: Lab, n: number) => withAmount(lab, BigInt(n) * 10n ** 18n)
  /** Makers holding 100,000, 60,000 and 30,000 of what is paid out. */
  const three = () => {
    let lab = addMaker(addMaker(start.lab, start.lab), start.lab)
    lab = withStock(withStock(lab, lab.makers[1]!.id, 60_000), lab.makers[2]!.id, 30_000)
    return lab
  }
  const held = (lab: Lab, x: number, y: number): Lab => {
    const [maker] = lab.makers
    const holding = { x: BigInt(x) * 1_000_000n, y: BigInt(y) * 10n ** 18n }
    return { ...lab, makers: [{ id: maker!.id, ...holding, base: holding }] }
  }

  const initial = ((): Lab => {
    switch (name) {
      case 'From 24 December': return (start = from('0xbd479a51')).lab
      case 'Paying mMUMB': return (start = from('0xf2181a61')).lab
      case 'Paying mMUMB, three makers':
        start = from('0xf2181a61')
        return withBand(mumb(three(), 2_000), 500)
      // Recorded amounts the slider cannot show.
      case 'Past the slider': return withAmount(open.lab, 12_345_678_901n)
      case 'Under the slider': return withAmount(open.lab, 25_000_001n)
      case 'Every digit':
        start = from('0xf2181a61')
        return (start = { ...start, lab: { ...start.lab, amount: 1_000_123_456_789_012_345_678n, bandBps: 175 } }).lab
      case 'Three makers': return usdc(three(), 2_000)
      case 'At the limit': return usdc(open.lab, 4_000)
      case 'Tight limit': {
        const two = addMaker(open.lab, open.lab)
        return withBand(usdc(withStock(two, two.makers[1]!.id, 60_000), 2_000), 50)
      }
      case 'Higher up': return withBand(usdc(three(), 4_000), 500)
      case 'Thin pool': return usdc(withDepth(open.lab, open.lab, 500), 1_500)
      case 'No maker': return takeOut(open.lab, 1)
      case 'Too much': return usdc(open.lab, 10_000)
      case 'Too much, no maker': return usdc(takeOut(open.lab, 1), 4_000)
      case 'Outside the limit': return held(open.lab, 100_000, 97_500)
      case 'Too small': return usdc(held(open.lab, 100_000, 99_000), 50)
      case 'One takes nothing': {
        const two = addMaker(open.lab, open.lab)
        const { x, y } = held(open.lab, 100_000, 97_500).makers[0]!
        return { ...two, makers: [two.makers[0]!, { ...two.makers[1]!, x, y, base: { x, y } }] }
      }
      default: return open.lab
    }
  })()

  const check: Check = (_, split) => {
    if (name === 'Checking') return new Promise(() => {})
    if (name === 'No answer') return Promise.resolve({ kind: 'silent' })
    if (name === 'Not let through') return Promise.resolve({ kind: 'differs', block: BLOCK, contracts: null })
    if (name !== 'Contracts differ') return Promise.resolve({ kind: 'equal', block: BLOCK })
    const { paid, got, poolIn, poolOut, legs } = split
    return Promise.resolve({
      kind: 'differs', block: BLOCK,
      contracts: { paid, got: got - 1_234_567_890_123_456n, poolIn, poolOut, makerIn: 0n, makerOut: 0n, legs },
    })
  }
  return { start, initial, check }
}
