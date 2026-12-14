# P2-02: explorer verification

Written by `contracts/script/p202-verify.sh` (Blockscout). Settings: `--chain 130 --compiler-version 0.8.30 --num-of-optimizations 700 --via-ir --evm-version cancun --watch`.

| contract | address | Blockscout |
| --- | --- | --- |
| ConfluenceSplitter | `0x42f341b4f3dD385fE091d949B6359765aB6bCCFa` | verified |
| ConfluenceSplitterOut | `0xb6Fce96d09668F8b27498975b30d828dE233c240` | verified |
| ConfluenceHook | `0xb2921D8c278033538c5Bda5ED366e73C1de14088` | verified |
| BandGuardV2 | `0x417C6F66bAE642106d81926D22320F07CAd41FCc` | verified |
| ConfluenceLens | `0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476` | NOT verified |

## Not verified on Blockscout
- ConfluenceLens: Verifying on blockscout... Error: Failed to obtain contract ABI for 0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476  Context: - Response result is unexpectedly empty: status=0, message=Too many requests. Increase limits now at https://dev.blockscout.com 

## Notes (added by hand, Dec 14, 2026)
- Blockscout reports the four verified contracts as **partially** verified (`is_partially_verified`), not fully. All five
  live contracts equal the local build byte for byte, metadata trailer included, with immutables masked. Why Blockscout
  calls it partial has not been established.
- ConfluenceLens is **pending**: Blockscout's keyless rate limit refused the submission (`Too many requests`), so it was
  never compiled there. It is not a verification failure. Retry later (`contracts/script/p202-verify.sh` skips the four).
- Uniscan: not yet submitted; the owner runs those commands.
