// The film's shot list (scripts/shots.ts): what each shot is about, its caption, its length and its clock.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { clockSteps, END_CARD, FPS, frames, HELD_FRAMES, SHOTS, stillsOf } from '../scripts/shots.ts'
import { exactIn } from '../src/data/demo.ts'

describe('test_P305_shots', () => {
  it('the eight shots, their lengths and captions are the spec’s, under 100 s in all', () => {
    assert.deepEqual(SHOTS.map((s) => [s.n, s.seconds, s.caption]), [
      [1, 11, 'A pool and a market maker fill one swap together.'],
      [2, 15, 'Part of it comes from a maker’s own wallet.'],
      [3, 8, 'Too far from the opening price, the maker refuses.'],
      [4, 12, 'Rehearse the real transaction. No wallet needed.'],
      [5, 8, 'Every swap, and who filled it.'],
      [6, 13, 'One swap, call by call, until nothing is owed.'],
      [7, 13, 'Change anything. The real contracts check it.'],
      [8, 5, 'Live on Unichain. Test tokens, no outside audit.'],
    ])
    const total = SHOTS.reduce((sum, s) => sum + s.seconds, 0)
    assert.equal(total, 85)
    assert.ok(total < 100)
    // A caption names no live figure.
    for (const s of SHOTS) assert.doesNotMatch(s.caption, /\d/)
  })

  it('each shot is of its page; the last is the end card, with the site’s address', () => {
    const debug = '/?debug&dpr=1.5'
    assert.deepEqual(SHOTS.map((s) => s.path),
      [debug, debug, debug, '/swap?debug&dpr=1.5', '/activity', `/xray?tx=${exactIn.tx}`, '/lab', null])
    assert.equal(END_CARD, 'confluence-app.vercel.app')
  })

  it('thirty frames are one second of the page’s clock, stepped twice a frame', () => {
    const steps = Array.from({ length: FPS }, (_, i) => clockSteps(i))
    assert.equal(steps.flat().reduce((a, b) => a + b, 0), 1000)
    assert.deepEqual(steps.slice(0, 3), [[16, 17], [16, 17], [16, 18]])
  })

  it('a wait for the chain is shown at 0.8 s; a shot’s stills are its first, middle and last frames', () => {
    assert.equal(HELD_FRAMES / FPS, 0.8)
    assert.equal(frames(SHOTS[0]!), 330)
    assert.deepEqual(stillsOf(SHOTS[0]!), [0, 165, 329])
  })
})
