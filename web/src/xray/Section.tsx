// The section and the tide as one drawing (section.ts). Choosing a step changes opacity. "Follow it" does not render
// this again: it moves the lead line and sets opacity on what is already there (useFollow).
import { memo, type Ref } from 'react'
import { debtsLit, type Block, type Debt, type Drawing, type Label, type Line } from './section.ts'
import type { Step } from './steps.ts'

const DIM = 0.2
const INK = '#0B2B2C'

const Lines = ({ lines, opacity }: { lines: Line[]; opacity: number }) => lines.map((l, j) => (
  <path key={j} d={l.d} fill="none" stroke={l.stroke} strokeOpacity={opacity} strokeWidth={l.width} strokeDasharray={l.dash} strokeDashoffset={l.offset} />
))

const Written = ({ label, fill, weight = 650 }: { label: Label; fill: string; weight?: number }) => (
  <>
    <rect x={label.back.x} y={label.back.y} width={label.back.w} height={label.back.h} fill={fill} />
    <text x={label.x} y={label.y} fontSize={label.size} fontWeight={weight} fill={label.color}>{label.text}</text>
  </>
)

const OneBlock = ({ b, lit }: { b: Block; lit: boolean }) => (
  <g data-at={b.place} opacity={lit ? undefined : DIM}>
    <rect x={b.rect.x} y={b.rect.y} width={b.rect.w} height={b.rect.h} fill={b.fill}
      {...(b.edge && { stroke: INK, strokeWidth: b.edge.width, strokeOpacity: b.edge.opacity })} />
    <Lines lines={b.lines} opacity={0.55} />
    {b.label && <Written label={b.label} fill={b.fill} />}
  </g>
)

const OneDebt = ({ d, lit }: { d: Debt; lit: boolean }) => (
  <g opacity={lit ? undefined : 0.28}>
    <rect data-debt={d.who} x={d.rect.x} y={d.rect.y} width={d.rect.w} height={d.rect.h} fill={d.color} />
    <Lines lines={d.lines} opacity={0.6} />
    {d.label && <Written label={d.label} fill={d.color} />}
  </g>
)

export default memo(function Section({ drawing, step, lit, label, svg }: {
  drawing: Drawing
  /** The chosen step, or null for the whole swap, and what it keeps lit. */
  step: Step | null
  lit: (i: number) => boolean
  label: string
  svg: Ref<SVGSVGElement>
}) {
  const { W, H, mid, low, contours, blocks, pool, debts, words, wordSize, zero } = drawing
  const debtLit = debtsLit(step)
  return (
    <svg id="bed" ref={svg} role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} style={{ height: H }}>
      <defs><clipPath id="tide"><rect data-clip x="0" y="0" width={W} height={H} /></clipPath></defs>
      {contours.map((c, n) => <path key={n} d={c.d} fill="none" stroke={INK} strokeOpacity={c.opacity} />)}
      {blocks.map((b) => <OneBlock key={b.i} b={b} lit={lit(b.i)} />)}
      {pool && (
        <g data-at={pool.place} data-pool opacity={lit(-1) ? undefined : DIM}>
          <rect x={pool.rect.x} y={pool.rect.y} width={pool.rect.w} height={pool.rect.h} fill="#C18E53" />
          <path d={pool.dash} stroke="#ECCB98" strokeWidth="1.4" strokeDasharray="11 5 20 6" fill="none" />
        </g>
      )}
      <g clipPath="url(#tide)">{debts.map((d, n) => <OneDebt key={n} d={d} lit={debtLit(d)} />)}</g>
      <path d={`M0 ${mid}H${W}`} stroke={INK} strokeWidth="2.5" />
      <circle cx={W - 5} cy={mid} r="5" fill="#E9F0EC" stroke={INK} strokeWidth="2.4" />
      {zero && <circle data-zero cx={W - 5} cy={mid} r="3.8" fill="#F8F6EA" />}
      {words && (
        <>
          <text x="0" y={mid - 9} fontSize={wordSize} fill={INK} fontWeight="650">Owed to the pool</text>
          <text x="0" y={mid + wordSize + 7} fontSize={wordSize} fill="#3C5655">zero</text>
        </>
      )}
      <g data-lead opacity="0">
        <path d={`M0 0V${low}`} stroke={INK} strokeWidth="2" />
        <path d={`M0 ${low - 2}l-5 5v7h10v-7z`} fill={INK} />
      </g>
    </svg>
  )
})
