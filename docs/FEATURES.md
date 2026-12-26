# Features

Build in this order. A feature starts only when the features it depends on are Done. Update the Status column when a feature changes state (Todo, In progress, Done, Blocked, Dropped).

| ID | Feature | Owner | Depends on | Status | Gate / priority |
| --- | --- | --- | --- | --- | --- |
| F00 | Repo scaffold and dependencies | Both | — | Done | Hour 0-1 |
| F01 | Fork test base and MockMUMB | T1 | F00 | Done | Must |
| F02 | Aqua baseline: ship and swap on the canonical router | T2 | F00, F01 | Done | Must |
| F03 | PoolPriceBand extruction (no router changes) | T2 | F02 | Done | Must (1inch) |
| F04 | Pool, seed position and hook skeleton (pool-only swaps) | T1 | F01 | Done | Must |
| F05 | Aqua leg inside the hook (phase 1, hint) | T1 + T2 | F03, F04 | Done | **Hour-8 gate** |
| F05-ALT | Router-level split fallback | T1 + T2 | F03, F04 | Todo | Only if F05 misses hour 8 |
| F06 | Safety: try/catch unwind and skip cases | T1 | F05 | Done | Must |
| F07 | Off-chain quoter | T2 | F05 | Done | Must (demo) |
| F08 | Invariant and fuzz tests | T1 | F06 | Done | Should |
| F09 | Setup and demo runner scripts | T2 | F05, F07 | Done | Must (demo) |
| F10 | Demo web app | Both | F09 | Done for v1 (tag `v1-hackathon`); retired by P3-01 (D-60) | Should |
| F11 | Submission pack: README, FEEDBACK.md, video | Both | F09 | In progress (README and FEEDBACK.md written, links verified; video, Uniswap form and partner prizes pending) | Must (prizes) |
| F12 | On-chain bounded search (phase 2) | T2 | F06 | Todo | Stretch |

## Parallel tracks

- Hours 0-8: T1 does F01 then F04; T2 does F02 then F03. F03 is one small contract since D-13, so T2 should finish early and prepare F05's `ConfluenceBase` strategy wiring with T1. Both meet at F05.
- Hours 8-20: T1 does F06 then F08; T2 does F07 then F09.
- Hours 20-32: F10 together, then F11. F12 only if everything above is Done.
- Hours 32-36: freeze. Bug fixes, demo rehearsal, video, submission.

## Gate log

| Gate | Hour | Result | Decision |
| --- | --- | --- | --- |
| 1inch recommendation: use the canonical router + Extruction, not a custom opcode | 0 (Nov 5) | Accepted | D-13 |
| Mentor question: hook as Aqua taker on the canonical router inside `beforeSwap` | 1 | 1inch: possible (Nov 5) | Proceed with F05; mechanics verified in F02 |
| `test_F05_fullAquaFill` passes | 8 | Passed (Nov 6, commit 6fc7d94) | Stay on F05; F05-ALT not needed |
| Any path moves real tokens on the fork | 12 | Not triggered; F05 passed Nov 6 | |

# v2 Phase 1 (protocol)

Solo build by Adityaraj from Nov 11, 2026. Design: `docs/ARCHITECTURE.md`. Build in milestone order; within a milestone, follow Depends on. V2-03 needs only V2-00 and may run in parallel with V2-01/02.

| ID | Spec | Milestone | Depends on | Status | Gate |
| --- | --- | --- | --- | --- | --- |
| V2-00 | Reference model and repo prep | M1 Maths core | — | Done | **G0 passed** (D-28) |
| V2-01 | SplitMath | M1 | V2-00 | Done | |
| V2-02 | PoolVenue | M1 | V2-01 | Done | M1: split = brute force and fork oracle |
| V2-03 | Anchor | M2 Guard | V2-00 | Done | D-31 |
| V2-04 | BandGuardV2 | M2 | V2-03 | Done | D-32; M2 closed: same-block attack refused |
| V2-05 | StrategyTemplate and registry | M3 Maker market | V2-04 | Done | D-33; supersedes D-09, D-18 |
| V2-06 | MakerVenue | M3 | V2-03, V2-05 | Done | D-34; safe band cap |
| V2-07 | Hint-free split in beforeSwap | M3 | V2-01, V2-02, V2-03, V2-06 | Done | D-35; **M3 met: 991549859869719173233 wei with empty hookData (v1 hinted 991549823315669231761)** |
| V2-08 | Exact output | M4 Completeness | V2-07 | Done | D-36; second splitter `ConfluenceSplitterOut` (exact-input `ConfluenceSplitter` byte-identical to V2-07) |
| V2-09 | Quoting parity and Lens | M4 | V2-07, V2-08 | Done | D-37; `ConfluenceLens` (13,434 B), `PlanCheck` shared with the hook; Lens = V4Quoter = swap, both modes; `poolExact` false only past the walk (V4Quoter exact there) |
| V2-10 | Attack suite | M5 Proof | V2-04 to V2-08 | Done | D-38, D-39; `test/attack/` A00-A15 and v1 A01/A06; hook: no-return-safe settle, `take` in try/catch, transient lock (+186 B); `docs/THREATS.md` |
| V2-11 | Gas budget | M5 | V2-07 to V2-09 | Done | D-40 to D-47; amount-bounded walk, `readOut` fold, reserve that follows the pool's work (hook +174 B); 3 makers exact in 1,037,807 gas (was 1,109,900); `contracts/.gas-snapshot` (25), `docs/GAS.md`, CI `gas.yml`; gate 1,290,000 gas |
| V2-12 | Invariants v2 and Phase 1 exit | M5 | all | Done | D-48 to D-50; 13 invariants x 17 actions on the fork; exit run 128x60 green; flash eviction accepted; F08 retired; Phase 1 exit = the PR merge commit (no tag) |

# v2 Phase 2 (deployment)

| ID | Spec | Depends on | Status | Notes |
| --- | --- | --- | --- | --- |
| P2-01 | Deploy script and Unichain fork dry run | V2-00 to V2-12 | Done | D-51 to D-53; `DeployV2`, `DemoV2`, cost table; nothing sent to a live network. Mainnet go/no-go is Adityaraj's, on `docs/evidence/p2-01-cost.md` |
| P2-02 | Unichain mainnet deploy and verification | P2-01 | Done | D-54; five contracts live on chain 130 (`deployments/unichain.json`), verified on Uniscan and Blockscout (partial match); 0.000010322 ETH |
| P2-03 | Live smoke test on Unichain mainnet | P2-02 | Done | D-55 to D-57; two test tokens, one pool and one maker on the live hook; exact-in and exact-out swaps with FILLED legs from the real receipts, equal to the Lens and V4Quoter (`P203Live.t.sol` 5/5 on live); gas limit `max(est_bounded, minHookGas + est_unbounded)`; 22 transactions cost 0.000001816 ETH |

# v2 Phase 3 (front end)

| ID | Spec | Depends on | Status | Notes |
| --- | --- | --- | --- | --- |
| P3-01 | Home page and live data, read-only | P2-03 | Done | D-58 to D-70; replaces the v1 web app; merged (PR #16); Lighthouse mobile 90/100/100, desktop 98/100/100 |
| P3-02 | Swap page: rehearsal, wallet, faucet | P3-01 | Done | D-71 to D-101; `/swap` and the test-token faucet `0x7866…bbA4`; live claim and swaps in `docs/evidence/p3-02-live.md`, each limit equal to G, every leg FILLED |
| P3-03 | Indexer, activity and maker pages | P3-02 | Done | D-102 to D-134; `/activity` and `/maker` from the hook's own slot plus the committed record, no server, no job; the live swap and the maker's books in `docs/evidence/p3-03-index.md`; merged Dec 25 (PR #18, `ba8b640`) |
| P3-04 | Traces and simulation | P3-03 | Done | D-135 to D-169; spec `docs/specs/P3-04-xray-lab.md`; report `docs/evidence/p3-04-inside.md`; C1 to C4 done; the live swap (`0x964f8196…`) is recorded with its trace; merged (PR #19, `f5971cb`); Lighthouse on the live site (Adityaraj), `/xray` and `/lab`: accessibility 100, performance 98 mobile and 100 desktop |
| P3-05 | Docs page, README, film | P3-04 | Waits for its PR and its film | D-170 to D-185; spec `docs/specs/P3-05-docs-film.md`; report `docs/evidence/p3-05-docs-film.md`; `/docs`, the leftovers and the README are done; the film's script, stills and two trial shots are done; the whole film is made after the merge, and with its evidence and the README's link is a second PR (D-181); Lighthouse on the preview (Adityaraj), `/docs`: accessibility 100, performance 99 mobile and 100 desktop |
