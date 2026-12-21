# P2-03 go gate: setup

Written by `contracts/script/p203-go-gate.sh setup`. A simulation without `--broadcast`; nothing was sent.

**GO** at Unichain block 67128527 (2026-12-21T18:14:46Z), simulated as `0xe4B6175C1549A20c57919c0EC776f50907FC61DD`.

| check | result | numbers |
| --- | --- | --- |
| G0 trader: set, not an anvil account, not the fork trader | pass | 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC |
| G0 trader is not the fork-only trader | pass | 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC |
| G0 trader has no code | pass | 0x |
| G0 simulation holds the expected transactions | pass | 19 (expected 19) |
| G1 src equals main; src, script, test, foundry.toml, remappings.txt committed | pass | clean at 0642e44 |
| G2 nonce of 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC: latest = pending = the simulation's | pass | latest 0, pending 0, simulated 0 |
| G3 balance of 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC >= 3 x priced cost (gas limits) | pass | 0.000030000 >= 3 x 0.000000091 (328.8 x) |
| G4 balance of 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC >= its transactions at maxFeePerGas x gas limit + L1 fees + values (what the node requires) | pass | 0.000030000 >= 0.000000178 |
| G2 nonce of 0xe4B6175C1549A20c57919c0EC776f50907FC61DD: latest = pending = the simulation's | pass | latest 5, pending 5, simulated 5 |
| G3 balance of 0xe4B6175C1549A20c57919c0EC776f50907FC61DD >= 3 x priced cost (gas limits) | pass | 0.000339382 >= 3 x 0.000002324 (146.0 x) |
| G4 balance of 0xe4B6175C1549A20c57919c0EC776f50907FC61DD >= its transactions at maxFeePerGas x gas limit + L1 fees + values (what the node requires) | pass | 0.000339382 >= 0.000004534 |
| G5 predicted tokens are the plan's (live deployer) | pass | mUSDC 0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68, mMUMB 0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4 |
| G5 mUSDC < mMUMB (mUSDC is currency0) | pass | 0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68 < 0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4 |
| G5 no code at the predicted tokens | pass | none |
| G5 the pool is not initialised yet | pass | pool id 0x5221a5866b6b4df5540522daf5b04607b3e5cc31808b8310e57757ad5823c263, slot0 0x0 |
| G5 deployer nonce is 5 (the funding is mined) | pass | latest 5, pending 5 |
| G6 no saved DemoV2 sequence on chain 130 | pass | none |

Prices, read at block 67128527 of the node (2026-12-21T18:14:46Z): base fee 631326 wei, priority fee 10001 wei (median of that block), maxFeePerGas forge sends 2 x base + tip = 1272653 wei. The simulation ran at block 67128527.

| signer | nonce | call | gas limit | L1 fee (ETH) | operator (ETH) | at base + tip (ETH) | at maxFeePerGas (ETH) |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 5 | create ConfluenceTestToken | 735,945 | 0.000000024 | 0.000000000 | 0.000000496 | 0.000000960 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 6 | create ConfluenceTestToken | 735,945 | 0.000000024 | 0.000000000 | 0.000000496 | 0.000000960 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 7 | mint | 99,639 | 0.000000001 | 0.000000000 | 0.000000065 | 0.000000128 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 8 | mint | 94,153 | 0.000000001 | 0.000000000 | 0.000000062 | 0.000000121 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 9 | mint | 74,613 | 0.000000001 | 0.000000000 | 0.000000049 | 0.000000096 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 10 | initialize | 71,943 | 0.000000002 | 0.000000000 | 0.000000048 | 0.000000094 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 11 | approve | 67,580 | 0.000000001 | 0.000000000 | 0.000000045 | 0.000000087 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 12 | approve | 69,933 | 0.000000002 | 0.000000000 | 0.000000046 | 0.000000091 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 13 | approve | 67,580 | 0.000000001 | 0.000000000 | 0.000000045 | 0.000000087 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 14 | approve | 66,030 | 0.000000002 | 0.000000000 | 0.000000044 | 0.000000086 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 15 | modifyLiquidities | 643,653 | 0.000000004 | 0.000000000 | 0.000000417 | 0.000000823 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 16 | approve | 69,933 | 0.000000002 | 0.000000000 | 0.000000046 | 0.000000091 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 17 | execute | 211,049 | 0.000000004 | 0.000000000 | 0.000000139 | 0.000000272 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 18 | approve | 67,650 | 0.000000001 | 0.000000000 | 0.000000045 | 0.000000088 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 19 | approve | 67,650 | 0.000000001 | 0.000000000 | 0.000000045 | 0.000000088 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 20 | ship | 113,665 | 0.000000004 | 0.000000000 | 0.000000077 | 0.000000149 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 21 | register | 244,602 | 0.000000002 | 0.000000000 | 0.000000159 | 0.000000314 |
| `0x49dd0d909d5a4172f501df9d3338776dc587e8ac` | 0 | approve | 67,580 | 0.000000001 | 0.000000000 | 0.000000045 | 0.000000087 |
| `0x49dd0d909d5a4172f501df9d3338776dc587e8ac` | 1 | approve | 69,933 | 0.000000002 | 0.000000000 | 0.000000046 | 0.000000091 |

| signer | transactions | gas limits | L1 fees (ETH) | at the limits, base + tip (ETH) | expected (ETH) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `0x49dd0d909d5a4172f501df9d3338776dc587e8ac` | 2 | 137,513 | 0.000000003 | 0.000000091 | 0.000000071 |
| `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` | 17 | 3,501,563 | 0.000000078 | 0.000002324 | 0.000001806 |

Simulation log:

```
e: struct DemoV2.Env Env({ deployer: 0xe4B6175C1549A20c57919c0EC776f50907FC61DD, trader: 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC, hook: 0xb2921D8c278033538c5Bda5ED366e73C1de14088, lens: 0x0000000000000000000000000000000000000000, usdc: 0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68, mumb: 0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4 })
predicted mUSDC        0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68
predicted mMUMB        0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4
trader                 0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC
```
