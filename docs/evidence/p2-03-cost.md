# P2-03: real cost of the demo

Written by `contracts/script/p203-record.sh`. Fees are from the receipts (L2 = gas used x effective gas price,
L1 = `l1Fee`, operator = `getOperatorFee`). Nothing was sent by this script.

| transaction | block | gas used | L2 fee | L1 fee | operator | total (ETH) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| funding transfer | 67123055 | 21,000 | 0.000000011 | 0.000000002 | 0.000000000 | 0.000000012 |
| create ConfluenceTestToken | 67129777 | 566,112 | 0.000000283 | 0.000000022 | 0.000000000 | 0.000000305 |
| create ConfluenceTestToken | 67129780 | 566,112 | 0.000000283 | 0.000000022 | 0.000000000 | 0.000000305 |
| ConfluenceTestToken.mint | 67129782 | 68,130 | 0.000000034 | 0.000000001 | 0.000000000 | 0.000000035 |
| ConfluenceTestToken.mint | 67129784 | 68,166 | 0.000000034 | 0.000000001 | 0.000000000 | 0.000000035 |
| ConfluenceTestToken.mint | 67129786 | 51,018 | 0.000000026 | 0.000000001 | 0.000000000 | 0.000000027 |
| 0x1f98400000000000000000000000000000000004.initialize | 67129788 | 52,086 | 0.000000026 | 0.000000002 | 0.000000000 | 0.000000028 |
| ConfluenceTestToken.approve | 67129791 | 46,209 | 0.000000023 | 0.000000001 | 0.000000000 | 0.000000024 |
| 0x000000000022d473030f116ddee9f6b43ac78ba3.approve | 67129793 | 47,818 | 0.000000024 | 0.000000001 | 0.000000000 | 0.000000025 |
| ConfluenceTestToken.approve | 67129795 | 46,209 | 0.000000023 | 0.000000001 | 0.000000000 | 0.000000024 |
| 0x000000000022d473030f116ddee9f6b43ac78ba3.approve | 67129797 | 47,806 | 0.000000024 | 0.000000001 | 0.000000000 | 0.000000025 |
| 0x4529a01c7a0410167c5740c487a8de60232617bf.modifyLiquidities | 67129799 | 440,105 | 0.000000220 | 0.000000004 | 0.000000000 | 0.000000224 |
| 0x000000000022d473030f116ddee9f6b43ac78ba3.approve | 67129801 | 47,818 | 0.000000024 | 0.000000001 | 0.000000000 | 0.000000025 |
| 0xef740bf23acae26f6492b10de645d6b98dc8eaf3.execute | 67129803 | 152,797 | 0.000000076 | 0.000000003 | 0.000000000 | 0.000000080 |
| ConfluenceTestToken.approve | 67129805 | 46,257 | 0.000000023 | 0.000000001 | 0.000000000 | 0.000000025 |
| ConfluenceTestToken.approve | 67129807 | 46,257 | 0.000000023 | 0.000000001 | 0.000000000 | 0.000000025 |
| 0x1111113ccf1426a8e30e2bff5e005d929bf6a90a.ship | 67129810 | 82,292 | 0.000000041 | 0.000000004 | 0.000000000 | 0.000000045 |
| 0xb2921d8c278033538c5bda5ed366e73c1de14088.register | 67129812 | 167,250 | 0.000000084 | 0.000000002 | 0.000000000 | 0.000000086 |
| ConfluenceTestToken.approve | 67129814 | 46,209 | 0.000000023 | 0.000000001 | 0.000000000 | 0.000000024 |
| 0x000000000022d473030f116ddee9f6b43ac78ba3.approve | 67129816 | 47,818 | 0.000000024 | 0.000000001 | 0.000000000 | 0.000000025 |
| UniversalRouter.execute (exactIn) | 67137473 | 405,254 | 0.000000203 | 0.000000005 | 0.000000000 | 0.000000207 |
| UniversalRouter.execute (exactOut) | 67143046 | 388,047 | 0.000000200 | 0.000000002 | 0.000000000 | 0.000000202 |

| group | paid (ETH) | P2-01 | diff | go gate (expected) | diff |
| --- | ---: | ---: | ---: | ---: | ---: |
| setup (deployer 17 + trader 2) | 0.000001394 | 0.000002017 | -30.9% (over 10%) | 0.000001876 | -25.7% (over 10%) |
| exact in | 0.000000207 | - | - | 0.000000873 | -76.2% (over 10%) |
| exact out | 0.000000202 | - | - | 0.000000869 | -76.7% (over 10%) |
| both swaps (P2-01 subtotal c) | 0.000000410 | 0.000000602 | -31.9% (over 10%) | - | - |

All 22 transactions: **0.000001816 ETH** in fees (the funding transfer's value is a transfer, not a cost).

## Balance identities

- **deployer** `0xe4B6175C1549A20c57919c0EC776f50907FC61DD`: balance at block 67123054: 369394728886881 wei; at block 67143046: 338038560553636 wei. Outgoing (fees + the funding value): 31356168333245 wei. Incoming: 0 wei. Balance change + incoming = outgoing, to the wei.
- **trader** `0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC`: balance at block 67123054: 0 wei; at block 67143046: 29540425148076 wei. Outgoing (fees): 459574851924 wei. Incoming: 30000000000000 wei. Balance change + incoming = outgoing, to the wei.
  - incoming 30000000000000 wei from `0xe4b6175c1549a20c57919c0ec776f50907fc61dd` in block 67123055, tx `0x1daaeb669cbdc49f9ada4e7c85e473a6e0619e8081ff3e34f34fefb6786296ff`

## Differences over 10% (added by hand after the record script ran; checked against the receipts and P2-01's evidence)

- **Against P2-01's predictions: the gas price, and gas matches.** P2-01 priced at base 500,000 + priority 250,000 = 750,000 wei per gas (`p2-01-cost.md`, block 66505006). 21 of the 22 live receipts paid 500,001 wei per gas (a 1-wei tip); the exact-out swap paid 516,583 (a 16,583-wei tip). Gas used is the fork run's: setup 2,636,469 against 2,636,433 (+36), the two swaps 793,301 against 797,077 (-0.5%).
  - *Setup:* L2 fee 0.000001318 ETH live (2,636,469 x 500,001) against 0.000001977 predicted (2,636,433 x 750,000); 500,001 / 750,000 = 0.667 and 0.000001977 x 0.667 = 0.000001318. The L1 fee goes the other way: about 0.000000076 live against about 0.000000040 predicted. Net: 0.000001394 against 0.000002017, -30.9%: the price change is -0.000000659, the L1 fee +0.000000036.
  - *Swaps:* L2 0.000000403 live (405,254 x 500,001 + 388,047 x 516,583) against 0.000000598 predicted (797,077 x 750,000), L1 0.000000007 against 0.000000004; total 0.000000410 against 0.000000602, -31.9%. At a flat 500,001 the L2 fee would be 0.000000397: the exact-out swap's higher tip adds 0.0000000065.
- **Against the go gates' "expected" figure:** that column priced each swap at its bounded `eth_estimateGas` (about 1.45M gas, the limit at which the leg fills) and each setup transaction at its gas limit / 1.3, all at the gate's base fee + that block's median tip, not at the gas the transaction then used (about 0.4M for a swap); the receipts are the cost, the gates' figure is a go/no-go input.
