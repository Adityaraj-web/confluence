# P3-02: go gate for the faucet deploy

**GO** at block 67309124 (2026-12-23 20:24:48 UTC). Written by `contracts/faucet/go-gate.sh`; it read the chain and sent nothing.

Faucet address if deployed at nonce 22: `0x7866cc42c076D44be8e25c505e2d0F275e14bbA4`. Deployer `0xe4B6175C1549A20c57919c0EC776f50907FC61DD`.
Base fee 500000 wei, priority fee 1000000 wei, priced at 2000000 wei per gas.

| check | result | |
| --- | --- | --- |
| chain is Unichain (130) | pass |  |
| deployer nonce is 22, latest and pending | pass | 22, 22 |
| DEPLOYER_ADDRESS, if set, is the recorded deployer | pass |  |
| no saved sequence | pass |  |
| sources are committed | pass |  |
| the three transactions succeed in eth_simulateV1 | pass |  |
| next() on the simulated faucet answers | pass | 0xcf9df1427dff7e574e1454a4d2f0260030ee81f4 |
| it holds 1,000 claims of each | pass |  |
| cost at 2 x base fee + tip, L1 fee included, is at most 0.000005 ETH | pass | 0.000001058720 |
| balance is at least 3 x the cost | pass | 0.000338038561 |

| transaction | nonce | gas | L2 fee (ETH) | L1 fee (ETH) | total (ETH) |
| --- | ---: | ---: | ---: | ---: | ---: |
| deploy TestTokenFaucet | 22 | 419,201 | 0.000000838402 | 0.000000013747 | 0.000000852149 |
| mint 1,000,000 mUSDC | 23 | 51,018 | 0.000000102036 | 0.000000001214 | 0.000000103250 |
| mint 1,000,000 mMUMB | 24 | 51,054 | 0.000000102108 | 0.000000001214 | 0.000000103322 |
| **total** | | | | | **0.000001058720** |
