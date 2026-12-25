// What /activity and /maker share: the header and footer of /swap, and how a drawing's paths are drawn.
import type { ReactNode } from 'react'
import type { Path } from './river.ts'

const REPO = 'https://github.com/Adityaraj-web/confluence'

export const Paths = ({ paths }: { paths: readonly Path[] }) => paths.map((p, i) => (
  <path key={i} data-part={p.part} d={p.d} fill={p.fill ?? 'none'} stroke={p.stroke} strokeWidth={p.width}
    strokeOpacity={p.opacity} strokeDasharray={p.dash} strokeDashoffset={p.offset} strokeLinecap={p.round ? 'round' : undefined} />
))

/** The hatching of a dry bed, which the drawings name `url(#dry)`. Once on a page. */
export const DryBed = () => (
  <svg className="dry" width="0" height="0" aria-hidden="true">
    <defs>
      <pattern id="dry" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="8" height="8" fill="#D9DAC7" />
        <rect width="2.4" height="8" fill="#A58A63" />
      </pattern>
    </defs>
  </svg>
)

export default function Frame({ at, children }: { at: 'activity' | 'maker' | 'xray' | 'lab' | 'docs'; children: ReactNode }) {
  const here = (page: 'activity' | 'maker' | 'lab' | 'docs') => (at === page ? 'page' : undefined)
  return (
    <>
      <header>
        <a className="mark" href="/" aria-label="Confluence, home">
          <svg viewBox="0 0 100 100" width="52" height="52" aria-hidden="true">
            <defs><clipPath id="disc"><circle cx="50" cy="50" r="48" /></clipPath></defs>
            <g clipPath="url(#disc)">
              <path d="M0 0H100V100H0Z" fill="#0B645B" />
              <path d="M100 0H50V44C50 58 60 62 56 74C53 84 46 88 48 100H100Z" fill="#C18E53" />
              <path d="M28-2C32 22 47 30 50 50C53 30 66 20 74-2Z" fill="#F8F6EA" />
            </g>
          </svg>
        </a>
        <nav aria-label="Site">
          <a href="/">Home</a>
          <a href="/swap" className="keep">Swap</a>
          <a href="/activity" className="keep" aria-current={here('activity')}>Activity</a>
          <a href="/maker" className="keep" aria-current={here('maker')}>Maker</a>
          <a href="/lab" className="keep" aria-current={here('lab')}>Lab</a>
          <a href="/docs" aria-current={here('docs')}>Docs</a>
          <a href={REPO}>GitHub</a>
        </nav>
      </header>
      <DryBed />
      {children}
      <footer>
        <b>No outside audit</b>
        <b>Test tokens with no value</b>
        <a href="/docs">Docs</a>
        <a href={`${REPO}/blob/main/docs/THREATS.md`}>Known risks</a>
        <a href="/#checks">Contracts</a>
      </footer>
    </>
  )
}
