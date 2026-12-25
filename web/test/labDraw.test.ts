// The lab's drawing as numbers (P3-04, C3): the scale fixed by the start (D-154), no lid or water surface at a height
// that is not its own, every figure on the water, and where the basins' controls stand.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { basinsOf, draw, placeControls, scaleOf, type Box, type Tank } from '../src/lab/basins.ts'
import { addMaker, opening, startFrom, stateOf, takeOut, withAmount, withBand, withDepth, withStock, type Lab, type Start } from '../src/lab/model.ts'
import { split } from '../src/lab/split.ts'
import { waterFigures } from '../src/lab/words.ts'
import { frozenRecord } from './fixtures/frozen.ts'

const open = opening()
/** The recorded swap that pays mMUMB for mUSDC. */
const mumb = startFrom(frozenRecord, frozenRecord.rows.find((r) => r.tx.startsWith('0xf2181a61'))!.tx)!
const unit = (lab: Lab) => 10n ** BigInt(lab.zeroForOne ? 6 : 18)
const pay = (lab: Lab, n: number) => withAmount(lab, BigInt(n) * unit(lab))
const three = (start: Start, n = 2_000) => pay(addMaker(addMaker(start.lab, start.lab), start.lab), n)

/** The page's widths: the tank at 1520 and at 1024, and the two phones. */
const WIDTHS = [{ W: 820, phone: false, H: 343 }, { W: 760, phone: false, H: 361 }, { W: 472, phone: false, H: 376 },
  { W: 350, phone: true, H: 300 }, { W: 280, phone: true, H: 300 }]
const tankOf = (lab: Lab, start: Start, at = WIDTHS[0]!): Tank =>
  draw(lab, split(stateOf(lab)), scaleOf(stateOf(start.lab)), at)
/** The pixel a level (measured from the start's price) stands at. */
const yOf = (tank: Tank, start: Start, rel: number) => {
  const { top, bottom } = scaleOf(stateOf(start.lab))
  return tank.floorY - (tank.floorY - tank.top) * ((rel - bottom) / (top - bottom))
}
const lidLevels = (lab: Lab, start: Start) =>
  basinsOf(stateOf(lab), split(stateOf(lab))).map((b) => b.lid / scaleOf(stateOf(start.lab)).base - 1)

const overlap = (a: Box, b: Box) => a.x0 < b.x1 - 0.01 && b.x0 < a.x1 - 0.01 && a.y0 < b.y1 - 0.01 && b.y0 < a.y1 - 0.01
const texts = (tank: Tank) => [...tank.labels, ...tank.figures]

/** Two makers, the second 2.5% behind the price: outside a 2% limit. */
const outside = (start: Start): Lab => {
  const two = addMaker(start.lab, start.lab)
  const [first, second] = two.makers
  const [x, y] = start.lab.zeroForOne ? [second!.x, (second!.y * 975n) / 1_000n] : [(second!.x * 975n) / 1_000n, second!.y]
  return { ...two, makers: [first!, { ...second!, x, y }] }
}
/** States that crowd the drawing, in both directions. */
const crowded = (start: Start): [string, Lab][] => [
  ['as it opens', start.lab], ['three makers', three(start)], ['three at 5%', withBand(three(start, 9_000), 500)],
  ['at the limit', pay(start.lab, 4_000)], ['tight', withBand(three(start), 50)], ['thin pool', pay(withDepth(start.lab, start.lab, 500), 1_500)],
  ['too much', pay(start.lab, 10_000)], ['no maker', takeOut(start.lab, 1)], ['a little', pay(three(start), 50)],
  ['one outside its limit', outside(start)],
]

describe('the scale', () => {
  it('is the pool’s end in that direction, plus a margin, and does not move with the controls', () => {
    const [usdcIn, mumbIn] = [scaleOf(stateOf(open.lab)), scaleOf(stateOf(mumb.lab))]
    assert.ok(Math.abs(usdcIn.top / (lidLevels(open.lab, open)[0]!) - 1.075) < 1e-9)
    assert.ok(Math.abs(mumbIn.top / (lidLevels(mumb.lab, mumb)[0]!) - 1.075) < 1e-9)
    assert.ok(mumbIn.top > 0.0422, `${mumbIn.top}: the mMUMB start’s pool ends above the reference’s scale`)
    assert.equal(usdcIn.bottom, 0)
    // Depth, stock, limit and amount leave the pool's end where it is, at the same height.
    const moved = withBand(pay(withDepth(open.lab, open.lab, 9_000), 77), 500)
    const [a, b] = [tankOf(open.lab, open), tankOf(moved, open)]
    assert.ok(Math.abs(a.basins[0]!.lid!.y - b.basins[0]!.lid!.y) < 1e-6)
  })
})

describe('no lid at a height that is not its own', () => {
  for (const [name, start] of [['paying mUSDC', open], ['paying mMUMB', mumb]] as const) {
    it(`${name}: within the drawing it is drawn at its level, above it only its label says so`, () => {
      for (const bps of [50, 200, 500]) {
        const lab = withBand(three(start), bps)
        const tank = tankOf(lab, start)
        const levels = lidLevels(lab, start)
        tank.basins.forEach((basin, i) => {
          const y = yOf(tank, start, levels[i]!)
          if (basin.lid) assert.ok(Math.abs(basin.lid.y - y) < 1e-6, `${bps}, basin ${i}: ${basin.lid.y} for ${y}`)
          assert.equal(basin.lid === null, y < tank.top - 0.5, `${bps}, basin ${i}: a lid at ${y}, the top at ${tank.top}`)
        })
        const higher = tank.labels.filter((l) => l.text.includes('higher up'))
        const above = tank.basins.filter((b) => !b.lid).length
        assert.equal(above, bps === 500 ? 3 : 0, `${bps}`)
        assert.deepEqual(higher.map((l) => l.text), above ? ['5% limit, higher up'] : [])
        if (above) assert.ok(higher[0]!.y < tank.top, 'its label stands at the top')
        assert.ok(tank.basins[0]!.lid, 'the pool’s end is always within its own scale')
      }
    })
  }
})

describe('the water', () => {
  // Past what the pool holds the hook drops the makers, so no share of the split stands above the pool's end. The
  // drawing therefore never has to cut water off.
  it('never stands above the pool’s end, whatever the controls say, in both directions', () => {
    let seed = 7n
    const rnd = (n: number) => {
      seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n)
      return Number((seed >> 33n) % BigInt(n))
    }
    for (const start of [open, mumb]) {
      const scale = scaleOf(stateOf(start.lab))
      const end = scale.top / 1.075
      let highest = 0
      for (let i = 0; i < 600; i++) {
        let lab = start.lab
        for (let m = rnd(3); m > 0; m--) lab = addMaker(lab, start.lab)
        if (rnd(6) === 0) lab = takeOut(lab, 1)
        for (const maker of lab.makers) lab = withStock(lab, maker.id, 5_000 + rnd(296) * 1_000)
        lab = withBand(withDepth(pay(lab, 50 + rnd(9_951)), start.lab, 500 + rnd(120) * 100), 50 * (1 + rnd(10)))
        for (const b of basinsOf(stateOf(lab), split(stateOf(lab)))) {
          if (b.amount > 0) highest = Math.max(highest, b.level / scale.base - 1)
        }
      }
      assert.ok(highest <= end * (1 + 1e-6), `${highest} over ${end}`)
      assert.ok(highest > end * 0.9, `${highest}: the sweep did not reach near the end`)
    }
  })
})

describe('a maker outside its limit', () => {
  it('has its lid at its own price, on its floor, and no water', () => {
    for (const start of [open, mumb]) {
      const lab = outside(start)
      assert.equal(split(stateOf(lab)).legs[1]!.status, 2)
      const tank = tankOf(lab, start)
      const out = tank.basins[2]!
      assert.equal(out.water, null)
      assert.ok(Math.abs(out.lid!.y - out.floorY) < 1e-6)
      assert.ok(Math.abs(out.lid!.y - yOf(tank, start, lidLevels(lab, start)[2]!)) < 1e-6)
      assert.ok(out.floorY < tank.basins[0]!.floorY, 'a worse price stands higher')
    }
  })
})

describe('the figures on the water', () => {
  it('every basin with water carries its figure, at every width, in both directions', () => {
    for (const start of [open, mumb]) {
      for (const [name, lab] of crowded(start)) {
        const s = split(stateOf(lab))
        const want = waterFigures(s, lab)
        for (const at of WIDTHS) {
          const tank = tankOf(lab, start, at)
          assert.deepEqual(tank.figures.map((f) => f.text), [want.pool, ...want.makers].filter((f) => f !== null), `${name} at ${at.W}`)
        }
      }
    }
  })
  it('no label or figure is on top of another, and none leaves the drawing', () => {
    for (const start of [open, mumb]) {
      for (const [name, lab] of crowded(start)) {
        for (const at of WIDTHS) {
          const tank = tankOf(lab, start, at)
          const all = texts(tank)
          all.forEach((a, i) => {
            assert.ok(a.box.x0 >= 0 && a.box.x1 <= at.W && a.box.y0 >= 0 && a.box.y1 <= tank.H, `${name} at ${at.W}: “${a.text}” leaves`)
            for (const b of all.slice(i + 1)) assert.ok(!overlap(a.box, b.box), `${name} at ${at.W}: “${a.text}” on “${b.text}”`)
          })
        }
      }
    }
  })
  it('the water’s area is what each takes', () => {
    for (const lab of [open.lab, three(open), pay(open.lab, 4_000)]) {
      const s = split(stateOf(lab))
      const tank = tankOf(lab, open)
      const area = tank.basins.map((b) => (b.water ? b.w * (b.floorY - b.water.y) : 0))
      const taken = [s.poolIn, ...s.legs.map((l) => l.amountIn)].map(Number)
      // The floors stand above the drawing's own by the fee, the same for all.
      const sum = (all: number[]) => all.reduce((a, b) => a + b, 0)
      area.forEach((a, i) => assert.ok(Math.abs(a / sum(area) - taken[i]! / sum(taken)) < 0.002, `basin ${i}: ${a / sum(area)}`))
    }
  })
})

describe('room for one more, and the controls', () => {
  it('a dashed basin where the next maker would go: not with three, nor on a phone', () => {
    assert.ok(tankOf(open.lab, open).ghost)
    assert.equal(tankOf(three(open), open).ghost, null)
    assert.equal(tankOf(open.lab, open, WIDTHS[3]).ghost, null)
  })
  it('under their basins when they fit, side by side and inside; otherwise not placed', () => {
    for (const lab of [open.lab, three(open)]) {
      const tank = tankOf(lab, open, WIDTHS[1])
      const placed = placeControls(tank.basins, 760)!
      assert.equal(placed.length, lab.makers.length + 1)
      placed.forEach((c, i) => {
        assert.ok(c.x >= 0 && c.x + c.w <= 760)
        assert.ok(c.w >= 166)
        if (i) assert.ok(c.x >= placed[i - 1]!.x + placed[i - 1]!.w + 18 - 1e-9)
      })
    }
    assert.equal(placeControls(tankOf(three(open), open, WIDTHS[2]).basins, 472), null)
    assert.equal(placeControls(tankOf(open.lab, open, WIDTHS[3]).basins, 350), null)
  })
})
