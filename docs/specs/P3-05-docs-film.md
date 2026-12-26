# P3-05 Docs page, README, film

- **Depends on:** P3-04 (merged, PR #19, `f5971cb`). **Branch:** `p3/05-docs-film`
- **Goal:** the last spec. A stranger who arrives from a post understands one swap in a minute, on the site (`/docs`) and on GitHub (the README), and can watch it in a film of about 85 seconds.
- **Scope:** one page, links to it, a README about what is live now, a script that films the live site, and the leftovers of P3-02 to P3-04. No contract changes. No wallet code. Nothing is signed or sent.
- **Cost:** nothing.
- **Look:** `docs/design/p3-05-docs.html` (committed with this spec) is the approved reference. **It decides how `/docs` looks; this spec decides what it does and what it reads.** D-61 to D-169 hold here too.

## What was measured while writing this (Dec 26)
1. **A docs page is small.** A prototype with React, the shared frame and the addresses, as a third page of the second build: about 72,000 B of JavaScript, gzipped. It needs no viem. The other six pages moved by less than 600 B in that measurement, which used another gzip setting than `budget.ts`: see [VERIFY] 2.
2. **The site can be filmed frame by frame without a graphics card.** Playwright's `page.clock` steps the page's own clock, and every step is one screenshot. At 1280x640 with a device scale of 1.5, stepping twice a frame: 1.6 s a frame on Home's hero, 2.2 s in its scene, on two cores.
3. **Without a locked ratio the river stops after 28 frames:** the page takes the stepped clock for a slow machine (`Pace`). With `?debug&dpr=1.5` it moved in every pair of frames compared, over 90 frames. The debug panel then shows and has to be hidden in the film.
4. **Home's plate, on a phone:** the caption "The trader pays in" ends 20 px above the scene's top and the waiting "1,000" plate starts 27 px above it, so 7 px overlap, at 390 and 360. The other captions meet no waiting plate.
5. **`/swap` at 1520x730:** the button ends at 702 px and the line under it starts at 732, so "Still waiting." and "Nothing showing? Open your wallet." are below the fold. At 1366x768 the line starts at 764.
6. **Search scores are 100 on all six pages** on a local build. Nothing to do.

## Decisions this spec makes (one D-entry each, D-170 onward)
1. **One docs page, mostly drawn** (Adityaraj left the choice open; chosen because a visitor from a post stays on the site). Depth stays on GitHub.
2. **No new analytics** (Adityaraj): `/activity` already shows the swaps, the maker's share and the gain. No visitor counting either.
3. **The README describes the current version only** (Adityaraj), with a short last part, "Initially built at ETHGlobal Mumbai". The v1 text is not copied to another file: it is whole at the tag `v1-hackathon`, and the README links there.
4. **The film is made by a script** (Adityaraj), from the live site, with captions under the picture and no voice or music. The file is not committed.
5. **"Docs" in the header only where there is room;** in the footer everywhere.

## Files
- `docs/specs/P3-05-docs-film.md` (this), `docs/design/p3-05-docs.html` (the reference, not edited after approval).
- `web/docs/index.html` (own title, description, `og` tags); `web/vite.config.ts` (third input of the second build, and the dev and preview path); `web/vercel.json` (one rewrite); `web/scripts/budget.ts` (seven pages).
- `web/src/docs/`: `chart.ts` (pure: the map's shapes), `rules.ts` (pure: the three small drawings), `stops.ts` (the six stops, addresses from `constants.ts`, amounts from `data/demo.ts`), `quote.ts` (the command's text), `DocsPage.tsx`, `main.tsx`, `docs.css`.
- `web/scripts/film.ts`, `web/scripts/shots.ts` (the shot list and the captions), `web/film/` in `.gitignore`.
- `README.md`; `docs/`: `DECISIONS`, `PROGRESS`, `FEATURES`, `CLAUDE.md`, `docs/evidence/p3-05-docs-film.md`.
- **First commit:** FEATURES and CLAUDE.md still say P3-04 waits for its PR (merged Dec 26 IST, PR #19, `f5971cb`). Record Lighthouse on the live site, by Adityaraj: accessibility 100, performance 98 mobile and 100 desktop, on `/xray` and `/lab`. That closes the open item.

## `/docs`
**The map.** The swap of 21 December (`exactIn`), drawn from `demo.ts`: nothing typed by hand. The page asks the network for nothing.
- Six stops, in the order the money moves. Choosing one shows its heading, one sentence and its contracts.

  | Stop | Heading | Sentence | Contracts |
  | --- | --- | --- | --- |
  | You pay | You pay 1,000 mUSDC | Through any Uniswap router. Nothing extra to send. | Universal Router |
  | The hook | The hook finds the best split | It weighs the maker against the pool, then sends each its part. | ConfluenceHook, ConfluenceSplitter, ConfluenceSplitterOut |
  | The guard | The maker’s guard checks the price | More than 2% from the price the block opened at, and the fill is refused. | BandGuardV2 |
  | The maker | The maker pays from their own wallet | The tokens stay there until this moment. 1inch Aqua moves them. | Aqua, AquaSwapVMRouter |
  | The pool | The pool fills the rest | An ordinary Uniswap v4 pool, at its own price. | PoolManager |
  | You get | You get one payment | 991.55 mMUMB: 6.61 more than the pool alone would give. | the swap on Uniscan |

- The second stop is chosen at first. The amounts on the water are to the nearest cent, as in Home's scene; "6.61 more" is cut, as everywhere else.
- Addresses link to Uniscan. "Copy" copies the whole address, says "Copied", and goes back. If the clipboard refuses, the whole address is shown and selected.
- Above 1060 px the stops stand on the map; up to 1060 px they are a list under it, and the chosen one's text opens in the list.

**The three rules** link to `/lab`, `/maker` and `/activity`. **Try a swap** links to `/swap`.

**Call it from code.** One command, the text of `quote.ts`, built from `constants.ts`: Uniswap's own V4Quoter, 1,000 mUSDC in, empty `hookData`. A test runs that very text. The gas line links to `docs/GAS.md`, section 5.

**Be a maker** links to `contracts/script/DemoV2.s.sol`, and says there is no page for it.

**What to know first:** the six lines of the reference. The last one is the short swap of THREATS. "Every known risk" links to `docs/THREATS.md`.

**Links to the page.** Header: `/activity`, `/maker`, `/xray`, `/lab` and `/docs`, after "Lab", from 701 px up; marked as the current page on `/docs`. Not in the header of `/swap` (51 px were left before it) or Home (D-131). Footer: "Docs", first of the links, on all seven pages. On Home it stands before "Source on GitHub".

## README
At most 180 lines. Order:
1. Name, live link, one sentence, `docs/site-home.png`, and that it is an unaudited prototype with worthless test tokens.
2. **What you can do**: the seven pages, one line each.
3. **How one swap works**: at most eight lines and one diagram of the current contracts.
4. **What has run**: the 21 December swap against the pool alone, every digit, and links to the evidence files.
5. **On Unichain**: the table of contracts, tokens, pool and faucet.
6. **Run it**: the site, and the contract tests. Commands copied from CLAUDE.md. Each web command is run and recorded. The two contract commands are not re-run (no forge run for this spec): the evidence names the last full run and shows what has changed in `contracts/` since (D-178).
7. **Known limits**: at most eight lines, then THREATS.
8. **Where things are**: folders and docs.
9. **How AI was used**, licence and credits: the present facts, shorter.
10. **Initially built at ETHGlobal Mumbai**: at most eight lines. 5 to 7 November 2026, by **Adityaraj Paul and Ayush Bhowmick**; what v1 was, in one sentence; the prizes it was entered for, not as won; the tag; that v2 is a solo continuation by Adityaraj.

- Every figure is copied from a file in the repo, and the evidence names the file.
- No count that grows by itself (swaps, tests), unless a test keeps it.
- `docs/demo-video-link.md` still says the video has not been recorded. The README does not link to it. The README gets no link to the film either: the film is for Adityaraj's X post only (D-188).
- Other v1 documents (`DEMO`, `VIDEO`, `PRIZES`) are left as they are.

## The film
**The film is made after this branch is merged, from the live site,** so that it shows the finished pages (D-181). Its evidence comes in a small second PR, of docs only (D-188). This branch carries the script, the shot list, the stills and two trial shots; the trial shots are not the film.

`pnpm --dir web film` films https://confluence-app.vercel.app, read-only, and writes `web/film/confluence.mp4`: 1920x1080, 30 frames a second, H.264, no sound track. `--shot 3` films one shot; `--from http://localhost:4173` films a local build.
- The picture is the site at 1280x640, scale 1.5 (1920x960). The caption stands in a strip of 120 px under it, in the site's faces, so it never covers the page. A drawn pointer moves where the script presses. The site's footer is not shown (D-187).
- Each frame: step the page's clock 16 then 17 ms, every third frame 1 ms more, so that 30 frames are one second; then one screenshot, as JPEG (D-183). Loading happens before a shot starts, in real time. An answer from the chain that a press in a shot asks for is handed to the page unchanged, 0.8 s of film after it was asked for, or not at all (D-182).
- `--stills` takes the first, middle and last frame of each shot, and one sheet of them all (D-184).
- A shot whose page says that Unichain did not answer is thrown away and filmed again: three tries in all, then the script stops and names it.

| # | About | Shown | Caption |
| --- | --- | --- | --- |
| 1 | 11 s | Home's hero; the amount goes from 1,000 up to about 2,000 and back | A pool and a market maker fill one swap together. |
| 2 | 15 s | "Follow the 1,000", scrolled at an even speed | Part of it comes from a maker’s own wallet. |
| 3 | 8 s | Home's staff: the marker is dragged past the limit | Too far from the opening price, the maker refuses. |
| 4 | 12 s | `/swap`, no wallet: "Rehearse this swap", then the breakdown | Rehearse the real transaction. No wallet needed. |
| 5 | 8 s | `/activity`: the list, one swap chosen | Every swap, and who filled it. |
| 6 | 13 s | `/xray`: "Follow it" to the end | One swap, call by call, until nothing is owed. |
| 7 | 13 s | `/lab`: a maker added, the pool made deeper, the contracts' answer | Change anything. The real contracts check it. |
| 8 | 5 s | The mark, the address of the site | Live on Unichain. Test tokens, no outside audit. |

- Captions name no live figure. Under 100 s in all.
- The end card is drawn by the script from `favicon.svg` and the two faces.
- It is for Adityaraj's X post only: no YouTube upload and no link in the README (D-188). Posting it is Adityaraj's.

## Leftovers
1. **Home's plate on a phone:** the first caption stands higher, so that at rest it and the plate are at least 6 px apart at 320, 360, 390 and 820. The other captions do not move. The water test (D-67) passes.
2. **`/swap`'s two waiting lines:** when a window is at most 800 px high and wide enough for two columns, "Still waiting." and "Nothing showing? Open your wallet." show where the alert shows (D-98), over the gain sentence. Nothing moves. They are said once to a screen reader.
3. **`test_P304_links`** is two tests, one for Home and Activity, one for the headers. Every assertion stays.
4. **`test_P301_pausePersists`:** a frame already under way may land late on a slow machine. Wait until the count has stood still for 1.5 s, at most 8 s. A running loop never stands still, so the test proves as much as before.
5. **Every committed trace,** not only the frozen seven, goes through `test_P304_noTrader`: no trader's address in any form (`demo.trader`), the marker in its place, the permit's signature zeroed.

## [VERIFY] in the plan
1. The quoter command as written answers from WSL with `cast`, and equals the Lens's `totalOut` at that block.
2. All seven sizes from `budget.ts` with the third input, before page code. `/xray` and `/lab` stay under 130,000 B, and the four older pages stay byte-identical until the links are added.
3. `/maker` has 332 B left: "Docs" in its header and footer, measured.
4. The new header at 701, 768 and 1024 on the four pages: one row, no sideways scroll. If it does not fit at 701, name the width at which it does.
5. That footer links do not move Home's sea or its text.
6. `ffmpeg` in WSL. If it is missing, Adityaraj installs it.
7. That `page.clock` also steps `/swap`'s, `/activity`'s and `/xray`'s movement, and that `/swap` moves in a locked ratio. One second of each, filmed.
8. That the live site can be asked for a rehearsal and for the lab's check while its clock is held.
9. Which existing tests change because of the links. Name them all: P3-04's plan missed `test_P303_swapHeader`.

## Build order: three checkpoints
Screenshots go to `web/screenshots/` at 1520x730, 1440x900, 1024x768, 768x1024 and 390x844, uncommitted. Claude Code stops at each one.
- **C1, `/docs` and the links,** with the leftovers.
- **C2, the README.** Adityaraj reads it on GitHub, on the branch.
- **C3, the film's script.** Stills of every shot, for his look, and two trial shots. Then docs, spec-reviewer and the PR's text.
- **After the merge:** the whole film from the live site and its evidence, in a small second PR (D-181, D-188).

## Acceptance
Unit:
- `test_P305_stops`: headings and sentences as above; every address equal to `deployments/unichain.json` or `constants.ts`; the amounts from `demo.ts`.
- `test_P305_chart`: at every width from 280 to 1448, the two waters never cross, the islands stay open, all shapes stay in the box, and the widths' ratio is the swap's split within 3 points.
- `test_P305_quote`: the command's text decodes to the pool's key, 1,000 mUSDC and empty `hookData`.
- `test_P305_readme`: every relative link and anchor in the README exists; every address in it is in `deployments/unichain.json` or `constants.ts`; at most 180 lines.
- `test_P305_shots`: captions and shots as above, under 100 s.

Live, read-only: `test_P305_quoteLive`: the command's call, made with viem, equals the Lens's `totalOut` at the same block.

E2E:
- `test_P305_docs`: no request leaves the site; each stop chosen by pointer and by keyboard; copy, and copy refused; every link's address.
- `test_P305_layout`: 320, 390, 700, 768, 1024, 1060, 1061, 1280, 1440 and 1920: no two stops overlap, no label on the water, no sideways scroll.
- `test_P305_links`: "Docs" in the headers and footers above, and in no other.
- `test_P305_plate`, `test_P305_waiting` (leftovers 1 and 2), `test_P305_axe`, `test_P305_keyboard`.

Also:
- JavaScript, gzip: `/docs` at most 85,000 B (D-175). All other limits unchanged. No new runtime dependency.
- Lighthouse on the preview (Adityaraj): accessibility 100; performance at least 90 mobile and 95 desktop.
- `git diff main --stat -- contracts scripts deployments reference` is empty.
- Red first. At least three mutations, each caught and restored: one address changed, the split drawn the wrong way round, one README link broken.

## Stop rules
- The quoter's answer differs from the Lens by one wei: stop.
- Any page passes its limit: stop and report. Do not raise a limit.
- An existing test fails that the plan does not name: stop. Never loosen a test.
- A sentence in the README or on the page that no file in the repo supports: leave it out and say so.
- Claude Code never signs or sends on a live network. No forge run: nothing here is Solidity.
- The build drifts from the reference: fix the build. Changing the reference is Adityaraj's call.
- Claude Code does not merge. No tags. No push.

## Out of scope
- Posts on X (the film goes in one), grants and the hook list: after this, separately.
- A page for makers, new charts, visitor counts, several docs pages, a voice.
- Verifying the faucet's source on Blockscout: by hand, by Adityaraj (`docs/evidence/p3-02-faucet-verify.md`).

## Known and accepted
- **The film shows live figures** as they were that day. It is made again with one command.
- **The film takes long to make:** about 2,600 frames at up to 2 s each, so 40 to 90 minutes.
- **The links pinned for the prize judges leave the README** with v1. They stay at the tag.
