# P3-02: the live claim and swaps

Written by `web/scripts/evidence.ts` at block 67,314,537; it read the chain and sent nothing. Adityaraj sent every
transaction from the trader `0x49Dd0D909d5a4172F501DF9D3338776Dc587E8AC`, on the Vercel preview, with Rabby.

The trader's nonce was 4 at block 67,313,000 and is 9 now (pending 9): the 5 below are all there are.

Rabby sent every swap with exactly the page's limit, which is G at the block the page read (the block the swap's
deadline names). G worked out at the block before inclusion, 0 to 13 blocks later, is within 1,040 gas of it, because
`eth_estimateGas` moves a little with the block. Claim and approve carry no G: the page leaves those limits to the wallet.
There was no mUSDC approval: the trader's maximum allowance to Permit2 dates from P2-03.

| # | what | target | transaction | gas limit | cost |
| --- | --- | --- | --- | ---: | ---: |
| 1 | claim 1000 mMUMB | faucet | `0xe56c8b44747c03888ce5704d9130f0b475151212314498bdf1c086da4e8a84fc` | 102,164 | 0.000000101987130824 ETH |
| 2 | approve mMUMB | mMUMB | `0xcd05bb5e9c25c9d484ddf96d2d22c9df41e7de198c7667b1398776984f46e27a` | 69,887 | 0.00000007042388141 ETH |
| 3 | swap, exact input: 1000 mMUMB for 1013.54925 mUSDC | Universal Router | `0xf2181a61a33f95c4b51f785194014bb7d1dc0cef45c555eb303d687b12ad75f6` | 2,589,046 | 0.000000658262699416 ETH |
| 4 | swap, exact input: 100 mUSDC for 98.564143070270425566 mMUMB | Universal Router | `0x51ceefa0e464b3f1c853893a5d4c50e1981cb4c8751eb6cfaa8e6de702e1b0df` | 2,547,625 | 0.00000059052990921 ETH |
| 5 | swap, exact output: 99.158270270542357561 mMUMB for 100 mUSDC | Universal Router | `0x28993ab80d5d82e56fcd24067581d172689bfd467949092c39f2b6563ca715a1` | 2,541,953 | 0.000000586671883652 ETH |

Total cost 0.000002007875504512 ETH.

## 1. claim 1000 mMUMB

Target: faucet `0x7866cc42c076d44be8e25c505e2d0f275e14bba4`.

- Transaction `0xe56c8b44747c03888ce5704d9130f0b475151212314498bdf1c086da4e8a84fc`, nonce 4, block 67,313,352, status 1.
- `claim()` on the faucet: 1000 mMUMB to the trader, the token `next()` named one block before.
- Cost: 0.000000101987130824 ETH (67,259 gas, L1 fee included).

## 2. approve mMUMB

Target: mMUMB `0xcf9df1427dff7e574e1454a4d2f0260030ee81f4`.

- Transaction `0xcd05bb5e9c25c9d484ddf96d2d22c9df41e7de198c7667b1398776984f46e27a`, nonce 5, block 67,313,468, status 1.
- `approve(Permit2, max)` on mMUMB.
- Cost: 0.00000007042388141 ETH (46,209 gas, L1 fee included).

## 3. swap, exact input: 1000 mMUMB for 1013.54925 mUSDC

Target: Universal Router `0xef740bf23acae26f6492b10de645d6b98dc8eaf3`.

- Transaction `0xf2181a61a33f95c4b51f785194014bb7d1dc0cef45c555eb303d687b12ad75f6`, nonce 6, block 67,313,523, status 1.
- `execute(0x0a10)`, with a Permit2 signature. The page's encoder gives the same 1508 bytes.
- Asked: exact input 1000 mMUMB, at least 1008.481503 mUSDC. The limit is 0.5% from the quoter at block 67,313,513.
- Paid 1000 mMUMB, got 1013.54925 mUSDC. From the maker 559.161453 mUSDC for 551.684470850724847965 mMUMB; from the pool 454.387797 mUSDC for 448.315529149275152035 mMUMB.
- Legs: FILLED.
- Quoter at the state the swap saw (block 67,313,522, run at block 67,313,523's time): 1013.54925 mUSDC; the swap's figure minus it: 0. No earlier log of this pool in block 67,313,523.
- Against the quote on screen (block 67,313,513): no difference.
- **Gas limit sent 2,589,046.** Used 436,279.

  | at block | estimate, as sent | estimate, no bound | `minHookGas` | G = max(first, `minHookGas` + second) | sent − G |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | 67,313,513 (read by the page) | 1,474,174 | 439,630 | 2,149,416 | 2,589,046 | 0 |
  | 67,313,522 (before) | 1,474,174 | 439,630 | 2,149,416 | 2,589,046 | 0 |

- No G was noted from the page for this one.
- Cost: 0.000000658262699416 ETH (436,279 gas, L1 fee included).

## 4. swap, exact input: 100 mUSDC for 98.564143070270425566 mMUMB

Target: Universal Router `0xef740bf23acae26f6492b10de645d6b98dc8eaf3`.

- Transaction `0x51ceefa0e464b3f1c853893a5d4c50e1981cb4c8751eb6cfaa8e6de702e1b0df`, nonce 7, block 67,313,592, status 1.
- `execute(0x10)`, with no signature. The page's encoder gives the same 1092 bytes.
- Asked: exact input 100 mUSDC, at least 98.071322354919073438 mMUMB. The limit is 0.5% from the quoter at block 67,313,582.
- Paid 100 mUSDC, got 98.564143070270425566 mMUMB. From the maker 54.711549449078621563 mMUMB for 55.508368 mUSDC; from the pool 43.852593621191804003 mMUMB for 44.491632 mUSDC.
- Legs: FILLED.
- Quoter at the state the swap saw (block 67,313,591, run at block 67,313,592's time): 98.564143070270425566 mMUMB; the swap's figure minus it: 0. No earlier log of this pool in block 67,313,592.
- Against the quote on screen (block 67,313,582): no difference.
- **Gas limit sent 2,547,625.** Used 391,890.

  | at block | estimate, as sent | estimate, no bound | `minHookGas` | G = max(first, `minHookGas` + second) | sent − G |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | 67,313,582 (read by the page) | 395,854 | 395,680 | 2,151,945 | 2,547,625 | 0 |
  | 67,313,591 (before) | 394,814 | 394,640 | 2,151,945 | 2,546,585 | 1,040 |

- G noted from the page: 2,547,625, the limit sent.
- Cost: 0.00000059052990921 ETH (391,890 gas, L1 fee included).

## 5. swap, exact output: 99.158270270542357561 mMUMB for 100 mUSDC

Target: Universal Router `0xef740bf23acae26f6492b10de645d6b98dc8eaf3`.

- Transaction `0x28993ab80d5d82e56fcd24067581d172689bfd467949092c39f2b6563ca715a1`, nonce 8, block 67,314,144, status 1.
- `execute(0x10)`, with no signature. The page's encoder gives the same 1092 bytes.
- Asked: exact output 100 mUSDC, at most 99.654061621895069348 mMUMB. The limit is 0.5% from the quoter at block 67,314,131.
- Paid 99.158270270542357561 mMUMB, got 100 mUSDC. From the maker 55.169246 mUSDC for 54.704849758251195933 mMUMB; from the pool 44.830754 mUSDC for 44.453420512291161628 mMUMB.
- Legs: FILLED.
- Quoter at the state the swap saw (block 67,314,143, run at block 67,314,144's time): 99.158270270542357561 mMUMB; the swap's figure minus it: 0. No earlier log of this pool in block 67,314,144.
- Against the quote on screen (block 67,314,131): no difference.
- **Gas limit sent 2,541,953.** Used 389,379.

  | at block | estimate, as sent | estimate, no bound | `minHookGas` | G = max(first, `minHookGas` + second) | sent − G |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | 67,314,131 (read by the page) | 393,266 | 393,402 | 2,148,551 | 2,541,953 | 0 |
  | 67,314,143 (before) | 393,130 | 393,265 | 2,148,551 | 2,541,816 | 137 |

- No G was noted from the page for this one.
- Cost: 0.000000586671883652 ETH (389,379 gas, L1 fee included).
