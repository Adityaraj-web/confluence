# P2-02 go gate

Written by `contracts/script/p202-go-gate.sh`. A simulation without `--broadcast`; nothing was sent.

**GO** at Unichain block 66529386 (2026-12-14T19:49:05Z), deployer `0xe4B6175C1549A20c57919c0EC776f50907FC61DD`.

| check | result | numbers |
| --- | --- | --- |
| G1 src and DeployV2 equal main; sources committed | pass | HEAD b053700 |
| G2 nonce: latest = pending = the simulation's | pass | latest 0, pending 0, simulated 0 |
| G3 balance >= 3 x priced cost (gas limits) | pass | 0.000379717 >= 3 x 0.000015087 = 0.000045260 (25.2 x) |
| G4 balance >= forge's required amount + L1 fees | pass | 0.000379717 >= 0.000023789 + 0.000000954 |
| G5 no saved broadcast sequence from a rehearsal | pass | none |

Prices: base fee 500000 wei, priority fee 100000 wei.

| contract | gas limit | L1 fee (ETH) | operator (ETH) | at the limit (ETH) | expected (ETH) |
| --- | ---: | ---: | ---: | ---: | ---: |
| splitter | 6,111,839 | 0.000000256 | 0.000000000 | 0.000003923 | 0.000003076 |
| splitterOut | 5,992,304 | 0.000000252 | 0.000000000 | 0.000003847 | 0.000003018 |
| hook | 7,556,064 | 0.000000284 | 0.000000000 | 0.000004818 | 0.000003772 |
| lens | 3,893,669 | 0.000000162 | 0.000000000 | 0.000002499 | 0.000001959 |
| **total** | | | | **0.000015087** | **0.000011825** |

Predicted addresses (from the simulation's log):

```
deployer nonce         0
predicted splitter     0x42f341b4f3dD385fE091d949B6359765aB6bCCFa
predicted splitterOut  0xb6Fce96d09668F8b27498975b30d828dE233c240
predicted hook         0xb2921D8c278033538c5Bda5ED366e73C1de14088
predicted bandGuard    0x417C6F66bAE642106d81926D22320F07CAd41FCc
predicted lens         0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476
hook salt              0x0000000000000000000000000000000000000000000000000000000000002539
```
