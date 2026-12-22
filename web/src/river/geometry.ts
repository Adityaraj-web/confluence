// The only source of river positions: the shader's control points, the flat river, the labels and the gauge.
// Document pixels. Ported from docs/design/p3-01-home.html.

export const MAX_POINTS = 16

export interface Rect { left: number; top: number; width: number; height: number }

export type Section =
  | { kind: 'left' | 'right'; wide: boolean; box: Rect }
  | { kind: 'scene'; box: Rect }

export interface Boxes {
  width: number
  height: number
  hero: Rect
  run: Rect
  sections: Section[]
  footer: Rect
}

export interface Island { a: number; b: number; g: number; top: number; height: number }

export interface Geometry {
  width: number
  height: number
  small: boolean
  y0: number
  points: [y: number, x: number, halfWidth: number][]
  sea: number
  trib: [makerReach: number, poolReach: number, makerPower: number, height: number]
  island: Island
}

export interface Channel { x: number; w: number }

/** The reference's phone layout starts at this width. */
const PHONE = 820

export function layout({ width: W, height: H, hero, run, sections, footer }: Boxes): Geometry {
  const small = W <= PHONE
  const base = small ? W * 0.3 : Math.min(W * 0.118, 190)
  const y0 = small ? run.top + 340 : hero.top + hero.height * 0.5
  const points: Geometry['points'] = [
    [y0, small ? W * 0.5 : W * (W < 1180 ? 0.765 : 0.735), base],
    [small ? y0 + 90 : hero.top + hero.height * 0.78, small ? W * 0.56 : W * 0.715, base * (small ? 0.8 : 1)],
  ]
  let island: Island = { a: 1e6, b: 1e6 + 600, g: 0, top: 0, height: 1 }
  for (const s of sections) {
    const { top, height } = s.box
    if (s.kind === 'scene') {
      const x = small ? W * 0.5 : W * 0.36
      const w = small ? W * 0.215 : Math.min(W * 0.104, 165)
      if (small) points.push([top - 235, W - 6, 20])
      points.push([top - (small ? 20 : 0), x, w], [top + height + 20, x, w])
      island = {
        a: top + height * 0.17, b: top + height * 0.92, g: small ? W * 0.075 : Math.min(W * 0.05, 80), top, height,
      }
      continue
    }
    const x = small ? W - 6 : s.kind === 'left' ? W * 0.165 : W * 0.845
    const w = small ? 20 : Math.min(W * (s.wide ? 0.098 : 0.078), s.wide ? 160 : 125)
    const ease = small ? 0 : Math.min(190, height * 0.3)
    const drift = small ? 0 : (s.kind === 'left' ? -1 : 1) * W * 0.012
    points.push([top + ease, x, w], [top + height - ease * 0.8, x + drift, w])
  }
  points.push([footer.top + footer.height * (small ? 0.3 : 0.42), W * 0.5, W * 0.62], [H + 400, W * 0.5, W * 0.9])
  if (points.length > MAX_POINTS)
    throw new Error(`${points.length} points: the shader takes at most ${MAX_POINTS} control points`)
  return {
    width: W,
    height: H,
    small,
    y0,
    points,
    sea: footer.top + footer.height * 0.42,
    trib: small ? [W * 0.62, W * 0.62, 1.9, 300] : [W * 0.115, W * 0.5, 1.7, y0 + 40],
    island,
  }
}

export const smooth = (from: number, to: number, y: number): number => {
  const t = Math.min(1, Math.max(0, (y - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

export function at({ points }: Geometry, y: number): Channel {
  let r = { x: points[0]![1], w: points[0]![2] }
  for (let i = 0; i < points.length - 1; i++) {
    const [ay, ax, aw] = points[i]!
    const [by, bx, bw] = points[i + 1]!
    if (y >= ay) {
      const s = smooth(ay, by, y)
      r = { x: ax + (bx - ax) * s, w: aw + (bw - aw) * s }
    }
  }
  return r
}

/** One water above the meeting point. */
export function tributary(geo: Geometry, y: number, who: 'maker' | 'pool', share: number, flow: number): Channel {
  const c = at(geo, geo.y0)
  const half = c.w * flow
  const [makerReach, poolReach, makerPower, height] = geo.trib
  const t = Math.max(0, (geo.y0 - y) / height)
  return who === 'maker'
    ? { x: c.x + half * (share - 1) - makerReach * t ** makerPower, w: half * share }
    : { x: c.x + half * share + poolReach * t ** 1.9, w: half * (1 - share) }
}

/** Total width grows with the amount. The page claims no scale. */
export function flowFactor(tokens: number): number {
  return 0.68 + 0.32 * Math.sqrt(tokens / 1000)
}

/** The points the shader is fed: the two at the meeting point widen with the amount. */
export function controlPoints(geo: Geometry, flow: number): Geometry['points'] {
  return geo.points.map((p, i) => [p[0], p[1], i < 2 ? p[2] * flow : p[2]])
}

export interface Labels {
  maker: { x: number; y: number }
  pool: { x: number; y: number }
  /** Still water under the two labels for the shader: x, y, radius, twice. */
  calm: [number, number, number, number, number, number]
}

/** Where the two labels ride above the meeting point, in document pixels. */
export function labels(geo: Geometry, share: number, flow: number): Labels {
  const { small, y0, width } = geo
  const y = y0 - (small ? 112 : y0 * 0.44)
  const y2 = y0 - (small ? 112 : y0 * 0.34)
  const dry = share < DRY
  const maker = tributary(geo, y, 'maker', dry ? 0 : share, flow)
  const pool = tributary(geo, y2, 'pool', share, flow)
  if (dry) maker.x += at(geo, y0).w * flow * 0.45 - (small ? 0 : 26)
  const radius = small ? 80 : 120
  return {
    maker: { x: maker.x, y },
    pool: { x: Math.min(pool.x, width - (small ? 64 : 90)), y: y2 },
    calm: [maker.x, y, radius, Math.min(pool.x, width - 90), y2, radius],
  }
}

/** A share under this is no water at all, as in the shader. */
export const DRY = 0.004

type XY = [number, number]
const path = (points: XY[]) => `M${points.map((p) => p.map((v) => v.toFixed(1)).join()).join('L')}Z`

/** The river as flat shapes, for browsers without WebGL. */
export function flatPaths(geo: Geometry, share: number, flow: number) {
  const { y0, height, width, island } = geo
  const left: XY[] = []
  const right: XY[] = []
  const seam: XY[] = []
  for (let y = y0; y <= height; y += 24) {
    const c = at(geo, y)
    const w = c.w * (1 + (flow - 1) * Math.max(0, 1 - (y - y0) / 900))
    left.push([c.x - w, y])
    right.unshift([c.x + w, y])
    seam.push([c.x + w * (2 * share - 1), y])
  }
  const sides = { maker: [[], []] as [XY[], XY[]], pool: [[], []] as [XY[], XY[]], bed: [[], []] as [XY[], XY[]] }
  const half = at(geo, y0).w * flow
  for (let y = (y0 % 16) + 2 - 16; y <= y0 + 2.5; y += 16) {
    for (const who of ['maker', 'pool'] as const) {
      const c = tributary(geo, y, who, share, flow)
      sides[who][0].push([c.x - c.w, y])
      sides[who][1].unshift([c.x + c.w, y])
    }
    // The dry bed of a maker that is out, where the shader hatches it.
    const bed = tributary(geo, y, 'maker', 0, flow).x + half * 0.45
    sides.bed[0].push([bed - half * 0.4, y])
    sides.bed[1].unshift([bed + half * 0.4, y])
  }
  const isleLeft: XY[] = []
  const isleRight: XY[] = []
  for (let y = island.a; y <= island.b && y <= height; y += 20) {
    const c = at(geo, y)
    const gap = island.g * smooth(island.a, island.a + 260, y) * (1 - smooth(island.b - 260, island.b, y))
    const middle = c.x + c.w * (2 * share - 1)
    isleLeft.push([middle - gap, y])
    isleRight.unshift([middle + gap, y])
  }
  return {
    silt: path(left.concat(right)),
    jade: path(left.concat([...seam].reverse())),
    makerTributary: path(sides.maker[0].concat(sides.maker[1])),
    poolTributary: path(sides.pool[0].concat(sides.pool[1])),
    dryBed: share < DRY ? path(sides.bed[0].concat(sides.bed[1])) : '',
    island: isleLeft.length ? path(isleLeft.concat(isleRight)) : '',
    sea: `M0 ${geo.sea}H${width}V${height}H0Z`,
  }
}
