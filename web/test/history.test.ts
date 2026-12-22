import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
// unichain.json holds wei as bare JSON numbers: quote the long ones before parsing, or they lose digits.
const exact = (text: string) => JSON.parse(text.replace(/:\s*(\d{16,})(?=\s*[,}\]])/g, ': "$1"'))

describe('test_P301_historyMatchesDeployments', () => {
  const load = () => ({
    history: JSON.parse(read('../src/data/history.json')),
    swaps: exact(read('../../deployments/unichain.json')).demo.swaps,
  })

  for (const which of ['exactIn', 'exactOut']) {
    it(`${which}: amounts, legs, gas and block are the receipt's`, () => {
      const { history, swaps } = load()
      const mine = history.demo[which]
      const theirs = swaps[which]
      assert.equal(mine.tx, theirs.tx)
      assert.equal(mine.block, theirs.block)
      assert.equal(mine.timestamp, theirs.timestamp)
      assert.equal(mine.amountIn, String(theirs.paid))
      assert.equal(mine.amountOut, String(theirs.got))
      assert.equal(mine.legIn, String(theirs.legIn))
      assert.equal(mine.legOut, String(theirs.legOut))
      assert.equal(mine.gasLimit, theirs.gasLimit)
      assert.equal(mine.gasUsed, theirs.gasUsed)
      assert.equal(mine.before.block, theirs.block - 1)
    })
  }

  it('the pool-only figures are those of P2-03 (D-57)', () => {
    const { history } = load()
    assert.equal(history.demo.exactIn.before.poolOnlyOut, '984934194542570551127')
    assert.equal(history.demo.exactOut.before.poolOnlyIn, '1017967056')
  })

  it('holds the hook’s events, each with its transaction', () => {
    const { history } = load()
    const names = history.events.map((e: { name: string }) => e.name)
    assert.ok(names.includes('MakerRegistered'))
    assert.equal(names.filter((n: string) => n === 'ConfluenceSwap').length >= 2, true)
    for (const e of history.events) assert.match(e.tx, /^0x[0-9a-f]{64}$/)
  })
})
