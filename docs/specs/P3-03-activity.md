# P3-03 Activity and maker pages, indexed by the hook itself

- **Depends on:** P3-02 (merged, PR #17). **Branch:** `p3/03-activity`
- **Goal:** two pages. `/activity` shows every swap the pool has had, each with the maker's part and the pool's part. `/maker` shows the maker's rules, what it can fill now, its fills, its price, and its books. Both stay complete as strangers swap, with no server.
- **Scope:** the index, the two pages, the links to them, a read-only check run by hand, tests, docs. No contract changes; `contracts/` stays untouched. No wallet code on the new pages.
- **Cost:** nothing to deploy. One optional live swap at C4, about 0.0000006 ETH in gas (389,781 gas at C4; the first draft said 0.0000002).
- **Look:** `docs/design/p3-03-activity.html` (committed with this spec) is the approved reference: open it in a browser and click through the states in its top strip. **It decides how things look; this spec decides what they do and what they read.** D-61 to D-101 hold here too.

## Decided before the build (Adityaraj, Dec 24)
**No daily GitHub job.** No `chain.yml`. `pnpm --dir web watch` is still built and tested, and Adityaraj runs it by hand (D-103). The plan's corrections are D-109 to D-119; the choices made when it was approved are D-120.

## What was measured while writing this (Dec 24, read-only, from a browser on the live site)
1. **The hook already keeps the index.** Its first storage slot holds the pool's anchor, and one field of it, `lastBlock`, is the block of the latest swap (`AnchorLib.Anchor`, written by `beforeSwap` at the first swap of each block). Read that slot one block earlier and it gives the swap before. So the swaps form a chain that can be walked back, and the cost follows the number of *swaps*, not of blocks.
2. **The whole history took 14 requests.** From heads around 67,353,850 the walk found blocks 67314144, 67313592, 67313523, 67143046, 67137473 and 67129803: exactly the six swaps in `history.json`, on all five endpoints tried. Scanning the same span with `eth_getLogs` takes 822 requests of 1,000 blocks, and 87 more each day.

   | Endpoint (no key, from a browser) | Old state | Most blocks per `eth_getLogs` | Whole walk |
   | --- | --- | ---: | ---: |
   | unichain.drpc.org | yes | 100 | 1.9 s |
   | mainnet.unichain.org | yes | 1,000 | 3.5 s |
   | gateway.tenderly.co/public/unichain | yes | 18,000 | 3.7 s |
   | unichain-rpc.publicnode.com | **no** (403 at 1,000 blocks back) | 9,000 worked, recent only | can't walk |

3. **"Nothing new" costs two requests:** the head, and one slot. 0.7 to 1.5 s.
4. **A missing log can be noticed.** The slot says a swap happened in that block. A node that returns no log for it is wrong, and the next one is asked. A plain log scan can't tell.
5. **A swap's own logs hold every figure.** `ConfluenceSwap` has the legs and the pool's price, liquidity and fee *before* the swap; the PoolManager's `Swap`, right after it, has the pool's part. What the pool alone would have given, worked out from those, equals `ConfluenceLens.quote` one block earlier **to the wei, for all five swaps with a leg**, both directions, both modes.
6. **The maker's books balance to the last digit.** 100,000 of each token, plus and minus the five fills, gives 100,549.531869 mUSDC and 99,458.735005502398294675 mMUMB: exactly what Aqua holds for the strategy at block 67,353,910. This checks the list of swaps independently of the walk.
7. **Those books can be moved by others.** `Aqua.push` is open to anyone, and a strategy can be registered on another pool of this hook. So a difference is reported, not called an error.
8. **Two more pages nearly break the home page's limit.** Adding two small prototype pages, with no change to the home page, took its JavaScript from 144,614 to **145,932 B of 146,000**, because the shared chunk changes. Leaving out viem's offchain-lookup code (CCIP read, which none of our contracts use) brings it to **142,764 B**.

## Where the index lives

| | Cost | Works when | Weak point |
| --- | --- | --- | --- |
| Job that writes a snapshot (the handoff's first choice) | free | the job ran | needs somewhere to write: commits on `main` redeploy the site daily and add a bot to the history; Vercel's free cron [runs once a day](https://vercel.com/docs/cron-jobs/usage-and-pricing) and needs storage |
| Ponder | a server and [Postgres in production](https://ponder.sh/docs/database) | the server is up | breaks "no database" |
| Log scan in the browser | free | always | 87 requests per day of chain |
| **Walking the hook's own slot** | free | always | needs a node with old state; three have it |

**Chosen: the committed record, plus the walk.** The page draws the record at once, then walks from the head back to it. With no new swap that is two requests.

## Decisions this spec makes (one D-entry each, D-102 onward)
1. **The index is the hook's own storage plus a committed record.** No server, no database, no job that writes. Amends D-99: the full log scan stays, as the check on the walk.
2. **A check that only reads, run by hand** (no job).
3. **Two more HTML pages, no router** (as D-74). The record ships as its own file, not inside the JavaScript.
4. **"The pool alone" is computed from the swap's own log**, never from today's state, and not shown where that can't be done exactly.
5. **No trader's address.** A swap links to its transaction on Uniscan. No list per person, no search by address, no labels. The page never asks who sent a swap.
6. **The water of the record is engraved and still.** Living water stays on Home and Swap, where things are happening now. So the new pages need no WebGL, no pause button and no frame budget.
7. **viem's offchain-lookup code is left out of every bundle** (finding 8).

## Files
- `docs/specs/P3-03-activity.md` (this), `docs/design/p3-03-activity.html` (the reference, not edited after approval).
- `web/activity/index.html`, `web/maker/index.html` (own title, description and `og` tags); `web/vite.config.ts` (two inputs, the dev and preview paths, the offchain-lookup stub); `web/vercel.json` (two rewrites).
- `web/src/log/`, shared by both pages:
  - `anchor.ts` (pure): the slot, and a word in, four fields out. `row.ts` (pure): a block's logs in, rows out. `alone.ts` (pure): v4's swap maths inside one position, step by step as v4 takes them. `sums.ts` (pure): totals and the maker's books. `words.ts` (pure): what a row says.
  - `walk.ts`: the walk. `store.ts`: record first, then the walk, then every 30 s.
- `web/src/activity/`: `main.tsx`, `ActivityPage.tsx`, `river.ts` (pure: rows' boxes in, paths out), `activity.css`. `web/src/maker/`: `main.tsx`, `MakerPage.tsx`, `makerReader.ts`, `channel.ts` (pure), `maker.css`.
- `web/scripts/history.ts` (adds the pool's part, the makers' starting balances and the cross-check; continues from the record), `watch.ts` (`pnpm --dir web watch`), `budget.ts` (four pages, the record's file), `abis.ts` (the PoolManager's `Swap` event and array `extsload`), `pool.ts` with a new `poolState.ts` shared with `watch` (`pool` prints what it did before).
- `web/src/swap/Ruler.tsx` gains an optional pin below the ruler and an optional label, and takes the position from constants rather than `recorded.ts` (which would put all of `recorded.json` in the page); `/swap` draws what it did. `web/src/chain/constants.ts` gains the walk's endpoints and the position's ticks and liquidity.
- For the links: `web/src/page/{Header,Record}.tsx`, `web/src/index.css` (Home's header, D-131), `web/src/swap/{SwapView.tsx,model.ts,swap.css}`. Tests: `web/e2e/{chain.ts,states.*}` and new specs, `web/test/fixtures/`; `web/package.json` (the `watch` script).
- **Links:** "Activity" and "Maker" in the headers of `/swap`, `/activity` and `/maker`; "Activity" on the home page, and "Every swap since" beside its two Uniscan links. After a live swap, `/swap` links to `/activity?tx=…` in the slip's stamp line, "See it in Activity". Home is the logo on a phone. On `/swap` at 430 px and below, first try hiding only "Maker": keep that if the header is one row and the wallet label does not wrap at 320 to 430 px, connected or not. Otherwise smaller type and gaps at 430 px and below, and the nav on its own row below 344 px. C3 says which.
- Docs: `DECISIONS`, `PROGRESS`, `FEATURES`, `THREATS` (findings 4 and 7), `README`, `CLAUDE.md`, `docs/evidence/p3-03-index.md`.
- **First commit:** what PROGRESS still lists as "before the merge": Lighthouse on `/swap` (accessibility 100 on both, performance 98 mobile, 100 desktop) and the header (`frame-ancestors 'none'`, seen on the live `/swap` on Dec 24). Also the hidden-tab river test's first wait, 5 s to 15 s (PROGRESS, C4: 12 of 12 under load with it).

## The record
`web/src/data/history.json` stays one file. Its events and its `demo` block do not change. New:
- each `ConfluenceSwap` gains `pool`: the two amounts and the price after, from the PoolManager's `Swap` in the same receipt;
- `makers`: per strategy hash, the maker, the block it registered, and its two Aqua balances when it did;
- `registry`: `strategiesOf` at the block the record was read;
- `times`: the timestamp of each block that holds a registry event, and `opened`: the pool's first block and its time (registry events carry no time);
- per swap with a leg, whether the position's range was free of other ticks ("The pool alone", below).

`pnpm --dir web history` now continues from the record's block; `--full` starts at the hook's deploy block. It lists by log scan, checks each log against its receipt (D-99), **then walks, and refuses to write unless both give the same swap blocks** and the books balance or the difference is printed.

The two pages fetch the record as its own hashed file (`history.json?url&no-inline`; tried in a prototype: 8,081 B, 1.6 kB gzipped). A swap adds about 180 B gzipped, so 60,000 B (gzipped) is roughly 320 swaps. Home and Swap still take only `demo` (D-97).

## The walk
```
word(at) = eth_getStorageAt(HOOK, keccak256(abi.encode(POOL_ID, 0)), at)
           bits 0-39 lastTimestamp | 40-103 lastBlock | 104-127 snapTick | 128-183 emaTickX
b = lastBlock of word(head - 2)
while b is not the block of a row we have, and b > 0:
    ask together: the logs of block b (HOOK and PoolManager), and word(b - 1)
    add b's rows; b = lastBlock of word(b - 1)
```
- A row we have counts as met only if its tick, EMA and timestamp are also the word's; otherwise its block is read again (a reorganised block can carry another swap). It costs no request.
- **Endpoints:** drpc, mainnet.unichain.org, Tenderly's public gateway (new here; no key). Not publicnode (finding 2). One endpoint per read, at its own head minus 2 (D-64); a read is at most 25 steps. When an endpoint fails, the next one continues from the last block that checked out.
- **A block's logs are believed only if** they hold the pool's `AnchorUpdated` with the same tick, EMA and timestamp as the word, and every `ConfluenceSwap` of the pool is followed by the PoolManager's `Swap` for the pool in the same transaction. Otherwise that endpoint has failed.
- `lastBlock` must be lower at every step. If it passes under a row we have without meeting it, that row was reorganised away and is dropped.
- Several swaps in one block are several rows, in log order.
- **New rows show as they are found**, newest first. After 100 steps the walk stops: a break in the river, "Many swaps since DATE. Not all are read yet.", and a button that goes on.
- While the tab is visible it looks again every 30 s (`EVERY_MS`).
- **Until the walk meets the record, the totals are the record's.** They never mix a part.
- No endpoint answers: "Unichain didn't answer. This is complete to block N, DATE." The page stays whole.
- **The registry is state, not a chain.** The walk does not find registrations. The page reads `strategiesOf` once on load and again with each new swap (so "nothing new" on load is three requests), and compares it with the record's `registry`; a maker who is new since then is shown as "registered after DATE", without a tributary in the river and without books. The log scan (`history`, `watch`) finds the exact block.

## A row
Made from the PoolManager's `Swap` for the pool, and the `ConfluenceSwap` before it.
- Paid and got = the pool's part plus the filled legs. The time is the block's, in UTC.
- **"1,000 mUSDC for 991.54 mMUMB".** What was paid is rounded up in the last digit shown, what was got is cut (P3-02's rule). Two decimals, or as many as a tiny amount needs.
- **Under it, one line:** "6.61 more than the pool alone" (exact input), "6.90 cheaper than the pool alone" (exact output), "The pool alone would have run dry.", or why the maker had no part, from `status.ts`'s sentences shortened to the past. With no maker registered: "No maker yet." before the first registration ever, "No maker then." after a maker has left.
- **The pool alone** is shown only if a leg filled, the swap was filled in full, the liquidity in the log is the recorded position's, no other tick is initialized between that position's ends, and the pool's path stays between them. If only the last fails, it would have run dry. Otherwise no figure.
- **v4 splits a step at each tick-bitmap word edge** as well as at an initialized tick (276,420 going up and 276,480 going down are inside the position), and rounds each step. `alone.ts` steps the same way.
- **Other ticks:** the log's liquidity is only the active one, so a position added inside the range away from the price would not show. For each new swap with a leg, both bitmap words (17 and 18) are read in one `extsload` call at block b-1 and one at b: two requests. A tick besides the two ends means no figure; so does a failed read. `history` stores the answer for the record's rows.
- A `Swap` with no `ConfluenceSwap` before it (an amount past int128) is a row the pool filled alone.
- **The slip** (chosen swap): paid, got, from the maker, from the pool, the pool alone, better price in percent (`quote.ts`'s formulas, cut), the ruler with the pool's price before (faint) and after, block, time, Uniscan, and "Try the same swap", which opens `/swap` with that token and amount.
- With more than one leg, the slip lists each maker by short address, and thin foam lines divide the jade. A maker who registered and left between two `history` runs has a strategy hash and no address: "a maker".

## `/activity`
- **Three figures on top:** how many swaps; the maker's share of all of it, measured on the mUSDC side; and what traders got beyond the pool alone, one sum per token, never added together.
- **One river.** Newest at the top, its source at the bottom: "The pool opens", 21 December. Each swap is a widening. Its full width grows with the square root of the amount on the mUSDC side, capped at the column; the jade part is the maker's share of what was paid. Between swaps it runs thin.
- **Registry events stand in the river:** a maker joins, a jade stream comes in from the left. It leaves or is evicted: the stream turns off into a dry bed. The reason in one line: "A deeper maker took its place", "It had closed its strategy", "It had nothing left to fill with". `MakerUnregistered` and `MakerRegistered` in one transaction is one row: "The maker changes its rules".
- **Churn (D-48):** a second eviction of the same maker within 24 hours is said in red on that row: "The second time in a day."
- **A maker that was out** leaves its bed dry and hatched beside the pool's water.
- **Choosing a swap** puts it between two ink banks, as the amounts stand on `/swap`, and fills the slip on the right. At 1060 px and narrower the slip opens under the row, and nothing is chosen until tapped.
- `?tx=` is read once, strictly (`0x` and 64 hex digits), and chooses that swap when it is there or as soon as it arrives. Nothing else comes from the URL. Otherwise the newest swap is chosen. A transaction with several swaps chooses the first.
- **A swap that arrives while the page is open** opens the river at the top in about a second, and is announced: "Just now: 250 mUSDC for 245.83 mMUMB." Reduced motion: it is simply there. The chosen swap and the scroll position stay.
- 25 rows, then "Further upstream" for 25 more.

## `/maker`
One read, one block, one endpoint: `strategiesOf`, `ConfluenceLens.makerLimits`, the maker's two Aqua balances, the pool's `slot0`. The fills come from the rows.
- **Places:** six marks, the taken ones jade. One maker: its short address (Uniscan) and since when. Several: a button each, in slot order, and `?maker=` (a full address, strict).
- **The most it can take in one swap:** `maxIn` of each direction, cut to a whole token, on a reach of jade water. A direction that is out: 0, a dry bed, and why. Both out: "It can't fill right now". "Try a swap of 1,000" goes to `/swap`.
- **Every fill, inside its limit.** A channel whose two banks are the maker's limit around the price its block opened at. Each fill is a dot at its real price: net of the maker's fee, through `guard.ts`, so it is the figure the guard checked. Dot size follows the amount. Each is a link to `/activity?tx=…`. A swap the maker missed for its band is a red cross at the bank. The newest 40.
- **Two prices:** the ruler with the pool's price above and the maker's own (its two balances) below.
- **Its rules:** fee, limit, the drift it pauses at (ticks as a percentage to the nearest 0.1, a trailing .0 dropped: 300 shows as 3%), who may fill it, times evicted.
- **Its books:** brought, took in, gave out, what it should hold, what is on chain, the last two with every digit. Equal: "It adds up to the last digit." Not equal: "It holds 25 mUSDC more than these swaps explain." The books compare only when the walk is complete to the block the maker was read at, using the rows up to that block; a swap between the two reads would otherwise show as a difference.
- **Fees earned:** per token, the sum of each fill's fee as the guard rounds it (`netOfFee`).
- No maker: "No maker right now", a dry bed, "The pool fills every swap by itself."
- **Not here:** profit and loss, a dollar value, a yield figure.

## The check, run by hand
`pnpm --dir web watch` prints one plain sentence per problem when:
- the log scan since the record and the walk disagree;
- a maker was evicted twice in 24 hours, or unregistered and registered twice (D-48);
- `poolAdvice` says `repair`. Not `recentre`: visitors move the pool every day;
- more than 25 swaps are not in the record yet. It then names the command to run.

It exits 0 when all is clear and 1 on a problem. If no endpoint answers it prints "NOT CHECKED" clearly and exits 2: run by hand, that must not look like a pass.

## Design
**Idea.** The record is a river seen from above, and time runs along it. You read it upstream, back to where the pool opened. A new swap comes in at the top.
- **Engraved, like water on an old map:** flat jade and silt, lines that follow the banks, contours on the land. SVG, drawn once. Noise is seeded, so a row keeps its shape on every visit.
- A figure rides on its own water only where its whole width fits. The two figures of a row add up to what was paid.
- Every row is a button with the full sentence as its name. The drawing is `aria-hidden`.
- Both pages keep the tokens, type, header, footer and slip of `/swap`. "No outside audit" and "Test tokens with no value" stay in the footer in ink.
- At 1520x730 the first three swaps and the whole slip down to the ruler are in view.

**Not ported from the reference:** its invented rows, its `made()` maths, its state strip, and the query parameters `p`, `n`, `bare`, `still`.

**Do not add:** a table view, filters, a search box, a chart library, a volume-over-time chart, a dollar value, pagination numbers, an export button, a leaderboard.

## Build order: four checkpoints
Screenshots go to `web/screenshots/` at 1520x730, 1440x900, 1024x768 and 390x844. Claude Code stops at each one and waits for Adityaraj.
- **C1, the data:** the offchain-lookup stub first, with every page's size before and after; then `web/src/log/`, the new record, `history.ts` with its cross-check, and the walk run live. Nothing to look at: the report is `docs/evidence/p3-03-index.md`.
- **C2, the look:** both pages on the record, every state from fixtures. He compares them with the reference on laptop and phone.
- **C3, live:** the walk behind the pages, arrivals, the links from Home and Swap, `watch`.
- **C4, one live swap, by Adityaraj:** `/activity` open on the preview in one window, a swap from `/swap` in the other. It should arrive within about 35 s, in the right shape, and the maker's books should still balance. Then `pnpm --dir web history`, commit the record, and `watch` exits 0. Then the docs and the PR.

## [VERIFY] in the plan
Answered on Dec 24 (D-109 to D-119 and the C1 report). 4 is checked on the preview at C2; 6 is dropped with the job.
1. The walk, the 18,000-block range and old state on the three endpoints again, from WSL with an `Origin` header. Whether 25 steps in a row meet a rate limit.
2. The stub: which names viem's `call` and `ccip` index import (`ccipRequest`, `offchainLookup`, `offchainLookupAbiItem`, `offchainLookupSignature` in the prototype), and that a reverting quote still reaches `decodeQuoterRevert`.
3. Every page's size with four real inputs, before page code is written.
4. `/activity` and `/maker` open directly on a Vercel preview without a trailing slash.
5. The home page's header at 320 to 1180 px with one more link, and `/swap`'s with two more beside the wallet button.
6. That `chain.yml` can run on this pull request, and that the endpoints answer GitHub's runners. If none does, say so: the check stays a command he runs.
7. Which P3-01 and P3-02 tests change because of the links (focus order, header links, hero geometry). Name them.

## Acceptance
Unit (`pnpm --dir web test`):
- `test_P303_anchorWord`: real words from three blocks decode to the logged tick, EMA, block and timestamp.
- `test_P303_rows`: the six live swaps' raw logs give `history.json`'s figures, and `deployments/unichain.json`'s for the first two.
- `test_P303_poolAlone`: equals the Lens to the wei for all five swaps with a leg (three more Lens values saved as a fixture) and for amounts that cross a word edge (also fixtures; the five live swaps cross none), and gives no figure for a partial fill, foreign liquidity, a foreign tick inside the range, a failed tick read, and a path past the end.
- `test_P303_walk`, on a scripted node: stops at the record; a block with its log missing moves to the next endpoint; two swaps in one block; a reorganised row is dropped; the 100-step stop; a node that repeats a block does not loop.
- `test_P303_books`: starting balances plus rows equal the chain's figures; a pushed token shows as the difference; one row removed is noticed.
- `test_P303_words`: every sentence; pay rounded up, get cut; the two figures on the water add up, 1,000 random amounts.
- `test_P303_churn`: one eviction, two in a day, two a week apart, a change of rules in one transaction.
- `test_P303_riverShape`: the jade width at a swap's middle is the maker's share within 1%; nothing leaves the column; the same rows give the same paths.
- `test_P303_watch`: each reason to fail (exit 1), all clear (0), and "not checked" (2).
- `test_P303_recordKept`: the first 13 events, less the new `pool` key, and `demo` are what they were.

Live, read-only (`run test:live`): the walk from the head to the deploy block equals the record plus anything newer, on each endpoint; the maker's books balance at the head, or the difference is explained by a `Pushed` log.

E2E (Playwright, RPC mocked):
- `test_P303_recordFirst`: with no endpoint answering, `/activity` is complete and says to which block.
- `test_P303_arrives`: a swap lands while the page is open: announced, drawn, the choice and scroll unmoved.
- `test_P303_catchUp`, `test_P303_notAllRead`: the totals stay the record's until the walk meets it.
- `test_P303_tx`: `?tx=` for a listed swap, one that arrives later, and nonsense.
- `test_P303_makerStates`: in, out for band, out for drift, one direction out, several, none, books that differ.
- `test_P303_engraving`: jade and silt pixels at a row's middle give the share within 3 points; maker out shows no jade and a hatched bed; each figure is on its own water.
- `test_P303_hiddenTab` (no polling), `test_P303_links`, `test_P303_keyboard`, `test_P303_axe` (each state, 1440 and 390), `test_P303_noSidewaysScroll` (320 to 1920), `test_P303_reducedMotion`.
- All P3-01 and P3-02 tests pass; only those named in the plan may change.

Build and release:
- JavaScript, gzip: home at most 146,000 B (expected near 143,000), swap 185,000, activity and maker 130,000 each. The record's file 60,000. Fonts 90,000. **No new runtime dependency.**
- `eth_sendTransaction`, the wallet code and WebGL are in neither new page. The history's events are in the record's file only, and `budget.ts` exempts exactly that file from its check for them.
- Lighthouse on the preview's two pages: accessibility 100; performance reported (targets 90 mobile, 95 desktop).
- `git diff main --stat -- contracts scripts deployments reference` is empty.
- Red first. At least five mutations, each caught and restored: `lastBlock` read from the wrong bits, the walk starting at `b` instead of `b - 1`, the two streams swapped, fees left out of the pool alone, one row dropped from the books, no step at the word edge, the bitmap ignored.

## Stop rules
- The walk and the log scan disagree on any endpoint: stop. Nothing is built on the walk until the reason is known.
- The pool alone differs from the Lens by one wei: stop.
- Claude Code never signs or sends on a live network. No forge run: nothing here is Solidity.
- A figure on a page has no source in a log, a state read or the record: stop.
- The home page passes 146,000 B: stop and report. Do not raise the limit.
- The build drifts from the reference: fix the build. Changing the reference is Adityaraj's call.
- Claude Code does not merge. No tags. No push.

## Out of scope
- Step-by-step traces of a swap and the simulation lab (P3-04; `/activity?tx=` is where the X-ray will hang).
- A console for makers: registering, shipping, docking. Other pools on this hook. Notifications. An API.
- The faucet's claims: they are not swaps, and listing them would list people.
- `/swap`'s progress lines below the fold (P3-05).

## Known and accepted
- A node could invent a swap that never happened. The checks catch missing and mismatched logs, not a consistent lie. Every row links to Uniscan, and the record is checked against receipts.
- A maker who registers after the record shows without an exact date until the next `history` run. One who leaves and returns between two runs leaves no trace on the page; `watch` sees it when it is run, and churn (D-48) is noticed only then.
- A position added and removed around one swap inside one block passes the tick read, and that swap's pool-alone figure would be wrong.
- Thousands of worthless swaps by one person would fill the list. The walk stops at 100 steps and says so; the next `history` run takes them in.
- If all three endpoints stopped serving old state, the page would still be complete to the record, and `history --full` would still work by log scan.
