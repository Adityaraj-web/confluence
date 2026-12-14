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
Rehearsed on an anvil fork by `contracts/script/p202-resume-rehearsal.sh` (output: `docs/evidence/p2-02-resume-rehearsal.txt`). It now refuses to start while `contracts/broadcast/` or `contracts/cache/` holds a saved run: back the folders up and move them away yourself first. A resumed run does not repeat DeployV2's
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

## As run, Dec 14, 2026
| step | what happened |
| --- | --- |
| Fund | Across. Ethereum balance fell from 0.000469734 ETH (P2-01's reading) to 0.000056205 ETH; 0.000379717 ETH arrived on Unichain, so bridging cost about 0.000033812 ETH if nothing else moved. P2-01 had predicted 0.000097691 ETH for the canonical bridge. Unichain nonce stayed 0. |
| Keystore | `confluence-deployer`, imported by the owner. |
| Go gate | GO at block 66529386 (`docs/evidence/p2-02-go-gate.md`), sources at commit b053700. |
| Broadcast | Owner, from c46c845: 4 transactions, blocks 66532624 to 66532632 (20:43:03Z to 20:43:11Z). No resume needed. |
| Record | `deployments/unichain.json`; every address as predicted; balance change = fees to the wei. |
| Tests | 3 P202 tests green on a fork at block 66532632. |
| Blockscout | All five verified (partial match, D-54). Keyless submissions are rate limited: the Lens took a later retry. |
| Uniscan | All five verified, as reported by the owner: four already were, the Lens was submitted (GUID zagnt2iic7alyxpwvcxeph5afxudwacydrazytiuacei2ullrb). |
| Sourcify | forge also submitted all five; each reads `match` on sourcify.dev (not `exact_match`). |

### Cost
| | P2-01 predicted (ETH) | go gate expected (ETH) | paid (ETH) |
| --- | ---: | ---: | ---: |
| deploy, four transactions | 0.000013669 | 0.000011825 | 0.000010322 |

Per transaction, and why each is more than 10% under: `docs/evidence/p2-02-cost.md`. In short, the gas matched to the
unit; forge paid a far smaller priority fee than assumed, and the L1 data fee was higher.
