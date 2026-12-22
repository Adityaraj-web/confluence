import { useState } from 'react'
import Debug from './page/Debug.tsx'
import Header from './page/Header.tsx'
import Hero from './page/Hero.tsx'
import { useQuote } from './page/quoteState.ts'
import Sea from './page/Sea.tsx'
import { useStill } from './page/still.ts'
import River, { type RiverStats } from './river/River.tsx'

const debug = new URLSearchParams(location.search).has('debug')

export default function App() {
  const quote = useQuote()
  const { still, paused, toggle } = useStill()
  const [stats, setStats] = useState<RiverStats | null>(null)

  return (
    <>
      <River share={quote.share} flow={quote.flow} still={still} onStats={debug ? setStats : undefined} />
      <Header />
      <main id="top">
        <Hero quote={quote} />
        {/* The other sections come next (C3). Until then these hold the reference's heights, so the river's path
            is the one the page will have. */}
        <section id="record" data-river="left"><div className="right hold-record" /></section>
        <section id="inside" data-river="scene">
          <h2>Follow the 1,000</h2>
          <div className="scene" id="scene" aria-hidden="true" />
        </section>
        <section id="guard" data-river="left" data-wide=""><div className="right hold-guard" /></section>
        <section id="checks" data-river="right"><div className="left hold-checks" /></section>
      </main>
      <Sea paused={paused} onPause={toggle} />
      {debug && <Debug stats={stats} block={quote.source.block} endpoint={quote.source.endpoint ?? 'none (recorded data)'} />}
    </>
  )
}
