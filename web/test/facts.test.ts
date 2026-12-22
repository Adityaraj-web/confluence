import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { exactIn, exactOut } from '../src/data/demo.ts'
import { FACTS } from '../src/data/facts.ts'
import history from '../src/data/history.json' with { type: 'json' }

describe('test_P301_factsHaveSources', () => {
  for (const [name, fact] of Object.entries(FACTS)) {
    it(`${name}: ${fact.source} says so`, () => {
      assert.ok(fact.count > 0)
      // The words must carry the number ("393 passed", "A01-A15"), so a number elsewhere in the file proves nothing.
      assert.ok(fact.evidence.includes(String(fact.count)), `"${fact.evidence}" does not carry ${fact.count}`)
      const text = readFileSync(new URL(`../../${fact.source}`, import.meta.url), 'utf8')
      assert.ok(text.includes(fact.evidence), `${fact.source} does not say "${fact.evidence}"`)
    })
  }
})

it('test_P301_factsHaveSources: "Both live swaps match their quotes exactly", from the receipts and the Lens', () => {
  const { exactIn: forth, exactOut: back } = history.demo
  assert.equal(exactIn.amountOut, BigInt(forth.before.totalOut))
  assert.equal(exactIn.amountIn, BigInt(forth.before.totalIn))
  assert.equal(exactOut.amountIn, BigInt(back.before.totalIn))
  assert.equal(exactOut.amountOut, BigInt(back.before.totalOut))
})
