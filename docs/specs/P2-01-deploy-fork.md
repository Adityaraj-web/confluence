# P2-01 Deploy script and Unichain fork dry run

- **Depends on:** V2-00 to V2-12 (Phase 1 exit, D-48). **Branch:** `p2/01-deploy-fork`
- **Goal:** one deploy script that would put v2 on Unichain unchanged, a full rehearsal of it on a Unichain fork (deploy, pool, maker, a legged swap in each mode), and a measured mainnet cost per transaction, so the mainnet go/no-go is decided on numbers. Costs nothing and sends nothing to a live network.
- **Before starting:** run `claude doctor` (auto-update failed during V2-11) and fix anything it reports.

## Files
- `contracts/script/DeployV2.s.sol`: the contracts only (both splitters, hook, Lens). P2-02 runs this same file against Unichain.
- `contracts/script/DemoV2.s.sol` (name can change in the plan): fork setup on top of a deployment: two mock tokens, pool init, seed liquidity, seed swap, maker ships T1 and registers, one legged swap in each mode.
- Mock tokens: reuse the test mocks if they fit. The mock 6-decimal token must not pass for real USDC on an explorer: symbol `mUSDC`, a name that says it is a CONFLUENCE test token. Same for MUMB.
- `contracts/test/fork/P201Deploy.t.sol`: the acceptance tests below, on a Unichain fork at `UNICHAIN_FORK_BLOCK`.
- A small cost tool for the L1 data fee (shell with `cast`, or a forge script using `vm.rpc`), under `contracts/script/`. `scripts/` and `web/` stay frozen until Phase 3.
- `docs/evidence/p2-01-fork-run.txt` (broadcast log: addresses, fork tx hashes, decoded ConfluenceSwap events), `docs/evidence/p2-01-cost.md` (cost table and inputs).
- `docs/PROGRESS.md` (P2-01 entry), `docs/DECISIONS.md` (D-51 onward), `docs/GAS.md` (deploy cost section).
- `README.md` line 3 and `docs/FEATURES.md` line 18: replace confluence-delta-seven.vercel.app with confluence-app.vercel.app.
- `script/Setup.s.sol` (v1) is not changed. The plan says whether it gets a one-line "v1 only" header comment.

## Behaviour
### Deploy script (DeployV2)
- Order: ConfluenceSplitter → ConfluenceSplitterOut → mine the hook salt with HookMiner → hook with `(PoolManager 0x1F98400000000000000000000000000000000004, splitter, splitterOut)` → ConfluenceLens (no args). The hook's constructor deploys BandGuardV2.
- The salt is mined after both splitters exist, because their addresses are in the hook's creation code. The mined address has exactly the flag bits beforeSwap and beforeSwapReturnDelta, and no others.
- The CREATE2 factory the script relies on is checked to exist on Unichain at the fork block (code size > 0, address quoted).
- Deployer: the real deployer's public address, read from env (e.g. `DEPLOYER_ADDRESS`), run on the fork as an unlocked/impersonated account. No private key is used, added to `.env` or committed in P2-01. With the real address and its real Unichain nonce, the fork addresses predict the mainnet addresses.
- Before broadcasting, the script prints the predicted addresses (CREATE from deployer + nonce, CREATE2 from factory + salt + init code hash), and asserts every deployed address equals its prediction.
- The script only deploys CONFLUENCE contracts (and, in DemoV2, the two mock tokens). Aqua, the SwapVM router, the PoolManager, V4Quoter and the Universal Router are used at their existing Unichain addresses (hard rule: no SwapVM/Aqua code deployed). Every external address the scripts use is quoted with its source in the plan.
- Output: addresses and the inputs needed for verification later (constructor args, salt, compiler settings) go to the evidence file, not to `deployments/` (that is P2-02's `deployments/unichain.json`).

### Fork dry run (DemoV2)
- Runs against `anvil --fork-url $UNICHAIN_RPC_URL --fork-block-number $UNICHAIN_FORK_BLOCK` with `--broadcast`, chain id kept at 130, so the receipts are real fork receipts and not only the script's simulation.
- Steps: mock tokens → pool init → seed liquidity → one small seed swap (anchor) → maker ships a T1 strategy on Aqua and registers → one legged exact-input swap → one legged exact-output swap.
- Pool and maker parameters (fee, tick spacing, start price, liquidity, strategy size, `driftTicks`) are proposed in the plan, reusing the V2-05 to V2-12 fixtures' values where they fit. Exact output is pool-only unless the walked pool segments deliver all of B, so the exact-output size is chosen inside the walk.
- The swaps go through the route a user would take (the plan decides between Unichain's Universal Router and the repo's test router; the Universal Router is preferred because P2-03 uses it).
- **Swap gas limit:** each swap is sent with `gasLimit = max(eth_estimateGas, Lens.minHookGas + pool share)`, set explicitly. Forge's default estimate (simulated gas × multiplier) lands below the 1,290,000 gate and the legs are skipped (THREATS residual). The plan says exactly how the limit is set on the broadcast transaction.
- Time and blocks advance only as a real chain would (anvil automine, realistic warps). If the band or drift pause blocks a fill, the cause is reported; the band is never widened to force a fill.

### Cost measurement
- For every transaction of the dry run (deploy and demo), the table gives: L2 gas used (fork receipt), L2 execution fee at the live gas price, L1 data fee, operator fee if the chain charges one, total in ETH and USD.
- L1 data fee: from Unichain's GasPriceOracle predeploy `0x420000000000000000000000000000000000000F`, `getL1Fee`, called on **live Unichain at the latest block** (a free `eth_call`) with each transaction's bytes, in the form the active fork rules expect. The fork block's L1 prices are stale, so they are not used for prices. The plan reads which rules are active (Ecotone/Fjord and later) and quotes the GasPriceOracle source for the input format.
- Prices: L2 base fee and priority fee from the same live block; ETH/USD from a named on-chain feed read at the same time (the plan names and checks the address). All block numbers and timestamps are recorded with the table.
- Bridging row: Ethereum → Unichain deposit of the deployer's balance through Unichain's canonical bridge, priced with `eth_estimateGas` on Ethereum mainnet and the current base fee (free calls, nothing sent).
- Subtotals: (a) deploy only (DeployV2); (b) demo setup (DemoV2 up to registration); (c) the two swaps; (d) bridging. Each is also shown at 5× the measured gas and L1 prices, as a safety margin.
- Verdict line: does (a) + (b) + (d) fit in 0.0005 ETH at today's prices, and at the 5× line? The go/no-go itself is the user's decision after this spec, not Claude Code's.

## Acceptance
- `test_P201_deployWiring`: hook address flags are exactly beforeSwap + beforeSwapReturnDelta; the hook reads PoolManager 0x1F98…0004, the deployed splitter and splitterOut; BandGuardV2 has code at the address the hook reports; the Lens reads the splitters through `key.hooks`.
- `test_P201_addressesMatchPrediction`: every deployed address equals the script's prediction from deployer, nonce and salt.
- `test_P201_deploysOnlyOurContracts`: the scripts create exactly the expected contracts (2 splitters, hook, BandGuardV2, Lens, 2 mock tokens) and nothing else (checked from recorded state diffs, not from the script's own list).
- `test_P201_strippedHashesMatchProgress`: the deployed contracts' stripped bytecode hashes equal the ones recorded in PROGRESS, compared the way PROGRESS defines them (immutables masked where they hold addresses). A mismatch is explained before anything else continues.
- `test_P201_registerNeedsSeedSwap`: register before the seed swap reverts AnchorNotInitialised; after it, register passes.
- `test_P201_leggedExactIn` and `test_P201_leggedExactOut`: ConfluenceSwap has at least one FILLED leg; the trader's result equals the Lens prediction and V4Quoter to the wei, and is at least as good as a real pool-only swap of the same size from the same state; afterwards the hook holds nothing, every allowance is 0, deltas net to zero.
- `test_P201_estimateOnlyGasIsPoolOnly`: the same exact-input swap with a gas limit below the gate passes as pool-only (pins the gas-estimator residual on the deployed setup).
- Broadcast run on the anvil fork: `docs/evidence/p2-01-fork-run.txt` shows the decoded ConfluenceSwap events of both swaps **from the broadcast receipts**, each with a FILLED leg.
- L1 fee method checked independently (amended Dec 14, 2026, D-51): for one real recent Unichain transaction priced above the 100-byte floor, the Fjord formula with a port of the node's FastLZ on the **signed** bytes equals the `l1Fee` in its receipt to the wei, and `getL1Fee` at its block on the **unsigned** bytes equals the same formula at (FastLZ of the unsigned bytes + 68) to the wei. The oracle's error against the receipt is reported over N real transactions, the largest next to the cost table. The L2 gas of the first splitter deploy also matches `eth_estimateGas` on live Unichain from the deployer address (within the estimate's normal overshoot, stated).
- `docs/evidence/p2-01-cost.md` has the full table, the subtotals, the 5× line, the inputs with block numbers, and the verdict line. GAS.md and PROGRESS carry the summary.
- `grep -rn confluence-delta-seven` finds nothing in README.md or docs/ outside docs/specs/ (this spec names the old URL).
- Full suite at the final commit: previous 377 + the new tests pass, 0 failed (with `.env`); Python reference 15 OK; `forge snapshot --check --tolerance 5` green. If the new fork tests need `UNICHAIN_RPC_URL`, they skip cleanly without it and CI stays green (the plan says whether CI gets the secret).
- Hook, splitters, Lens, PlanCheck and BandGuardV2 sources are unchanged (`git diff main -- contracts/src` is empty).

## Stop rules
- Any change to `contracts/src` looks needed: stop and ask.
- A legged swap can't be produced with maker parameters a real maker would use: stop and report the cause, don't loosen a parameter or a test.
- The L1 fee check against a real receipt doesn't match to the wei: find out why before any cost number is written.
- No transaction to any live network, no private key, no funds moved. Reads (`eth_call`, `eth_estimateGas`, `eth_gasPrice`, balances) are fine.
- Free Alchemy limits: keep fork RPC calls modest (one anvil fork reused for the broadcast run; tests reuse one fork per suite).

## Out of scope
- Mainnet deploy, explorer verification, `deployments/unichain.json` (P2-02); the live Universal Router smoke test and the hook allowlist decision (P2-03).
- Tenderly or any hosted fork; indexer and web (Phase 3; `scripts/` and `web/` frozen).
- Tags or releases.

## Carry-overs this spec honours
- gasLimit = max(eth_estimateGas, Lens.minHookGas + pool share), else legs are skipped.
- Register needs an initialised anchor (seed swap first).
- Re-registration emits MakerUnregistered then MakerRegistered (visible in the evidence log if it happens).
- The salt depends on the splitter addresses; the hook's constructor deploys BandGuardV2, which is verified too in P2-02.
- Stripped hashes in PROGRESS are the reference for P2-02 verification.
- Exact output is pool-only unless walked pool segments deliver all of B.
- Unsupported tokens (THREATS): the mock tokens are plain ERC-20s, so none of those cases is exercised here.