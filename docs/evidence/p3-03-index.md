# P3-03 C1: the index

24 December 2026. Data only: no page code. Everything here was read from Unichain; nothing was signed or sent.

## What was built
- `web/src/log/`: `anchor.ts`, `row.ts`, `alone.ts`, `sums.ts`, `words.ts`, `walk.ts`, `store.ts`.
- `web/scripts/history.ts`: continues the record (`--full` starts at the hook's deploy block), adds `pool`, `makers`, `registry`, `times`, `opened` and the clean-ticks verdict, and refuses to write unless the walk and the log scan give the same swap blocks.
- viem's offchain lookup is left out of every bundle (D-108); `budget.ts` fails a build that holds it.

## The walk, on each endpoint alone
From the head to the pool's start, with nothing known (`pnpm --dir web run test:live`):

| Endpoint | Swap blocks | Requests | Seconds | With nothing new |
| --- | ---: | ---: | ---: | ---: |
| unichain.drpc.org | 6 | 24 | 4.4 | 2 requests |
| mainnet.unichain.org | 6 | 24 | 7.4 | 2 requests |
| gateway.tenderly.co | 6 | 24 | 19.7 | 2 requests |

- Each gave the record's rows, figure for figure.
- 24 requests: the head, its word, two a block, and two bitmap reads for each of the five blocks with a filled leg. The page adds one `strategiesOf` on load.
- The table is one run. Read the seconds as rough.

## Tenderly is sometimes slow to answer (open)
Of seven full `test:live` runs, three passed and four failed one or two tests. In the three failing runs whose output was kept, each failure was Tenderly alone: a request with no answer in the walk's 6 s, so the walk on that one endpoint ended as `failed`. No wrong answer and no disagreement with the scan was seen.

150 reads of the hook's slot at old blocks, one at a time:

| Endpoint | Median | 99th | Over 6 s |
| --- | ---: | ---: | ---: |
| unichain.drpc.org | 200 ms | 832 ms | 0 |
| mainnet.unichain.org | 293 ms | 1,003 ms | 0 |
| gateway.tenderly.co | 355 ms | 10,574 ms | 2 (one past 20 s) |

The page asks Tenderly only after the other two have failed, and the next look goes on where the walk stopped. The test and the timeout are unchanged.

## Walk against log scan
`pnpm --dir web history` (a full run, since the old record had none of the new fields):

```
walk and scan agree: 6 swap blocks from 66532630 to 67357540
books of 0xe4B6175C1549A20c57919c0EC776f50907FC61DD: they add up to the last digit
wrote src/data/history.json: 13 events, 6 swaps, read at block 67357540
```

The 13 events, less the new `pool` key, and `demo` are what they were.

## The pool alone against the Lens
0 wei apart in every case:
- the five live swaps with a leg, against the Lens one block before (live, and as fixtures);
- six quotes across tick 276,420 going up and four across 276,480 going down (`test/fixtures/alone.json`; for the downward ones the pool's price was moved inside the `eth_call` only).

One step over the whole position, as the spec first had it, is off by about 5 × 10¹¹ wei across 276,420 (D-109).

## The books
At block 67358026 the maker holds what its starting balances and the recorded fills give, in both tokens, to the last digit.

## Sizes (JavaScript, gzip)
| | Home (146,000) | `/swap` (185,000) |
| --- | ---: | ---: |
| before the stub | 144,614 | 157,219 |
| with the stub | 141,455 | 154,071 |

The record: 9,671 B, 1,922 B gzipped (limit 60,000; it was 1,616 B before the new fields).

## Tests
- Unit: 302 pass (201 before). The new ones were run red first, for want of the modules, except two store tests added after the store; undoing each fix makes them fail.
- Live, read-only: 22 tests; the walk on Tenderly alone fails at times (above), the rest pass.
- Browser: 100 of 100 pass, on the build with the stub.
- `git diff main --stat -- contracts scripts deployments reference`: empty. No forge run.

## Mutations
Each applied, the unit suite run, the file restored:

| Mutation | Tests failed |
| --- | ---: |
| `lastBlock` read from the wrong bits | 28 |
| the walk starting at `b` instead of `b - 1` | 21 |
| the two streams swapped (the two figures on the water) | 1 |
| fees left out of the pool alone | 13 |
| one row dropped from the books | 4 |
| no step at the word edge | 6 |
| the bitmap ignored | 3 |

The river's own two streams are C2's.

## Found while building
- The store first showed new rows only when the whole walk had ended. The spec says they show as found; the first tests did not cover it. Two tests added.
- A later walk keeps the last complete totals while it reads (D-121).
- The hook writes one leg per registered slot, so "No maker yet/then" is exactly an empty `legs`.
