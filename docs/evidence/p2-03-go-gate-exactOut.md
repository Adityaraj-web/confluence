# P2-03 go gate: exactOut

Written by `contracts/script/p203-go-gate.sh exactOut`. A simulation without `--broadcast`; nothing was sent.

**GO** at Unichain block 67140469 (2026-12-21T21:33:48Z), simulated as `0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC`.

| check | result | numbers |
| --- | --- | --- |
| G0 trader: set, not an anvil account, not the fork trader | pass | 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC |
| G0 trader is not the fork-only trader | pass | 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC |
| G0 simulation holds the expected transactions | pass | 1 (expected 1) |
| G1 src equals main; src, script, test, foundry.toml, remappings.txt committed | pass | clean at 5c6ef64 |
| G2 nonce of 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC: latest = pending = the simulation's | pass | latest 3, pending 3, simulated 3 |
| G3 balance of 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC >= 3 x priced cost (gas limits) | pass | 0.000029743 >= 3 x 0.000001527 (19.5 x) |
| G4 balance of 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC >= its transactions at maxFeePerGas x gas limit + L1 fees + values (what the node requires) | pass | 0.000029743 >= 0.000002798 |
| G5 the registry holds exactly the deployer's strategy | pass | [(0xe4B6175C1549A20c57919c0EC776f50907FC61DD, (3000000 [3e6], 200, 300, true, 0), 0xd9199c2452c9a2a87f4dc9aed92a2176e39153cd0a9fa708f87d2c82f6124a18)] |
| G5 Lens: planCode FILLED, minHookGas > 0, poolExact, one slot (ours) FILLED | pass | planCode 0, minHookGas 2149804, poolExact True, legs 1 |
| G5 the simulated limit is at least the hook's gate | pass | 2,541,395 >= 1,290,000 |
| INFO the trader's bound against a pool-only fill | pass | bound 1016118412 vs pool-only in 1017967056: EXCLUDES a pool-only fill |
| INFO pool logs, last 20,000 blocks (not gating) | pass | 0 entries |
| G6 no dry-run sequence was left by an earlier run (forge --resume would send it) | pass | none |
| G6 this run left no dry-run sequence where forge --resume looks | pass | moved 7 file(s) to out/p203-gate-dry-runs; left: none |
| G6 every saved sequence is mined (status 1) and this run's has not been run | pass | none |

Prices, read at block 67140469 of the node (2026-12-21T21:33:48Z): base fee 500000 wei, priority fee 100001 wei (median of that block), maxFeePerGas forge sends 2 x base + tip = 1100001 wei. The simulation ran at block 67140469.

| signer | nonce | call | gas limit | L1 fee (ETH) | operator (ETH) | at base + tip (ETH) | at maxFeePerGas (ETH) |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| `0x49dd0d909d5a4172f501df9d3338776dc587e8ac` | 3 | execute | 2,541,395 | 0.000000002 | 0.000000000 | 0.000001527 | 0.000002798 |

| signer | transactions | gas limits | L1 fees (ETH) | at the limits, base + tip (ETH) | expected (ETH) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `0x49dd0d909d5a4172f501df9d3338776dc587e8ac` | 1 | 2,541,395 | 0.000000002 | 0.000001527 | 0.000000869 |

Simulation log:

```
quoted totalIn         1011063097
quoted totalOut        991549859869719173233
estimate of this call  1444393
estimate with no bound 391591
Lens minHookGas        2149804
gas limit sent         2541395
```
