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

export function layout(boxes: Boxes): Geometry {
  throw new Error(`not built: layout ${boxes.width}`)
}

export function at(geo: Geometry, y: number): Channel {
  throw new Error(`not built: at ${geo.width} ${y}`)
}

/** One water above the meeting point. */
export function tributary(geo: Geometry, y: number, who: 'maker' | 'pool', share: number, flow: number): Channel {
  throw new Error(`not built: tributary ${geo.width} ${y} ${who} ${share} ${flow}`)
}

/** Total width grows with the amount. */
export function flowFactor(tokens: number): number {
  throw new Error(`not built: flowFactor ${tokens}`)
}
