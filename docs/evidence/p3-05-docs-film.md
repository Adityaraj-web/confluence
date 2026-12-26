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

## The seven sizes
JavaScript, gzip, bytes, from `pnpm --dir web build`:

| Page | Before (`b11fa5e`) | Empty `/docs` in the build | C1 | Limit |
| --- | ---: | ---: | ---: | ---: |
| `/` | 141,501 | 141,505 | 141,514 | 146,000 |
| `/swap` | 154,602 | 154,735 | 154,741 | 185,000 |
| `/activity` | 127,861 | 127,861 | 127,877 | 130,000 |
| `/maker` | 129,668 | 129,668 | 129,682 | 130,000 |
| `/xray` | 111,267 | 111,380 | 111,879 | 130,000 |
| `/lab` | 123,981 | 124,084 | 124,519 | 130,000 |
| `/docs` | none | 68,755 | 79,535 | 85,000 |

`/maker` has 318 B left. The record, the traces and the fonts are unchanged and within their limits.

The built CSS of the six older pages is byte for byte what it was: Tailwind picked up no new word.

## [VERIFY], answered at the plan (read-only)
1. **The command** answers with `cast` on publicnode, drpc and `mainnet.unichain.org`. At block 67,484,327 it gave what the Lens gave, 980313738153353163276. Its second number (422,328) is a gas estimate.
2. **Size:** a prototype gave 77,992 for `/docs`, 78,006 with the links; the page is 79,535, under the 85,000 of D-175.
3. **`/maker`** keeps 318 B.
4. **The header** with "Docs" is one row at 701 (182 px to spare), 768, 1024 and 1440.
5. **Home** does not move at 320 to 1440 px. `/swap`'s footer takes one more row at 344, 360, 430 and 820 px (29 to 33 px, below the fold).
6. **`ffmpeg`** 8.0.1 with `libx264` is installed.
7. **A held clock** holds `Date.now` and `performance.now` on the live site; frames of `/swap` and `/xray` still differ, one step each.
8. **The live site answers** with its clock held: a rehearsal in 609 ms; the lab's check once 600 ms of page time has passed.
9. **Existing tests that change:** the eight listed below.

## Tests
**New**

| Test | Where | What it holds |
| --- | --- | --- |
| `test_P305_stops` | unit | headings, sentences, every address and amount |
| `test_P305_chart` | unit | 280 to 1448 px: banks in the box and never crossing, islands open, the split within 3 points |
| `test_P305_quote` | unit | the command's text read back: pool key, 1,000 mUSDC, empty `hookData` |
| `test_P305_quoteLive` | live | the command's call equals the Lens's `totalOut` at the same block |
| `test_P305_docs` | browser | no request leaves the site; each stop by pointer and keyboard; copy and copy refused; every link, and that its file is in the repo |
| `test_P305_layout` | browser | 12 widths: no stop on another, on the water or on the words below; no sideways scroll; the split as drawn |
| `test_P305_axe`, `test_P305_keyboard` | browser | wide and narrow; every control of the page in order |
| `test_P305_links` | browser | "Docs" in those headers and footers and no other |
| `test_P305_plate` | browser | 320, 360, 390, 820: 6 px apart; the other captions have not moved |
| `test_P305_waiting` | unit and browser | both lines over the gain sentence on a low window; nothing moves; an alert stays (unit) |

The new browser tests load each page once, without software GL.

**Changed, as the plan named**

| Test | Change |
| --- | --- |
| `test_P301_keyboard`, `test_P301_footer`, `test_P302_keyboard`, `test_P303_keyboard`, `test_P304_keyboard` (`/xray`, `/lab`) | "Docs" where the spec puts it |
| `test_P304_links` | split: Home and Activity, and the headers; every assertion kept |
| `test_P301_pausePersists` | waits until the count stands still 1.5 s, at most 8 s |
| `test_P304_noTrader` | every committed trace, not the frozen seven |

**Changed beyond the plan** (approved): the redraw wait, above (D-179). `mockWallet.ts` gained a prompt that is never answered.

The two repairs still catch their fault: a trace with the trader's address planted in it fails ("the demo trader"), and with "Pause the water" never pressed the test fails with "the river did not come to rest".

`test_P303_swapHeader` did not change and passes.

While writing the browser check of the drawn split, its first version read only the middle of the island and gave 3.1 points at 320 px; it now reads the whole open island, as `test_P305_chart` does, with the same 3 points.

## Mutations
Each restored from git, the unit tests green again after.

| Mutation | Caught by |
| --- | --- |
| one address changed (`BandGuardV2`, last character) | `test_P305_stops` |
| the split the wrong way round, in `chart.ts` | `test_P305_chart`: 0.437 for 0.551 at 280 px |
| the same, at the page's call to it | `test_P305_layout`: 0.422 for 0.551 at 320 px; the unit tests do not see this one |

The third (a README link broken) is C2's.

## Red first
`test_P305_plate`, both `test_P305_waiting`, the unit tests of the docs modules (module not there), the four browser tests of the page against the empty page, and the link tests (7 failing) each ran red before the change that turned them green.

## Screenshots (not committed)
In `web/screenshots/`: `p305-docs-<size>.png` at 1520x730, 1440x900, 1024x768, 768x1024 and 390x844, with `-full.png` for the whole page; `p305-docs-1440-refused.png` and `-390-refused.png`; `p305-ref-1440-full.png` and `p305-ref-390-full.png` (the reference); `p305-home-plate-390x844.png`; `p305-swap-waiting-1520x730.png` (its "Unichain didn't answer" line comes from the test's clock being stepped 61 s).

## Checks at the end of C1
- `test` 525 of 525; `typecheck`, `lint`, `build` clean.
- `run test:live`, alone: 36 of 36. The command's call and the Lens both gave 980313738153353163276 at block 67,492,170.
- `e2e`, the full run, alone, at `225663c`: **160 of 160, 24 min 41 s, nothing run again.**
- `git diff main --stat -- contracts scripts deployments reference` is empty. No forge run.

## CI time
The web workflow's job stops at 45 minutes. Read with `gh`, read-only:

| | Time |
| --- | ---: |
| last run on GitHub (`main`, 25 December, after P3-04) | 22 min 54 s |
| full browser suite here, before (151 tests, 1 failed) | 25 min 34 s |
| full browser suite here, after (160 tests) | 24 min 41 s |

The new browser tests take about 30 s here; the difference between the two local runs is larger than that and is the machine. Expected on CI: about 23 to 24 minutes. Not measured: nothing is pushed.

# C2: the README

143 lines (at most 180). `docs/site-home.png` was taken again, 1440x900, from the live site: Home's header has had "Swap" and "Activity" since it was first taken, and the quote now has "Swap this amount" under it.

## Where each figure and address comes from
| In the README | File |
| --- | --- |
| 1,000 mUSDC, 21 December, Universal Router, the transaction | `web/src/data/history.json` (`demo.exactIn`), `docs/evidence/p2-03-live-run.txt` |
| maker's 551.312543 mUSDC | the same, `legIn` |
| pool alone 984.934194542570551127 mMUMB | `history.json`, `demo.exactIn.before.poolOnlyOut` |
| this swap 991.549859869719173233 mMUMB | `history.json`, `amountOut`; `p2-03-live-run.txt` |
| difference 6.615665327148622106 | 991549859869719173233 - 984934194542570551127 |
| contracts, tokens, faucet, pool id, chain id | `deployments/unichain.json` |
| the faucet's source not yet verified | `docs/evidence/p3-02-faucet-verify.md`. Not checked again: Sourcify has no match, and Blockscout answers a script with a browser challenge |
| known limits | the six lines of `/docs`, then `docs/GAS.md` 5; `docs/THREATS.md` |
| Node 22 | `.github/workflows/web.yml` |
| the hackathon | `docs/PRIZES.md`, the tag `v1-hackathon` (on GitHub) |
| thanks to the mentors | `README.md` at the tag, its thanks; the line's words are Adityaraj's |

`scripts/` is v1's demo (the hint quoter, the demo runner, v1's strategy; last changed 6 November), and the README says so. `reference/sdk/gen_t1.ts` uses its packages.

## The web commands, in a fresh clone
| Command | Result |
| --- | --- |
| `git clone --recurse-submodules https://github.com/Adityaraj-web/confluence.git` | exit 0, 2 min 19 s, `main` at `f5971cb`; this branch was then fetched from the working copy and checked out (nothing is pushed) |
| `pnpm --dir web install --frozen-lockfile` | exit 0, with Node 22.23.4 and pnpm 12.16.1 |
| `pnpm --dir web dev` | ready on `localhost:5173`; the seven pages answer 200, each with its heading and no error in the console |
| `pnpm --dir web test` | 533 pass, 0 fail, 0 skipped, 36 s, at `3a43611`; no contract is built in the clone |

## The contract commands, not run again (D-178)
`cp .env.example .env`, `forge build` and `forge test -vvv` were not run: no forge run for this spec.
- **Last full run:** `forge test`, 393 passed, 0 failed, 0 skipped, at `7d23281` (P2-03, in `docs/PROGRESS.md`).
- **Since then** `git diff 7d23281 HEAD -- contracts` is P3-02's nine files in `contracts/faucet/` and `[profile.faucet]` in `foundry.toml`. The diff of `contracts/src`, `test`, `script`, `lib` and `.gitmodules` is empty.
- **On the PR,** `gas.yml` checks the gas snapshot of the V2-11 scenarios and nothing else, and passes without running if its RPC secret is missing. `web.yml` runs no forge.

## `test_P305_readme`
Red on the old README: 328 lines, and no "What you can do". Its link and address checks passed on the old one. It also holds what you asked of the links: the seven pages, and `/docs` under "How one swap works".

| Mutation | Caught by |
| --- | --- |
| `docs/THREATS.md` linked as `docs/THREAT.md` | "no file docs/THREAT.md" |
| the gas section's anchor misspelt | "no anchor docs/GAS.md#5-the-gas-limit-..." |

The diagram was drawn with mermaid 11.17.2 here; how GitHub draws it is for you to see. `/docs` answers 404 on the live site until this branch is merged, so that link and the seventh of "What you can do" do not open from the branch.

# C3, first half: the shot list, the script, the stills

## What was filmed, and when

26 December 2026, from `https://confluence-app.vercel.app`, which is `main` (`f5971cb`). **It was filmed before this branch
was merged:** `/docs` answers 404 there, and no header or footer has the "Docs" link yet. Read-only: the pages ask what they
always ask, no wallet is connected, nothing is sent.

## The script

`pnpm --dir web film`, `--shot <n>`, `--stills`, `--from <address>`. It needs `ffmpeg` (8.0.1 here). `test_P305_shots` was
red first (no module), then 4 of 4.

At 640 px not everything a caption talks about is in the first window, so shots 2, 3, 4, 6 and 7 start scrolled. Shots 4,
6 and 7 start below the site's header. The plan said shot 4 would start 60 px down; it starts at its heading instead, so
that both lines under the button are in the picture.

## The waits for the chain

An answer is handed to the page unchanged, or not at all. Each wait is shown at **0.80 s** of film, counted from the frame
the page asks. (`/lab` asks 0.6 s after the last change, so its press is longer ago than that.) What they really took, in
the run that made the stills:

| shot | press | shown | really took | answers |
| --- | --- | --- | --- | --- |
| 4 | Rehearse this swap | 0.80 s | 4,629 ms | 15 |
| 7 | Add a maker | 0.80 s | 979 ms | 2 |
| 7 | the pool made deeper | 0.80 s | 1,735 ms | 2 |

"Really took" adds up the slowest answer of each batch, one batch after another. The first version showed 0.90 to 1.47 s:
it counted from the press, and a page's follow-up requests landed on later frames. Now the 0.8 s starts at the first request
and what follows it is served in the same frame.

## The stills (not committed)

In `web/screenshots/film/`: `shot<n>-1.png`, `-2`, `-3` (first, middle and last frame), `press-<n>-<frame>.png` (where
something is pressed) and `contact-sheet.png` (all 24). Looked at: nothing a caption talks about is cut off, the pointer is
on what it presses, no debug panel, no "Reading", no "didn’t answer". No shot had to be thrown away.

## The frames are JPEG (D-183)

Measured at the plan, on this machine, on Home's hero: 1.2 s a frame as JPEG at quality 95, 2.7 s as PNG. The whole of shot 1, below, took 1.9 s a frame.

## Two trial shots, whole

H.264 High, 1920x1080, `yuv420p`, BT.709, 30 frames a second, no audio.

| shot | length | frames | size | filmed in |
| --- | --- | --- | --- | --- |
| 1 (Home's hero) | 11.000 s | 330 | 3,079,709 B | 629 s |
| 6 (`/xray`, "Follow it") | 13.000 s | 390 | 716,022 B | 269 s |

**Does anything stand still that should move?** Each frame was compared with the next, away from the pointer.

- Shot 1, over the water (840x960 from x 1080): all 329 pairs differ. The least mean difference is 0.36 of 255, the median 0.64.
- Shot 6, over the chart and the owed line (1920x600 from y 140): the line moves in every frame from 62 to 289. It stands
  from 0 to 62 (before the press, but for the button's hover at 47), from 289 to 312, and from 313 to the end (after the
  run). The 0.8 s from 289 is the page's own: `src/xray/follow.ts` waits 6 places of 130 ms past the end, "so the last debt
  is seen to close".

## Home's CSS had grown, and no longer does

Tailwind reads every file under `web/`. Words in this branch's new files (the README test from C2, and `film.ts`) had added
`.relative`, `.italic` and `.transition` to Home's CSS. The JavaScript sizes do not count CSS, so the build passed. Both
files are reworded; the test checks what it checked. The strip and end card drawn by the reworded script are byte-identical.
Shot 1's trial was filmed just before the rewording, shot 6's after it. **The build is now byte-identical to C1's, all files.**

## Checks

`pnpm --dir web test` 533 pass, 0 fail. `typecheck` and `lint` clean. `build` exits 0:

JavaScript gzip: home 141,514 B (limit 146,000), swap 154,741 (185,000), activity 127,877 (130,000), maker 129,682
(130,000), xray 111,879 (130,000), lab 124,519 (130,000), docs 79,535 (85,000); record 2,159 B (60,000); 8 traces, largest
3,119 B (8,000); fonts 81,140 B (90,000); 46 files checked.

The browser suite was not run again: no page's built files differ from the ones it ran on in C1.
`git diff main -- contracts scripts deployments reference` is empty.

These two shots are trials, not the film: it is made after the merge (D-181).

# Before the PR

26 December 2026, at `455be08`.

| Check | Result |
| --- | --- |
| `test` | 533 pass, 0 fail |
| `typecheck`, `lint` | clean |
| `build` | exit 0; the seven sizes as above; byte-identical to C1's build |
| `run test:live`, alone | 36 of 36, 151 s. The command's call and the Lens both gave 980313738153353163276 at block 67,529,433 |
| `e2e`, the full run, alone | **160 of 160, 24 min 14 s** |

Nothing was run again. `git diff main --stat -- contracts scripts deployments reference` is empty. No forge run.

**Open:** the whole film, its evidence and the README's link (second PR).

## The review of the whole branch

The `spec-reviewer` subagent, at `c7d1df9`, read-only; it ran the unit tests (533 pass) and `budget.ts` (the seven sizes above). No rule broken: no test loosened, no limit raised beyond D-175, `contracts/`, `scripts/`, `deployments/` and `reference/` unchanged. Four findings.

| Finding | Kind | Done |
| --- | --- | --- |
| The spec films a failed shot again "at most three times"; `film.ts` makes three attempts in all, so again at most twice | code or words | three is right: the spec's sentence and the script's comment corrected |
| D-175 gave 78,006 for the prototype and this report 77,992: without and with the links | docs | fixed |
| D-183's two timings were nowhere in this report | docs | fixed |
| `DocsPage.tsx`: the chart's `aria-label` has "1,000" and "991.55" typed, not read from `WATER`; the spec says nothing is typed by hand. Both are right today | code | fixed: `chartLabel` in `stops.ts`, red first |

## After the review

**Lighthouse,** by Adityaraj, on the preview, `/docs`: accessibility 100, performance 99 mobile and 100 desktop. It meets the spec's 100, 90 and 95. Closed. GitHub's branch was at `af0acca` then, before the label's change below.

**The chart's label** takes its two amounts from `WATER` through `chartLabel` (`stops.ts`); its words are the same. A test that only compared the words would pass with the amounts typed, so `test_P305_stops` also holds where the page takes them from. Red twice: with no `chartLabel`, then with the page not yet using it.

**Also changed:** shots 1 and 3 have new captions (D-186, `test_P305_shots` red first); the film leaves the site's footer out (D-187); the README's test command has its own block. The trial of shot 1 above was encoded with the old caption.

At `6230fc6`:

| Check | Result |
| --- | --- |
| `test` | 534 pass, 0 fail |
| `typecheck`, `lint` | clean |
| `build` | exit 0: home 141,514, swap 154,741, activity 127,877, maker 129,682, xray 111,879, lab 124,519, docs 79,540; record, traces and fonts as before; 46 files |
| built files, against the build before these changes | the six other pages load byte-identical files; `/docs`'s own script alone changed |
| `e2e e2e/docs.spec.ts` | 5 of 5 |

**The full browser suite was not run on this commit.** It last ran here at `455be08`, 160 of 160, and runs on GitHub with the PR (`web.yml`). The live tests were not run again: last at `455be08`, 36 of 36.

New stills of shots 1, 3 and 7, from the live site: each caption is on one line, and shot 7 shows no footer.

# The film

26 December 2026, 20:39 to 21:33 UTC, `pnpm --dir web film`, all eight shots, from `https://confluence-app.vercel.app`. Read-only: no wallet, nothing sent. `film.ts` and `shots.ts` as merged. No forge run.

**The live site's commit:** `64be33813d1d465955b6d5ef627b29e3ed7d7328`, the merge of PR #20 (Vercel's production deployment `dpl_FmyVgwCDGG5gxCz5Urfg7oQ2oqBL`, read before filming). Also checked then: `/docs` answered 200 and "Docs" was in `/activity`'s header.

## The file

`web/film/confluence.mp4` (not committed): 1920x1080, 30 frames a second, H.264, `yuv420p`, no audio track, **85.000 s, 2,550 frames, 11,350,030 B**.

| shot | about | length | frames | size | tries | filmed in |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Home's hero | 11.000 s | 330 | 3,098,384 B | 1 | 729 s |
| 2 | "Follow the 1,000" | 15.000 s | 450 | 3,181,196 B | 1 | 917 s |
| 3 | Home's staff | 8.000 s | 240 | 1,696,817 B | 1 | 596 s |
| 4 | `/swap`, a rehearsal | 12.000 s | 360 | 1,638,966 B | 1 | 123 s |
| 5 | `/activity` | 8.000 s | 240 | 230,803 B | 1 | 417 s |
| 6 | `/xray` | 13.000 s | 390 | 721,153 B | 1 | 311 s |
| 7 | `/lab` | 13.000 s | 390 | 736,418 B | 1 | 144 s |
| 8 | the end card | 5.000 s | 150 | 51,798 B | 1 | 3 s |

## The waits for the chain (D-182)

| shot | press | shown | really took | answers |
| --- | --- | --- | --- | --- |
| 4 | Rehearse this swap | 0.80 s | 2,304 ms | 15 |
| 7 | Add a maker | 0.80 s | 1,150 ms | 2 |
| 7 | the pool made deeper | 0.80 s | 1,169 ms | 2 |

## What was looked at

- A frame every 2 s (43), the first and last frame, and both sides of all seven joins: no blank frame, no debug panel, no "Reading", no "didn’t answer". Each caption is its shot's in `shots.ts`.
- Every frame: the picture above the strip has a luma range of at least 194 of 255, so none is blank.
- The script reads the page's text at every frame and throws the shot away on "Reading", "didn’t answer" or "didn’t load". None was thrown away.
- `web/film/contact-sheet.png` (not committed): one frame every 4 s, 22 frames.
- As known and accepted, the film shows the figures of its day: Home's hero and `/swap` quote 980.3137 mMUMB for 1,000 mUSDC, while "Follow the 1,000", `/xray` and `/lab`'s first state show the swap of 21 December (991.5x).

This closes "Open" above. The film is for the X post only (D-188).

# The web check's failure on PR #21

26 December 2026. GitHub's `web` run [52013421137](https://github.com/Adityaraj-web/confluence/actions/runs/52013421137), at `7fc1a59` (a commit of docs only): **159 passed, 1 failed**, 16.9 min. `test_P305_links` (`e2e/docs.spec.ts:204`), at `/xray`: `scrollWidth - clientWidth` was 558, expected at most 0.

**Cause, found at the review and reproduced here:** the test resizes from 1440 to 701 and measured at once. `/xray`, `/lab` and `/docs` set their drawing's width when their `ResizeObserver` says so; until then the old drawing reaches past the window. The site is right. The same pattern as D-179, in a test that had not been changed with the others.

**Proof,** with every `ResizeObserver` callback held back 700 ms (a temporary line in the test, removed afterwards):

| Test | Result |
| --- | --- |
| as it was, held | fails at `/xray`, **558** (the review saw about 557, and 62 px at `/lab`) |
| with the wait, held | passes |
| with the wait, not held, `--repeat-each=10`, alone | 10 of 10 |

**The fix:** `redrawn()` after the resize, before the measurement. No assertion, tolerance or width changed.

| Test | Waits for | Seen to fail? |
| --- | --- | --- |
| `test_P305_links` (`docs.spec.ts`), at 701 | `#bed`, `#tank`, `#map` | yes, as above |
| `test_P305_axe` (`docs.spec.ts`), the check after each resize | `#map` | no |
| `test_P304_labExact` (`lab.spec.ts`), the amount's overflow at three sizes | `#tank` | no |
| "a new size ends it" (`xray.spec.ts`, the Follow test), the drawing's widths at 1100 | `#bed` | no |

**Looked at and left:** the other resizes on these pages already use `redrawn` (`test_P305_layout`, `test_P304_labColumns`, both `test_P304_noSidewaysScroll`) or happen before the page loads. The two `test_P304_links` in `logLive.spec.ts` resize these pages too: one checks only that header links show, which no drawing changes; the other polls its measurement, so it waits.

**A check of the search:** `docs`, `lab`, `xray`, `log` and `logLive` browser files with every callback held back: 56 passed, 1 failed. No failure on the three pages. The failure is `test_P303_reducedMotion` on `/activity`, and no resize is in it: its first snapshot is taken 300 ms after loading, before the held first draw. It passes on GitHub and is not changed. `/activity`'s fixed 100 ms waits after a resize (`log.spec.ts`, `logLive.spec.ts`) passed under the hold.

**Checks,** after the change: `typecheck` and `lint` clean; `test` 534 pass, 0 fail; `e2e` on `docs`, `lab` and `xray`, 37 of 37, 6.0 min. The full browser suite was not run here. `git diff main --stat -- web/src` is empty: no site code changed. No forge run.
