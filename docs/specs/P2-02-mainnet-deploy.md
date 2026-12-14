# P2-02 Unichain mainnet deploy and verification

- **Depends on:** P2-01 (merged). **Branch:** `p2/02-mainnet-deploy`
- **Goal:** CONFLUENCE v2 lives on Unichain mainnet at verified addresses, deployed by `DeployV2.s.sol` unchanged from main, with the on-chain code shown equal to the code Phase 1 tested.
- **Scope:** the contracts only (ConfluenceSplitter, ConfluenceSplitterOut, hook, Lens; BandGuardV2 comes from the hook's constructor). Mock tokens, pool, maker and swaps are P2-03.

## Who does what
- **Claude Code:** read-only live calls (`eth_call`, `eth_getTransactionCount`, `eth_estimateGas`, balances, code), a live simulation of DeployV2 **without** `--broadcast`, the post-deploy checks, explorer verification, docs. It never broadcasts a transaction, never sees or handles a private key, a keystore password or a seed phrase, and never moves funds.
- **Adityaraj (normal terminal and wallet, not inside Claude Code):** bridges ETH, imports the deployer key into an encrypted Foundry keystore, and runs the one broadcast command.

## Behaviour
### Before the deploy (Adityaraj)
1. **Bridge.** Ethereum → Unichain through the canonical bridge (the plan quotes the bridge URL Uniswap's docs give; the L1StandardBridgeProxy is 0x81014F44b0a345033bB2b3B21C7a1A308B35fEeA, checked in P2-01). Send to the same deployer address. Confirm only if the wallet shows a total fee under 0.0001 ETH; otherwise wait for a quieter hour. Nothing else is sent from the deployer on Unichain before the deploy.
2. **Keystore.** `cast wallet import confluence-deployer --interactive` (the key is typed into a hidden prompt once and stored encrypted under `~/.foundry/keystores/`). The key never goes into `.env`, the repo, the chat or Claude Code.

### Live simulation (Claude Code)
- At the commit to deploy: `P201Deploy.t.sol` passes (the P2-01 carry-over), the full suite passes, `git diff main -- contracts/src` is empty.
- Read the deployer's live Unichain nonce and balance. A bridge deposit may change the nonce (OP-stack deposits can increment the sender's L2 nonce); that is expected, so the predictions are recomputed from the live nonce now and the P2-01 evidence addresses are not reused.
- Run `forge script DeployV2 --rpc-url $UNICHAIN_RPC_URL --sender $DEPLOYER_ADDRESS` with no `--broadcast` and no key. Record the predicted addresses, the salt, the estimated gas, and the cost priced with the P2-01 cost tool (L2 + L1 + operator fee) at the current block.
- **Go gate:** the deployer's Unichain balance is at least 3× the priced deploy cost, and the nonce still equals the one the simulation used. If either fails, stop and report.

### Broadcast (Adityaraj runs it)
- The exact command, written into the PR description and `docs/DEPLOY.md` by Claude Code, of the form `forge script ... --rpc-url $UNICHAIN_RPC_URL --account confluence-deployer --sender $DEPLOYER_ADDRESS --broadcast --slow`. `--slow` waits for each receipt before sending the next.
- If it stops midway, nothing is resent by hand: the plan says how a partial run resumes (`--resume`, or DeployV2 accepting already-deployed splitter addresses, since the salt depends on them), and the resume path is rehearsed on an anvil fork in this spec.

### After the deploy (Claude Code)
- Every deployed address equals the prediction; each deployment tx succeeded; the deployer's nonce moved by exactly the expected count.
- Live wiring on a fork of Unichain at a block after the deploy: the P201 wiring checks run against the **real** addresses (flags exactly beforeSwap + beforeSwapReturnDelta, poolManager, splitter, splitterOut, bandGuard has code, the Lens resolves through `key.hooks`).
- Stripped runtime hashes of all five live contracts (immutables masked with each artifact's `immutableReferences`) equal PROGRESS.
- **Explorer verification** of all five, BandGuardV2 included, against main's sources and settings (0.8.30, via-IR, 700 runs, cancun). The plan names the explorer(s) and the verifier URL: Unichain's Blockscout needs no API key; Uniscan (Etherscan) only if the free Etherscan API covers chain 130 (checked, not assumed). Verification is an API submission, not a chain transaction.
- `deployments/unichain.json`: chain id 130, each contract's address, deployment tx hash and block, the deployer, salt, constructor args, compiler settings, the main commit, the explorer links.
- `README.md`: a short "Deployed on Unichain" section with the addresses and explorer links. `docs/DEPLOY.md`: the runbook as actually run (bridge, keystore, simulation, broadcast, verification), with the real costs next to P2-01's predictions.

## Acceptance
- `test_P202_liveWiring` (fork at a post-deploy block, addresses read from `deployments/unichain.json`): the wiring checks above, all green.
- `test_P202_liveHashesMatchProgress`: stripped hashes of the five live contracts equal PROGRESS.
- `test_P202_deploymentsFileMatchesChain`: every address, tx hash and block in `deployments/unichain.json` matches the chain (code present, receipt status 1, creator or factory as expected).
- Explorer: all five show as verified; the links are in the JSON and the README.
- Real cost: the actual fee paid per tx (from receipts: L2 + `l1Fee` + operator fee) is tabled next to the P2-01 prediction; any difference over 10% is explained.
- Resume path rehearsed on an anvil fork (a run killed after the first splitter finishes correctly on resume, same final addresses).
- Full suite green at the final commit (385 + the new tests, 0 failed), snapshot check, Python 15, `contracts/src` unchanged.

## Stop rules
- Claude Code never runs a command with `--broadcast`, `--account`, `--private-key`, `cast send` or `cast wallet` against a live RPC. If a step seems to need it, stop and hand the exact command to Adityaraj.
- Any change to `contracts/src` or to `DeployV2.s.sol`'s deploy logic looks needed: stop and ask (a resume parameter is allowed if the plan proposes it and it's rehearsed).
- Go gate fails (balance, nonce): stop.
- A deployed address differs from its prediction, or a live hash differs from PROGRESS: stop; nothing else is deployed or verified until it's explained.
- No tags or releases.

## Out of scope
- Mock tokens, pool, maker, swaps, the Universal Router smoke test, the hook allowlist decision (P2-03).
- Funding the trader account (P2-03; it can be sent from the deployer after this deploy without affecting any address).
- Indexer and web (Phase 3; `scripts/` and `web/` frozen).

## Carry-overs this spec honours
- P201Deploy.t.sol runs on the commit to deploy; DeployV2 checks addresses, not wiring.
- No deployer transactions on Unichain before the deploy (a bridge deposit's nonce effect is handled by recomputing predictions).
- Stripped hashes compared with immutables masked by `immutableReferences`.
- The hook has no owner or admin: there is nothing to transfer or renounce after the deploy.
- P2-03 picks the swap gas formula (G = minHookGas + est double counts when est is slippage-bounded).