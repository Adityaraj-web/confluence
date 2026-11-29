# CONFLUENCE v2 architecture (Phase 1)

v2 turns the hook into a small on-chain router. Inside `beforeSwap` it reads every venue's state, solves for the best split in closed form, fills the maker legs through 1inch's deployed router, and lets the pool fill the rest. A swap needs nothing off-chain: `hookData` is ignored.

v1 (tag `v1-hackathon`, frozen in `contracts/src/v1/` by V2-00) stays the reference for everything this file does not change; its design is kept in Appendix A below.

**Numbering.** Code comments, specs and DECISIONS entries written before V2-12 say "ARCHITECTURE-v2 section N". That means section N of this file (sections 1 to 8 below). The v1 text keeps its own numbers, prefixed with `A.` (v1 section 5 is A.5). V2-12 merged the two files (D-50).

## 1. Contracts

| Contract | Kind | Job | Spec |
| --- | --- | --- | --- |
| `ConfluenceHook` | v4 hook, immutable, no owner, written fresh (v1 lives in `src/v1/`) | `beforeSwap`: update the anchor, build venues, solve, run maker legs, return the delta. Stores the anchor and the maker registry | V2-03, V2-05, V2-07, V2-08 |
| `ConfluenceSplitter` | View contract, stateless, immutable, passed to the hook's constructor | `planExactIn`: reads the pool and the makers at the hook's post-update anchor, solves, selects legs and quotes them. The hook calls it with a gas cap and checks the plan itself (D-35) | V2-07 |
| `ConfluenceSplitterOut` | View contract, stateless, immutable, passed to the hook's constructor | `planExactOut`: the same for exact output, in output units; stays pool-only unless the walked pool segments can give all of the output (D-36) | V2-08 |
| `SplitMath` | Library, pure | Water-filling across N venues, exact input and exact output, a cap per venue | V2-01 |
| `PoolVenue` | Library, view | Reads `slot0`, liquidity, fees and initialized ticks; returns up to 8 tick-range segments | V2-02 |
| `MakerVenue` | Library, view | Reads Aqua virtual balances, the maker's wallet balance and allowance; returns reserves and caps | V2-06 |
| `AnchorLib` | Library | Block-start snapshot and EMA update | V2-03 |
| `StrategyTemplate` | Library, pure | Builds and checks template T1's program bytes: fee, XYC curve, BandGuardV2 | V2-05 |
| `BandGuardV2` | Extruction target, stateless | Runs inside the maker's program; checks the fill against the hook's anchor; optional only-the-hook taker rule | V2-04 |
| `PlanCheck` | Library, view | The hook's plan call (capped `staticcall`, exact length check) and its checks on a plan, moved out of the hook so the Lens runs the same code (D-37) | V2-09 |
| `ConfluenceLens` | View contract, stateless | The hook's decision as a breakdown: per slot input, output and status, totals, pool-only reference, anchor, gain, a sufficient gas bound; and each maker's limits. Equals a real swap and V4Quoter; a view cannot see `SKIP_REVERT` or `SKIP_GAS`, and past the pool walk apps take the total from V4Quoter (D-37) | V2-09 |
| PoolManager, AquaSwapVMRouter v1.0.2, Aqua | Canonical | Used as deployed | — |

Libraries are `internal`. The venue reads and the solve do not fit in the hook with the legs (34,957 B measured), so they run in `ConfluenceSplitter`, a separate immutable contract whose address is fixed in the hook's constructor; verifying the hook includes verifying the splitter (D-35). Exact output has its own splitter, `ConfluenceSplitterOut`, because both planners together are 26,692 B (over EIP-170); the hook's constructor takes both and rejects a missing or repeated address (D-36).

Taker access: 1inch's own dApp adds `_onlyTxOriginTokenBalanceNonZero(KycNFT)` to every position, so only KYB-verified resolvers fill those. CONFLUENCE strategies are built by `StrategyTemplate` without that opcode, as in v1, and BandGuardV2 can restrict the taker to the hook instead. v1 proved an ungated program fills through mainnet's router at FORK_BLOCK 26349400. 1inch's docs describe the deployed router as default-deny, so V2-05's first test re-checks this on the target chain [VERIFY].

## 2. One swap, step by step

1. Any caller swaps on the pool with empty `hookData`: a router, the V4Quoter, a wallet, a contract.
2. `beforeSwap`, first swap of the block only: record the block-start snapshot from `slot0` and move the EMA toward it (section 4).
3. Build venues. The pool gives up to 8 tick-range segments in the swap's direction, ending at the trader's `sqrtPriceLimitX96`. Each registered maker gives virtual reserves, its fee factor and a cap = min(band cap, wallet balance, allowance to Aqua, PoolManager balance of the input token). Makers whose curve price is outside their band of the snapshot, or whose drift limit is broken, are dropped.
4. Solve with `SplitMath`. Drop legs under `MIN_LEG_BPS` of the trade; keep at most `MAX_LEGS` maker legs (the largest).
5. For each maker leg: `take` the input from the PoolManager, approve the router for exactly that amount, call `swap` inside try/catch with a gas cap. BandGuardV2 runs inside the program; Aqua pulls output from the maker's wallet to the hook. A failed leg: settle its input back, reset the approval, record the reason.
6. Settle the total output into the PoolManager and return the delta. Exact input: specified `+Σa`, unspecified `−Σb`. Exact output: specified `−Σb`, unspecified `+Σa`. Signs confirmed red-first (v1 D-14 style). Emit one `ConfluenceSwap` event.
7. The pool's curve fills the remainder, including any failed leg's share. The PoolManager checks every balance nets to zero.

## 3. Split maths

Every venue is a constant-product curve: an Aqua XYC strategy as is, a v4 pool one tick range at a time. Reserves X (input token) and Y (output token), fee factor γ = 1 − fee:

```
out(a) = Y·γ·a / (X + γ·a)
```

Exact input, trade size A, active set S:

```
k_i  = sqrt(γ_i · X_i · Y_i)
1/s  = (A + Σ_{j∈S} X_j/γ_j) / (Σ_{j∈S} k_j/γ_j)
a_i  = (k_i/s − X_i) / γ_i
```

Active set: sort by starting rate γY/X, add venues while their share stays positive. A venue over its cap is pinned at the cap and the rest re-solved; at most N passes.

Exact output, required output B (least total input):

```
c_i = sqrt(X_i · Y_i / γ_i)
w   = (Σ_{j∈S} Y_j − B) / Σ_{j∈S} c_j
b_i = Y_i − c_i · w
```

Pool: liquidity changes at initialized ticks but the marginal rate (γ × price) is continuous, so solve assuming the pool ends inside its current range; if its share would cross the boundary, fix the crossed segment's amounts and re-solve from the next range. Walk at most 8 ranges; past that the pool takes the rest (valid, slightly less optimal).

Checked (Python, against a 2,000-step brute force) on the v1 demo setup: pool seed 2,500/2,500 over ±600 ticks (virtual 81,385.3 each side), maker 100,000/100,000, both fees 0.30%. Pool-only 1,000 USDC = 984.934195 MUMB (equals v1's measured 984.934194542570551127). Closed form: 55.13% to Aqua, 991.549861 MUMB (v1's hinted best: 991.549823315669231761). Exact-output with three venues and a cap matched brute force to 1e-6.

## 4. Anchor

Every price change on a v4 pool is a swap, and every swap calls `beforeSwap` first, so the block-start price is `slot0` at the block's first `beforeSwap`. The hook records it before anything in the block can move it.

```
snap      = slot0 tick at the first beforeSwap of the block
ema_new   = snap + (ema_old − snap) · 2^(−Δt / H)        (tick space; Δt = seconds since last update)
```

Swaps inside one block share a timestamp, so throughout Δt the price sat at the close of the last block that had swaps, which is exactly the new `snap`. The update is therefore an exact time-weighted geometric mean, not an approximation.

`anchorOf(poolId)` (view): if the stored block is older than `block.number`, compute snap and EMA from `slot0` now; else return stored. One anchor per block for the hook, the Lens and outside takers.

BandGuardV2 passes a fill only if:
- execution price within `bandBps` of the snapshot price, and
- |snap − ema| within `driftTicks`.

## 5. Parameters (fixed by V2-11, one DECISIONS entry each: D-41 to D-47)

| Name | Value | Where | Why |
| --- | --- | --- | --- |
| `MAX_STRATEGIES` | 6 | hook constant | bounds reads per swap; a 6-maker swap costs 234,425 gas more than a 3-maker one (D-42) |
| `MAX_LEGS` | 3 | hook constant | each leg is a router call, about 215,000 gas measured per leg (D-43) |
| `MAX_TICK_RANGES` | 8 | hook constant | bounds the pool walk |
| `MAX_TICK_STEPS` | 16 | `PoolVenue` constant (D-30) | bounds the swap-loop steps the walk reads, including steps with no liquidity or width, which make no segment |
| `MIN_LEG_BPS` | 50 (0.5%) | hook constant | a dust filter, not an economic threshold; assumptions labelled in D-44 |
| `EMA_HALF_LIFE` | 60 s | hook constant | manipulation cost vs lag; A02, A11, A13 (D-45) |
| `bandBps` | default 200 | maker, strategy bytes | as v1 |
| `driftTicks` | default 300 | maker, strategy bytes | largest snap–EMA gap the maker accepts |
| `exclusive` | default true | maker, strategy bytes | only the hook may take |
| `GAS_RESERVE`, `LEG_GAS_CAP` | 170,000 / 640,000 | hook constants | D-20's sweep re-run on the split (V2-11, D-46); `GAS_RESERVE` covers a pool with no tick crossing |
| `STEP_GAS`, `RESERVE_MAX` | 60,000 / 1,130,000 | `PlanCheck` constants | the reserve follows the pool's walk steps; worst measured crossing 55,873; `RESERVE_MAX` = `GAS_RESERVE` + 16 x `STEP_GAS`; the hook's gate is `RESERVE_MAX + MIN_LEG_GAS` = 1,290,000 (D-40) |
| `MIN_LEG_GAS` | 160,000 | hook constant | from v1 D-20; a leg uses about 142k |
| `PLAN_GAS_CAP` | 1,700,000 | hook constant | about 3.4x the worst honest plan measured (501,003: 6 makers) |
| `MAX_SOLVES` | 2 | splitter constant | one re-solve after dropping legs (D-35) |

## 6. Failure model

Aqua can never make a swap fail where the same swap with every leg skipped (the same hooked pool, pool-only) passes, if the pool's own path fits the walk bound (the walk covers the amount, at most `MAX_TICK_STEPS` steps). Past that bound the pool needs more gas than the hook can reserve for it, and a window of gas limits remains where the hooked swap reverts and pool-only passes; it is measured and pinned (D-40). Every failure of a leg degrades to the pool.

| Failure | Hook action | Trader result |
| --- | --- | --- |
| Router call reverts or runs out of its gas cap | settle the leg's input back, reset approval, record reason | pool fills that share |
| Maker wallet or allowance short | capped or dropped before solving | split uses the others |
| Maker curve outside band of snapshot | dropped | same |
| Drift limit broken | dropped | same |
| Pool walk reaches 8 ranges | keep that allocation | valid, slightly less optimal |
| Too little gas left (less than `RESERVE_MAX` + `MIN_LEG_GAS` at the plan, or less than the plan's reserve + `MIN_LEG_GAS` at a leg, D-40) | skip all legs / the leg | pool-only |
| Splitter call fails, runs out of its gas cap, or returns a plan that fails a hook check | skip all legs (`SKIP_PLAN`) | pool-only |
| Split would not beat pool-only (quoted), or the pool's share would pass a truncated walk | skip all legs (`SKIP_NOT_BETTER`) | pool-only |
| Exact output the walked pool segments cannot give in full (a gap and the end of liquidity look the same, D-30) | skip all legs (`SKIP_NOT_BETTER`) | pool-only, which may be a partial fill (D-36 product gap) |
| Maths outside the overflow envelope, or a leg rounds to zero | skip that leg | pool fills it |

## 7. Events

`ConfluenceSwap(poolId, zeroForOne, exactIn, amountSpecified, snapTick, emaTick, sqrtPriceX96, liquidity, swapFee, Leg[] legs)` with `Leg { strategyHash, amountIn, amountOut, status }`. Status codes (0-9): FILLED, SKIP_REVERT, SKIP_BAND, SKIP_DRIFT, SKIP_UNDERFUNDED, SKIP_MIN_LEG, SKIP_GAS, SKIP_MATH, SKIP_NOT_BETTER, SKIP_PLAN (the last two added by V2-07, D-35). One `Leg` per registered slot read (up to `MAX_STRATEGIES`); exact output emits it too since V2-08 (`exactIn` false, `amountSpecified` > 0; a leg's `amountIn` is its gross input and `amountOut` its exact output). Enough to recompute analytics without an archive node. `MakerRegistered`, `MakerUnregistered`, `MakerEvicted(reason)`.

## 8. Deployment shape (Phase 2 deploys; Phase 1 keeps it possible)

Ownerless, no proxy, no hook fee, no required `hookData`. First target Unichain (130): Aqua and the router are listed at the same addresses there [VERIFY router bytecode before relying on it]. Phase 1 tests run on the mainnet fork at `FORK_BLOCK`; V2-05 adds one Unichain fork test.

---

# Appendix A: v1 architecture (frozen, tag `v1-hackathon`)

CONFLUENCE runs entirely on a local anvil fork of Ethereum mainnet. Uniswap v4 and 1inch Aqua with its SwapVM router are used exactly as already deployed there. We add one hook, one Extruction target contract, a mock token, scripts and a demo web app. We deploy no SwapVM or Aqua code (D-13).

## A.1. Components

| Component | Role | Official or ours | Owner | Feature |
| --- | --- | --- | --- | --- |
| Uniswap v4 PoolManager | Holds every pool; runs swaps inside an `unlock` session; reverts unless every balance nets to zero | Official, mainnet | — | — |
| Swap router (test) | What the trader calls; we deploy v4-core's `PoolSwapTest` on the fork (it is not deployed on mainnet) | Official test helper, deployed by us | T1 | F04 |
| **ConfluenceHook** | `beforeSwap`: decides the Aqua slice, buys it from Priya's strategy, settles it, returns a `BeforeSwapDelta` | Ours | T1 | F04-F06 |
| Aqua registry | Tracks Priya's virtual balances per (maker, app, strategy, token); moves tokens only at trade time | Official, `0x1111113ccf1426a8e30e2bff5e005d929bf6a90a` | — | — |
| AquaSwapVMRouter v1.0.2 | Runs Priya's SwapVM program; the Aqua `app` her strategy is shipped to | Official, `0x111111338c5091e8440b67b168bae16a668ac0de` | — | — |
| **PoolPriceBandExtruction** | Extruction target: reads the v4 pool's live price and reverts if the fill's execution price is outside +/- `bandBps` | Ours (stateless, non-upgradeable) | T2 | F03 |
| Priya's strategy | SwapVM program shipped to Aqua with the canonical router as `app`: fee, curve, then an Extruction step pointing at our band contract | Ours (data) | T2 | F02-F03 |
| MockMUMB | 18-decimal ERC-20 for the long-tail side | Ours | T1 | F01 |
| Setup scripts | Deploy, mine hook address, create and seed pool, approve Aqua, ship strategy, register order | Ours (forge script + TS) | Both | F09 |
| Quoter | Picks the hint off-chain by simulating candidate splits | Ours (TS + viem) | T2 | F07 |
| Demo web app | Maker panel, trader panel, side-by-side comparison, balance meters | Ours (Vite + React) | Both | F10 |

Addresses (keep in sync with `.env`):

| Name | Address | Source |
| --- | --- | --- |
| PoolManager (mainnet) | `0x000000000004444c5dc75cB358380D2e3dE08A90` | Uniswap v4 deployments page (checked Oct 30) |
| Aqua registry | `0x1111113ccf1426a8e30e2bff5e005d929bf6a90a` | 1inch verified-contract-addresses page (checked Nov 5) |
| AquaSwapVMRouter v1.0.2 | `0x111111338c5091e8440b67b168bae16a668ac0de` | 1inch verified-contract-addresses page (checked Nov 5); deployed at mainnet block 25618917 |
| USDC | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` | Circle |
| WETH | `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2` | mainnet WETH9 |

1inch's docs say the router's `AQUA()` returns the registry above and its `eip712Domain()` reports name `1inch SwapVM v1.0`, version `1.0.2`. F01 asserts both on the fork.

## A.2. Setup flow (once per demo run)

1. Start anvil forking mainnet at `FORK_BLOCK`.
2. Deploy MockMUMB; mint MUMB to Priya and the trader; `deal` USDC to the trader and Priya.
3. Deploy `PoolPriceBandExtruction` (no constructor arguments; everything comes from strategy bytes).
4. Mine a hook address whose low bits enable exactly `beforeSwap` and `beforeSwapReturnDelta`; deploy ConfluenceHook with the PoolManager and the canonical router address.
5. Initialise the MUMB/USDC pool with the hook at the anchor price; add a small in-range seed position.
6. Priya approves MUMB and USDC to Aqua once; ships her strategy (fee, curve, Extruction -> band contract with this pool's key and `bandBps`) to Aqua with `app` = the canonical router.
7. Priya calls `hook.registerOrder(poolKey, order)`.
8. Snapshot the chain (`deploy` ends with this). anvil consumes a snapshot id when it is reverted to, so every revert is followed at once, before any swap, by a new snapshot, and the new id is saved in `deployments/local.json` (D-23). Every demo run reverts to the saved snapshot and leaves a new one.

## A.3. One swap, step by step (exact input, trader pays USDC for MUMB)

1. Trader calls the swap router with `amountSpecified` = -1,000 USDC (negative = exact input in v4) and `hookData` carrying the hint `a`.
2. PoolManager opens the unlock session and calls `ConfluenceHook.beforeSwap`.
3. Hook checks: exact input? an order registered for this pool? `a > 0` and `a <= |amountSpecified|`? If not, return a zero delta (pool-only).
4. Hook calls `poolManager.take(USDC, hook, a)`: the hook now holds `a` USDC and owes it to the PoolManager's books.
5. Hook approves the router, the contract that calls `transferFrom` on the taker (D-02), for `a` USDC.
6. Hook calls the canonical router's `swap(order, tokenIn, tokenOut, a, takerTraitsAndData)` inside try/catch (the 5-argument v1.0.2 signature, D-04), with taker traits: exact input, `useTransferFromAndAquaPush = true`, `threshold` = minimum MUMB out, recipient = hook.
7. The router runs Priya's program. The flat fee takes its cut and runs the rest of the program inside itself, so the curve computes `b` from `a` net of the fee. The Extruction step then calls `PoolPriceBandExtruction.extruction(...)`, which reads the pool's `sqrtPriceX96` and reverts if the execution price, net input over `b`, is outside the band (D-15). If it passes, Aqua pulls `b` MUMB from Priya's wallet to the hook; the router pulls `a` USDC from the hook and pushes it into Priya's Aqua balance.
8. Hook settles `b` MUMB into the PoolManager (`sync`, transfer, `settle`).
9. Hook returns `BeforeSwapDelta(specified = +a, unspecified = -b)`: "I consumed `a` of the input and provided `b` of the output." Sign convention checked against v4's custom-curve hook in F04 (D-17); the partial-fill case is exercised by `test_F05_partialSplit` and `test_F05_reverseDirection` (D-19).
10. Pool curve swaps the remaining `1,000 - a` USDC against the seed position.
11. Swap router settles with the PoolManager; trader receives the total MUMB; PoolManager checks all deltas are zero.

If step 6 reverts for any reason (band breached, strategy docked, maker's wallet short, maker's approval revoked, lock re-entry, out of gas), everything the router did is undone with it, so the hook holds exactly the `a` it took in step 4 and has settled nothing. It resets the approval, returns the `a` to the PoolManager (`sync`, transfer, `settle`), emits `AquaSkipped(poolId, reason)` with the router's revert data (the first 256 bytes), and returns a zero delta, so the pool fills everything (F06, D-20). Only the router call is inside the try/catch.

The hook also skips Aqua before step 4, with the same event, when a swap asked for an Aqua leg (a non-zero 32-byte hint) and: it is exact output; the hint exceeds the swap amount or does not fit an `int128`; no order is registered; the PoolManager holds less of the input token than the hint; or `gasleft()` is below `AQUA_GAS_RESERVE + MIN_AQUA_GAS` (310,000). A swap with no hint, a hint of 0 or `hookData` of any other length is pool-only and silent.

Gas: the router gets `min(gasleft - AQUA_GAS_RESERVE, MAX_AQUA_GAS)`, that is at most 640,000 and always leaving 150,000 for the unwind and the rest of the swap. So a strategy that burns all its gas costs the trader at most that, and a failure or out-of-gas inside the router is caught, not fatal. The outcome therefore depends on the transaction's gas limit: callers set an explicit limit and simulate at the same one (D-20).

Why the band does not move during steps 6-7: the pool curve only runs after `beforeSwap` returns (step 10), so `slot0` is the same when the hook quotes and when it swaps. Inside one hook call, the band's quote and swap results are identical (D-14).

## A.4. Token flow invariants

- After every swap: hook token balances = 0 (MUMB and USDC).
- Priya's wallet: MUMB down by `b`; Priya's Aqua virtual balance: USDC up by `a`, MUMB down by `b`.
- Trader: USDC down by exactly `amountIn`; MUMB up by `b + poolLegOut`.
- PoolManager: no residual deltas (enforced by v4; reverts otherwise).

## A.5. PoolPriceBandExtruction

How Extruction works (swap-vm v1.0.2, `src/instructions/Extruction.sol`; opcode index 32 on the canonical router, D-16):
- The program's Extruction step is `opcode (1 byte) | argsLength (1 byte) | target (20 bytes) | extructionArgs (N bytes)`, where `argsLength` covers the target and the args, so at most 255 bytes. The router calls `target.extruction(isStaticContext, nextPC, query, swap, extructionArgs, takerData)`.
- `query` (`SwapQuery`): orderHash, maker, taker, tokenIn, tokenOut, isExactIn. `swap` (`SwapRegisters`): balanceIn, balanceOut, amountIn, amountOut, amountNetPulled.
- It returns `(updatedNextPC, choppedLength, updatedSwap)`, and the router writes those back. A revert in the target reverts the quote or swap.
- `quote()` calls it through `IStaticExtruction` (STATICCALL); `swap()` calls it through `IExtruction` (CALL). Both share one selector, so one `view` function serves both.
- 1inch's two hard rules: the target is non-upgradeable, and quote and swap return identical amounts for the same inputs.

Our target:
- `extructionArgs`, packed and fixed in the strategy: `poolManager (20) | currency0 (20) | currency1 (20) | fee (3) | tickSpacing (3) | hooks (20) | bandBps (2)` = 88 bytes. A `build`/`parse` pair in the contract encodes and decodes this. `parse` reverts `InvalidArgsLength` unless the args are exactly 88 bytes; both revert `InvalidBand` if `bandBps` is 0 or above 10,000. `extruction` parses first, so hand-built strategy bytes get the same checks.
- Computes `poolId = keccak256(abi.encode(poolKey))` from those fields, so the args cannot name a pool whose tokens differ from the swap. Reverts `PoolTokenMismatch` unless `{tokenIn, tokenOut} == {currency0, currency1}`.
- Reads `sqrtPriceX96` with v4's `StateLibrary.getSlot0(poolManager, poolId)` (a view `extsload`). Reverts `PoolNotInitialized` if it is 0.
- Reverts `PoolPriceBandNotComputed` if `amountIn == 0` or `amountOut == 0`. This catches a program that puts the step before the curve. It comes before the price maths, which divides by one of these registers.
- Pool price as currency1 per currency0, Q96-scaled: `poolX96 = FullMath.mulDiv(sqrtPriceX96, sqrtPriceX96, 2^96)`.
- Execution price from the registers, oriented the same way: if `tokenIn == currency0`, `execX96 = mulDiv(amountOut, 2^96, amountIn)`; otherwise `execX96 = mulDiv(amountIn, 2^96, amountOut)`. Inside a flat fee, the `amountIn` register is net of the fee for both exact input and exact output, so the band checks Priya's curve price, not the taker's gross price (D-15).
- Reverts `PoolPriceBandExceeded(execX96, poolX96, bandBps)` if `|execX96 - poolX96| * 10_000 > bandBps * poolX96`, computed as `diff > mulDiv(poolX96, bandBps, 10_000)`, which gives the same result and cannot overflow.
- Returns `(nextPC, 0, swap)` unchanged. It is a pure guard: it never writes amounts, consumes no taker data and never jumps.
- `bandBps` must exceed Priya's curve slippage for the sizes she wants to fill, or those fills are refused. The fee does not use up band width: a taker's gross price can sit up to one fee beyond the band, on the side that favours Priya. The demo uses 30 bps fee and 200 bps band. With 100,000 of each token shipped and the pool at her curve's price, that admits a single fill of up to about 2,047 USDC or 2,006 MUMB. A second 1,000 USDC fill in the same direction is about 2.9% off and is refused unless the pool price has moved too.
- Because the parameters live in the strategy bytes, any maker can point any strategy at this one deployed contract for any v4 pool. That reuse is part of the 1inch pitch.

## A.6. ConfluenceHook interface (names and behaviour; no code here)

- Constructor: PoolManager, canonical AquaSwapVMRouter address.
- Permissions: `beforeSwap`, `beforeSwapReturnDelta` only.
- `registerOrder(PoolKey key, Order order)`: caller must equal `order.maker`; stores one active order per `poolId`; emits `OrderRegistered`.
- `unregisterOrder(PoolKey key)`: maker only.
- `hookData`: phase 1 = ABI-encoded `uint256 aquaAmountIn`. Empty = phase 2 search if F12 is built, otherwise pool-only.
- Events: `AquaFill(poolId, maker, amountIn, amountOut)`, `AquaSkipped(poolId, reason)`. `reason` is an ABI-encoded custom error: the hook's own (`ExactOutputNotSupported`, `HintAboveAmount`, `HintTooLarge`, `NoOrder`, `PoolManagerShort(available)`, `InsufficientGas(gasLeft)`) or the router's revert data, at most `MAX_REASON_BYTES` = 256 (empty for an out-of-gas).
- Public constants: `AQUA_GAS_RESERVE` 150,000, `MIN_AQUA_GAS` 160,000, `MAX_AQUA_GAS` 640,000, `MAX_REASON_BYTES` 256 (D-20).
- Holds no funds between swaps; no owner powers over user funds.

Note: Priya's order sits on the canonical router, so any taker can also fill it directly through the router, not only through our hook. The band lives in her program, not in the hook, so it protects her on every path.

## A.7. Quoter (off-chain hint)

- Inputs: pool key, trade size, direction.
- Simulates the full swap with `eth_call` at the current block for candidate hints: 0%, 10%, ..., 100% of the trade, then refines between the best two.
- Picks the hint with the highest MUMB out; reports pool-only output, split output and the split.
- Simulates at the explicit gas limit the real transaction will use (for example 1,500,000), never at the node's default or an `eth_estimateGas` result: up to a gas limit of 396,525 the hook skips Aqua and a fill needs about 458,300 (measured with the v4 test router, D-20), so a simulation at another limit can show a different split from the transaction.
- Used by the demo runner and the web app; never on-chain.

## A.8. Demo comparison

Revert to the snapshot and snapshot again at once, run the swap with hint 0 (pool-only), record output. Revert to that new snapshot and snapshot again, quote, run with the quoter's hint, record output, split, Priya's balances and the pool price move. Revert and snapshot once more and save the id. Both runs start from the same state, so the comparison is fair, and the runner checks that their states before the swap are equal.

## A.9. Fallback: router-level split (F05-ALT)

If the hook path cannot work by hour 8, a standalone `SplitRouter` contract does, in one transaction: an Aqua swap through the canonical router for `a` (band still enforced by the Extruction step), then a v4 swap for the rest, and sends the trader the total. It keeps both sponsors (Aqua + SwapVM Extruction for 1inch, a v4 pool for Uniswap) but loses "the pool itself is deep".
