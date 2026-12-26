// What /docs shows, without a browser: its six stops, the map's shapes at every width, and the command it prints.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { toFunctionSelector } from 'viem'
import dep from '../../deployments/unichain.json' with { type: 'json' }
import { quoterAbi } from '../src/abi/quoter.ts'
import { AQUA, POOL_MANAGER, QUOTER, ROUTER, UNIVERSAL_ROUTER } from '../src/chain/constants.ts'
import { exactIn } from '../src/data/demo.ts'
import history from '../src/data/history.json' with { type: 'json' }
import { band, chart, discs, geo } from '../src/docs/chart.ts'
import { COMMAND } from '../src/docs/quote.ts'
import { chartLabel, SHARE, STOPS, WATER } from '../src/docs/stops.ts'
import { readCommand } from './fixtures/command.ts'

/** Of a figure in units of 10^-18 or 10^-6: two places, to the nearest cent. */
const near = (value: bigint, decimals: number) =>
  (Number(value) / 10 ** decimals).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

describe('test_P305_stops', () => {
  it('the six headings and sentences are the spec’s', () => {
    assert.deepEqual(STOPS.map((s) => [s.name, s.heading, s.text]), [
      ['You pay', 'You pay 1,000 mUSDC', 'Through any Uniswap router. Nothing extra to send.'],
      ['The hook', 'The hook finds the best split', 'It weighs the maker against the pool, then sends each its part.'],
      ['The guard', 'The maker’s guard checks the price', 'More than 2% from the price the block opened at, and the fill is refused.'],
      ['The maker', 'The maker pays from their own wallet', 'The tokens stay there until this moment. 1inch Aqua moves them.'],
      ['The pool', 'The pool fills the rest', 'An ordinary Uniswap v4 pool, at its own price.'],
      ['You get', 'You get one payment', '991.55 mMUMB: 6.61 more than the pool alone would give.'],
    ])
    // The 2% is this maker's own band.
    assert.equal(dep.demo.maker.params.bandBps, 200)
  })

  it('the chart’s name takes its two amounts from WATER', () => {
    assert.match(chartLabel('7', '8'), /: 7 mUSDC .* 8 mMUMB\.$/)
    assert.equal(chartLabel(WATER.paid, WATER.got), 'The swap of 21 December as a chart: 1,000 mUSDC divides between a maker’s wallet and the pool, and comes out as one payment of 991.55 mMUMB.')
    // The page asks for it with those two, so no amount is typed there.
    const source = readFileSync(new URL('../src/docs/DocsPage.tsx', import.meta.url), 'utf8')
    assert.ok(source.includes('aria-label={chartLabel(WATER.paid, WATER.got)}'), 'the page does not take the chart’s name from chartLabel')
    assert.doesNotMatch(source, /991\.55/)
  })

  it('every address is the deployment’s or constants.ts’s, and every link is Uniscan’s', () => {
    const c = dep.contracts
    const expected: [string, string][][] = [
      [['Universal Router', UNIVERSAL_ROUTER]],
      [['ConfluenceHook', c.hook.address], ['ConfluenceSplitter, exact input', c.splitter.address], ['ConfluenceSplitterOut, exact output', c.splitterOut.address]],
      [['BandGuardV2', c.bandGuard.address]],
      [['Aqua', AQUA], ['AquaSwapVMRouter', ROUTER]],
      [['PoolManager', POOL_MANAGER]],
      [['The swap of 21 December', history.demo.exactIn.tx]],
    ]
    assert.deepEqual(STOPS.map((s) => s.links.map((l) => [l.name, l.value])), expected)
    for (const stop of STOPS) {
      for (const link of stop.links) {
        assert.equal(link.short, `${link.value.slice(0, 6)}…${link.value.slice(-4)}`)
        assert.equal(link.href, `https://uniscan.xyz/${link.value.length === 66 ? 'tx' : 'address'}/${link.value}`)
      }
    }
  })

  it('every amount is the swap’s, from demo.ts', () => {
    const { amountIn, amountOut, legIn, legOut, poolOnlyOut } = exactIn
    assert.deepEqual(WATER, {
      paid: '1,000', got: near(amountOut, 18),
      makerIn: near(legIn, 6), poolIn: near(amountIn - legIn, 6),
      makerOut: near(legOut, 18), poolOut: near(amountOut - legOut, 18),
    })
    // "More" is cut, not rounded.
    const more = Math.floor(Number(amountOut - poolOnlyOut) / 1e16) / 100
    assert.ok(STOPS[5]!.text.includes(`: ${more.toFixed(2)} more than`), STOPS[5]!.text)
    assert.ok(Math.abs(SHARE - Number(legIn) / Number(amountIn)) < 1e-5)
  })
})

describe('test_P305_chart', () => {
  it('at every width from 280 to 1448 the waters never cross, the islands stay open and all stays in the box', () => {
    for (let W = 280; W <= 1448; W++) {
      for (const phone of [false, true]) {
        const g = geo(W, phone, SHARE)
        const spread = phone ? 46 : 74
        let jade = 0
        let silt = 0
        let islands = 0
        for (let x = 0; x <= W; x += 2) {
          const at = `W ${W}${phone ? ' narrow' : ''}, x ${x}`
          const [jt, jb, st, sb] = [g.jadeTop(x), g.jadeBottom(x), g.siltTop(x), g.siltBottom(x)]
          assert.ok(jt >= 0 && sb <= g.H, `out of the box: ${at}`)
          assert.ok(jt < jb && jb <= st + 1e-9 && st < sb, `crossed: ${at}`)
          if (g.open(x) !== 1) continue
          assert.ok(st - jb >= spread, `the island has closed: ${at}`)
          jade += jb - jt
          silt += sb - st
          islands++
        }
        assert.ok(islands > W / 8, `no island at ${W}`)
        // The widths' ratio, along the island, is the swap's split.
        assert.ok(Math.abs(jade / (jade + silt) - SHARE) <= 0.03, `${W}: ${jade / (jade + silt)} for ${SHARE}`)
        for (const p of discs(g)) assert.ok(p.x >= 12 && p.x <= W - 12 && p.y >= 12 && p.y <= g.H - 12, `a disc at ${W}`)
        const { gate } = chart(g)
        for (const [, y] of gate.d.matchAll(/[MV](?:[\d.]+ )?([\d.]+)/g)) assert.ok(Number(y) >= 0 && Number(y) <= g.H)
      }
    }
  })

  it('a water’s path closes on the banks it was given', () => {
    assert.equal(band(4, () => 1, () => 3).slice(0, 14), 'M-6 1.0L-2 1.0')
    assert.ok(band(4, () => 1, () => 3).endsWith('L-6 3.0Z'))
  })
})

describe('test_P305_quote', () => {
  it('the command’s text decodes to the pool’s key, 1,000 mUSDC and empty hookData, asked of V4Quoter', () => {
    const { to, signature, rpc, params } = readCommand(COMMAND)
    assert.equal(to, QUOTER)
    const [quoter] = quoterAbi.filter((f) => f.type === 'function' && f.name === 'quoteExactInputSingle')
    const [name, outputs] = signature.split(')(uint256')
    assert.equal(outputs, ',uint256)')
    assert.equal(toFunctionSelector(`${name})`), toFunctionSelector(quoter!))
    const { pool } = dep.demo
    assert.deepEqual(params, {
      poolKey: { currency0: pool.currency0, currency1: pool.currency1, fee: pool.fee, tickSpacing: pool.tickSpacing, hooks: dep.contracts.hook.address },
      zeroForOne: true, exactAmount: 1000n * 10n ** 6n, hookData: '0x',
    })
    assert.equal(rpc, 'https://mainnet.unichain.org')
  })
})
