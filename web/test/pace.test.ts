import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { capFrame, easeFactor, lockedRatio, Pace, ratioSteps } from '../src/river/pace.ts'

/** Frames drawn in `seconds` on a screen refreshing at `hz`. */
function drawn(hz: number, seconds: number): number {
  let next = 0
  let count = 0
  for (let i = 0; i < hz * seconds; i++) {
    const frame = capFrame((i * 1000) / hz, next)
    next = frame.next
    if (frame.draw) count++
  }
  return count
}

const feed = (pace: Pace, ms: number, frames = 60) => {
  for (let i = 0; i < frames; i++) pace.sample(ms)
}

describe('test_P301_pace', () => {
  it('draws at 60 fps at most, whatever the refresh rate', () => {
    for (const hz of [60, 75, 90, 120, 144, 240]) {
      const fps = drawn(hz, 10) / 10
      assert.ok(fps <= 60.2 && fps >= 59, `${hz} Hz gave ${fps}`)
    }
    assert.equal(drawn(30, 10), 300)
  })

  it('starts at the device’s ratio, capped at 1.5, and steps down to 0.75', () => {
    assert.deepEqual(ratioSteps(2), [1.5, 1, 0.75])
    assert.deepEqual(ratioSteps(1.25), [1.25, 1, 0.75])
    assert.deepEqual(ratioSteps(1), [1, 0.75])
  })

  it('keeps the ratio and settles when the median of 60 frames is 22 ms or less', () => {
    const pace = new Pace(2)
    feed(pace, 16.7, 59)
    assert.equal(pace.settled, false)
    pace.sample(16.7)
    assert.deepEqual([pace.ratio, pace.settled, pace.stopped], [1.5, true, false])
    assert.equal(Math.round(pace.medianMs * 10), 167)
  })

  it('drops to 1, then 0.75, then stops on slow frames that each step shortens', () => {
    const pace = new Pace(2)
    feed(pace, 50)
    assert.deepEqual([pace.ratio, pace.stopped, pace.settled], [1, false, false])
    feed(pace, 33)
    assert.deepEqual([pace.ratio, pace.stopped], [0.75, false])
    feed(pace, 25)
    assert.deepEqual([pace.ratio, pace.stopped, pace.settled], [0.75, true, true])
  })

  it('does not count a gap (a hidden tab) as a frame', () => {
    const pace = new Pace(2)
    feed(pace, 16.7, 40)
    feed(pace, 4000, 40)
    feed(pace, 16.7, 20)
    assert.equal(pace.ratio, 1.5)
    assert.equal(pace.settled, true)
  })

  it('locks the ratio when asked, with no step-down', () => {
    const pace = new Pace(2, 0.75)
    feed(pace, 40, 200)
    assert.deepEqual([pace.ratio, pace.stopped, pace.settled, pace.locked], [0.75, false, true, true])
    assert.equal(lockedRatio('?debug&dpr=1.5'), 1.5)
    assert.equal(lockedRatio('?debug&dpr=1'), 1)
    assert.equal(lockedRatio('?debug&dpr=0.75'), 0.75)
    assert.equal(lockedRatio('?dpr=1'), undefined)
    assert.equal(lockedRatio('?debug&dpr=9'), undefined)
    assert.equal(lockedRatio('?debug'), undefined)
  })
})

/** A screen at `hz` whose timestamps are off by `jitter(i)` ms, refreshing for `seconds`. */
function screen(pace: Pace, hz: number, seconds: number, jitter: (i: number) => number = () => 0) {
  let drawnOn = 0
  let skipped = 0
  for (let i = 0; i < Math.round(hz * seconds); i++) {
    if (pace.tick(1000 + (i * 1000) / hz + jitter(i)).draw) drawnOn++
    else skipped++
  }
  return { fps: drawnOn / seconds, skipped }
}

/** A machine whose frame costs `cost(ratio)` ms: the refresh after a drawn one waits for it. */
function machine(cost: (ratio: number) => number, seconds: number) {
  const pace = new Pace(1.25)
  const ratios = [pace.ratio]
  const refresh = 1000 / 60
  for (let now = 1000; now < 1000 + seconds * 1000 && !pace.stopped;) {
    const { draw } = pace.tick(now)
    if (pace.ratio !== ratios.at(-1)) ratios.push(pace.ratio)
    now += draw ? Math.ceil(cost(pace.ratio) / refresh) * refresh : refresh
  }
  return { pace, ratios }
}

/** ±1 ms three ways, the same on every run. */
function jitters(): [string, (i: number) => number][] {
  const random = (seed: number) => {
    const values: number[] = []
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    return (i: number) => (values[i] ??= next() * 2 - 1)
  }
  const even = random(1)
  const ends = random(7919)
  return [['even', even], ['the extremes', (i) => Math.sign(ends(i))], ['alternating', (i) => (i % 2 ? -1 : 1)]]
}

describe('test_P301_paceJitter: the cap never skips a frame for arriving a little early', () => {
  for (const hz of [59.94, 60]) {
    for (const [name, jitter] of jitters()) {
      it(`${hz} Hz, ±1 ms ${name}: every refresh is drawn and the ratio stays`, () => {
        const pace = new Pace(1.25)
        assert.equal(screen(pace, hz, 600, jitter).skipped, 0)
        assert.deepEqual([pace.ratio, pace.stopped], [1.25, false])
      })
    }
  }

  for (const hz of [120, 144, 165, 240]) {
    it(`${hz} Hz, ±1 ms: close to 60 frames a second`, () => {
      for (const [name, jitter] of jitters()) {
        const { fps } = screen(new Pace(1.25), hz, 60, jitter)
        assert.ok(fps >= 59 && fps <= 61, `${name}: ${fps}`)
      }
    })
  }
})

describe('test_P301_paceSkipped: a refresh the cap skips is never counted as a slow frame', () => {
  for (const hz of [75, 90, 144, 165]) {
    it(`${hz} Hz: the frame time is the screen’s, the drawn rate 60`, () => {
      const pace = new Pace(1.25)
      screen(pace, hz, 30)
      assert.ok(Math.abs(pace.medianMs - 1000 / hz) < 0.01, `median ${pace.medianMs}`)
      assert.ok(Math.abs(pace.meanMs - 1000 / hz) < 0.01, `mean ${pace.meanMs}`)
      assert.ok(Math.abs(pace.drawnPerSecond - 60) < 1.5, `drawn ${pace.drawnPerSecond}`)
    })
  }

  it('a refresh that waits for a draw is counted: a slow machine is still seen on a 60 Hz screen', () => {
    const { ratios } = machine((ratio) => 24 * (ratio / 1.25) ** 2, 30)
    assert.deepEqual(ratios, [1.25, 1])
  })
})

describe('test_P301_paceEarns: a step-down stays only if it shortens the frame', () => {
  it('goes back and stays when the lower ratio gains nothing', () => {
    const { pace, ratios } = machine(() => 30, 120)
    assert.deepEqual(ratios, [1.25, 1, 1.25])
    assert.deepEqual([pace.ratio, pace.settled, pace.stopped], [1.25, true, false])
  })

  it('goes on down while each step gains, and stops if the last is still slow', () => {
    const { pace, ratios } = machine((ratio) => 60 * (ratio / 1.25) ** 2, 120)
    assert.deepEqual(ratios, [1.25, 1, 0.75])
    assert.equal(pace.stopped, true)
  })
})

describe('test_P301_easing: the streams reach a new quote in about 400 ms', () => {
  /** What is left of a change after `ms`, at `hz` frames a second. */
  const left = (hz: number, ms: number) => {
    let share = 0
    for (let i = 0; i < Math.round((hz * ms) / 1000); i++) share += (1 - share) * easeFactor(1 / hz)
    return 1 - share
  }

  for (const hz of [60, 30]) {
    it(`at ${hz} frames a second: still moving at 100 ms, there by 400 ms`, () => {
      assert.ok(left(hz, 100) > 0.4, `${left(hz, 100)}`)
      assert.ok(left(hz, 400) < 0.07, `${left(hz, 400)}`)
    })
  }
})
