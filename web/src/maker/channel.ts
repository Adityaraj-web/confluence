// The maker's water, drawn: a level reach for what it can take, and a channel whose two banks are its limit, with each
// fill a dot at its price. Seeded, as the river is.
import { DRY, line, noise, type Path } from '../activity/river.ts'
import type { Hex } from '../chain/reader.ts'
import { shortDay } from '../log/words.ts'

export const REACH = { width: 360, height: 34 }

/** `fraction` of the width; a direction that is out is a dry bed. */
export function reach(fraction: number, dry: boolean): Path[] {
  const length = Math.round(REACH.width * fraction)
  const xs: number[] = []
  for (let x = 0; x <= length; x += 4) xs.push(x)
  const top = xs.map((x) => [x, 5 + noise(x * 0.05) * 2.4] as const)
  const bottom = xs.map((x) => [x, 29 + noise(x * 0.05 + 60) * 2.4] as const).reverse()
  const paths: Path[] = [{ d: `${line([...top, ...bottom])}Z`, fill: dry ? DRY : '#0B645B', part: dry ? 'dry' : 'jade' }]
  if (dry) return paths
  for (let j = 0; j < 4; j++) {
    const strand: (readonly [number, number])[] = []
    for (let x = 6; x < length - 6; x += 4) strand.push([x, 9 + j * 5.4 + noise(x * 0.03 + j * 9) * 2])
    paths.push({
      d: line(strand), stroke: j % 2 ? '#32A794' : '#063C37', opacity: 0.62, width: [1.4, 1.9, 1.1, 1.7][j]!,
      dash: ['30 9 13 16', '20 12 44 10', '52 14', '16 18 33 8'][j]!,
    })
  }
  return paths
}

export interface Fill {
  tx: Hex
  time: number
  /** The swap's mUSDC side. */
  size: number
  /** Bps from the price its block opened at. */
  away: number
  /** The maker missed it for its band. */
  out: boolean
}

const amount = (size: number) =>
  size >= 1 ? Math.round(size).toLocaleString('en-US') : String(Number(size.toPrecision(2)))

export function limits(fills: readonly Fill[], bandBps: number, phone: boolean) {
  const width = 760
  const height = phone ? 330 : 244
  const left = 4
  const right = width - (phone ? 120 : 92)
  const mid = (height - 34) / 2
  const scale = (height - 58) / 2 / bandBps
  const font = phone ? 26 : 16
  const half = bandBps * scale
  const xs: number[] = []
  for (let x = left; x <= right; x += 6) xs.push(x)
  const paths: Path[] = [{
    d: `${line([...xs.map((x) => [x, mid - half] as const), ...xs.map((x) => [x, mid + half] as const).reverse()])}Z`, fill: '#0B645B',
  }]
  for (let j = 0; j < 13; j++) {
    const base = mid - half + (j + 0.5) * ((2 * half) / 13)
    const strand: (readonly [number, number])[] = []
    for (let x = left + 4; x < right; x += 6)
      strand.push([x, Math.max(mid - half + 4, Math.min(mid + half - 4, base + noise(x * 0.009 + j * 11) * 11))])
    paths.push({
      d: line(strand), stroke: j % 2 ? '#32A794' : '#063C37', opacity: j % 2 ? 0.42 : 0.5, width: [2.2, 1.2, 1.7, 1.1][j % 4]!,
      dash: ['64 15 22 27', '38 31 84 16', '110 22 17 33', '49 28'][j % 4]!, offset: j * 23,
    })
  }
  paths.push({ d: `M${left} ${mid}H${right}`, stroke: '#F8F6EA', width: 2, dash: '9 7' })
  paths.push({ d: `M${left} ${mid - half}H${right}M${left} ${mid + half}H${right}`, stroke: '#0B2B2C', width: 3 })

  const percent = `${bandBps / 100}%`
  const texts = [
    { x: right + 12, y: mid - half + font * 0.36, text: `+${percent}`, anchor: 'start' as const },
    { x: right + 12, y: mid + font * 0.36, text: 'opening', anchor: 'start' as const },
    { x: right + 12, y: mid + half + font * 0.36, text: `−${percent}`, anchor: 'start' as const },
  ]
  const step = Math.min(120, (right - left - 86) / Math.max(1, fills.length - 1))
  const x = (j: number) => left + 46 + j * step
  let last = ''
  const days = fills.flatMap((fill, j) => {
    const day = shortDay(fill.time)
    if (day === last || (j > 0 && step <= 30)) return []
    last = day
    return [{ x: x(j), y: height - 6, text: day.replace('December', 'Dec'), anchor: 'middle' as const }]
  })

  const limit = bandBps * 1.075
  const dots: { x: number; y: number; r: number; href: string; label: string }[] = []
  const crosses: { x: number; y: number }[] = []
  fills.forEach((fill, j) => {
    const y = mid - Math.max(-limit, Math.min(limit, fill.away)) * scale
    if (fill.out) crosses.push({ x: x(j), y })
    else dots.push({
      x: x(j), y, r: Number((3.5 + 9.5 * Math.sqrt(fill.size / 1000)).toFixed(1)), href: `/activity?tx=${fill.tx}`,
      label: `${amount(fill.size)} mUSDC, ${Math.abs(fill.away / 100).toFixed(2)}% ${fill.away < 0 ? 'under' : 'over'} the opening price`,
    })
  })
  return { width, height, font, paths, texts: [...texts, ...days], dots, crosses }
}
