import { at, tributary, type Geometry } from '../../src/river/geometry.ts'

const smooth = (a: number, b: number, y: number) => {
  const t = Math.min(1, Math.max(0, (y - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** The spans of water on the line y, at the given flow and share. */
export function water(geo: Geometry, y: number, share: number, flow: number): [number, number][] {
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
