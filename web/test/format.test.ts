import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cut, parseAmount, trimmed } from '../src/chain/format.ts'

describe('test_P301_format', () => {
  it('cuts, never rounds up', () => {
    assert.equal(cut(970027437255456339666n, 18, 4), '970.0274')
    assert.equal(cut(534425504640656820177n, 18, 2), '534.42')
    assert.equal(cut(435601932614799519489n, 18, 2), '435.60')
    assert.equal(cut(999_999n, 6, 2), '0.99')
    assert.equal(cut(10n ** 18n - 1n, 18, 4), '0.9999')
  })
  it('handles 6 and 18 decimals, 0, 1 wei and 3,000', () => {
    assert.equal(cut(1929621413243049253413n, 18, 4), '1,929.6214')
    assert.equal(cut(1_684_281_016n, 6, 0), '1,684')
    assert.equal(cut(0n, 18, 4), '0.0000')
    assert.equal(cut(1n, 18, 4), '0.0000')
    assert.equal(cut(1n, 6, 6), '0.000001')
    assert.equal(cut(3000n * 10n ** 18n, 18, 4), '3,000.0000')
    assert.equal(cut(3_000_000_000n, 6, 2), '3,000.00')
    assert.equal(cut(1_234_567_000_000n, 6, 0), '1,234,567')
  })
  it('trims trailing zeros', () => {
    assert.equal(trimmed(2_000_000_000n, 6, 2), '2,000')
    assert.equal(trimmed(1_234_500_000n, 6, 2), '1,234.5')
    assert.equal(trimmed(0n, 6, 2), '0')
  })
  it('reads an amount, or says it is not one', () => {
    assert.equal(parseAmount('1,000', 6), 1_000_000_000n)
    assert.equal(parseAmount(' 1000.5 ', 6), 1_000_500_000n)
    assert.equal(parseAmount('.5', 6), 500_000n)
    assert.equal(parseAmount('1.0000009', 6), 1_000_000n)
    for (const bad of ['', ' ', '.', '0', '0.0', '0.0000001', 'abc', '-5', '1e3', '1.2.3', '9'.repeat(16)])
      assert.equal(parseAmount(bad, 6), null, JSON.stringify(bad))
  })
})
