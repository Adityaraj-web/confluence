# P2-01: cost on Unichain mainnet, priced on the fork run's transactions

Written by `contracts/script/cost/p201-cost.sh` at 2026-12-14T13:03Z. Gas is from the fork receipts (`p2-01-fork-run.txt`); prices are live reads; nothing was sent to a live network.

## Verdict

Does deploy (a) + demo setup (b) fit in 0.0005 ETH less the bridging cost (d)? The go/no-go is the owner's decision; this is only the arithmetic. Pending funds are not counted.

| | (a) + (b) | 0.0005 ETH - (d) | fits |
| --- | ---: | ---: | --- |
| at measured gas and L1 prices | 0.000015687 ETH ($0.0228) | 0.000402309 ETH | **yes** |
| at 5x gas and L1 prices | 0.000078433 ETH ($0.1138) | 0.000011544 ETH | **NO** |

Deployer's balance on Ethereum mainnet at block 26628686: 0.000469734 ETH. On Unichain at block 66505006: 0.000000000 ETH.

- With only that Ethereum balance instead of 0.0005 ETH, at measured prices: 0.000372043 ETH is left after bridging against 0.000015687 ETH for (a) + (b): **fits**, margin 0.000356356 ETH. The trader's share of (b) and the swaps (c) are not in it.
- With only that Ethereum balance instead of 0.0005 ETH, at 5x prices: -0.000018721 ETH is left after bridging against 0.000078433 ETH for (a) + (b): **does NOT fit**, margin -0.000097154 ETH. The trader's share of (b) and the swaps (c) are not in it.

Bridging is the largest item and follows Ethereum's gas price, 0.147 gwei (base plus priority) when this was read. With the Unichain prices above, (a) + (b) + (d) fits in 0.0005 ETH while that price is under **0.731 gwei** (under 0.127 gwei for the 5x line, which multiplies it by five). Read it again on the day.

Largest error of the L1 fee estimator against real receipts: **+2.126%** (over 50 real transactions above the floor; see the check below). The fork's transactions are priced with that estimator, so their L1 fees carry that error.

## Subtotals

| Subtotal | ETH | USD | 5x ETH | 5x USD |
| --- | ---: | ---: | ---: | ---: |
| (a) deploy only (DeployV2) | 0.000013670 | 0.0198 | 0.000068350 | 0.0992 |
| (b) demo setup (up to the swaps) | 0.000002017 | 0.0029 | 0.000010083 | 0.0146 |
| (c) the two legged swaps | 0.000000602 | 0.0009 | 0.000003008 | 0.0044 |
| (d) bridging, Ethereum to Unichain | 0.000097691 | 0.1417 | 0.000488456 | 0.7086 |

(b) includes the trader's two approvals, which a separate account pays on a live chain.

## Per transaction

| group | call | L2 gas | L2 fee (ETH) | L1 data fee (ETH) | operator fee (ETH) | total (ETH) | USD |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| deploy | create ConfluenceSplitter | 4,701,415 | 0.000003526 | 0.000000090 | 0.000000000 | 0.000003616 | 0.0052 |
| deploy | create ConfluenceSplitterOut | 4,609,465 | 0.000003457 | 0.000000089 | 0.000000000 | 0.000003546 | 0.0051 |
| deploy | CREATE2 factory: ConfluenceHook | 5,470,454 | 0.000004103 | 0.000000101 | 0.000000000 | 0.000004203 | 0.0061 |
| deploy | create ConfluenceLens | 2,995,130 | 0.000002246 | 0.000000057 | 0.000000000 | 0.000002304 | 0.0033 |
| setup | create ConfluenceTestToken | 566,112 | 0.000000425 | 0.000000012 | 0.000000000 | 0.000000436 | 0.0006 |
| setup | create ConfluenceTestToken | 566,112 | 0.000000425 | 0.000000012 | 0.000000000 | 0.000000436 | 0.0006 |
| setup | ConfluenceTestToken.mint | 68,130 | 0.000000051 | 0.000000001 | 0.000000000 | 0.000000052 | 0.0001 |
| setup | ConfluenceTestToken.mint | 68,166 | 0.000000051 | 0.000000001 | 0.000000000 | 0.000000052 | 0.0001 |
| setup | ConfluenceTestToken.mint | 51,006 | 0.000000038 | 0.000000001 | 0.000000000 | 0.000000039 | 0.0001 |
| setup | PoolManager.initialize | 52,086 | 0.000000039 | 0.000000001 | 0.000000000 | 0.000000040 | 0.0001 |
| setup | ConfluenceTestToken.approve | 46,209 | 0.000000035 | 0.000000001 | 0.000000000 | 0.000000035 | 0.0001 |
| setup | Permit2.approve | 47,806 | 0.000000036 | 0.000000001 | 0.000000000 | 0.000000037 | 0.0001 |
| setup | ConfluenceTestToken.approve | 46,209 | 0.000000035 | 0.000000001 | 0.000000000 | 0.000000035 | 0.0001 |
| setup | Permit2.approve | 47,818 | 0.000000036 | 0.000000001 | 0.000000000 | 0.000000037 | 0.0001 |
| setup | PositionManager.modifyLiquidities | 440,105 | 0.000000330 | 0.000000002 | 0.000000000 | 0.000000332 | 0.0005 |
| setup | Permit2.approve | 47,806 | 0.000000036 | 0.000000001 | 0.000000000 | 0.000000037 | 0.0001 |
| setup | UniversalRouter.execute | 152,797 | 0.000000115 | 0.000000002 | 0.000000000 | 0.000000116 | 0.0002 |
| setup | ConfluenceTestToken.approve | 46,257 | 0.000000035 | 0.000000001 | 0.000000000 | 0.000000035 | 0.0001 |
| setup | ConfluenceTestToken.approve | 46,257 | 0.000000035 | 0.000000001 | 0.000000000 | 0.000000035 | 0.0001 |
| setup | Aqua.ship | 82,292 | 0.000000062 | 0.000000002 | 0.000000000 | 0.000000064 | 0.0001 |
| setup | ConfluenceHook.register | 167,250 | 0.000000125 | 0.000000001 | 0.000000000 | 0.000000127 | 0.0002 |
| setup | ConfluenceTestToken.approve | 46,209 | 0.000000035 | 0.000000001 | 0.000000000 | 0.000000035 | 0.0001 |
| setup | Permit2.approve | 47,806 | 0.000000036 | 0.000000001 | 0.000000000 | 0.000000037 | 0.0001 |
| swap | UniversalRouter.execute (swapExactIn) | 407,333 | 0.000000305 | 0.000000002 | 0.000000000 | 0.000000307 | 0.0004 |
| swap | UniversalRouter.execute (swapExactOut) | 389,744 | 0.000000292 | 0.000000002 | 0.000000000 | 0.000000294 | 0.0004 |
| bridge | L1StandardBridge.depositETH (Ethereum) | 662,379 | - | - | - | 0.000097691 | 0.1417 |

## Inputs

- Unichain block 66505006, timestamp 1797253365: base fee 500000 wei, priority fee (median of that block, `eth_feeHistory`) 250000 wei.
- L1 fee parameters at that block: l1BaseFee 89098742 wei, blobBaseFee 4530217 wei, baseFeeScalar 2000, blobBaseFeeScalar 900000.
- Operator fee: `getOperatorFee(gasUsed)` at that block; L1Block operatorFeeScalar 0, operatorFeeConstant 0.
- Ethereum block 26628686, timestamp 1797253355: base fee 100080306 wei, priority fee (median of that block) 47404929 wei.
- ETH/USD $1450.78: Chainlink ETH / USD `0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419`, updated at 1797251003, read at Ethereum block 26628686.
- Bridge gas: `eth_estimateGas` of `depositETH(200000, 0x)` with 0.0001 ETH from the deployer on `0x81014F44b0a345033bB2b3B21C7a1A308B35fEeA` (developers.uniswap.org, Unichain contract addresses).
- L1 data fee of each fork transaction: `getL1Fee` on live Unichain at the block above, of the transaction's own fields (chain id, nonce, gas limit, to, value, data) as an unsigned EIP-1559 encoding with the live fees.

## Check of the L1 fee method against real receipts

Transaction `0xec6ed195244c49ba2f95e6f18a0498ddf46356c0cdf2e11f828e98adf6979fb0` (block 66504761, FastLZ 192 bytes signed, 127 unsigned), above the 100-byte floor:

| | wei |
| --- | ---: |
| `l1Fee` in its receipt | 732762881 |
| ported formula on the signed bytes | 732762881 |
| `getL1Fee` on the unsigned bytes, at its block | 748343554 |
| ported formula on the unsigned bytes + 68 | 748343554 |

The first two are equal and the last two are equal, to the wei. The estimator's error on that transaction is +2.126% (the furthest off of the sample). Over 50 recent transactions above the floor (blocks 66504757 to 66504799; 476 floor-priced ones skipped, since every size costs the same there) the port matched every receipt and the oracle to the wei. The estimator differed from the receipt on 50 of them, between -1.249% and +2.126%.

## L2 gas against the live node

First splitter deploy: fork receipt 4,701,415 gas; `eth_estimateGas` on live Unichain from the deployer address 4,739,895 (+0.818%, the estimate's overshoot: a node returns a limit that is enough, not the exact gas used).
