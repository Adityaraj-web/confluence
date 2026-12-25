import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { at, river, widthOf, type Seg } from '../src/activity/river.ts'

const seg = (y: number, over: Partial<Seg> = {}): Seg => ({ y, h: 108, w: 180, s: 0.55, seed: y, above: true, below: true, ...over })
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

    it(`${W} px: the same rows give the same paths`, () => {
      assert.deepEqual(river(segs, [], W, H), river(segs, [], W, H))
    })
  }

  it('the thin water meanders whatever its rows lean to: it crosses the column’s middle at every join', () => {
    // A run of dust swaps: with any seeds, neighbours often lean the same way.
    const thin = [3, 5, 8, 13, 21, 34, 55, 89].map((seed, i) => seg(36 + i * 72, { seed, h: 72, w: 5, s: 0 }))
    const { points } = river(thin, [], 290, 576)
    const off = (y: number) => {
      const p = at(points, y)
      return (p.L + p.R) / 2 - 145
    }
    for (const [i, g] of thin.entries()) {
      assert.ok(Math.abs(off(g.y)) > 15, `row ${i} is straight: ${off(g.y)}`)
      if (i) assert.ok(Math.abs(off(g.y - 36)) < 1.5, `the join above row ${i} is off the middle: ${off(g.y - 36)}`)
    }
  })

  // Small rows, as the river has between swaps: a maker joins at the middle one, or leaves it.
  const around = (kind: 'joins' | 'leaves') => {
    const before = kind === 'leaves'
    const thin = [3, 5, 8].map((seed, i) => seg(36 + i * 72, {
      seed, h: 72, w: 5, s: 0, above: i === 1 ? !before : i === 0 ? !before : before, below: i === 1 ? before : i === 2 ? before : !before,
    }))
    return { g: thin[1]!, ...river(thin, [{ kind, seg: 1 }], 290, 216) }
  }

  it('the thin water curves into its joins without a kink: its bend runs the whole half row', () => {
    const thin = [3, 5, 8, 13, 21, 34, 55, 89].map((seed, i) => seg(36 + i * 72, { seed, h: 72, w: 5, s: 0 }))
    const { points } = river(thin, [], 290, 576)
    for (let i = 1; i < points.length; i++) {
      const moved = Math.abs((points[i]!.L + points[i]!.R) / 2 - (points[i - 1]!.L + points[i - 1]!.R) / 2)
      assert.ok(moved <= 3, `at y ${points[i]!.y}: ${moved.toFixed(1)} px sideways in one step`)
    }
  })

  for (const [kind, side] of [['joins', -1], ['leaves', 1]] as const)
    it(`where a maker ${kind}, the jade in the thin water ends at its stream, and the stream ends on the river`, () => {
      const { g, points, paths } = around(kind)
      const meets = g.y + side * 14
      for (const p of points.filter((p) => Math.abs(p.y - g.y) <= g.h / 2)) {
        // The side of the meeting that the maker's water is on: above it where it joins, below it where it leaves.
        const past = (p.y - meets) * side
        if (past >= 2) assert.ok((p.M - p.L) / (p.R - p.L) > 0.4, `y ${p.y}: no jade on the maker's side of its stream`)
        if (past <= -2) assert.ok(p.M - p.L < 0.1, `y ${p.y}: a stub of jade past the stream, ${(p.M - p.L).toFixed(1)} px`)
      }
      const stream = paths.find((p) => p.stroke === (kind === 'joins' ? '#0B645B' : 'url(#dry)'))!
      const [x, y] = stream.d.split(' ').slice(-2).map(Number) as [number, number]
      const bank = at(points, y)
      assert.equal(y, meets)
      assert.ok(x >= bank.L && x <= bank.R, `the stream ends at ${x}, the water there is ${bank.L.toFixed(1)} to ${bank.R.toFixed(1)}`)
    })

  it('the line between two makers’ shares stops short of the number written across it', () => {
    const [W, H] = [290, 108]
    const g = seg(54, { s: 0.55, splits: [0.64] })
    const foam = river([g], [], W, H).paths.filter((p) => p.stroke === '#F8F6EA')
    assert.equal(foam.length, 2, 'the seam and the line between the makers')
    const heights = (d: string) => [...d.matchAll(/[ML]-?[\d.]+ (-?[\d.]+)/g)].map((m) => Number(m[1]))
    assert.ok(heights(foam[1]!.d).every((y) => Math.abs(y - g.y) >= 13), 'the line crosses the label')
    assert.ok(heights(foam[1]!.d).some((y) => y < g.y) && heights(foam[1]!.d).some((y) => y > g.y), 'a line on both sides')
    assert.ok(heights(foam[0]!.d).some((y) => Math.abs(y - g.y) < 13), 'the seam runs through')
  })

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

// Rows as the page stacks them, top to bottom; `open` is a slip's height, put under one of them.
const ROWS = [
  { seed: 11, h: 108, w: 180, s: 0.55 }, { seed: 23, h: 108, w: 120, s: 0.3 }, { seed: 37, h: 72, w: 30, s: 0.5 },
  { seed: 41, h: 108, w: 200, s: 0 , dry: true }, { seed: 59, h: 108, w: 90, s: 0.8 }, { seed: 61, h: 108, w: 170, s: 0.55 },
]
type Row = (typeof ROWS)[number]
const stack = (rows: Row[], open?: { under: Row; by: number }): Seg[] => {
  let top = 0
  return rows.map((r) => {
    const y = top + r.h / 2
    top += r.h + (open && r === open.under ? open.by : 0)
    return { ...r, y, above: true, below: true }
  })
}
const draw = (segs: Seg[], W: number) => ({ segs, ...river(segs, [], W, segs.at(-1)!.y + segs.at(-1)!.h / 2) })
const six = (n: number) => Math.round(n * 1e6) / 1e6
/** A row's banks and seam within `reach` px of its middle, by the height from it. */
const banks = ({ segs, points }: ReturnType<typeof draw>, seed: number, reach: number) => {
  const { y } = segs.find((g) => g.seed === seed)!
  return new Map(points.filter((p) => Math.abs(p.y - y) <= reach + 1e-6)
    .map((p) => [six(p.y - y), [six(p.L), six(p.M), six(p.R)]]))
}
/** A row's engraved lines, by the height from its middle. */
const engraving = ({ segs, paths }: ReturnType<typeof draw>, seed: number) => {
  const k = segs.findIndex((g) => g.seed === seed)
  return paths.filter((p) => p.row === k).map((p) => ({
    ...p, row: undefined, d: p.d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${x} ${(Number(y) - segs[k]!.y).toFixed(1)}`),
  }))
}

describe('test_P303_riverStill: a row may change only where it joins a neighbour that changed', () => {
  const [a, b, c, d, e, f] = ROWS as [Row, Row, Row, Row, Row, Row]
  const arrival = { seed: 71, h: 108, w: 60, s: 0.4 }
  const older = [{ seed: 83, h: 108, w: 140, s: 0.2 }, { seed: 97, h: 72, w: 20, s: 0 }]
  /** What happens, and which row has a neighbour that changed. */
  const cases: [string, Seg[], Row[]][] = [
    ['an arrival', stack([arrival, ...ROWS]), [a]],
    ['“Further upstream”', stack([...ROWS, ...older]), [f]],
    ['a slip opened under the second row', stack(ROWS, { under: b, by: 400 }), []],
    ['a slip opened under the fifth', stack(ROWS, { under: e, by: 400 }), []],
  ]
  for (const W of [290, 132]) {
    const before = draw(stack(ROWS), W)
    for (const [what, segs, joined] of cases) {
      const after = draw(segs, W)
      it(`${W} px, ${what}: every row’s banks near its middle are the same`, () => {
        for (const row of [a, b, c, d, e, f])
          assert.deepEqual(banks(after, row.seed, 0.2 * row.h), banks(before, row.seed, 0.2 * row.h), `row ${row.seed}`)
      })
      it(`${W} px, ${what}: a row that joins the same neighbours is the same all over, engraving and all`, () => {
        for (const row of [a, b, c, d, e, f].filter((r) => !joined.includes(r))) {
          assert.deepEqual(banks(after, row.seed, row.h / 2), banks(before, row.seed, row.h / 2), `row ${row.seed}`)
          assert.ok(engraving(before, row.seed).length > 0 || row.w < 40, `row ${row.seed} has no engraving`)
          assert.deepEqual(engraving(after, row.seed), engraving(before, row.seed), `row ${row.seed}`)
        }
      })
    }

    it(`${W} px: no notch in the banks or the contour lines where two rows join`, () => {
      for (const { segs, paths, points } of [before, ...cases.map(([, segs]) => draw(segs, W))]) {
        const joins = segs.slice(0, -1).map((g) => g.y + g.h / 2)
        const lines = paths.filter((p) => p.stroke === '#0B2B2C' && (p.opacity ?? 1) <= 0.2 && p.d.includes('L'))
          .flatMap((p) => p.d.split('M').filter(Boolean).map((l) => l.split('L').map((q) => q.split(' ').map(Number))))
        assert.equal(lines.length, 10)
        lines.push(points.map((p) => [p.L, p.y]), points.map((p) => [p.R, p.y]))
        for (const line of lines) {
          // Where the two rows sample their join themselves, they agree.
          const once = line.filter(([x, y], i) => {
            if (i === 0 || Math.abs(y! - line[i - 1]![1]!) > 0.01) return true
            assert.ok(Math.abs(x! - line[i - 1]![0]!) <= 0.15, `two places at y ${y}: ${line[i - 1]![0]} and ${x}`)
            return false
          })
          const move = (i: number) => (once[i] && once[i - 1] ? Math.abs(once[i]![0]! - once[i - 1]![0]!) : 0)
          // A notch is a jump at a join that what is beside it does not explain.
          for (let i = 1; i < once.length; i++)
            if (joins.some((y) => once[i - 1]![1]! <= y + 0.5 && once[i]![1]! >= y - 0.5))
              assert.ok(move(i) <= Math.max(move(i - 1), move(i + 1)) + 1.5,
                `at y ${once[i - 1]![1]}: a jump of ${move(i).toFixed(1)} between ${move(i - 1).toFixed(1)} and ${move(i + 1).toFixed(1)}`)
        }
      }
    })
  }
})
