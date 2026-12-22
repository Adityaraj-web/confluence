import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { at, flowFactor, layout, tributary, type Boxes, type Geometry, type Rect } from '../src/river/geometry.ts'

interface Fixture { boxes: Boxes; expected: Geometry; text: (Rect & { what: string })[] }
// Recorded from the reference in a browser by e2e/reference-boxes.ts.
const fixtures: Record<string, Fixture> = JSON.parse(
  readFileSync(new URL('./fixtures/reference-geometry.json', import.meta.url), 'utf8'))

const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} != ${b}`)
const smooth = (a: number, b: number, y: number) => {
  const t = Math.min(1, Math.max(0, (y - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** The spans of water on the line y, at the given flow and share. */
function water(geo: Geometry, y: number, share: number, flow: number): [number, number][] {
  if (y < geo.y0) {
    return (['maker', 'pool'] as const)
      .map((who) => tributary(geo, y, who, share, flow))
      .filter((c) => c.w > 0)
      .map((c) => [c.x - c.w, c.x + c.w])
  }
  // As the shader is fed: the first two control points widen with the amount.
  const points = geo.points.map((p, i) => [p[0], p[1], i < 2 ? p[2] * flow : p[2]] as Geometry['points'][number])
  const c = at({ ...geo, points }, y)
  const { a, b, g } = geo.island
  const gap = g * smooth(a, a + 260, y) * (1 - smooth(b - 260, b, y))
  return [[c.x - c.w - gap, c.x + c.w + gap]]
}

describe('test_P301_geometry', () => {
  for (const [width, { boxes, expected, text }] of Object.entries(fixtures)) {
    it(`${width} px: the reference's control points`, () => {
      const geo = layout(boxes)
      assert.equal(geo.small, expected.small)
      assert.equal(geo.points.length, expected.points.length)
      geo.points.forEach((p, i) => p.forEach((v, j) => near(v, expected.points[i]![j]!, `point ${i}.${j}`)))
      near(geo.y0, expected.y0, 'y0')
      near(geo.sea, expected.sea, 'sea')
      geo.trib.forEach((v, i) => near(v, expected.trib[i]!, `trib ${i}`))
      for (const k of ['a', 'b', 'g', 'top', 'height'] as const) near(geo.island[k], expected.island[k], `island ${k}`)
    })

    it(`${width} px: no heading or text column sits on water`, () => {
      const geo = layout(boxes)
      const hits = new Set<string>()
      for (const flow of [flowFactor(50), flowFactor(1000), flowFactor(3000)])
        for (const share of [0, 0.55, 1])
          for (const r of text)
            for (let y = r.top; y <= r.top + r.height; y += 4)
              for (const [left, right] of water(geo, y, share, flow))
                if (left < r.left + r.width && right > r.left) hits.add(r.what)
      assert.deepEqual([...hits], [])
    })

    it(`${width} px: the streams' widths at the meeting point are the share`, () => {
      const geo = layout(boxes)
      for (const share of [0, 0.25, 0.5509, 1]) {
        const flow = flowFactor(1000)
        const maker = tributary(geo, geo.y0, 'maker', share, flow)
        const pool = tributary(geo, geo.y0, 'pool', share, flow)
        const half = at(geo, geo.y0).w * flow
        near(maker.w + pool.w, half, 'together they are the channel')
        near(maker.w / half, share, 'maker share')
        near(maker.x + maker.w, pool.x - pool.w, 'they meet')
      }
    })
  }

  it('total width grows with the amount', () => {
    near(flowFactor(1000), 1, 'at 1,000')
    near(flowFactor(3000), 0.68 + 0.32 * Math.sqrt(3), 'at 3,000')
  })

  it('refuses a layout with more control points than the shader takes', () => {
    const b = fixtures['1440']!.boxes
    const many = { ...b, sections: [...b.sections, ...b.sections, ...b.sections] }
    assert.throws(() => layout(many), /16 control points/)
  })
})
