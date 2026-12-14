# P2-02: real cost of the deploy

Written by `contracts/script/p202-record.sh`. Fees are from the receipts (L2 = gas used x effective gas price,
L1 = `l1Fee`, operator = `getOperatorFee`). Nothing was sent by this script.

| contract | gas used | L2 fee | L1 fee | operator | total (ETH) | P2-01 | diff | go gate | diff |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| splitter | 4,701,415 | 0.000002398 | 0.000000317 | 0.000000000 | 0.000002714 | 0.000003616 | -24.9% (over 10%) | 0.000003076 | -11.8% (over 10%) |
| splitterOut | 4,609,465 | 0.000002351 | 0.000000339 | 0.000000000 | 0.000002690 | 0.000003546 | -24.2% (over 10%) | 0.000003018 | -10.9% (over 10%) |
| hook | 5,470,454 | 0.000002790 | 0.000000382 | 0.000000000 | 0.000003172 | 0.000004203 | -24.5% (over 10%) | 0.000003772 | -15.9% (over 10%) |
| lens | 2,995,130 | 0.000001528 | 0.000000218 | 0.000000000 | 0.000001746 | 0.000002304 | -24.2% (over 10%) | 0.000001959 | -10.9% (over 10%) |
| **total** | | | | | **0.000010322** | 0.000013669 | -24.5% (over 10%) | 0.000011825 | -12.7% (over 10%) |

## Balance check
Deployer balance at block 66532623: 379716617890974 wei; at block 66532632: 369394728886881 wei.
Fees: 10321889004093 wei. Incoming transfers: 0 wei. Balance change + incoming = fees, to the wei.

## Why every difference is over 10% (added by hand)
The gas is not the cause: each transaction used exactly the gas of P2-01's fork receipt (4,701,415; 4,609,465;
5,470,454; 2,995,130), which is also the go gate's limit / 1.3. The prices moved.

| per gas or per input | P2-01 (block 66505006) | go gate (block 66529386) | paid (blocks 66532624 to 66532632) |
| --- | ---: | ---: | ---: |
| L2 price (wei): base fee + priority fee | 500,000 + 250,000 | 500,000 + 100,000 | 510,002 |
| L1 fees, four transactions (ETH) | 0.000000337 | 0.000000954 | 0.000001256 |

- **L2 fee, the larger part:** both predictions took the block's median priority fee; forge sent a much smaller one.
  Paid was 32% under P2-01's price and 15% under the go gate's.
- **L1 fee, the other way:** Ethereum's base fee as Unichain reports it (`l1GasPrice`) was 464 to 522 million wei in
  the receipts against 89 million when P2-01 was priced, so the L1 part was 3.7 times P2-01's. It is 12% of the total.
