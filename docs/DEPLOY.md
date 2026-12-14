# Deploying CONFLUENCE v2 on Unichain

**CONFLUENCE is an unaudited prototype.** Read [THREATS.md](THREATS.md) before using it.

Chain id 130. Contracts only: ConfluenceSplitter, ConfluenceSplitterOut, ConfluenceHook (its constructor deploys
BandGuardV2), ConfluenceLens, by `contracts/script/DeployV2.s.sol`. The deployer is the address in
`DEPLOYER_ADDRESS`. The owner runs every transaction in their own terminal; no key goes into `.env`, the repo or a
chat.

## 1. Fund the deployer
ETH on Unichain (bridged with Across for this deploy; Uniswap's docs list Superbridge first). The deployer sends
**no** transaction on Unichain before the deploy: the addresses come from its nonce.

## 2. Keystore (once)
```bash
cast wallet import confluence-deployer --interactive
```
The key is typed into a hidden prompt and stored encrypted under `~/.foundry/keystores/`.

## 3. Go gate
```bash
contracts/script/p202-go-gate.sh
```
Simulates the deploy without `--broadcast`, prices it at one live block and writes
`docs/evidence/p2-02-go-gate.md`. Deploy only on **GO**.

## 4. Broadcast (once)
From the repo root:
```bash
cd contracts && set -a && . ../.env && set +a
[ "$(cast nonce "$DEPLOYER_ADDRESS" --rpc-url "$UNICHAIN_RPC_URL")" = 0 ] &&
  forge script script/DeployV2.s.sol --rpc-url "$UNICHAIN_RPC_URL" \
    --account confluence-deployer --sender "$DEPLOYER_ADDRESS" --broadcast --slow
```

### If it stops midway
Send nothing by hand. Do not run `forge clean`, delete `contracts/cache/` or `contracts/broadcast/`, or send
anything else from the deployer. In the same directory:
```bash
forge script script/DeployV2.s.sol --rpc-url "$UNICHAIN_RPC_URL" \
  --account confluence-deployer --sender "$DEPLOYER_ADDRESS" --resume --slow
```
Rehearsed on an anvil fork by `contracts/script/p202-resume-rehearsal.sh`. A resumed run does not repeat DeployV2's
own address checks: step 5's tests do.
The rehearsal signs locally, as the keystore does. Both a mined and a dropped pending transaction resumed to the
predicted addresses.

**If `--resume` itself fails, stop and send nothing.** The fallback seen to work on anvil is a fresh `--broadcast`
(without the nonce check): it deploys a complete new set from the next nonce, at new addresses, and leaves whatever
had landed unused. Decide that with the error output in front of you, not by reflex.

## 5. Record and check
```bash
contracts/script/p202-record.sh        # deployments/unichain.json and the real cost
cd contracts && forge test --match-path test/fork/P202Live.t.sol -vv
```

## 6. Verify
```bash
contracts/script/p202-verify.sh        # Blockscout; prints the five Uniscan commands
```
Uniscan needs a free Etherscan API key in `ETHERSCAN_API_KEY`, in your own shell.
