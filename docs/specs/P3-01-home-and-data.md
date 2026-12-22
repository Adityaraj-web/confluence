# P3-01 New site: home page, design system and data layer

- **Depends on:** P2-03 (merged). **Branch:** `p3/01-home`
- **Goal:** replace the v1 replay site at confluence-app.vercel.app with a new front end whose first screen quotes a swap on the live Unichain contracts, for any amount, with no wallet, and shows where the output comes from as a river of two waters. Every number on the page is read from the chain or from a committed record that a test checks.
- **Scope:** the design system, the river, the read-only chain layer, the recorded data, the home page, tests, and the docs the new site makes false. No wallet, no transactions, no contract change, nothing sent to any network: **this spec costs no ETH**.
- **Look:** `docs/design/p3-01-home.html` (committed with this spec) is the approved reference: open it in a browser. **It decides how things look; this spec decides what they do and what they read.** If they disagree on behaviour or data, the spec wins.

## Phase 3 map (proposed here; one spec at a time)
| Spec | What | Needs first |
| --- | --- | --- |
| **P3-01** | Home page, design system, read-only data (this) | |
| P3-02 | Swap page: wallet, exact in and out, gas limit per D-55, receipts | A way for visitors to get test tokens: only the deployer can mint them (`ConfluenceTestToken.mint`). Probably a small faucet contract, one live deploy by Adityaraj. Decided in that spec |
| P3-03 | Indexer, activity and maker pages, churn flags (D-48) | The endpoint facts this spec records |
| P3-04 | Swap X-ray (a real trace, step by step) and the simulation lab | |
| P3-05 | Docs pages, video, launch posts | |

## Decisions this spec makes (one D-entry each, D-58 onward)
1. **Log history: the explorer's index, verified against receipts, committed as a file. No block scan.** The free Alchemy endpoint takes 10 blocks per `eth_getLogs`. From the deploy (66532624) to `demo.checkBlock` (67143046) is 610,422 blocks: 61,043 calls, plus 8,640 a day at one block a second. The hook has emitted **7 events in its whole life** (Blockscout address logs, one keyless request, no next page, read Dec 22). So `web/scripts/history.ts` reads that list, decodes it with our ABI, checks every log against its transaction receipt from an RPC (receipts have no range limit), and writes `history.json`. The site never calls the explorer: its docs announce the per-instance API will be deprecated, so nothing at runtime may depend on it. No live tail yet: only the deployer and the trader hold the test tokens, so a new event needs one of them. P3-03 chooses the real indexer once P3-02 lets others trade.
2. **Chain reads from the browser: public Unichain endpoints with fallback, no key.** viem `fallback` over `https://mainnet.unichain.org`, `https://unichain-rpc.publicnode.com` and `https://unichain.drpc.org`, order and membership fixed by the plan's measurements. No Alchemy URL reaches the bundle.
3. **The v1 web app leaves `main`.** It is kept at tag `v1-hackathon`. `web/` is rebuilt in place, same Vercel project and root directory. Its tests (22 unit, 10 live) are retired with it. `scripts/` (the v1 demo) is not touched, including its `pnpm abis`: that generator now reads the v2 hook and would break the v1 demo, so the web gets its own.
4. **Design direction:** a survey map with two living waters. The reasons are in "Design" below.

## Files
- `docs/specs/P3-01-home-and-data.md` (this), `docs/design/p3-01-home.html` (the reference) and `docs/design/confluence-logo.svg`; neither design file is edited after approval.
- `web/`: rebuilt. Keep Vite, React, TypeScript strict, Tailwind 4, oxlint, pnpm, `node:test` through tsx. New: a current viem (the pinned 2.21.0 is v1's; the plan names the version and checks `viem/chains` has `unichain`), `@playwright/test`, `@axe-core/playwright`, `@fontsource-variable/libre-caslon-condensed`, `@fontsource-variable/overpass` (both OFL). Remove Geist. **No other runtime dependency**: no three, ogl, gsap, motion, router, chart or component library.
  - `src/river/`: `geometry.ts` (pure), `water.frag.ts` (the shader), `River.tsx` (canvas and loop), `FlatRiver.tsx` (SVG fallback).
  - `src/chain/`: `client.ts`, `reader.ts` (`ChainReader`), `quote.ts` (pure: a Lens result and a quoter result in, a `QuoteView` out), `format.ts` (bigint only), `status.ts` (`LegStatus` code to sentence).
  - `src/abi/`: generated. `src/data/`: `recorded.json`, `history.json`, `facts.ts`.
  - `src/page/`: the sections. `src/index.css`: tokens.
  - `scripts/abis.ts` (reads `contracts/out/`, never triggers a build), `scripts/record.ts`, `scripts/history.ts`, `scripts/og.ts`.
  - `test/` (unit and fixtures), `e2e/`.
- `reference/test_live_quote.py`: the independent check of `recorded.json`.
- `.github/workflows/web.yml`: unit tests, type check, build and mocked e2e. No secret.
- Docs: `README.md` (live-site line, screenshot, "Web app" run steps and web test rows point to the v1 tag or the new commands), `docs/site-home.png` (replaces `docs/demo-screenshot.png` in the README; the old file stays), `docs/FEATURES.md` (Phase 3 table; F10 marked retired), `docs/DECISIONS.md`, `docs/PROGRESS.md`, `CLAUDE.md` (status, layout, web commands, the Phase 3 definition of done), `.claude/rules/typescript.md` (addresses come from `deployments/unichain.json`; drop the projector and `deployments/local.json` lines for `web/`).
- Unchanged: `contracts/`, `deployments/`, `scripts/`, the existing `reference/` files, `gas.yml`.

## Data: where every number comes from
Addresses, the pool key and the demo swaps are imported from `deployments/unichain.json`. **The hook address is pinned from that file**; `key.hooks` never comes from a URL, an input or an RPC answer (the Lens trusts it). `hookData` is empty in every call.

### Live quote
- `ChainReader.quote(amount, zeroForOne)` reads, at **one block number** fetched first: `ConfluenceLens.quote` and V4Quoter `quoteExactInputSingle` (`0xF885781cB68A0BE66AA2AC7eDa5Fe72Bde7dA907`, D-52; put it in one constants file with the source).
- `ChainReader.ladder(zeroForOne)` reads the Lens for 50 to 3,000 in steps of 50 (60 quotes) through Multicall3 at one block, in chunks sized by the plan's measurement. It is loaded for both directions after first paint, so dragging the slider shows contract numbers with no wait. **Nothing on the page is estimated or interpolated in the browser.** The slider steps by 50 and ends at the largest step that fills in full (`totalIn` = amount), at most 3,000; typing accepts any amount.
- When the amount rests for 250 ms, `quote` runs and replaces the ladder value. A late answer to an old amount is dropped.
- While the page is visible, the current amount is read again every 30 s. If the result differs from the ladder, the ladder reloads. Nothing polls in a hidden tab.
- An RPC failure, or no answer in 6 s on every endpoint, leaves the last good numbers in place and changes the source line. Never a spinner over the numbers, never a dash.

### Rules for showing a quote (`quote.ts`, pure, tested case by case)
| Case | How it is known | What the page does |
| --- | --- | --- |
| Normal | quoter total = Lens total, a leg is FILLED | Total, both streams, "N more than the pool alone would give: a P% better price" |
| **Pool alone runs dry** | `poolOnlyIn` < amount | **No percentage.** "The pool alone would run dry at X. With the maker, all N goes through." (Today that is every amount above about 1,684 mUSDC. The Lens's `gainBps` there is 126 at 2,000, because `_price` adds the plan's `tail`, an upper bound past the walk, to the pool-only reference: not the figure to show. Never display `gainBps`; compute from amounts. The Lens may mark this case `poolOnlyExact` = false (the plan checks); X is still everything the pool has, because this pool's only position ends inside the walk) |
| Too big for both | the quoter reverts `NotEnoughLiquidity`; the Lens's `totalIn` < amount | A sentence in place of the total: "That is more than the pool and the maker can fill right now. Try X or less", X = the largest ladder step that fills in full. The river keeps its last shape. Do not say what the two can take together: past that point the hook drops the maker and goes pool-only (`PlanCheck.check`, GAS section 3's 5,000 row), so the Lens reports the pool's part only |
| Maker out | no leg FILLED | Dry riverbed, the pool fills all; the sentence comes from the status code: band (2), drift (3), underfunded (4), any other code a neutral sentence. No blame, no invented reason |
| Quotes disagree | `poolExact` and the totals differ | The quoter's total wins. If it equals `poolOnlyOut`, show as maker out ("the maker's fill would fail right now"). Otherwise show the total with no split |
| Past the pool walk | `poolExact` false | The quoter's total, one stream |
| Empty, zero or not a number | input | Keep the last result; "Enter an amount" under the field |
- Amounts are `bigint` end to end and are cut, never rounded up: 4 decimals for the total, 2 on the water.
- The river's split is legs out / total out of the quote on screen.

### Recorded data (first paint, and the fallback)
- `record.ts` writes `recorded.json`, all read at one block: chain id, block number, timestamp; the pool id and key; slot0 (`sqrtPriceX96`, tick, protocol fee, LP fee), liquidity and every initialised tick with its net liquidity; the anchor; `strategiesOf` with each strategy's parameters; `makerLimits`; each maker's Aqua balances, wallet balances and allowances to Aqua, per token; the PoolManager's balance of each token; the 1,000 quote in both directions (Lens and V4Quoter); and both ladders. The ticks, wallet, allowance and PoolManager balances are what the independent check needs to apply every cap itself. The first paint uses it, so the page is complete with JavaScript running and no network. Source line: "Recorded at block N on DATE". When the live read lands: "Read from the contract on Unichain at block N".
- `history.ts` writes `history.json` as decided above, plus, for each of the two demo swaps, the Lens quote at the block before it (archive RPC from the root `.env`, used only in this script). "It has already run on mainnet" and "Follow the 1,000" read this file. The page computes the difference and the split; none of those figures is typed in.
- `facts.ts` holds the few counts in "What has been checked" (393 tests, 15 attack scenarios), each with the repo file it comes from.

## Design
**Idea.** Where two real rivers meet, the waters keep their own colours for a while in one channel. That is what a CONFLUENCE swap is. The maker's water is clear jade, the pool's is silt, and they reach the trader as one river. The ground is a survey map, because the page is evidence. The river is the one loud thing; everything else stays quiet.

**The river carries data. It is never decoration:**
- The two streams' widths are the maker's and the pool's share of the output. They ease to a new quote in about 400 ms.
- Total width grows with the amount: factor `0.68 + 0.32 * sqrt(amount / 1000)`. The page does not claim a scale.
- A maker that is out leaves a dry, hatched riverbed.
- Downstream the waters mix, and the footer is the sea they reach.

**Colour** (tokens; one light theme by design; contrast ratios computed on the flat colours):
| Token | Hex | Use |
| --- | --- | --- |
| land | `#E9F0EC` | page ground |
| ink / ink-2 | `#0B2B2C` / `#3C5655` | text (13.0 / 6.8 on land) |
| jade | `#0B645B` | the maker, everywhere (foam text on it 6.5) |
| silt / silt-ink | `#C18E53` / `#7A4E1F` | the pool; silt-ink for text on land (6.2) |
| foam | `#F8F6EA` | text on water, the staff gauge |
| mix | `#2D6452` | the sea (foam text 6.3) |
| stake | `#B93A22` | outside the maker's limits, nowhere else |

Jade always means maker and silt always means pool. A gain is ink or jade, never green or red. Colour never carries meaning alone: each stream has a label.

**Type.** Map-makers set water names in italic serif and land names upright; so does the page. Libre Caslon Condensed Italic for headings, step numbers and names on the water. Overpass (drawn from road signs) for everything else, with tabular figures. No third face and no monospace. Sentence case.

**Logo.** `docs/design/confluence-logo.svg`: a disc of jade and silt meeting below a point of land, the hero seen from above. It stands alone in the header (52 px, a link to the top named "Confluence" for screen readers) and is the favicon, unchanged. No wordmark: the name is the first word of the intro line and is in the page title.

**Show, don't write.** The river explains; words only label it. No paragraph on the page is longer than two short sentences. Depth lives behind links (docs, contracts, Uniscan).

**Page, in order** (copy as in the reference; a changed sentence needs Adityaraj's word):
1. **Hero:** the headline, a one-line intro, the quote (amount, direction, slider, total, gain, source line), the two waters.
2. **It has already run on mainnet:** the Dec 21 exact-in swap to the last digit, aligned on the decimal point, with the pool alone and the difference; both Uniscan links.
3. **Follow the 1,000:** the river acts the swap out as the visitor scrolls. One channel divides round an island and rejoins. Plates ride the water at 52% of the viewport height: 1,000 mUSDC; then 551.31 and 448.69 on the two channels; past the guard's dashed line they become 546.65 and 444.90 mMUMB; then 991.55. Four captions of a few words. The page's own scroll drives it: no pinning, no scroll hijacking. Amounts come from `history.json`, rounded to the nearest cent **here only**, so the parts visibly add up (the exact figures are in section 2). The scene is `aria-hidden`, with the same story as an ordered list for screen readers.
4. **The maker sets the limits:** a staff gauge standing in the river, with a marker to drag. Prices in mMUMB per mUSDC, the guard's own orientation. Centre = price at `snapTick`, limits = +/- the maker's `bandBps` from `strategiesOf`, computed as `BandGuardV2._checkBand` does. The marker starts at the price the guard sees for the quote on screen: the maker leg's output over its input net of the maker's fee (D-15), not over the gross input. Dragged past a limit it turns red, the maker's stream runs dry down the whole river, and the line beside it says "refused". It is a trial, not a quote: it never changes the hero's numbers, and it resets when the section leaves the screen or the amount changes. A real range input sits under the drawing, so it works by keyboard and touch.
5. **What has been checked, and what hasn't:** both lists at equal weight, one short line per item. "No outside audit" and "Test tokens with no value" stay readable. Contract addresses with links.
6. **The sea:** links, the pause control, credit to Ayush Bhowmick for version 1.

**River engineering**
- Port the shader and the geometry from the reference; do not redesign them. `geometry.ts` is the only source of river positions: the shader's control points, the flat fallback, the labels and the gauge all use it.
- The canvas is absolutely positioned **in the document**, viewport height plus 160 px above and below, and is moved with the same frame's `uTop`. Not `position: fixed`: a fixed canvas trails the text by a frame while scrolling.
- Device pixel ratio capped at 1.5. If the median frame over 60 frames is above 22 ms, drop to 1.0, then 0.75, then stop animating and keep a still river.
- No drawing in a hidden tab. A lost context shows the flat river until it is restored.
- `prefers-reduced-motion`, or "Pause the water" (kept in `localStorage` inside try/catch): one still frame per change of quote, size or scroll. No easing.
- No WebGL: `FlatRiver`, same geometry, same data.
- River crossings stay in the gaps between sections. No text sits on water except the two labels, the scene's plates (and its captions on phones), the gauge and the footer.
- The shader takes at most 16 control points; the phone layout uses 13. `geometry.ts` throws in tests if a layout exceeds the limit.
- `?debug` shows frame time, pixel ratio, block and the endpoint in use.

**Not ported from the reference:** its `solve()` and pool constants (a closed form in floats, there only to make the reference move), its source line, and its query parameters `a`, `paused`, `nogl`, `still`, `t`.

**Do not add:** cards, gradients as decoration, glass, fade-in on scroll, cursor effects beyond the eddy, uppercase labels, a dark mode, a "Launch app" button (there is no app until P3-02), any claim of an audit, of Uniswap routing, or that a maker's balance also quotes on 1inch.

## Build order: three checkpoints
Claude Code stops at each one, saves screenshots to `web/screenshots/` (git-ignored) at 1440x900, 1024x768 and 390x844, and waits for Adityaraj.
- **C1, the look:** tokens, type, river, hero on recorded data. He compares it with the reference and reads `?debug` on his own laptop. **Frame rate gate: median 55 fps or better at 1440x900.** Headless Chrome here draws in software, so Claude Code's own frame rate proves nothing.
- **C2, the data:** live reads, every row of the quote table, the fallback.
- **C3, the page:** the scroll scene and the gauge first, then the other sections, phone layout, e2e, docs, then the Vercel preview of the branch, checked on his laptop and phone. Merging to `main` replaces the public site, so C3 is the release check.

## [VERIFY] in the plan (read-only)
1. For each endpoint, from WSL with an `Origin` header: chain id 130; the CORS header; one Lens quote; a Multicall3 call of 15 Lens quotes; ten-call latency; the widest `eth_getLogs` range it accepts for the hook (recorded for P3-03).
2. `contracts/out/` already has `ConfluenceLens`, `ConfluenceHook`, `IV4Quoter` from P2-03's build. If one is missing, stop and ask: a full compile takes 15+ minutes and about 5 GB.
3. The live pool today. If nobody has traded since block 67143046, 1,000 mUSDC should give **970027437255456339666** wei (leg 550,940,589 in, 534425504640656820177 out; pool alone 963634018461508878964). These come from the reference model, which replays both live swaps to the wei. 2,000 mUSDC should fill in full (about 1,929.62 mMUMB) while the pool alone stops at about 1,684 mUSDC. If a live value differs, report why before building.
4. Vercel: root directory `web`, previews on for branches, files outside the root included (v1 imported `../scripts/src/abis`).

## Acceptance
Unit (`pnpm --dir web test`):
- `test_P301_quoteCases`: every row of the quote table, from fixtures encoded with the real ABI. The dry case never yields a percentage.
- `test_P301_sliderEndFollowsLadder`: a ladder whose last steps don't fill shortens the slider.
- `test_P301_format`: cut, not rounded; 6 and 18 decimals; 0, 1 wei and 3,000.
- `test_P301_geometry`: at 390, 820, 1024, 1440 and 1920 px the river's edges keep clear of every heading and text column; the streams' widths at the meeting point equal the share.
- `test_P301_historyMatchesDeployments`: `history.json`'s two demo swaps equal `demo.swaps` in `deployments/unichain.json` (amounts, legs, gas, blocks), which P2-03 took from the receipts by other code; the pool-only figures equal 984934194542570551127 and 1017967056 (P203, D-57).
- `test_P301_guardEdges`: a fill at each displayed limit (and at the marker's switch point) passes `_checkBand`'s formula and one just outside fails, both directions.
- `test_P301_factsHaveSources`: each count in `facts.ts` appears in the file it names.

Independent (`python3 -m unittest reference/test_live_quote.py`): from the state stored in `recorded.json`, the reference model reproduces the recorded 1,000-token quote in both directions to the wei (total, leg, pool alone), with every cap the contracts apply (band, wallet, allowance, the PoolManager's balance of the input token).

Live, read-only (`pnpm --dir web run test:live`, skipped without network): the Lens and V4Quoter agree at one block for 50, 1,000 and the ladder's last full step in both directions; the ladder equals single quotes at the same block.

E2E (Playwright, RPC answers mocked, software WebGL):
- `test_P301_firstPaintIsComplete`: with every RPC blocked, no dash, spinner or empty value; the source line says "Recorded".
- `test_P301_liveReplacesRecorded`, `test_P301_staleAnswerDropped`.
- `test_P301_riverMatchesQuote`: pixels sampled across the channel just below the meeting point give a jade share within 3 points of the quote's; a maker-out answer gives no jade water and shows the hatched bed.
- `test_P301_noWebgl`, `test_P301_reducedMotion` (two captures one second apart are identical), `test_P301_pausePersists`.
- `test_P301_scene`: at four scroll positions the plates show the right amounts and sit on their own channel; the two inputs add up to 1,000.00 and the two outputs to 991.55.
- `test_P301_guardTrial`: past a limit, the verdict says refused and no jade water is left; the hero's numbers do not change; leaving the section restores the river.
- `test_P301_keyboard`: the amount, direction, slider, gauge marker and pause work without a mouse, with visible focus.
- `test_P301_axe`: no violations at 1440 and 390. `test_P301_noSidewaysScroll`: 320 to 1920 px.

Build and release:
- `pnpm --dir web build` has no type error or lint warning. JavaScript at most 170 kB gzip, fonts at most 90 kB. The bundle contains no `alchemy`, no private key and no `__TRADER_KEY__`.
- On the preview, Lighthouse accessibility 100; performance reported for mobile and desktop (targets 85 and 95).
- `og.png` (1200x630, from the real hero), title, description, favicon.
- `git diff main -- contracts deployments scripts` is empty. **No forge build or test run is needed**: nothing Solidity can see has changed, and CI's gas check still runs on the PR.
- Red first: the unit tests fail against stubs. Mutations (at least three, each restored), for example: show `gainBps` in the dry case, swap the two streams' shares, round instead of cut.

## Stop rules
- Nothing is signed or sent. No wallet code. Claude Code never runs `cast send`, `cast wallet`, or anything with `--broadcast`, `--account` or `--private-key`.
- `forge clean`, or deleting anything under `contracts/`: never.
- No public endpoint passes both CORS and the 15-quote call: stop, and bring options with their cost. No key in the browser, no paid plan.
- C1's frame rate is under 55 fps on his laptop after the pixel-ratio steps: stop and report which part of the shader costs the time, before simplifying anything.
- A number on the page has no source in the chain, `history.json`, `recorded.json` or `facts.ts`: stop.
- The build drifts from the reference: fix the build. A change to the reference is Adityaraj's call.
- Claude Code does not merge. No tags. No push.

## Out of scope
- Wallets, swaps, a faucet, exact-output quoting in the hero (P3-02); the indexer, activity and maker pages (P3-03); traces and simulation (P3-04); docs pages, analytics, video (P3-05).
- Another pool, real tokens, any redeploy.

## Carry-overs this spec honours
- Addresses and the `demo` object come from `deployments/unichain.json`; the hook address is pinned.
- V4Quoter for totals, the Lens for the breakdown. The gas limit (D-55) is not needed until something is sent (P3-02).
- The 10-block log limit has a plan (decision 1). Indexer duties, including churn flags and exact-output events, go to P3-03; `history.ts` already decodes all four events the handoff names, and `AnchorUpdated`.
- THREATS residuals are on the page: unaudited, unsupported tokens, flash eviction.
- `pnpm abis` and the v2 hook artifact: the web's own generator (decision 3).
