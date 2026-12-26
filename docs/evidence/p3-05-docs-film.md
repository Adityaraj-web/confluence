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
2. **Size:** a prototype gave 77,992 for `/docs`; the page is 79,535, under the 85,000 of D-175.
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

141 lines (at most 180). `docs/site-home.png` was taken again, 1440x900, from the live site: Home's header has had "Swap" and "Activity" since it was first taken, and the quote now has "Swap this amount" under it.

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

`scripts/` is v1's demo (the hint quoter, the demo runner, v1's strategy; last changed 6 November), and the README says so. `reference/sdk/gen_t1.ts` uses its packages.

## The web commands, in a fresh clone
| Command | Result |
| --- | --- |
| `git clone --recurse-submodules https://github.com/Adityaraj-web/confluence.git` | exit 0, 2 min 19 s, `main` at `f5971cb`; this branch was then fetched from the working copy and checked out (nothing is pushed) |
| `pnpm --dir web install --frozen-lockfile` | exit 0, with Node 22.23.4 and pnpm 12.16.1 |
| `pnpm --dir web dev` | ready on `localhost:5173`; the seven pages answer 200, each with its heading and no error in the console |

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
