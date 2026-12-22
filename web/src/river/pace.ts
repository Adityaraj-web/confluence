// How often the river is drawn, and at what pixel ratio.

/** At most this often, on any screen. */
export const FRAME_MS = 1000 / 60
/** A refresh this much before its time is still drawn: timestamps jitter. Under half a 120 Hz screen's 8.3 ms, so the
 *  refresh the cap means to skip there stays skipped. */
const EARLY_MS = FRAME_MS / 4
/** A step-down stays only if the mean frame time falls to this part of what it was, or less. */
const GAIN = 0.85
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
  if (now < next - EARLY_MS) return { draw: false, next }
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
  /** Of the frame times in the last window. */
  meanMs = 0
  /** Frames drawn per second over the last window. */
  drawnPerSecond = 0
  /** A full window passed at this ratio without a step down. */
  settled = false
  /** Too slow even at the lowest ratio: keep a still river. */
  stopped = false
  readonly locked: boolean
  private readonly steps: number[]
  private samples: number[] = []
  private due = 0
  /** The refresh before this one, and whether it was drawn. */
  private seen = 0
  private drew = false
  /** Frames drawn and time passed since the last window. */
  private draws = 0
  private elapsed = 0
  /** The step-down on trial: what it replaced. */
  private before?: { ratio: number; meanMs: number }
  /** A step-down was undone, so the ratio stays. */
  private held = false

  constructor(deviceRatio: number, lock?: number) {
    this.steps = ratioSteps(deviceRatio)
    this.locked = lock !== undefined
    this.ratio = lock ?? this.steps[0]!
  }

  /** One screen refresh: whether to draw on it, and whether it completed a window. A frame's time is the interval
   *  from a drawn refresh to the next one, so a refresh the cap skips never counts as a slow frame. */
  tick(now: number): { draw: boolean; judged: boolean } {
    const ms = this.seen ? now - this.seen : 0
    this.seen = now
    let judged = false
    if (ms > 0 && ms <= GAP_MS) {
      this.elapsed += ms
      if (this.drew) judged = this.sample(ms)
    }
    const slot = capFrame(now, this.due)
    this.due = slot.next
    this.drew = slot.draw
    if (slot.draw) this.draws++
    return { draw: slot.draw, judged }
  }

  /** Not animating: what passes until the next refresh is not a frame. */
  rest() {
    this.seen = 0
    this.drew = false
  }

  /** One frame's time. True when it completed a window and that was judged. */
  sample(ms: number): boolean {
    if (ms > GAP_MS) return false
    this.samples.push(ms)
    if (this.samples.length < WINDOW) return false
    const sorted = this.samples.sort((a, b) => a - b)
    this.medianMs = (sorted[WINDOW / 2 - 1]! + sorted[WINDOW / 2]!) / 2
    this.meanMs = sorted.reduce((sum, v) => sum + v, 0) / WINDOW
    if (this.elapsed) this.drawnPerSecond = (1000 * this.draws) / this.elapsed
    this.draws = 0
    this.elapsed = 0
    this.samples = []
    this.judge()
    return true
  }

  private judge() {
    this.settled = true
    if (this.locked || this.held) return
    const before = this.before
    this.before = undefined
    if (before && this.meanMs > before.meanMs * GAIN) {
      // Fewer pixels bought nothing, so they were not what was slow.
      this.ratio = before.ratio
      this.held = true
      return
    }
    if (this.medianMs <= SLOW_MS) return
    const lower = this.steps.find((r) => r < this.ratio)
    if (lower === undefined) {
      this.stopped = true
      return
    }
    this.before = { ratio: this.ratio, meanMs: this.meanMs }
    this.ratio = lower
    this.settled = false
  }
}
