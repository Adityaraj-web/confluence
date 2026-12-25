# P3-04 Swap X-ray and lab

- **Depends on:** P3-03 (merged, PR #18). **Branch:** `p3/04-xray-lab`
- **Goal:** two pages. `/xray` opens one real swap and shows every call it made, in seven steps, with what is owed to the pool going back to zero. `/lab` lets anyone change the pool, the makers and the amount, shows the best split as water finding one level, and has the real contracts confirm it to the last digit.
- **Scope:** the two pages, the links to them, committed traces of the recorded swaps, a browser port of the exact-input split, a check of that port on the real contracts, tests, docs. No contract changes; `contracts/` stays untouched. No wallet code on the new pages.
- **Cost:** nothing to deploy. One optional live swap at C4, about 0.0000006 ETH in gas.
- **Look:** `docs/design/p3-04-xray-lab.html` (committed with this spec) is the approved reference: open it in a browser and click through the states in its top strip. **It decides how things look; this spec decides what they do and what they read.** D-61 to D-134 hold here too.

## What was measured while writing this (Dec 25, read-only, from a browser on the live site)
1. **drpc replays all seven swaps, with no key.** `debug_traceTransaction` with `callTracer` and `withLog`: 0.2 to 0.8 s each, 53 to 55 calls (16 for the first swap, which had no maker), up to 8 deep. Of twelve public endpoints tried it is the only one that answered.

   | Endpoint | Answer |
   | --- | --- |
   | unichain.drpc.org | full trace, logs included, 41 kB |
   | mainnet.unichain.org | not whitelisted |
   | unichain-rpc.publicnode.com, thirdweb, Sentio | no such method |
   | Tenderly (two addresses), OnFinality | 429 |
   | four more | no answer, or no such address |

2. **A trace is small once trimmed.** 1.2 to 3.1 kB gzipped each, 14.6 kB for all seven.
3. **The debts work out from the trace alone.** `take`, `settle` and `swap` on the PoolManager, and what `beforeSwap` returns, give what the hook and the router owe at every moment. All seven end at zero. The router asks the PoolManager for its own debt twice in each swap (`exttload`): all 14 answers equal the figures worked out.
4. **A browser port of the exact-input split is exact.** A prototype (3.7 kB gzipped) equals:
   - the four recorded exact-input swaps with a maker's part: legs, pool part and price after, 0 wei;
   - all 30 exact-input cases in `contracts/test/vectors/`;
   - `ConfluenceLens.quote` on **300 random states** (both directions, 0 to 6 makers, 0.2 to 50 times the pool's depth, five limits, four fees): totals, every leg, every status, pool alone, 0 wei.
5. **State overrides work on the free endpoints.** `eth_call` with them on drpc, mainnet.unichain.org, publicnode, Tenderly and thirdweb; `eth_simulateV1` on the first three and thirdweb.
6. **The real router runs swaps that never happened.** With the state overridden, one `eth_simulateV1` ran the real call through the router, the hook, the splitter, the guard, Aqua and the pool: 60 of 60 random lab states equal to the Lens to the wei, 0 to 3 makers, 50 to 10,000 mUSDC. Median 0.3 s, worst 4.1 s, request 6 to 9 kB.
7. **drpc also traces a simulated swap** (`debug_traceCall` with `stateOverrides`). That gives real traces for states that never happened live: three makers (86 calls) and a fill the guard refused (47 calls).
8. **Two more pages in the same build push `/activity` to 130,445 B and `/maker` to 131,968 B, over their limits, with no change to either:** the shared chunks are cut differently. Five other chunk settings were worse. **A second build for the new pages leaves the four old ones byte for byte as they are**, adds no second copy of the fonts or the record, and gives `/xray` 106,174 B and `/lab` 108,455 B with their logic in.
9. **Past what everyone can fill, the contracts use the pool alone.** 10,000 mUSDC into the opening state: the maker gets nothing and 2,586 goes through, though pool and maker together could take 4,634. The lab shows what the contracts do.

## Decisions this spec makes (one D-entry each, D-135 onward)
1. **One spec, two pages, X-ray first.** Each has its own page, not a chunk of `/activity`.
2. **A second Vite build for the two pages** (finding 8). The cost: going from `/activity` to `/xray` downloads the shared code once more, about 105 kB.
3. **Recorded swaps have committed traces; newer ones are replayed live, by drpc alone.** If it does not answer, the page says so and still shows the swap's figures from its receipt.
4. **A trace is believed only if its logs are the receipt's logs**, and the receipt comes from another endpoint.
5. **The drawing's width is order, not gas.** One call, one place. Gas is a figure. (`callTracer` gives no start times, so a gas axis would need invented gaps.)
6. **The lab works out the split in the browser and the contracts check it.** Neither is shown as the other.
7. **The lab changes five things:** the amount, the pool's depth, how many makers (0 to 3), each maker's stock, and one limit for all of them. Fee, drift, prices and exact output are not offered.
8. **No trader's address** (D-106), in a page or in a committed trace.

## Files
- `docs/specs/P3-04-xray-lab.md` (this), `docs/design/p3-04-xray-lab.html` (the reference, not edited after approval).
- `web/xray/index.html`, `web/lab/index.html` (own title, description, `og` tags); `web/vite.config.ts` (the second build: these two inputs, `emptyOutDir: false`, manifest `.vite/inside.json`; the dev and preview paths); `web/package.json` (`build` runs both); `web/vercel.json` (two rewrites).
- `web/src/xray/`: `trace.ts` (pure: a trace in, calls with their places out, and whether to believe it), `debts.ts` (pure), `steps.ts` (pure), `names.ts` (selectors, generated by `scripts/abis.ts`), `section.ts` (pure: the drawing's shapes), `words.ts` (pure), `load.ts` (the file, then the chain), `XrayPage.tsx`, `main.tsx`, `xray.css`.
- `web/src/lab/`: `split.ts` (pure: the port), `state.ts` (pure: a lab state in, storage overrides out), `run.ts` (the check), `basins.ts` (pure: the drawing), `model.ts` (pure: ranges, starting states), `LabPage.tsx`, `main.tsx`, `lab.css`.
- `web/public/traces/<tx>.json`: one file per recorded swap. Never in the JavaScript, so it does not grow.
- `web/scripts/`: `history.ts` (writes the traces of new swaps), `traces.ts` (fetch, check, trim), `abis.ts`, `budget.ts` (six pages, two manifests, the traces).
- **One copy of the maths.** `split.ts` takes v4's steps from `log/alone.ts` and prices from `chain/guard.ts`, exporting from them what it needs. `/activity` must not grow past its limit by it.
- **Links:** "See inside it" in `/activity`'s slip (`Slip.tsx`), for every swap. "Lab" in the header of `/activity`, `/maker`, `/xray` and `/lab` (`Frame.tsx`; `/maker` has 347 B left). On `/swap` "Lab" shows from 1024 px up only (D-128). On Home no header link (D-131); two links in the page instead: "See the real one, call by call" under "Follow the 1,000", to the 21 December swap's X-ray, and "Change the numbers" to `/lab`. The plan says where they fit.
- Docs: `DECISIONS`, `PROGRESS`, `FEATURES`, `THREATS`, `README`, `CLAUDE.md`, `docs/evidence/p3-04-inside.md`.
- **First commit:** FEATURES still says P3-03 is "waiting for the PR" (merged Dec 25, PR #18, `ba8b640`), and PROGRESS lists the trailing-slash check as open (done: both pages open without one, with `frame-ancestors 'none'`).

## Reading a trace
- **`/xray?tx=`** is read once, strictly (as `/activity`'s). Without one, or with nonsense: the newest recorded swap with a maker's part.
- **Recorded swap:** `/traces/<tx>.json`. Any other: the receipt (the walk's three endpoints) and the trace (drpc) together, 6 s each. An endpoint that is slow may be asked again; one that answered wrongly is not.
- **Believed only if** the trace's logs, taken in order, equal the receipt's (address, topics, data); it holds a PoolManager `swap` on our pool; every debt ends at zero; and each `exttload` the router makes for its own debt equals the figure worked out. For a committed file the first check was made when it was saved.
- **Places.** Each call takes one place, in the order it was made; a call spans from its own place to the end of the last call inside it. The PoolManager's `swap` gets four more places after its last inner call, because the pool's own swap makes no call.
- **Debts,** kept per address and token: `take` subtracts, `settle` adds the amount it returns for the token last `sync`ed, `swap` adds its returned delta to the caller, and `beforeSwap`'s returned delta to the hook, when `swap` returns.

## The seven steps
Found by address and selector, never by position. Every place belongs to exactly one step, and the steps' gas adds up to the PoolManager's `unlock` call.

| Step | From | The large line | Under it |
| --- | --- | --- | --- |
| Ask | the first call | "Swap 250 mUSDC", or "Get exactly 991.54 mMUMB" | "The pool asks its hook first." |
| Plan | the splitter | "137.86 mUSDC to the maker, 112.14 mUSDC to the pool" | "The split that gives the best price, worked out on-chain." |
| Borrow | the hook's `take` | "The hook takes 137.86 mUSDC" | "On credit: now it owes the pool." |
| Guard | the approval before each fill | "0.12% under the opening price" | "The maker allows 2%. The fill goes on." |
| Maker pays | Aqua's `pull` | "135.77 mMUMB from the maker's own wallet" | "It gets 137.86 mUSDC for it." |
| Pool fills | the pool's four places | "112.14 mUSDC for 110.43 mMUMB" | "The rest, on the pool's own curve." |
| Settle | after `swap` | "The trader pays 250 mUSDC and gets 246.2 mMUMB" | "Every debt is back to zero, or the whole swap would undo itself." |

- **The guard's figure** comes from the guard's own call: the amounts it was given and the anchor it read, through `guard.ts`. It is the same number as the dot on `/maker`.
- **Several makers:** Guard and Maker pays each cover several stretches, one per maker. The figure is the furthest from the opening price.
- **A refused fill** is red in the drawing. All refused: "The guard refuses. Nothing leaves the maker's wallet.", then "Hand back" in place of Maker pays, and the pool fills all of it. Some refused: the step says how many went on. A refusal that is not the guard's: "The fill failed."
- **No maker, or none planned:** the steps that did not happen are not listed. The reason is P3-03's (`words.ts`).
- **A trace that does not fit** (another router, several swaps in one transaction): the drawing, the debts and the list of calls, for the whole transaction, and no steps. Over 400 calls: the figures only.

## `/xray`
- **The section.** The calls hang from the surface like a river bed, one row deeper for each call inside another. Silt is the PoolManager, jade the maker's side (1inch's router, Aqua, the guard), ink the hook, slate the splitter, foam the tokens, pale the router and Permit2. Reads are outlines; calls that change something are solid.
- **The tide, on the same axis:** what is owed to the pool. Below the line the hook or the trader owes; above it the pool owes them. Jade is the hook, slate the trader. The line ends in a dot at zero.
- **Steps** stand over their stretch. Choosing one dims the rest, fills the card and cuts the list to its calls. Choosing it again shows the whole swap.
- **"Follow it"** runs a lead line from left to right, 0.13 s a place, about 8 s: calls and debts appear as it passes, and the card follows. Any choice stops it. Reduced motion: step by step, 1.2 s each, no line.
- **On a phone** the steps are a list under the drawing, the card opens under the chosen one, and the drawing stays at the top while the list scrolls.
- **"All 54 calls"** opens the list: who, what, gas, indented by depth. Names come from a fixed table; an unknown selector shows its four bytes, an unknown address its short form, the trader "the trader".
- **Figures:** calls, depth, gas (the receipt's). The list says its gas is before the refund. Amounts follow P3-03's rule: the maker's part is cut, the pool's is the rest of what was paid.
- **"Change it in the lab"** shows for recorded exact-input swaps with a maker's part.
- **drpc silent or not believed:** "Only one free node replays swaps, and it didn't answer." or "The replay doesn't match the receipt, so it isn't shown.", the slip from the receipt, "Ask again" and Uniscan. **No swap of this pool in that transaction:** says so, with a link to `/activity`.

## Committed traces
`pnpm --dir web history` also saves the trace of each new swap: fetch from drpc, compare its logs with the receipt, keep only `type`, `from`, `to`, `input`, `output`, `gasUsed`, `error`, `logs` and `calls`, and **replace the trader's address by a fixed marker everywhere** (it stands in inputs and logs too). If drpc does not answer, the record is still written and the script names the swaps left without a trace; the page then asks the chain for those. `pnpm --dir web run traces` fills gaps.

## The split in the browser
`split.ts` ports, for exact input and a pool of one position: `PoolVenue` (steps at bitmap word edges), `MakerVenue.caps`, `SplitMath` (active set, caps, segments), and the splitter's own rules (drop, solve again once, three legs, 0.5% minimum, never worse). `bigint` throughout. Same statuses as `LegStatus`.

The reference's script holds the prototype that gave finding 4. Port it into typed, commented code; do not paste it.

## The check on the contracts
600 ms after the last change, one `eth_simulateV1` at one endpoint's head minus 2 (`ENDPOINTS`, `atOneBlock`), holding `/swap`'s router call from the rehearsal's visitor, with no bound, on an overridden state:

| Contract | What is set | Where |
| --- | --- | --- |
| PoolManager | price, tick and fee; liquidity; the two ends' ticks | `pools` at slot 6: +0, +3, +4 |
| Hook | the anchor at rest (snapshot = EMA); the registry | slots 0 and 1 |
| Aqua | each maker's two balances | `_balances` at slot 0, amount and count 2 |
| Test tokens | balances of makers, visitor and PoolManager; allowances | OpenZeppelin's slots 0 and 1 |
| Permit2 | the visitor's allowance for the router | slot 1 |

- **Makers** are addresses with no key (`keccak256("CONFLUENCE lab maker one")` and so on), with the live maker's fee, drift and flags. The strategy bytes are template T1's; built this way they give the live strategy's hash.
- The PoolManager is given 1,000,000 of each token. On a real one, other pools' deposits do that; here it would hold only this pool's, and cap the makers.
- **Equal** means every leg, the pool's part, what was paid and what was got: "The real contracts give the same, to the last digit." with the block. **Not equal:** the contracts' figure in red, "Trust the contracts." **No answer:** "Worked out in your browser. Unichain didn't answer, so the contracts haven't checked it."
- A newer change makes an older answer void. A wrong answer is never asked again elsewhere.

## `/lab`
- **The drawing is the algorithm.** Each venue is a basin whose width is `k/g` and whose floor is its price with its fee, so **the area under the water is exactly what it takes**, and the best split is one level across all of them (checked: levels agree within one part in a billion). The scale up the side is what the next mUSDC buys. Not to be replaced by a decorative one.
- **Lids:** the maker's limit, and the pool's end. A basin at its lid turns the lid red, and the water stands higher elsewhere.
- **"The pool alone"** is a dashed level in the pool's basin: where all of it would stand. If it would run dry, the pool's lid says so.
- **Controls:** the amount (typed or dragged, 50 to 10,000); under each basin its depth (the pool 0.2 to 5 times the start, a maker 0.05 to 3 times), labelled with what it can give, to the nearest whole token; "Take out" and "Add a maker" (a dashed basin where the next would go); one limit, 0.5% to 5%.
- **The slip:** you get, more than the pool alone (`quote.ts`'s formulas, cut), each part, the price with fees. The figures on the water add up to what was paid.
- **Too much** (finding 9): "Only 2,586 of 10,000 goes through. It is more than all of them can fill, so the hook leaves it to the pool."
- **It opens** on the 21 December swap: 1,000 mUSDC into the pool as it opened, which gives 991.549859869719173233 mMUMB, the live result. **`?tx=`** opens it on that swap's own state instead: the pool from its log, the maker's balances from the record (`sums.ts`'s `books`, up to the block before), in that swap's direction. An unknown or unsuitable `tx`: the opening state. "Start again" goes back to where it opened.
- Everything but the check works offline.

**Do not add:** presets, a chart of gain against amount, a share link for a lab state, a fee control, a dollar value, a profit figure for makers, sound, 3D.

## Design
**Idea.** The X-ray is a survey section of the river bed, taken along one swap. The lab is the same land cut open: basins that share one water level. Both are still and engraved (D-107): no WebGL.
- Shapes come from the item itself: noise is seeded by the call's index or the basin's, never by a place in a list that can change.
- The section's rows, the brackets and the tide share one horizontal scale at every width.
- "Follow it" changes opacity and one line's position. It does not redraw the section.
- Drawings are `aria-hidden` or one labelled image; the steps, the card, the list and the sliders carry the content. Sliders have `aria-valuetext`.
- At 1520x730 the section, the tide and the chosen step's card are in view; on `/lab` the drawing, its sliders and the slip down to the limit.

**Not ported from the reference:** its compact trace strings, its timers for the check, its state strip, and the query parameters `n`, `t`, `step`, `bare`.

## Build order: four checkpoints
Screenshots go to `web/screenshots/` at 1520x730, 1440x900, 1024x768 and 390x844. Claude Code stops at each one and waits for Adityaraj.
- **C1, the data:** the docs commit; the second build with two empty pages and all six sizes; `trace.ts`, `debts.ts`, `steps.ts`, the committed traces; `split.ts`, `state.ts`, `run.ts`. Nothing to look at: the report is `docs/evidence/p3-04-inside.md`. The pushed code is reviewed before any page is built on it.
- **C2, `/xray`:** every state, from committed traces and fixtures. He compares it with the reference on laptop and phone.
- **C3, `/lab`:** the same.
- **C4, links and the live path:** the links from Activity and Home; optionally one live swap by Adityaraj **from his phone** with `/activity` open on it (the arrival nobody has seen on a real phone), then its X-ray before `history` is run: the only real test of a swap that is not recorded. Then `history` with its trace, `watch` at 0, docs, the PR.

## [VERIFY] in the plan
1. All seven traces again from WSL with an `Origin` header, and `debug_traceCall` with `stateOverrides`. Save the two simulated ones as fixtures.
2. The second build: the four old pages' files byte-identical with and without it; one copy of the record and of each font in `dist`; the test galleries still build.
3. All six sizes with real imports, before page code. `/maker` with "Lab" in the header.
4. Each storage slot in "The check on the contracts" from its source, then against the chain: read through the slots, the live pool, registry and maker equal their getters.
5. Where Home's two links fit without touching the water (D-67's test) or moving the hero.
6. That `alone.ts` and `guard.ts` can export what the port needs with `/activity` still under 130,000 B.
7. `/xray` and `/lab` open directly on a Vercel preview without a trailing slash (C2, C3).
8. Which existing tests change because of the links. Name them.

## Acceptance
Unit (`pnpm --dir web test`):
- `test_P304_places`: places, spans and depth for all committed traces; every place in exactly one step; the steps' gas adds up to `unlock`'s.
- `test_P304_debts`: all committed traces and both simulated ones end at zero; the router's 14 `exttload` answers equal the figures.
- `test_P304_steps`: exact input, exact output, no maker, three makers, refused, and a trace that does not fit.
- `test_P304_believed`: refused for one log missing, one changed, one more, a debt left over, another pool's swap.
- `test_P304_names`: every selector in every committed trace has a name, and each name hashes to its selector.
- `test_P304_noTrader`: no committed trace holds a trader's address in any form; the marker stands in its place.
- `test_P304_splitRecorded`: the recorded exact-input swaps, legs, pool part and price after, to the wei. `test_P304_splitVectors`: all exact-input vector cases, equal. `test_P304_splitLens`: 60 states saved with the Lens's answers, all statuses it can give, both directions.
- `test_P304_overrides`: the live state through `state.ts` gives the slots and words read from the chain; the live strategy's hash.
- `test_P304_level`: 500 random states: used basins under their lids share a level within 1e-8; each area is its amount within 0.01%; the figures on the water add up to what was paid.
- `test_P304_words`: every sentence, singular and plural.

Live, read-only (`run test:live`): each committed trace equals drpc's now; 30 random lab states, `run.ts` against `split.ts`, 0 wei, on each of the three endpoints; the slots of [VERIFY] 4.

E2E (Playwright, RPC mocked, without software GL as D-130):
- `test_P304_xrayRecorded`: no endpoint answering, a recorded swap is whole.
- `test_P304_xrayLive`: a swap not in the record: asked, drawn; drpc silent, then "Ask again"; a replay that doesn't match; a transaction with no swap of ours; nonsense in `?tx=`.
- `test_P304_stepsChoose`, `test_P304_follow` (starts, stops, ends whole; reduced motion).
- `test_P304_labOpens` (991.5498), `test_P304_labFromSwap`, `test_P304_labChange` (each control, add and take out), `test_P304_labTooMuch`.
- `test_P304_labCheck`: equal, not equal, silent, and a late answer to an older state ignored.
- `test_P304_basinPixels`: jade and silt pixels in the drawing give the maker's share within 3 points.
- `test_P304_links`, `test_P304_keyboard`, `test_P304_axe` (each state, 1440 and 390), `test_P304_noSidewaysScroll` (320 to 1920).
- All earlier tests pass; only those named in the plan may change.

Build and release:
- JavaScript, gzip: `/xray` and `/lab` at most 130,000 B each (expected near 115,000). Home 146,000, swap 185,000, activity and maker 130,000: unchanged. Each trace at most 8,000 B gzipped. Fonts 90,000. **No new runtime dependency.**
- `eth_sendTransaction`, the wallet code and WebGL are in neither new page. No trace is inside the JavaScript.
- Lighthouse on the preview's two pages: accessibility 100; performance reported (targets 90 mobile, 95 desktop).
- `git diff main --stat -- contracts scripts deployments reference` is empty.
- Red first. At least six mutations, each caught and restored: `settle` counted before `take`, the hook's delta left out, the pool's four places dropped, no step at the word edge, the cap ignored, `S2` rounded down instead of up, the 0.5% minimum left out, one storage slot off by one.

## Stop rules
- The port differs from the Lens or from a simulated swap by one wei, on any state: stop. No tolerance.
- A debt does not end at zero, or an `exttload` answer differs: stop.
- Any page passes its limit: stop and report. Do not raise a limit.
- The second build changes a byte of the four old pages beyond the link text: stop.
- Claude Code never signs or sends on a live network. No forge run: nothing here is Solidity.
- The build drifts from the reference: fix the build. Changing the reference is Adityaraj's call.
- Claude Code does not merge. No tags. No push.

## Out of scope
- Tracing a lab swap (it works, finding 7, but only on drpc), exact output in the lab, a lab state in the address, makers with different prices, drift, several positions.
- Opcode-level steps. Other hooks' or other pools' transactions.
- `/swap`'s progress lines below the fold, docs pages, analytics (P3-05).

## Known and accepted
- **Traces rest on one free endpoint.** If drpc drops the method, recorded swaps stay whole and newer ones show their figures only.
- **How long drpc keeps old traces is not known.** The oldest asked was four days old. This is why recorded ones are committed.
- **A node could lie consistently** in both the receipt and the trace only if two endpoints agreed on it. The calls between the logs come from drpc alone: gas and reads are its word.
- **The lab is a swap from rest:** snapshot equals EMA, so no maker pauses for drift, and every maker starts at the pool's price unless the state came from a real swap.
- **The overrides depend on storage layouts.** All five contracts are immutable, so they cannot change under the page.
- **Exact-output swaps have an X-ray but no lab,** and a swap newer than the record has no lab link until `history` runs.
