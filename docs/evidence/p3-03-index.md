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

## Slow endpoints (D-122)
**Before D-122.** Of seven full `test:live` runs, three passed and four failed one or two tests. In the three failing runs whose output was kept, each failure was the walk on Tenderly alone, with a request unanswered in 6 s. The fourth has no output, so its cause is not known.

**After D-122**, the full suite twenty times in a row, every output in `p3-03-live-runs/`:

| Runs | Code | Passed all 22 | Failed one test |
| --- | --- | ---: | ---: |
| 01 to 10 | `cda22ee` | 9 | 1 (run 02) |
| 11 to 20 | `9b6f6dd` | 7 | 3 (runs 12, 17, 19) |

All four failures are a request unanswered in time. None is a wrong answer, a missing log or a disagreement.

| Run | Test | What did not answer |
| --- | --- | --- |
| 02 | P3-02 rehearsal, drpc | `eth_blockNumber` |
| 12 | P3-02 rehearsal, publicnode | the quoter's `eth_call` |
| 17 | P3-02 rehearsal, drpc | the quoter's `eth_call` |
| 19 | P3-03 walk, Tenderly | the bitmap's `eth_call` |

- **Resumes:** nine, in seven runs (six on Tenderly, three on drpc). No walk that was resumed failed to finish.
- **Not only Tenderly:** drpc and publicnode left requests unanswered too.
- **A failed bitmap read is not covered.** It does not stop the walk: the row is shown with no pool-alone figure, as the spec says, so there is nothing to resume, and the row then differs from the record's in `clean`. Seen twice: run 19 (no answer) and a trial before the runs (Tenderly, HTTP 429, `trial-429.txt`).
- **Runs 01 to 10 lack some fault lines.** The test's printing threw on a request with no params (`eth_blockNumber`). After a timeout only the line was lost; after a 429, a 5xx or a dropped connection the thrown error would have replaced the real one and stopped the resume. No walk test failed in those runs. Fixed, with tests, in `9b6f6dd`.

150 reads of the hook's slot at old blocks, one at a time, taken before the runs:

| Endpoint | Median | 99th | Over 6 s |
| --- | ---: | ---: | ---: |
| unichain.drpc.org | 200 ms | 832 ms | 0 |
| mainnet.unichain.org | 293 ms | 1,003 ms | 0 |
| gateway.tenderly.co | 355 ms | 10,574 ms | 2 (one past 20 s) |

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
- Unit: 320 pass (201 before C1). The new ones were run red first, except two store tests added after the store (undoing each fix makes them fail) and two of D-122's cases (the 429 with an error body, and the params case of the printing).
- Live, read-only: 22 tests. 16 of 20 full runs pass all of them; the other four each fail one on a slow endpoint (above).
- Browser: 100 of 100 pass, on the build with the stub. Not run again for D-122: no page imports what changed.
- `git diff main --stat -- contracts scripts deployments reference`: empty. No forge run.

## After the review (D-123)
Five fixes, each red first. `history --full` afterwards: 13 events, the six rows and `demo` unchanged (only `readAt` differs); walk and scan agree on 6 swaps from 66532630 to 67365464; the books add up. One live run: 22 of 22, no faults (`p3-03-live-runs/run-21-review.txt`). Unit tests: 328.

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
