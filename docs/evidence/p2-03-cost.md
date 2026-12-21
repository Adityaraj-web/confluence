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

## Differences over 10%, as far as they are explained (added by hand after the record script ran)

- **Against P2-01's predictions** (setup 0.000002017, swaps 0.000000602): the live figures are lower (-30.9% and -31.9%). P2-01 priced a fork run at its own gas and a fee read on Dec 14; no per-line analysis was made. Not explained further.
- **Against the go gates' "expected"** (setup 0.000001876, exact in 0.000000873, exact out 0.000000869): the gate's `expected` is built from the gas figures of its own dry-run simulation, not from receipts, and the chain charged less (exact in 0.000000207). The size of the gap on the swaps (about 4x) was not investigated; the gate's other column, the cost at the gas limits, is an upper bound by construction and is not meant to match. Neither affects a result.
