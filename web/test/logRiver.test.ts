import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { at, river, widthOf, type Seg } from '../src/activity/river.ts'

const seg = (y: number, over: Partial<Seg> = {}): Seg => ({ y, h: 108, w: 180, s: 0.55, above: true, below: true, ...over })
const SHARES = [0, 0.1, 0.55, 0.9, 1]

describe('test_P303_riverShape', () => {
  for (const [W, H] of [[290, 560], [240, 560], [132, 640]] as const) {
    const segs = SHARES.map((s, i) => seg(54 + i * 108, { s, w: widthOf([1000, 250, 1000, 40, 5000][i]!, W) }))

    it(`${W} px: the jade width at a swap’s middle is the maker’s share within 1%`, () => {
      const { points } = river(segs, [], W, H)
      for (const g of segs) {
        const p = at(points, g.y)
        assert.ok(p.R - p.L > 7, `${g.y}: no water`)
        assert.ok(Math.abs((p.M - p.L) / (p.R - p.L) - g.s) <= 0.01, `share ${g.s}: ${(p.M - p.L) / (p.R - p.L)}`)
      }
    })

    it(`${W} px: nothing leaves the column, even for a swap far past the cap`, () => {
      const huge = [seg(54, { w: widthOf(10_000_000, W), dry: true }), seg(162, { w: widthOf(10_000_000, W) })]
      for (const p of [...river(segs, [], W, H).points, ...river(huge, [], W, 216).points])
        assert.ok(p.L >= 0 && p.L <= p.M && p.M <= p.R && p.R <= W, `${p.y}: ${p.L} ${p.M} ${p.R}`)
    })

    it(`${W} px: the same rows give the same paths, and a swap arriving above leaves the older water as it was`, () => {
      assert.deepEqual(river(segs, [], W, H), river(segs, [], W, H))
      const before = river(segs, [], W, H).points
      const after = river([seg(54), ...segs.map((g) => ({ ...g, y: g.y + 108 }))], [], W, H + 108).points
      // From the middle of the second swap down, nothing has changed.
      for (const p of before.filter((p) => p.y > segs[1]!.y)) {
        const moved = at(after, p.y + 108)
        assert.deepEqual([moved.L, moved.M, moved.R], [p.L, p.M, p.R])
      }
    })
  }

  it('grows with the square root of the amount, up to the column', () => {
    assert.ok(Math.abs(widthOf(400, 290) - 6 - 2 * (widthOf(100, 290) - 6)) < 1e-9)
    assert.equal(widthOf(1_000_000, 290), 290 * 0.86)
  })

  it('draws a dry bed only where the maker was out, and each mark it is given', () => {
    const fills = (segs: Seg[], marks: Parameters<typeof river>[1]) => river(segs, marks, 290, 324).paths
    const rows = [seg(54), seg(162, { s: 0, dry: true }), seg(270)]
    assert.equal(fills(rows, []).filter((p) => p.part === 'dry').length, 1)
    assert.equal(fills([seg(54)], []).filter((p) => p.part === 'dry').length, 0)
    for (const kind of ['joins', 'leaves', 'source', 'gap'] as const)
      assert.ok(fills(rows, [{ kind, seg: 1 }]).length > fills(rows, []).length, kind)
  })
})
