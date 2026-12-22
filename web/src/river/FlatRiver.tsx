// The river without WebGL: the same geometry and the same data, in flat colour.
import { flatPaths, type Geometry } from './geometry.ts'

export default function FlatRiver({ geo, share, flow }: { geo: Geometry; share: number; flow: number }) {
  const p = flatPaths(geo, share, flow)
  return (
    <svg id="flat" aria-hidden="true" width={geo.width} height={geo.height}>
      <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="10" height="10" fill="#D9DAC7" />
        <rect width="3" height="10" fill="#A58A63" />
      </pattern>
      <path data-water="silt" d={p.silt} fill="#C18E53" />
      {share > 0 && <path data-water="jade" d={p.jade} fill="#0B645B" />}
      {share > 0 && <path data-water="jade" d={p.makerTributary} fill="#0B645B" />}
      <path data-water="silt" d={p.poolTributary} fill="#C18E53" />
      {p.dryBed && <path data-bed="" d={p.dryBed} fill="url(#hatch)" />}
      {p.island && <path d={p.island} fill="#E9F0EC" />}
      <path d={p.sea} fill="#2D6452" />
    </svg>
  )
}
