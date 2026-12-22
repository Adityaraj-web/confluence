import { useState } from 'react'
import Debug from './page/Debug.tsx'
import Checks from './page/Checks.tsx'
import Guard from './page/Guard.tsx'
import Header from './page/Header.tsx'
import Hero from './page/Hero.tsx'
import Record from './page/Record.tsx'
import Scene, { SCENE_SHARE } from './page/Scene.tsx'
import { useQuote } from './page/quoteState.ts'
import Sea from './page/Sea.tsx'
import { useStill } from './page/still.ts'
import { useTrial } from './page/trial.ts'
import { trialInside } from './chain/guard.ts'
import type { Geometry } from './river/geometry.ts'
import River, { type RiverStats } from './river/River.tsx'

const debug = new URLSearchParams(location.search).has('debug')

export default function App() {
  const quote = useQuote()
  const { still, paused, toggle } = useStill()
  const [stats, setStats] = useState<RiverStats | null>(null)
  const [geo, setGeo] = useState<Geometry | null>(null)
  const [scene, setScene] = useState(false)
  const [trial, setTrial] = useTrial(`${quote.view.amount} ${quote.view.zeroForOne}`)

  // What the water shows: a trial price past the maker's limit takes its stream away; inside it, the quote's split.
  // While the scene is on screen, the 21 December swap. Otherwise the quote.
  let share = scene ? SCENE_SHARE : quote.share
  if (trial !== null) share = trialInside(trial, quote.maker.strategy.bandBps) ? quote.share : 0

  return (
    <>
      {/* The sea's colour under the canvas, so the footer's light text has a dark ground even to a contrast checker,
          which cannot see into a canvas. The river paints over it. */}
      <div className="seabed" aria-hidden="true" />
      <River share={share} flow={quote.flow} still={still} onStats={debug ? setStats : undefined} onLayout={setGeo} />
      <Header />
      <main id="top">
        <Hero quote={quote} />
        <Record />
        <Scene geo={geo} onScreen={setScene} />
        <Guard quote={quote} geo={geo} trial={trial} onTrial={setTrial} />
        <Checks />
      </main>
      <Sea paused={paused} onPause={toggle} />
      {debug && <Debug stats={stats} block={quote.source.block} endpoint={quote.source.endpoint ?? 'none (recorded data)'} />}
    </>
  )
}
