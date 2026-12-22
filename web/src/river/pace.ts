// How often the river is drawn, and at what pixel ratio.

/** At most this often, on any screen. */
export const FRAME_MS = 1000 / 60
/** A median frame above this steps the ratio down. */
export const SLOW_MS = 22
/** Frames per judgement. */
export const WINDOW = 60
/** A longer gap is a hidden tab or a stall, not a frame. */
const GAP_MS = 250
const RATIOS = [1.5, 1, 0.75]

/** The part of the way to a new quote's streams to move in a frame of `dt` seconds: 94% of it in 400 ms. */
export const easeFactor = (dt: number) => 1 - Math.exp(-dt * 7)

/** Whether to draw on this screen refresh. The due time advances by one 60th per draw, so a 144 Hz screen
 *  averages 60 instead of settling on every third refresh (48). */
export function capFrame(now: number, next: number): { draw: boolean; next: number } {
  if (now < next - 1) return { draw: false, next }
  // Only after a stall is the schedule restarted; ordinary lateness is owed to the next frame.
  return { draw: true, next: now - next > FRAME_MS ? now + FRAME_MS : next + FRAME_MS }
}

export function ratioSteps(deviceRatio: number): number[] {
  const first = Math.min(deviceRatio, RATIOS[0]!)
  return [first, ...RATIOS.filter((r) => r < first)]
}

/** `?debug&dpr=1.5|1|0.75`. */
export function lockedRatio(search: string): number | undefined {
  const query = new URLSearchParams(search)
  if (!query.has('debug')) return undefined
  return RATIOS.find((r) => String(r) === query.get('dpr'))
}

export class Pace {
  ratio: number
  medianMs = 0
  /** Frames drawn per second over the last window: the mean, where the median can sit on one of two intervals. */
  drawnPerSecond = 0
  /** A full window passed at this ratio without a step down. */
  settled = false
  /** Too slow even at the lowest ratio: keep a still river. */
  stopped = false
  readonly locked: boolean
  private readonly steps: number[]
  private samples: number[] = []

  constructor(deviceRatio: number, lock?: number) {
    this.steps = ratioSteps(deviceRatio)
    this.locked = lock !== undefined
    this.ratio = lock ?? this.steps[0]!
  }

  /** True when this frame completed a window and it was judged. */
  sample(ms: number): boolean {
    if (ms > GAP_MS) return false
    this.samples.push(ms)
    if (this.samples.length < WINDOW) return false
    const sorted = this.samples.sort((a, b) => a - b)
    this.medianMs = (sorted[WINDOW / 2 - 1]! + sorted[WINDOW / 2]!) / 2
    this.drawnPerSecond = (1000 * WINDOW) / sorted.reduce((sum, v) => sum + v, 0)
    this.samples = []
    const lower = this.steps.find((r) => r < this.ratio)
    if (this.locked || this.medianMs <= SLOW_MS) {
      this.settled = true
    } else if (lower !== undefined) {
      this.ratio = lower
      this.settled = false
    } else {
      this.stopped = true
      this.settled = true
    }
    return true
  }
}
