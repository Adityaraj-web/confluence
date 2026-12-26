// The film's shots (P3-05): what each is about, where, for how long, and the caption under the picture. Also the
// film's clock. scripts/film.ts does the filming.
import { exactIn } from '../src/data/demo.ts'

export const FPS = 30
/** The page's window, and the scale it is photographed at: 1920x960. */
export const PICTURE = { width: 1280, height: 640, scale: 1.5 }
/** The strip under the picture that the caption stands in: the film is 1920x1080. */
export const STRIP = 120
/** An answer from the chain is delivered this many frames after it was asked for: 0.8 s. */
export const HELD_FRAMES = 24

/** The page's clock for one frame, in two steps: 16 then 17 ms, every third frame 1 ms more. 30 frames are 1 s. */
export const clockSteps = (frame: number): [number, number] => [16, frame % 3 === 2 ? 18 : 17]

export interface Shot {
  n: number
  seconds: number
  /** On the site; null for the end card, which the script draws itself. */
  path: string | null
  caption: string
}

/** A locked pixel ratio, or the page takes the stepped clock for a slow machine and stops the river. */
const HOME = '/?debug&dpr=1.5'

export const SHOTS: readonly Shot[] = [
  { n: 1, seconds: 11, path: HOME, caption: 'A pool and a market maker fill one swap together.' },
  { n: 2, seconds: 15, path: HOME, caption: 'Part of it comes from a maker’s own wallet.' },
  { n: 3, seconds: 8, path: HOME, caption: 'Too far from the opening price, the maker refuses.' },
  { n: 4, seconds: 12, path: '/swap?debug&dpr=1.5', caption: 'Rehearse the real transaction. No wallet needed.' },
  { n: 5, seconds: 8, path: '/activity', caption: 'Every swap, and who filled it.' },
  { n: 6, seconds: 13, path: `/xray?tx=${exactIn.tx}`, caption: 'One swap, call by call, until nothing is owed.' },
  { n: 7, seconds: 13, path: '/lab', caption: 'Change anything. The real contracts check it.' },
  { n: 8, seconds: 5, path: null, caption: 'Live on Unichain. Test tokens, no outside audit.' },
]

/** Under the mark on the end card. */
export const END_CARD = 'confluence-app.vercel.app'

export const frames = (shot: Shot) => shot.seconds * FPS
/** The frames that `--stills` photographs: the first, the middle one and the last. */
export const stillsOf = (shot: Shot): [number, number, number] => [0, Math.floor(frames(shot) / 2), frames(shot) - 1]
