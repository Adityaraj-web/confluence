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

# Demo pool on Unichain (P2-03)

The hook is live; this adds two test tokens, the M3 pool with seed liquidity, the seed swap, the deployer's T1 strategy
(shipped and registered), and one exact-in and one exact-out swap through the Universal Router, by
`contracts/script/DemoV2.s.sol`. The deployer is the liquidity provider and the maker; the trader is a second account
(D-53). **The tokens are test tokens with no value.** The owner runs every transaction in their own terminal; Claude
Code only reads, simulates, records and tests.

Addresses used below: hook `0xb2921D8c278033538c5Bda5ED366e73C1de14088`, Lens
`0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476`, mUSDC `0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68` (nonce 5), mMUMB
`0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4` (nonce 6). They follow from the deployer's nonce 4 going to the funding
transfer; **do not send anything else from the deployer first.** From the repo root, for every command below:
```bash
cd contracts && set -a && . ../.env && set +a
```

## L0. Move the P2-01 fork run's records away (once)
The anvil run of P2-01 left `DemoV2` records in the folders the live runs use. None of those transactions exists on
Unichain. From the repo root:
```bash
mkdir -p ~/p2-01-demo-broadcast-130 && mv contracts/broadcast/DemoV2.s.sol/130 ~/p2-01-demo-broadcast-130/broadcast \
  && mv contracts/cache/DemoV2.s.sol/130 ~/p2-01-demo-broadcast-130/cache
```

## L1. The trader's keystore (once)
```bash
cast wallet import confluence-trader --interactive
cast wallet address --account confluence-trader
```
Put that public address in `.env` as `TRADER_ADDRESS=0x...` (check that the file ends with a newline first).

## L2. Fund the trader (the deployer's nonce 4)
Only after Claude Code has confirmed the nonces. The amount is 0.00003 ETH (D-56): about 7.9 times what the trader's
four transactions cost at their gas limits, and above what forge requires at its `maxFeePerGas`.
```bash
[ "$(cast nonce "$DEPLOYER_ADDRESS" --rpc-url "$UNICHAIN_RPC_URL")" = 4 ] \
  && [ "$(cast nonce "$DEPLOYER_ADDRESS" --rpc-url "$UNICHAIN_RPC_URL" --block pending)" = 4 ] \
  && cast send "$TRADER_ADDRESS" --value 0.00003ether --nonce 4 --account confluence-deployer --rpc-url "$UNICHAIN_RPC_URL"
```
Send Claude Code the transaction hash.

## L3. Go gate: setup (Claude Code)
`contracts/script/p203-go-gate.sh setup` writes `docs/evidence/p2-03-go-gate-setup.md`. Broadcast only on **GO**.

## L4. Setup (the deployer's 17 transactions, the trader's 2 approvals)
```bash
mkdir -p broadcast/p203-logs && [ "$(cast nonce "$DEPLOYER_ADDRESS" --rpc-url "$UNICHAIN_RPC_URL")" = 5 ] \
  && [ -z "$(find broadcast/DemoV2.s.sol/130 cache/DemoV2.s.sol/130 -type f 2>/dev/null)" ]
```
The last check says no saved sequence exists. **`--resume` sends whatever sequence forge finds, a dry-run one included, without
simulating again** (it did at L4, D-56). The go gates now move their own dry runs away; `--resume` is for after this
run's own `--broadcast` stopped, never for a first run.
Then, in the same directory:
<!-- p203:setup -->
```bash
forge script script/DemoV2.s.sol --sig "setup(address)" 0xb2921D8c278033538c5Bda5ED366e73C1de14088 \
  --rpc-url "$UNICHAIN_RPC_URL" --account confluence-deployer --account confluence-trader \
  --sender "$DEPLOYER_ADDRESS" --broadcast --slow 2>&1 | tee -a broadcast/p203-logs/setup.log
```
**Both keystores' passwords are asked, one after the other, before anything is sent**: forge decrypts both keystores
first. The rehearsal used password files, so this interactive prompt through `2>&1 | tee` was **not** rehearsed. If the
prompts misbehave (no prompt shows, or a password is not accepted), press Ctrl-C and rerun the same command without
`2>&1 | tee -a broadcast/p203-logs/setup.log`. Nothing has been sent before the prompts are answered.

### If setup stops midway
Send nothing by hand. Do not run `forge clean`, delete `contracts/cache/` or `contracts/broadcast/`, and send nothing
else from the deployer or the trader. In the same directory, no nonce check:
<!-- p203:setup-resume -->
```bash
forge script script/DemoV2.s.sol --sig "setup(address)" 0xb2921D8c278033538c5Bda5ED366e73C1de14088 \
  --rpc-url "$UNICHAIN_RPC_URL" --account confluence-deployer --account confluence-trader \
  --sender "$DEPLOYER_ADDRESS" --resume --slow
```
Rehearsed on an anvil fork by `contracts/script/p203-rehearsal.sh 2` (`docs/evidence/p2-03-rehearsal-2.txt`), which runs
this very text with only the substitutions listed in that file. **If `--resume` itself fails, stop and send
nothing.** Send Claude Code the output; it reads all 19 receipts before the next step.

## L5. Go gate: exact in (Claude Code)
`contracts/script/p203-go-gate.sh exactIn`. Broadcast only on **GO**; the gate prints the trader's nonce.

## L6. Exact-in swap (the trader)
```bash
[ "$(cast nonce "$TRADER_ADDRESS" --rpc-url "$UNICHAIN_RPC_URL")" = <the nonce the gate printed> ]
```
<!-- p203:swap-exactIn -->
```bash
forge script script/DemoV2.s.sol --sig "swapExactIn(address,address,address,address)" \
  0xb2921D8c278033538c5Bda5ED366e73C1de14088 0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476 \
  0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68 0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4 \
  --rpc-url "$UNICHAIN_RPC_URL" --account confluence-trader --sender "$TRADER_ADDRESS" --broadcast \
  2>&1 | tee -a broadcast/p203-logs/swapExactIn.log
```
If it stops midway, the same command with `--resume` in place of `--broadcast`; nothing is resent by hand.

## L7. Go gate: exact out (Claude Code)
`contracts/script/p203-go-gate.sh exactOut`, after Claude Code has read the exact-in receipt.

## L8. Exact-out swap (the trader)
<!-- p203:swap-exactOut -->
```bash
forge script script/DemoV2.s.sol --sig "swapExactOut(address,address,address,address)" \
  0xb2921D8c278033538c5Bda5ED366e73C1de14088 0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476 \
  0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68 0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4 \
  --rpc-url "$UNICHAIN_RPC_URL" --account confluence-trader --sender "$TRADER_ADDRESS" --broadcast \
  2>&1 | tee -a broadcast/p203-logs/swapExactOut.log
```

## L9. Back up the records
```bash
cp -a broadcast/DemoV2.s.sol/130 ~/p2-03-broadcast-130 && cp -a broadcast/p203-logs ~/p2-03-broadcast-130/logs
```

## L10. Record, test, verify
Claude Code: `P203_FUNDING_TX=0x... contracts/script/p203-record.sh`, then
`forge test --match-path test/fork/P203Live.t.sol -vv`, then `contracts/script/p203-verify.sh` (Blockscout). Uniscan
needs your free Etherscan API key in `ETHERSCAN_API_KEY`, in your own shell; the script prints the two commands.

## As run, Dec 21, 2026 (P2-03)
| Step | What happened |
| --- | --- |
| L0, L1 | The P2-01 `DemoV2` records were moved to `~/p2-01-demo-broadcast-130`; the `confluence-trader` keystore was imported (`TRADER_ADDRESS` `0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC`). |
| L2 | Funding: `0x1daaeb669cbdc49f9ada4e7c85e473a6e0619e8081ff3e34f34fefb6786296ff`, block 67123055, deployer nonce 4, 0.00003 ETH (30,000,000,000,000 wei) to the trader. |
| L3 | Setup gate: GO at block 67123722, rerun GO at 67128527 (fresh prices). |
| L4 | **Not as planned.** Adityaraj ran only the `--resume` command, no step 1 and no `--broadcast`, nothing teed. Forge sent the sequence the L3 gate rerun had saved without `--broadcast` (`run-1797876887365.json`, simulated 21 minutes earlier): 19 transactions, blocks 67129777 to 67129816, all status 1, deployer nonces 5 to 21, trader 0 and 1. Checked on chain afterwards: tokens, pool id and strategy hash equal rehearsal 1's, nothing else left either account, the seed swap's deadline had 2,312 s to spare. The gate was fixed so no run leaves a dry-run sequence, and every gate checks for one (D-56). `broadcast/p203-logs/setup.log` does not exist; the record script does not use it. |
| L5, L6 | Exact-in gate GO at block 67135697. Swap `0x0bdc5396778975814804c9ced1e18a966bc0b54ebce0cb6d3a11922cf4251eb4`, block 67137473, trader nonce 2, gas limit 2,560,328 (the D-55 formula), gas used 405,254, leg FILLED. |
| L7, L8 | Exact-out gate GO at block 67140469. Swap `0xf2f1518a7eaccd6b2011e94ab949aa79b46781b4bb115ca3a0fe54353442c818`, block 67143046, trader nonce 3, gas limit 2,541,395, gas used 388,047, leg FILLED. |
| L9 | Records and logs copied to `~/p2-03-broadcast-130`. |
| L10 | `p203-record.sh`, then the P203 suite (5 of 5) and the P202 suite (3 of 3) against live; `p203-verify.sh`: both tokens verified on Blockscout (partial match). Uniscan answered "already verified. Skipping verification" for both and shows an exact match; Sourcify's two jobs ended `already_verified` (D-56). |

Fees for all 22 transactions: 0.000001816 ETH (`docs/evidence/p2-03-cost.md`). Deployer after: nonce 22, 0.000338 ETH; trader: nonce 4, 0.0000295 ETH.

# P3-02: the faucet

Three transactions from the deployer, nonces 22 to 24: the faucet, then 1,000,000 of each test token minted to it. It builds under its own profile, so nothing here compiles the protocol or touches `contracts/broadcast/` records of earlier runs.

```bash
cd contracts && set -a && . ../.env && set +a && export FOUNDRY_PROFILE=faucet
forge build                                   # only faucet/ and forge-std: stop it if it starts on src/
faucet/go-gate.sh                             # must print GO
mkdir -p broadcast-faucet/logs
forge script faucet/DeployFaucet.s.sol:DeployFaucet --rpc-url "$UNICHAIN_RPC_URL" \
  --account confluence-deployer --sender "$DEPLOYER_ADDRESS" --broadcast --slow \
  2>&1 | tee -a broadcast-faucet/logs/deploy.log
faucet/check-log.sh                           # before pasting the log anywhere
python3 -I faucet/record.py <deploy tx> <mUSDC mint tx> <mMUMB mint tx>
unset FOUNDRY_PROFILE
```

If `forge script` stops part way, do not run `--resume` first (D-56): check the deployer's nonce and what landed.

`record.py` reads the three transactions back from the chain and writes `demo.faucet` into `deployments/unichain.json`; the site shows the faucet once that is committed.

**Then verify the source** (Claude Code, after the record is committed): `faucet/verify.sh` submits to Blockscout and writes `docs/evidence/p3-02-faucet-verify.md`; it prints the Uniscan command, for your own Etherscan key. `faucet/verify.sh --print` shows both and sends nothing.

## C4: the live swaps, on the preview

Open `/swap?debug` with the trader wallet, after the record is committed and pushed. On every swap compare the wallet's gas limit with "G sent to the wallet". **If they differ, do not confirm**: note the wallet and both numbers.

1. **Claim:** press Reverse so you pay mMUMB, type **2000** (more than the 1,983.10 held), press "Get 1,000 test mMUMB".
2. **Set the amount to 1,000** before anything else. The page does it itself when the claim lands; check the field, and type 1,000 if it still says 2,000. The first live swap is 1,000, not 2,000.
3. **Swap it:** "Approve mMUMB", then "Swap" (a signature, then the transaction).
4. **Swap back:** press Reverse, leave 1,000, press "Swap" (approve mUSDC first if asked). Do not press "Use all", which takes all the mUSDC.
5. **Exact output:** press Reverse, type **100** in "You get", press "Swap". It should ask only once.
6. Send Claude Code the transaction hashes, for `docs/evidence/p3-02-live.md` and `pnpm --dir web history`.
7. Lighthouse on the preview's `/swap` (accessibility 100).

**Putting the pool back:** `pnpm --dir web pool` reads the chain and prints at most one swap, the `cast send … mint` command and the `/swap` link.

## As run, Dec 23, 2026 (P3-02)
| Step | What happened |
| --- | --- |
| Go gate | GO at block 67309124 (`docs/evidence/p3-02-faucet-gate.md`), total priced at 0.000001058720 ETH. |
| Broadcast | Owner, from eacf5a5: faucet `0x7866cc42c076D44be8e25c505e2d0F275e14bbA4` at block 67309184 (nonce 22), mints at 67309186 and 67309188 (nonces 23, 24). Fees 0.000000325 ETH. |
| Record | `demo.faucet`. Checked against the chain: receipts, creation input, runtime code equal to the local build, immutables, both balances. |
| Blockscout | Not submitted by `verify.sh`: its API answered with a Cloudflare browser challenge (`docs/evidence/p3-02-faucet-verify.md`). |
