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

  it('drops to 1, then 0.75, then stops on slow frames', () => {
    const pace = new Pace(2)
    feed(pace, 33)
    assert.deepEqual([pace.ratio, pace.stopped, pace.settled], [1, false, false])
    feed(pace, 33)
    assert.deepEqual([pace.ratio, pace.stopped], [0.75, false])
    feed(pace, 33)
    assert.deepEqual([pace.ratio, pace.stopped, pace.settled], [0.75, true, true])
  })

  it('reports the drawn rate beside the median: on a 165 Hz screen the two differ', () => {
    // A 60 cap on 165 Hz draws every third refresh three times in four, every second the fourth.
    const pace = new Pace(2)
    for (let i = 0; i < 60; i++) pace.sample(i % 4 === 3 ? 2000 / 165 : 3000 / 165)
    assert.equal(Math.round(pace.medianMs * 10), 182)
    assert.equal(Math.round(pace.drawnPerSecond), 60)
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
