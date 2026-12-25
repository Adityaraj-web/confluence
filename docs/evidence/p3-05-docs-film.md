# P3-05 C1: the docs page, the links, the leftovers

25 December 2026. Web only: nothing was signed or sent, and no forge was run.

## The browser suite before anything was built
A copy of `b11fa5e` (the spec's commit, before the build), run alone: **150 passed, 1 failed**, 25 min 34 s.

```
e2e/lab.spec.ts:534:1 › test_P304_labColumns: with none to three makers, each control has its own room under its own basin

Error: No maker at 1280: control 0 off its basin

expect(received).toBeLessThanOrEqual(expected)

Expected: <= 1
Received:    22.444259643554688
```

**How it had gone before.** The test is from P3-04 (`e443908`, D-166). No run recorded in `p3-04-inside.md` or PROGRESS names it as failing, and it passed on GitHub in both runs after it (the PR's, 19:50 UTC, and `main`'s, 20:21 UTC).

### Cause, proven
The test resized the window, waited 150 ms and measured. `/lab` redraws when its `ResizeObserver` reports the new width. Until then the drawing keeps its old `viewBox` and is scaled to fit, while the controls stay where they were.

With the redraw made 400 ms late at a window width of 1280 only (an init script around `ResizeObserver`, not committed), the old test failed the same way, to the last digit: "No maker at 1280: control 0 off its basin", received `22.444259643554688`.

### The fix
`redrawn(page, drawing)` in `e2e/browser.ts` waits, with the usual 5 s, until the drawing's `viewBox` is as wide as the drawing on screen. It fails if that never happens. No assertion, tolerance or width changed.

| Run of the fixed test, alone | Result |
| --- | --- |
| redraw 400 ms late at 1280 | passed |
| redraw 400 ms late at every width | passed |
| as committed, ten times in a row | 10 of 10 |

### The same pattern elsewhere
Every resize followed by a fixed wait in `e2e/*.spec.ts`:

| Test | Wait | What it measures | |
| --- | --- | --- | --- |
| `test_P304_labColumns` | 150 ms | the lab's basins and the controls over them | fixed |
| `test_P304_noSidewaysScroll` (`lab.spec.ts`) | 100 ms | the words in the lab's drawing | fixed |
| `test_P304_noSidewaysScroll` (`xray.spec.ts`) | 100 ms | the step buttons, placed from the section's drawing | fixed |
| `test_P303_noSidewaysScroll` | 100 ms | what reaches past the window; the river has no `viewBox` to wait on | left |
| `test_P301_noSidewaysScroll` | 300 ms | what reaches past the window, and the staff's place on Home; the window's resize event moves them | left |
| the header test on `/swap` (`logLive.spec.ts`) | 100 ms | the header only, no drawing | left |

The two other fixed tests were then run alone and passed.
