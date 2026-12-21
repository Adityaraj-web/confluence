# P2-03 Live smoke test on Unichain mainnet

- **Depends on:** P2-02 (merged). **Branch:** `p2/03-live-smoke`
- **Goal:** on-chain evidence that the mechanism works on mainnet. On the live hook: two test tokens, the M3 demo pool with seed liquidity, the seed swap, the maker's T1 strategy shipped and registered, then one exact-input and one exact-output swap through Unichain's Universal Router. Each swap has a FILLED maker leg in the ConfluenceSwap event of its **real receipt**, and each result equals the Lens and V4Quoter at the state that swap saw.
- **Scope:** `DemoV2.s.sol` run against the live deployment, rehearsed first on an anvil fork; the swap gas-limit formula (D-55); tests pinned to a post-swap block; the real cost; the README demo section; the hook allowlist analysis. Nothing is redeployed and `contracts/src` does not change.

## Who does what
- **Claude Code:** read-only live calls, the anvil rehearsals, live simulations of each `DemoV2` run **without** `--broadcast`, the go gates, the record script, the tests, Blockscout verification of the two tokens, the docs. It never broadcasts a transaction, never sees or handles a private key, a keystore password or a seed phrase, and never moves funds. Every live command goes to Adityaraj as an exact command, in `docs/DEPLOY.md` and in the chat.
- **Adityaraj (own terminal, not inside Claude Code):** makes the trader keystore, funds the trader, runs the three broadcasts (setup, exact in, exact out) and the Uniscan verification with his own API key.

## Actors and addresses
- **Deployer** `0xe4B6175C1549A20c57919c0EC776f50907FC61DD` (keystore `confluence-deployer`): liquidity provider and maker (D-53). Its Unichain nonce is 4 after P2-02.
- **Trader:** a second account Adityaraj controls (for example the next address of the same Rabby seed, so that seed backs it up), imported once with `cast wallet import confluence-trader --interactive`. Its public address goes into `.env` as `TRADER_ADDRESS`. A separate trader keeps the trader's, the maker's and the LP's flows apart on the explorer and in the tests (D-53). Never one of the anvil addresses in `.env.example`.
- **Funding:** the deployer sends the trader a little ETH on Unichain, sized by the plan from the gate (at least 3x the trader's priced cost at its gas limits; about 0.00003 ETH at P2-01's prices). This is the deployer's nonce 4, sent before any `DemoV2` run.
- **Token addresses follow from that order.** With the funding at nonce 4, mUSDC is created at nonce 5, `0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68`, and mMUMB at nonce 6, `0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4`. mUSDC < mMUMB, so mUSDC is `currency0`, as in M3. The plan checks these against `DemoV2.predictTokens` on a fork. If the live nonce is not 4 when the plan is written, the addresses are recomputed; if mUSDC would not be `currency0`, stop and ask. No transaction is sent only to move a nonce.

## Files
- `docs/specs/P2-03-live-smoke.md` (this spec).
- `contracts/script/DemoV2.s.sol`: reused. Allowed changes: the swap gas-limit lines for D-55, and the smallest change a two-signer broadcast proves necessary (named in the plan). Pool, maker, amounts, `SLIPPAGE_BPS` and the route stay as they are.
- `contracts/script/p203-rehearsal.sh` (anvil fork), `contracts/script/p203-go-gate.sh` (one gate per live run), `contracts/script/p203-record.sh` + `contracts/script/cost/p203_record.py` (may reuse `p202_record.py`'s helpers), token verification (a new `p203-verify.sh` or `p202-verify.sh` given parameters; the plan decides).
- `contracts/test/fork/P203Live.t.sol`: the acceptance tests. If P202Live's signed-transaction decoder is needed, it moves to `contracts/test/base/` and `P202Live.t.sol` imports it, with no change to P202's tests.
- `contracts/test/fork/P201Deploy.t.sol`: only the gas-limit assertion, and only if D-55 changes the formula.
- `deployments/unichain.json`: a new top-level `demo` object. The existing keys do not change, including `.checkBlock` 66532632, which P202's tests pin to.
- `docs/evidence/`: `p2-03-rehearsal.txt`, one go-gate file per live run, `p2-03-live-run.txt`, `p2-03-cost.md` (names can change in the plan).
- `docs/DEPLOY.md` (a "Demo pool (P2-03)" runbook as run), `docs/DECISIONS.md` (D-55 onward), `docs/PROGRESS.md`, `docs/FEATURES.md` (P2-03 row), `docs/GAS.md` (section 5's wording if D-55 changes the client formula; section 8: the live swaps), `README.md` (this spec asks for it, see "After the swaps"), `CLAUDE.md` (status line), `.env.example` (`TRADER_ADDRESS=`, a public address only).
- Unchanged: `contracts/src`, `DeployV2.s.sol`, `script/Setup.s.sol`, the remappings (see Carry-overs), `scripts/`, `web/`.

## Behaviour
### The swap gas limit (D-55, decided before any live run)
- P2-01 sent `G = Lens.minHookGas + est`, with `est` the `eth_estimateGas` of the call being sent. The trader's 0.5% bound is tighter than a pool-only fill (exact in: the quote is 0.67% better), so `est` is already a limit at which the leg fills (1,435,686, against 169,599 for the same call with no bound) and the sum counts the legs twice: 3.59M for about 400k used (D-53).
- Candidates:
  - **(A)** keep `minHookGas + est_bounded` (safe; about 3.59M).
  - **(B)** `max(est_bounded, minHookGas + est_unbounded)`, where `est_unbounded` estimates the same call with no bound, so a pool-only fill passes and the estimate is the pool's share. This is GAS section 5's formula with "the pool's share" defined (about 2.32M).
  - **(C)** `est_bounded` with a margin. Valid only while the bound excludes a pool-only fill, so never a client rule; measured for the record.
- The Lens documents `minHookGas` as a sufficient bound, tested with **+300,000** on top (exact input, token0 in, 1 to 3 legs: `ConfluenceLens.sol`, `Breakdown` notes). (B)'s pool share is about 170k, below that tested margin. So D-55 either shows from the measurements that (B) fills the leg with room to spare, in both modes, or uses `max(est_unbounded, 300,000)` as the pool's share.
- On rehearsal 1, at the live state, the plan measures for each swap: both estimates, `minHookGas`, each candidate's G, the leg status at each G, the gas used, and the lowest G at which the leg fills. This spec proposes **(B)**; Adityaraj confirms it or picks another at plan review, and D-55 records the choice with the numbers.
- Whatever the choice, the limit is set explicitly on the broadcast transaction (P2-01's method), it is at least the hook's gate of 1,290,000, and the live receipts must show FILLED legs. GAS section 5 says how a client gets the pool's share.

### Rehearsal (Claude Code, anvil fork of live Unichain, before anything live)
- A fork at a recent block after P2-02, chain id 130; every broadcast goes to 127.0.0.1. The plan says how the fork handles L1 fees (D-54: the record script's `l1Fee` term is not rehearsed).
- **Rehearsal 1, real addresses (impersonated):** the trader funding transfer, then `setup`, `swapExactIn`, `swapExactOut`, with the real `DEPLOYER_ADDRESS` and `TRADER_ADDRESS` and a block with no swap before each swap. It predicts the live numbers: token addresses, pool id, strategy hash, each swap's quote, both estimates, `minHookGas`, G, gas used, legs. Exact in gives M3 (991549859869719173233 wei) only if the state is M3's; that is reported, not forced.
- **Rehearsal 2, signing (local signers):** the same runs signed by two local keys (anvil's published accounts 0 and 1 from `.env.example`, on 127.0.0.1 only). It proves that one forge run signs `setup` for two accounts (two `--account` names, or whatever the installed forge accepts: the plan quotes `forge script --help`), and that a `setup` killed midway resumes with `--resume` to the same final state. Token order and numbers may differ here (other nonces); only the mechanics are checked.
- The record script and the P203 tests also run against rehearsal 1 (environment overrides, as `P202_RPC_URL` and `P202_DEPLOYMENTS` do for P202).
- Rehearsals write to `contracts/broadcast/DemoV2.s.sol/130/`, the same folder the live runs use. The rehearsal script cleans up after itself and refuses to start if a live `DemoV2` record exists (P2-02's lesson).

### Go gate (Claude Code, before each live broadcast)
`p203-go-gate.sh setup|exactIn|exactOut` simulates that run against live Unichain with no `--broadcast` and no key, prices it at one live block with the P2-01 cost tool, and prints GO or NO GO:
- `contracts/src` equals main; `DemoV2.s.sol` and the scripts are committed.
- Each signer's nonce: latest = pending = the simulation's (setup: deployer and trader; swaps: trader).
- Each signer's balance >= 3x its priced cost at the gas limits, and >= forge's required amount + L1 fees.
- Setup: the token addresses are the predicted ones, mUSDC is `currency0`, and no pool exists yet for that key.
- Swaps: the Lens at the latest block plans a leg against our maker (`planCode` FILLED, `minHookGas` > 0, our leg FILLED; a quote with a leg is always `poolExact`, per the Lens's notes); the registry holds exactly our strategy. The gate also says whether the trader's bound excludes a pool-only fill (if it does not, a skipped leg would land pool-only without reverting, and only the receipt would show it).
- No saved `DemoV2` broadcast sequence on chain 130 left by a rehearsal.

### Live runs (Adityaraj)
Each step only after the previous one is mined and its receipt read by Claude Code:
1. `cast wallet import confluence-trader --interactive` (once); `TRADER_ADDRESS` into `.env` (check the file ends with a newline first).
2. Fund the trader: `cast send` from `confluence-deployer` (nonce 4).
3. Go gate, then `setup(address)` with `--account` for both keystores, `--sender $DEPLOYER_ADDRESS`, `--broadcast --slow`.
4. Go gate, then `swapExactIn(...)` with `--account confluence-trader --sender $TRADER_ADDRESS --broadcast`.
5. Go gate, then `swapExactOut(...)`, the same way.
- Claude Code writes each exact command, with the real addresses, into `docs/DEPLOY.md` and hands it over in the chat. A run that stops midway resumes with `--resume`, as rehearsed; nothing is resent by hand.
- After the last swap, a copy of `contracts/broadcast/DemoV2.s.sol/130/` goes to `~/p2-03-broadcast-130`.

### After the swaps (Claude Code)
- `p203-record.sh` writes the `demo` object from the broadcast files and the chain: the trader; each token (address, tx, block, nonce, name, symbol, decimals); the pool (id, key, initial `sqrtPriceX96`, init tx); the liquidity tx and position id; the seed swap tx; the maker (address, strategy hash, params, ship tx, register tx); each swap (tx, block, gas limit, gas used, the D-55 inputs); `checkBlock` (the exact-out swap's block); explorer links. It stops if any receipt's status is not 1.
- `docs/evidence/p2-03-live-run.txt`: every demo transaction from its receipt (block, sender, nonce, gas limit, gas used, status, call); for each swap the estimates, `minHookGas`, G, gas used, the Lens quote, and ConfluenceSwap decoded **from the real receipt**.
- **Headline** (evidence, README, PROGRESS): the live 1,000 mUSDC exact-in output against the pool-only output from the same state (the Lens's `poolOnlyOut` and a pool-only swap on a fork of that state, which must agree), with the gain in bps; and whether it equals M3, stated as a fact, not a target.
- **Real cost:** every demo transaction's fee from its receipt (L2 + `l1Fee` + operator fee); a balance identity per account (deployer, trader) to the wei over the demo blocks, incoming transfers named (the trader's funding); next to P2-01's subtotals (b) and (c) and each gate's prediction; differences over 10% explained.
- **Token verification** on Blockscout and Sourcify (Claude Code) and Uniscan (Adityaraj), as in P2-02. A partial match on Blockscout is expected for D-54's reason and is recorded, not fixed.
- **README**, "Deployed on Unichain": the sentence saying no pool or maker exists yet is replaced by a short demo part: the two tokens (named as test tokens with no value), the pool id, the maker, both swap transactions with explorer links, the headline numbers. The unaudited line and the THREATS link stay first.

### Hook allowlist (analysis; the decision is Adityaraj's)
- Uniswap Labs' routing picks up hooks automatically unless the hook uses beforeSwap, afterSwap, beforeSwapReturnDelta, afterSwapReturnDelta or dynamic fees, or its address starts with 0x91; those need a manual review through the form at developers.uniswap.org/hook-allowlist (support.uniswap.org, "Routing for hooked pools"). CONFLUENCE uses beforeSwap and beforeSwapReturnDelta, so it needs the review.
- A D-entry checks each published criterion with evidence from the repo or the chain: deployed on a supported mainnet; verified on an explorer (Uniscan full, Blockscout partial); no upgradeable proxy (no owner, no admin); not extractive (never worse than pool-only, tested); no custom calldata (`hookData` ignored); the protocol fee: the maker-filled share never reaches the pool, so a pool protocol fee applies only to the pool's share. Read the live pool's `protocolFee` from slot0 and say this plainly.
- It also weighs: the only pool holds test tokens, so routing has nothing to route; the gas-limit residual (a router that sends `eth_estimateGas` alone gets pool-only fills, GAS section 5), where how Labs' router sets gas limits is unpublished (say so); the unaudited status.
- Options in the entry: (1) apply for the routing allowlist now; (2) submit only to the public registry github.com/Uniswap/hooklist (names and describes the hook in Uniswap's interfaces, does not change routing); (3) defer both until a pool with real tokens exists. Adityaraj picks. Any submission is his, outside the PR, and does not block the merge.

## Acceptance
- `test_P203_demoFileMatchesChain` (fork at `demo.checkBlock`; everything from `deployments/unichain.json`): token addresses are the deployer's CREATE addresses at the recorded nonces, with the recorded name, symbol and decimals; the pool id is the hash of the recorded key, whose `hooks` is the live hook, fee 3000 and spacing 60, and the pool is initialised; `strategiesOf(poolId)` holds exactly the recorded strategy for the deployer; every recorded transaction is proven from its signed bytes (hash, sender, nonce, `to`) and mined in its recorded block (P202's method); the blocks run init < liquidity < seed swap < register < exact in < exact out.
- `test_P203_liveExactIn` and `test_P203_liveExactOut`, from the chain's own logs for the swap transaction (`vm.eth_getLogs` over its block, filtered by tx hash): ConfluenceSwap from the live hook, one slot, our strategy hash, status FILLED; the trader's paid and received amounts from the chain (Transfer logs or balances), never from the script's output. At the state the swap saw: the Lens's `totalIn`/`totalOut` and V4Quoter equal the live result to the wei; the leg's amounts equal the Lens's leg; the live result is at least as good as a pool-only swap from the same state (maker unregistered on the fork), which equals the Lens's `poolOnlyOut`/`poolOnlyIn`.
  - "The state the swap saw" is `vm.rollFork(txHash)`, or, if that is too heavy for the free RPC, a fork at the block before with `vm.roll`/`vm.warp` to the swap's block number and timestamp, after showing from that block's logs that no earlier transaction in it touched the pool, the two tokens or the hook. The plan picks one and says why.
- `test_P203_liveBooks`: for each swap, exact books between the state the swap saw and the end of its block: the trader, the maker's wallet and Aqua virtual balances (moved by exactly the leg's amounts), the PoolManager (the rest). The hook holds no tokens and has no allowance at `demo.checkBlock`. The test first shows from the block's logs that no other transaction in that block moved the two tokens.
- `test_P203_gasLimitAsDecided`: each swap transaction's gas limit, read from its signed bytes, equals the D-55 formula applied to the inputs recorded in the `demo` object, is at least 1,290,000, and is above the gas used.
- P202's three tests pass unchanged against `.checkBlock` 66532632.
- Rehearsals: `p2-03-rehearsal.txt` shows rehearsal 1's swaps with FILLED legs and the numbers the live run is compared against, and rehearsal 2's two-signer setup and its resume.
- Live: `p2-03-live-run.txt` shows both swaps' ConfluenceSwap decoded from the real receipts, each with a FILLED leg; the `demo` object is filled; the README's demo part has working explorer links.
- `p2-03-cost.md`: the real cost table and both balance identities to the wei; GAS section 8 carries the summary.
- D-55 (gas formula, with the measured candidates), the allowlist entry (criteria checked, Adityaraj's choice), and an entry for every other choice this spec left to the plan.
- Red first: the P203 tests fail against a stub `demo` object before the record script fills it.
- Mutations (at least two, each applied, run, restored), for example the exact-in and exact-out hashes swapped in the file, or a wrong strategy hash: the tests fail.
- Full suite at the final commit: 388 + the new tests pass, 0 failed (with `.env`); `forge snapshot --check --tolerance 5` 25/25; Python 15 OK; `git diff main -- contracts/src` empty. The new tests skip cleanly without `UNICHAIN_RPC_URL` or without the `demo` object, so CI stays green.

## Stop rules
- Claude Code never runs a command with `--broadcast`, `--account`, `--private-key`, `cast send` or `cast wallet` against a live RPC. Rehearsal 2's keys are anvil's published ones, on 127.0.0.1 only.
- A change to `contracts/src`, `DeployV2.s.sol` or the remappings looks needed: stop and ask.
- A go gate fails: stop. A predicted address or pool id differs from the chain: stop; nothing else is sent until it is explained.
- A live swap reverts, or its receipt shows a leg status other than FILLED: stop and report the cause from the receipt and the Lens at that state (gas, band, drift, plan, bound). Never resend with a looser bound, a wider band, other maker parameters or another gas formula without a new D-entry Adityaraj approves.
- A live result differs from the Lens or V4Quoter at the state the swap saw: stop and explain before any doc is written.
- Someone else swaps on the demo pool or registers a maker between runs: report it; the next swap is sent only if its gate still passes.
- Free Alchemy limits: keep fork RPC calls modest (one anvil fork per rehearsal; one fork per test suite).
- No tags or releases. Claude Code does not merge.

## Out of scope
- Any redeploy, new contracts, real tokens, more makers, or swaps beyond the two (and the seed swap).
- Tearing the demo down: the pool, the position and the maker stay live for Phase 3.
- Submitting the allowlist form or a hooklist issue (Adityaraj, after the D-entry); the X post with the swap link (written in the chat after the merge).
- Path-independent remappings (before the next redeploy).
- Indexer and web (Phase 3; `scripts/` and `web/` frozen).

## Carry-overs this spec honours
- Pick the swap gas formula (P2-01, D-53) and show FILLED legs on the real receipts (P2-02).
- Every live transaction is Adityaraj's, from his terminal; a go gate per run as in P2-02 (nonce, balance >= 3x the priced cost).
- The deployer is LP and maker; the trader is a separate account, funded from the deployer now that the contract addresses are fixed; the funding takes nonce 4, which keeps mUSDC as `currency0`.
- Register needs an initialised anchor: `setup` runs the seed swap first. Re-registration emits MakerUnregistered then MakerRegistered (not expected here; recorded if seen).
- Exact output is pool-only unless the walked pool segments deliver all of B: the M3 pool keeps the exact-out amount inside the walk; the exact-out gate requires a planned leg, which implies it.
- Swaps run in real blocks: band, drift and EMA see real time; a blocked fill is reported, never forced.
- Remappings stay as they are: the five live contracts' local build, metadata trailer included, is what P201's and P202's hash tests compare with the chain (D-54), and path-independent remappings would change that metadata. [VERIFY] in the plan that the remappings are part of what those tests hash. The tokens may therefore verify as partial on Blockscout.
- The hook allowlist is decided in this spec (D-entry); the README gets the pool and token addresses and the swap links, after the unaudited line.
