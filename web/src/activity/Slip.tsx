// The chosen swap, in figures.
import { TOKENS } from '../chain/constants.ts'
import { cut, cutUp, trimmed } from '../chain/format.ts'
import type { Alone } from '../log/alone.ts'
import { filledLegs, type Recorded, type SwapRow } from '../log/row.ts'
import { gainOf } from '../log/sums.ts'
import { clockTime, shortDay } from '../log/words.ts'
import Ruler from '../swap/Ruler.tsx'
import { shortAddress } from './address.ts'

const places = (token: number) => (token ? 4 : 2)
const figure = (value: bigint, token: 0 | 1, up = false) =>
  `${(up ? cutUp : cut)(value, TOKENS[token].decimals, places(token))} ${TOKENS[token].symbol}`
const tickOf = (sqrtPriceX96: bigint) => (2 * Math.log(Number(sqrtPriceX96) / 2 ** 96)) / Math.log(1.0001)
const price = (tick: number) => (1.0001 ** tick / 1e12).toFixed(3)

export default function Slip({ row, alone, makers }: { row: SwapRow; alone: Alone; makers: Recorded['makers'] }) {
  const [i, o] = row.zeroForOne ? [0, 1] as const : [1, 0] as const
  const [pay, get] = [TOKENS[i], TOKENS[o]]
  // Under a hundredth of a token, two places would show nothing.
  const dust = row.paid < 10n ** BigInt(pay.decimals - 2)
  const exact = trimmed(row.paid, pay.decimals, pay.decimals)
  const gain = gainOf(row, alone)
  const filled = filledLegs(row.legs)
  const lines: { k: string; v: string; c?: string }[] = [
    { k: 'Paid', v: dust ? `${exact} ${pay.symbol}` : figure(row.paid, i, true), c: 'pg' },
    { k: 'Got', v: figure(row.got, o), c: 'sum pg' },
  ]
  if (row.makerOut === 0n) lines.push({ k: 'from the pool', v: 'all of it', c: 's' })
  else {
    if (filled.length === 1) lines.push({ k: 'from the maker', v: figure(row.makerOut, o), c: 'j' })
    else for (const leg of filled) {
      const maker = makers?.[leg.strategyHash.toLowerCase()]?.maker
      lines.push({ k: `from ${maker ? shortAddress(maker) : 'a maker'}`, v: figure(leg.amountOut, o), c: 'j' })
    }
    lines.push({ k: 'from the pool', v: figure(row.poolOut, o), c: 's' })
  }
  if (alone.kind === 'dry') lines.push({ k: 'The pool alone', v: 'would have run dry' })
  if (alone.kind === 'figure' && gain && gain.amount > 0n) {
    lines.push({ k: row.exactIn ? 'The pool alone would give' : 'The pool alone would cost', v: figure(alone.amount, row.exactIn ? o : i) })
    lines.push({ k: 'Better price', v: `${cut(gain.bps, 2, 2)}%` })
  }
  const after = tickOf(row.sqrtPriceAfter)
  const before = row.before ? tickOf(row.before.sqrtPriceX96) : null
  const again = trimmed(row.paid, pay.decimals, pay.decimals).replaceAll(',', '')
  return (
    <>
      <h2>{row.exactIn ? `${dust ? exact : trimmed(row.paid, pay.decimals, 2)} ${pay.symbol} in` : `${trimmed(row.got, get.decimals, 2)} ${get.symbol} out`}</h2>
      <dl className="slip">
        {lines.map(({ k, v, c = '' }) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt className={c.includes('pg') ? 'pg' : undefined}>{k}</dt>
            <dd className={`num ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <Ruler tick={after} rehearsed={before}
        label={before === null ? `The swap left the pool’s price at ${price(after)}.` : `The pool’s price went from ${price(before)} to ${price(after)}.`} />
      <p className="stamp num">
        Block {cut(row.block, 0, 0)}, {shortDay(row.timestamp)}, {clockTime(row.timestamp)} UTC.{' '}
        <a href={`https://uniscan.xyz/tx/${row.tx}`}>See it on Uniscan</a>
      </p>
      <p className="stamp ways">
        <a href={`/xray?tx=${row.tx}`}><b>See inside it</b></a>
        {!dust && <a href={`/swap?pay=${pay.symbol}&amount=${again}`}><b>Try the same swap</b></a>}
      </p>
    </>
  )
}
