# P3-02 Swap page: rehearse without a wallet, swap with one

- **Depends on:** P3-01 (merged, PR #16). **Branch:** `p3/02-swap`
- **Goal:** a second page, `/swap`, where anyone can run a real CONFLUENCE swap. Without a wallet it is a rehearsal: the real router call, run by the node on Unichain's current state, sent nowhere. With a wallet it is a live swap in three steps: get test tokens, approve, swap.
- **Scope:** the page, exact input and exact output, the wallet, the gas limit of D-55, the receipt, a faucet for the two test tokens, a way to put the pool back, tests, docs. No change to any deployed contract; `contracts/src` stays untouched.
- **Cost:** about **0.0000003 to 0.0000008 ETH** (under $0.002) for the faucet, plus about 0.000002 ETH for the live check. All of it is already on Unichain: no bridging, nothing to buy.
- **Look:** `docs/design/p3-02-swap.html` (committed with this spec) is the approved reference: open it in a browser and click through the states in its top strip. **It decides how things look; this spec decides what they do and what they read.** D-62 to D-70 hold here too.

## Adityaraj decides before the commit
**Deploy a faucet? Recommended: yes.** Only the deployer can mint mUSDC and mMUMB, so without one nobody but wallets you fund can swap.

Priced on Dec 23 against the live node (`eth_simulateV1` from the deployer's address at its real nonce, L1 fee from Unichain's `GasPriceOracle`; nothing sent):

| Transaction | Gas | At 500,001 wei per gas (21 of P2-03's 22 receipts) | At 1,500,000 (the tip nodes suggest) |
| --- | ---: | ---: | ---: |
| Deploy the faucet | 416,550 | 0.000000237 ETH | 0.000000653 ETH |
| Mint 1,000,000 mUSDC to it | 51,018 | 0.000000028 | 0.000000079 |
| Mint 1,000,000 mMUMB to it | 51,054 | 0.000000028 | 0.000000079 |
| **Total** | | **0.000000293 ETH ($0.0005)** | **0.000000812 ETH ($0.0012)** |

The deployer holds 0.000338038560553636 ETH (nonce 22), so this is 0.1 to 0.25% of it. Dollars at Blockscout's $1,537.55.

**If no:** skip "Faucet" and C4's deploy. The page already hides the token step when `demo.faucet` is missing from `deployments/unichain.json`, and you fund wallets by hand.

## What was measured while writing this (Dec 23, read-only, from a browser on the live site)
1. **`eth_simulateV1` works on all three public endpoints, from a browser, with no key** (200, 650 and 1,700 ms). One request ran a visitor's whole path: tokens, approve, a Permit2 signature and the swap. It returned **970027437255456339666** wei for 1,000 mUSDC, the Lens's quote to the wei, with the maker's leg FILLED (550,940,589 in).
2. **Exact output works through the same router call:** 970027437255456339666 wei mMUMB for 1,000,000,001 raw mUSDC.
3. **D-55 still matters.** At a limit of 700,000 gas the same swap passes with status 6 (`SKIP_GAS`) and gives 963.63, the pool alone. With the 0.5% bound it reverts. Live estimates today, the same on all three endpoints: `est_bounded` 1,445,428, `est_unbounded` 392,015.
4. **Four swaps of 1,000 mUSDC in a row empty one side.** The pool stands at tick 276104, 220 below its centre; the reference model shows the fifth no longer fills.
5. **A faucet that gives the token the pool is short of keeps the pool centred.** 150 simulated visitors, each swapping one claim, 30% swapping back, three runs, 1,000 per claim, worst distance taken after the first ten visitors:

   | The faucet gives | Worst distance from the centre | 1,000 still fills both ways |
   | --- | ---: | ---: |
   | mUSDC only | 624 ticks (the edge) | 3% of the time |
   | a random one of the two | 624 (the edge) | 34% |
   | **the one the pool is short of** | **108** | **100%** |

   On the live state, the first two claims of 1,000 mMUMB, swapped, take the pool from 276104 to 276214 to 276325 (centre 276324).
6. **Someone can still throw the price to the floor.** 5,000 mUSDC sent straight to the router with no price limit runs through the position to tick -887272, and every quote reads 0. **One swap of 1,614.02 mMUMB undoes it:** it stops at the *maker's* price (tick 276103), and the maker is back within 12 minutes, once the EMA has caught up. Aiming at the centre instead leaves the maker out for as long as the pool stays there: its own price is then 2.2% away and its band is 2%. All of this was simulated on the live state; nothing was sent.
7. **Exact output stops where the pool alone stops:** 1,609.84 mMUMB today, though paying 2,000 mUSDC gives 1,929.62. The page has to say so.

## Decisions this spec makes (one D-entry each, D-71 onward)
1. **Rehearsal is the main path, not the fallback.** Almost no visitor has ETH on Unichain. The first button needs no wallet.
2. **A faucet that gives the scarce token** (finding 5), ownerless, one claim per address per day. The daily limit slows people down; it does not stop someone with many addresses. The tokens are worthless, so what is at risk is the demo's state, and finding 6 is the repair.
3. **No wallet library.** Wallets are found with EIP-6963 and driven with viem, which is already in the bundle. No WalletConnect: it needs a project id and is heavy. On a phone, the page works inside a wallet app's browser.
4. **Two HTML pages, no router.** `web/index.html` and `web/swap/index.html` are two Vite inputs. Wallet code can't reach the home page's bundle, and each page has its own limit.
5. **Permit2 by signature.** One approval per token, then a signed permit travels inside the swap (Universal Router command `0x0a` before `0x10`). A first visit is three transactions instead of four; later swaps are one.
6. **Slippage is fixed at 0.5%** and shown as an amount. No settings panel.
7. **Every live swap is rehearsed first** with the exact bytes, sender and gas limit about to be sent. If the rehearsal fails or the maker drops out, the wallet never opens.

## Files
- `docs/specs/P3-02-swap.md` (this), `docs/design/p3-02-swap.html` (the reference, not edited after approval).
- `web/swap/index.html` (its own title, description and `og` tags) and `web/src/swap/`:
  - `main.tsx`, `SwapPage.tsx` and the page's parts; `swap.css` (the reference's rules; tokens stay in `index.css`).
  - `Reach.tsx`: the short river. Shared WebGL setup moves out of `River.tsx` into `src/river/gl.ts`; the home page's river must not change (`parity` test).
  - `calls.ts` (pure): builds the router call, the permit's typed data, approve and claim. `rehearse.ts`: builds and decodes `eth_simulateV1`. `gas.ts` (pure): D-55. `steps.ts` (pure): state in, the one next step out. `wallet.ts`: EIP-6963 and the provider. `receipt.ts` (pure): a receipt or a rehearsal in, what happened out.
- `web/src/chain/`: `reader.ts` gains exact output, balances, allowances, the pool's price and the faucet; `quote.ts` gains the exact-output cases; `constants.ts` gains the Universal Router and Permit2, with `DemoV2.s.sol` as their source.
- `web/scripts/pool.ts` (`pnpm --dir web pool`, read-only), `abis.ts`, `budget.ts` (per page), `web/vercel.json` (`frame-ancestors 'none'` on every page, so no other site can put the swap button in a frame).
- `contracts/faucet/`: `TestTokenFaucet.sol`, its test, its deploy script and go gate; `contracts/foundry.toml` gains `[profile.faucet]`; `.gitignore` gains its three folders.
- `deployments/unichain.json`: `demo.faucet` (address, transaction, block, amounts, the two mint transactions), written after the live deploy.
- Home page: "Swap" first in the header (kept on phones) and one link after the gain line, "Swap this amount", to `/swap?pay=mUSDC&amount=1000`. Nothing else changes there. The hero's height changes, so D-67's clearance check runs again.
- Docs: `DECISIONS`, `PROGRESS`, `FEATURES`, `DEPLOY.md` (faucet, and putting the pool back), `THREATS.md` (open swapping, finding 6), `README`, `CLAUDE.md`. **First commit:** the leftovers in FEATURES line 70 and PROGRESS (P3-01 is merged; Lighthouse: mobile 90/100/100, desktop 98/100/100).

## The quote
Rules, freshness, endpoints and fallback are P3-01's (D-64, D-65). New here:
- **Both amounts can be typed.** Typing in "You pay" is exact input; in "You get", exact output. The last one typed keeps its value when the direction is reversed.
- Exact output reads `ConfluenceLens.quote` with a positive amount and V4Quoter `quoteExactOutputSingle`, at one block.
- The gain line for exact output: "**N less** than the pool alone would cost: a P% better price", from amounts. Never `gainBps`.
- **Exact output past the pool's end** (finding 7): "You can ask for up to 1,609 mMUMB. To get more, type what you pay." The figure is the Lens's `poolOnlyOut`, cut to a whole token.
- What you get is cut; **what you pay is rounded up** in the last digit shown, so the page never promises a better price than it gives.
- On the water: what goes *in* to each side. The maker's part is cut to 2 decimals and the pool's is the rest, so the two add up to the amount above.
- No ladder is loaded, except when an amount is too big and the page needs a figure to suggest.
- `?pay=` and `?amount=` are read once, strictly (one of the two symbols; `parseAmount`). Nothing else comes from the URL.

## Rehearsal
One `eth_simulateV1` request at the read's endpoint and block, holding one block of calls:
1. from the test token's deployer: `mint(visitor, amount in)`. The node checks no signature in a simulation, so nothing is minted;
2. from the visitor: `approve` to Permit2, and Permit2's `approve` for the router;
3. the swap, the same call as a live one;
4. `PoolManager.extsload` for `slot0`: the pool's price afterwards, for the ruler.

- The visitor is a fixed address with no key, or the connected wallet. A connected wallet that already holds the tokens and the approval is rehearsed on its real state, without calls 1 and 2.
- The swap's gas limit is D-55's when it can be estimated; otherwise 3,000,000, which is over `minHookGas` plus the largest live `est_unbounded` seen (408,469).
- The result comes from the returned logs: total, the maker's part, the pool's part, gas, and the difference from the quote. It always says "Nothing was sent" and the block. It never looks like a receipt with a transaction.
- If the maker is skipped, say why with `status.ts`'s sentences. If no endpoint answers, say that and keep the quote.

## Live swap
`steps.ts` decides **one** next step; the main button is always that step.

| State | Known by | Button | Line under it |
| --- | --- | --- | --- |
| No wallet | nothing connected | Rehearse this swap | what a rehearsal is |
| Wrong network | the wallet's `eth_chainId` is not 130 | Switch to Unichain | (adds the network if the wallet doesn't know it) |
| No ETH | balance under 0.000006 ETH (3,000,000 gas at twice the base fee plus the suggested tip) | Rehearse this swap | "0.00001 ETH is plenty", with a link on how to get it |
| Too few tokens | balance under the amount | Get 1,000 test mMUMB | "Free, once a day. You pay only the gas." |
| Claimed today | `claimableAt` in the future | Use what you hold, or rehearse | the time it opens again |
| Not approved | allowance to Permit2 under the amount | Approve mMUMB | "Once for each token." |
| Ready | all of the above settled | Swap | whether the wallet asks once or twice |
| Asking, sent | a promise is open; a hash exists | (disabled) | "On its way", with the Uniscan link |
| Swapped | receipt status 1 | Swap again | the receipt, on the right |
| Turned down | error 4001 | Swap | "Nothing was sent." |
| Price moved | the fresh quote or the rehearsal misses the bound | Swap at the new price | "Nothing was sent." |
| Failed on chain | receipt status 0 | Swap | the reason, and the Uniscan link |

- The faucet decides the token. After a claim, the form turns to the token received.
- **Pressing Swap:** fix the bound from the quote on screen → if Permit2's allowance for the router is missing or expired, ask for a signature (nonce read from Permit2, amount max, 30 days, signature valid 30 minutes) → read `est_bounded` and `est_unbounded` with `eth_estimateGas` → `G = max(est_bounded, minHookGas + est_unbounded)` → rehearse those exact bytes at G → read the wallet's chain id again → `eth_sendTransaction` with `gas: G`. Fees are left to the wallet.
- The deadline is 20 minutes after the latest block's timestamp. `hookData` is empty.
- **Targets are pinned.** A transaction goes only to the pay token, the Universal Router or the faucet; typed data only to Permit2 on chain 130. All come from `deployments/unichain.json` or `constants.ts`.
- The receipt is polled every second from the read endpoints. After 60 s: "Still waiting", with the Uniscan link; it keeps polling.
- **The receipt is decoded, not assumed:** the ConfluenceSwap event of the pinned hook and pool, and the trader's own Transfer logs, as `history.ts` does. A leg with status 6 says "The gas limit was too low for the maker's part, so the pool filled it all."
- **After a swap the page waits for its reads to catch up:** they run two blocks behind the head (D-64), so nothing is refreshed until that block is at or past the receipt's. Otherwise the old balance comes back for a moment.
- Several wallets found: one button for each, by name, where the main button was. None found: "No wallet in this browser", and on a phone, "Open this page in your wallet app".
- The wallet's name (`rdns`) is kept in `localStorage` inside try/catch and reconnected silently with `eth_accounts`. Account and network changes are followed. Disconnecting forgets it.

## Faucet
`contracts/faucet/TestTokenFaucet.sol`, no imports, immutable, **no owner, no withdrawal**:

```solidity
error TooSoon(uint256 at);
error Empty(address token);
event Claimed(address indexed to, address indexed token, uint256 amount);
uint256 public constant COOLDOWN = 1 days;
mapping(address => uint256) public claimableAt;
constructor(address poolManager, bytes32 poolId, address token0, address token1,
            uint256 amount0, uint256 amount1, uint160 centre);
function next() public view returns (address token, uint256 amount);
function claim() external returns (address token, uint256 amount);
```

- `next()` reads the pool's `sqrtPriceX96` with `extsload` (slot `keccak256(poolId, 6)`, as v4-core's `StateLibrary`). Below `centre` the pool has taken in mUSDC and is short of mMUMB, so it gives token1; otherwise token0. `centre` is `demo.pool.sqrtPriceX96`; both amounts are 1,000 whole tokens.
- `claim()` pays `msg.sender` only, sets the cooldown before the transfer, and reverts `Empty` if it holds less than one claim.
- Funding is two `mint`s straight to the faucet: 1,000 claims of each token. Refilling is the same call.
- **The live run is three transactions from the deployer** (nonces 22, 23, 24) with `contracts/faucet/go-gate.sh` before it: nonce 22 latest and pending, the price from the live node, and no saved sequence in the profile's `broadcast` or `cache` (D-56's lesson: `--resume` sends whatever it finds, so it is never a first command).
- **Its own Foundry profile** (`src`, `test`, `script` = `faucet`; its own `out`, `cache_path` and `broadcast`), so nothing here recompiles the protocol or touches the live records in `contracts/broadcast` and `contracts/cache`. Checked on a small project with forge 1.7.1: the default build then says "No files changed". The 15-minute compile should not happen; if it starts, stop it.

**Putting the pool back.** `pnpm --dir web pool` reads the chain and prints the pool's tick, the maker's own price, whether the maker is in, and at most one swap to make:
- maker in, more than 300 ticks from the centre: the swap whose pool share ends at the centre;
- maker out for its band (2): the swap that ends at the **maker's** price (finding 6), then, in a later run, the one above;
- maker out for drift (3): wait, and how long.

It prints the `cast send … mint` command and the `/swap?pay=…&amount=…` link. Adityaraj does both from his own wallet; a repair costs about as much as a visitor's swap.

## Design
**Idea.** The form is the river. What you pay is the upper bank, what you get is the lower one, and between them a short reach of the same two waters goes round an island. Everything else on the page is quiet.
- **The reach** uses the site's shader, unchanged (byte for byte). It is always 540 of the shader's units tall, whatever its height in pixels, because the island needs 520 to open and close. Channel widths are the shares, total width grows with the amount, and both ease as on the home page.
- "Reverse" stands on the island.
- **Maker out:** the pool's channel goes round the island alone, and the maker's lies dry and hatched on the other side.
- **While a rehearsal or a swap is under way the water runs faster**, then calms. That is the only progress animation. Reduced motion and "Pause the water": still.
- A label needs its whole width on its own water. Where it doesn't fit, it stands on the land beside its channel, in ink.
- **The right column** says what this swap will do, and afterwards what it did. Below it, the ruler shows the pool's price between the two ends of its position (the ticks in `recorded.json`), with a faint second marker where a rehearsal would leave it.
- The main button is in view without scrolling at 1520x730 (his laptop) and 1440x900.
- One column at 1140 px and narrower, form first. No WebGL: flat shapes from the same geometry.
- "No outside audit" and "Test tokens with no value" are in the footer in ink, on every state.

**Not ported from the reference:** its `solve()`, its made-up receipt and block numbers, the state strip, and the query parameters `s`, `bare`, `still`, `nogl`.

**Do not add:** cards, toasts, modals over the form, a token picker, a slippage panel, a dollar value, a chart, a spinner, a confetti moment, a swap history (P3-03).

## Build order: four checkpoints
Screenshots go to `web/screenshots/` at 1520x730, 1440x900, 1024x768 and 390x844. Claude Code stops at each one and waits for Adityaraj.
- **C1, the look:** the page on live quotes, both modes, the reach, every state from fixtures, the home page's two links. He compares it with the reference and reads `?debug`: median 55 fps or better.
- **C2, the rehearsal:** live, without a wallet, both directions, both modes.
- **C3, the wallet and the faucet, on a local fork:** the whole path (claim, approve, sign, swap) on an anvil fork of Unichain with anvil's published key behind a mock wallet. The fork's receipts show FILLED legs.
- **C4, live, by Adityaraj:** deploy and fund the faucet from his terminal; record and verify it; then, on the Vercel preview with the trader's wallet, claim, swap that token, swap back, and one exact output. Then the docs and the PR. **Merging makes swapping public**, so C4 is the release check.

## [VERIFY] in the plan
1. `eth_simulateV1` on the three endpoints again, from WSL with an `Origin` header, for exact input and exact output, at an explicit block number (two behind the head) and not only at `latest`.
2. Vite with two HTML inputs: `/swap` opens directly on a Vercel preview without a trailing slash, and `web/vercel.json`'s headers arrive.
3. The size of each page's JavaScript, counted per page (its entry plus what it imports), before any wallet code is written.
4. With forge 1.8.7, `[profile.faucet]` leaves the default build at "No files changed" and forge writes its records to the profile's own `broadcast` folder. Whether the profile can build with no remappings in its metadata (D-54).
5. Which artifact in `contracts/out` has Permit2's `allowance` and the Universal Router's `execute` for `abis.ts`. If none has, say so: no full compile for an ABI.
6. `P202Live` and `P203Live` still parse `deployments/unichain.json` with `demo.faucet` in it (read their JSON paths; don't run them).
7. The page that explains how to get ETH on Unichain: an official one, opened and read.

## Acceptance
Unit (`pnpm --dir web test`):
- `test_P302_routerCall`: for one exact-in and one exact-out swap, the bytes equal the calldata of the two live P2-03 swaps, apart from the deadline and the bound.
- `test_P302_permit`: the typed data's domain, types and nonce; the command list with and without a permit.
- `test_P302_gasLimit`: D-55 on P2-03's live figures gives 2,560,328 and 2,541,395.
- `test_P302_steps`: every row of the state table, from plain objects. No state has two next steps.
- `test_P302_quoteExactOut`: every exact-output case, the "up to X" line included; pay is rounded up, get is cut.
- `test_P302_partsAddUp`: the two labels add up to the amount above, 1,000 random amounts, both directions.
- `test_P302_receipt`: the two live swaps' real receipts (saved as fixtures) decode to `deployments/unichain.json`'s figures; a status-6 leg, a rehearsal and a failed receipt decode to their own sentences.
- `test_P302_targetsArePinned`: nothing from the URL, the wallet or an RPC answer can change a target, the hook, the pool or the spender.
- `test_P302_poolAdvice`: finding 6's three cases give the swap that repairs each.

Faucet (`FOUNDRY_PROFILE=faucet forge test`, on a fork of live Unichain, through interfaces only):
- gives token1 below the centre and token0 at or above it; `TooSoon` before a day and a claim after; `Empty`; the event; no function can move tokens except `claim`.
- `test_P302_claimsRecentre`: from the live state, claim and swap repeatedly through the real router: the pool ends within 120 ticks of the centre and the maker's leg is FILLED every time.
- `test_P302_floorAndBack`: finding 6 on the fork, using the amounts `pool.ts` gives.

Live, read-only (`run test:live`): a rehearsal equals V4Quoter and the Lens at its block, both directions and both modes, on each endpoint.

Local fork, not in CI (`run test:fork`): C3's path in a browser, both directions, exact output included. The sent transaction's gas limit is G and every leg is FILLED.

E2E (Playwright, RPC and wallet mocked):
- `test_P302_noWallet`: the page is complete and a rehearsal works with no wallet in the browser.
- `test_P302_path`: connect, switch, claim, approve, sign, swap; the button's text at each step; reload in the middle resumes at the right step.
- `test_P302_nothingSent`: turning down the signature, a moved price, a failed rehearsal and a wrong network each end with zero `eth_sendTransaction` calls.
- `test_P302_lateAnswer`: changing the amount while a rehearsal or an estimate is open drops the old answer.
- `test_P302_reach`: water pixels at mid-reach give the maker's share within 3 points; maker out shows no jade and the hatched bed; every label is on its own water or on land.
- `test_P302_axe` (each state, 1440 and 390), `test_P302_keyboard`, `test_P302_noSidewaysScroll` (320 to 1920), `test_P302_buttonInView` (1520x730, 1440x900), `test_P302_noWebgl`, `test_P302_reducedMotion`.
- All P3-01 tests pass; only the hero's geometry may need the new link in its fixtures.

Build and release:
- Home page at most 146,000 B gzip (142,717 today), and no wallet code in it (`eth_sendTransaction` does not appear). Swap page at most 185,000 B. Fonts at most 90,000 B. **No new runtime dependency.**
- Lighthouse on the preview's `/swap`: accessibility 100; performance reported (targets 85 mobile, 95 desktop).
- `git diff main --stat -- contracts/src contracts/script contracts/test scripts` is empty.
- Red first. At least four mutations, each caught and restored: `est_bounded` alone as the limit, the two streams swapped, pay cut instead of rounded up, the faucet's comparison reversed.
- C4's evidence in `docs/evidence/p3-02-live.md`: each transaction, its gas limit against G, its legs, its cost. Then `pnpm --dir web history`, because the hook has new events.

## Stop rules
- Claude Code never signs or sends on a live network: no `--broadcast` against Unichain, no `--account`, no real key. On a local fork, only anvil's published keys.
- `forge clean`, or deleting anything under `contracts/broadcast` or `contracts/cache`: never. A full compile starts: stop it and report.
- The rehearsal disagrees with the quoter at one block: stop. Nothing is built on it until the reason is known.
- The wallet changes the gas limit (C4): stop and report which wallet and both limits. Do not raise G by a guess.
- The deployer's nonce is not 22, or the faucet's go gate prices above 0.000005 ETH: no deploy.
- A figure on the page has no source in the chain or a committed record: stop.
- The build drifts from the reference: fix the build. Changing the reference is Adityaraj's call.
- Claude Code does not merge. No tags. No push.

## Out of scope
- An indexer, activity, other people's swaps, maker pages (P3-03, which this spec makes necessary: once strangers swap, `history.json` is no longer the whole story).
- Step-by-step traces and the simulation lab (P3-04). WalletConnect, batched calls (EIP-5792), paying visitors' gas, real tokens, a second pool, any redeploy.

## Known and accepted
- Someone with several addresses can still push the pool about. Finding 6 is the repair, and the home page keeps telling the truth meanwhile (a dry bed, a smaller limit).
- A dishonest endpoint could show a worse quote and so a looser bound. The rehearsal uses the same endpoint and would not notice. With worthless tokens this is a note in THREATS, not a second quorum of reads.
- The daily limit does not stop many addresses, and the faucet can be emptied. The refill is one `mint` per token.
