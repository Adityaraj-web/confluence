# P2-02: explorer verification

Written by `contracts/script/p202-verify.sh` (Blockscout). Settings: `--chain 130 --compiler-version 0.8.30 --num-of-optimizations 700 --via-ir --evm-version cancun --watch`.

| contract | address | Blockscout |
| --- | --- | --- |
| ConfluenceSplitter | `0x42f341b4f3dD385fE091d949B6359765aB6bCCFa` | verified |
| ConfluenceSplitterOut | `0xb6Fce96d09668F8b27498975b30d828dE233c240` | verified |
| ConfluenceHook | `0xb2921D8c278033538c5Bda5ED366e73C1de14088` | verified |
| BandGuardV2 | `0x417C6F66bAE642106d81926D22320F07CAd41FCc` | verified |
| ConfluenceLens | `0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476` | verified |

## Notes (added by hand, Dec 14, 2026; rerunning the script rewrites this file)
- Blockscout's four first verifications were submitted by the script; the Lens was refused several times with `Too many
  requests` and passed on a later retry. All five are `is_partially_verified`: code identical, metadata remappings differ
  (D-54).
- Sourcify (submitted by the owner's forge runs; job ids not recorded here): all five read `match` on
  `https://sourcify.dev/server/v2/contract/130/<address>`, checked read-only.
- Uniscan: all five verified, as reported by the owner (four already were; Lens GUID
  `zagnt2iic7alyxpwvcxeph5afxudwacydrazytiuacei2ullrb`). Its pages give a script nothing to read, so this was not
  checked independently.
