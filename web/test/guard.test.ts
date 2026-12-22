import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { awayBps, bandAt, execPrice, netOfFee, priceAt, sqrtPriceAtTick, trialInside } from '../src/chain/guard.ts'

// From reference/venues.sqrt_price_at_tick, not from the code under test.
const SQRT = {
  '276104': 78361368012106415364133001465615116n,
  '0': 79228162514264337593543950336n,
  '-276104': 80104545066350830790852n,
  '443636': 340275971719517849884101479065584693834n,
}
const TICK = 276104
const BAND = 200

/** BandGuardV2._checkBand at this tick (sqrt price under 2^127, so the X192 branch). */
function checkBand(zeroForOne: boolean, netIn: bigint, out: bigint, bandBps = BAND): boolean {
  const ref = SQRT['276104'] ** 2n
  const [num, den] = zeroForOne ? [out, netIn] : [netIn, out]
  const exec = (num << 192n) / den
  return (exec > ref ? exec - ref : ref - exec) <= (ref * BigInt(bandBps)) / 10_000n
}

/** A fill at `price` (0.0001 mMUMB per mUSDC): 1,000 mUSDC against that much mMUMB, either way round. */
const fillAt = (zeroForOne: boolean, price: bigint): [bigint, bigint] => {
  const musdc = 10n ** 9n
  const mmumb = price * 10n ** 8n * musdc
  return zeroForOne ? [musdc, mmumb] : [mmumb, musdc]
}

describe('test_P301_guardEdges', () => {
  it('matches TickMath', () => {
    for (const [tick, sqrt] of Object.entries(SQRT)) assert.equal(sqrtPriceAtTick(Number(tick)), sqrt, tick)
  })

  it('shows a price in the guard’s orientation', () => {
    const band = bandAt(TICK, BAND)
    assert.equal(priceAt(band, 0), 9782n)
    // reference/venues.py at this tick: the centre is 9782.387…, +2% is 9978.034…, −2% is 9586.739….
    assert.equal(priceAt(band, BAND), 9978n)
    assert.equal(priceAt(band, -BAND), 9587n)
  })

  it('cuts both limits towards the centre where rounding would step outside', () => {
    // reference/venues.sqrt_price_at_tick(276235): +2% is 10109.600…, −2% is 9713.145….
    const ref = 78876293767703100956777070459843093n ** 2n
    const band = bandAt(276235, BAND)
    assert.equal(priceAt(band, BAND), 10109n)
    assert.equal(priceAt(band, -BAND), 9714n)
    const inside = (price: bigint) => {
      const exec = (price * 10n ** 8n) << 192n
      return (exec > ref ? exec - ref : ref - exec) <= (ref * 200n) / 10_000n
    }
    assert.deepEqual([10109n, 10110n, 9714n, 9713n].map(inside), [true, false, true, false])
  })

  for (const zeroForOne of [true, false]) {
    const way = zeroForOne ? 'mUSDC in' : 'mMUMB in'
    it(`${way}: a fill at each displayed limit passes and one step outside fails`, () => {
      const band = bandAt(TICK, BAND)
      const [low, high] = [priceAt(band, -BAND), priceAt(band, BAND)]
      for (const price of [low, priceAt(band, 0), high]) assert.ok(checkBand(zeroForOne, ...fillAt(zeroForOne, price)))
      for (const price of [low - 1n, high + 1n])
        assert.equal(checkBand(zeroForOne, ...fillAt(zeroForOne, price)), false, `${price}`)
    })

    it(`${way}: the marker's switch point agrees with the formula`, () => {
      const band = bandAt(TICK, BAND)
      for (const bps of [-BAND, BAND]) {
        assert.ok(trialInside(bps, BAND))
        const [netIn, out] = fillAt(zeroForOne, priceAt(band, bps))
        assert.ok(checkBand(zeroForOne, netIn, out))
        assert.ok(Math.abs(awayBps(band, execPrice(band, zeroForOne, netIn, out))) <= BAND)
      }
      for (const bps of [-BAND - 10, -BAND - 1, BAND + 1, BAND + 10]) {
        assert.equal(trialInside(bps, BAND), false)
        assert.equal(checkBand(zeroForOne, ...fillAt(zeroForOne, priceAt(band, bps))), false, `${bps}`)
      }
    })
  }

  it('prices the fill net of the maker’s fee', () => {
    assert.equal(netOfFee(551312543n, 3_000_000), 551312543n - 1653938n)
    const band = bandAt(TICK, BAND)
    const exec = execPrice(band, true, netOfFee(551312543n, 3_000_000), 546653874936843700285n)
    assert.ok(checkBand(true, netOfFee(551312543n, 3_000_000), 546653874936843700285n))
    assert.ok(Math.abs(awayBps(band, exec)) < BAND)
  })
})
