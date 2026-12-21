# P2-03: explorer verification of the two test tokens

Written by `contracts/script/p203-verify.sh` (Blockscout). Settings, read from the artifact's metadata: `--chain 130 --compiler-version 0.8.30+commit.73712a01 --num-of-optimizations 700 --via-ir --evm-version cancun --watch`.

| token | address | Blockscout |
| --- | --- | --- |
| mUSDC | `0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68` | verified |
| mMUMB | `0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4` | verified |

## As found after the script (added by hand; not forge-verified by Claude Code, D-56)

- Blockscout: both tokens `is_verified` true and `is_partially_verified` true (read from its API on Dec 21).
- Uniscan (Adityaraj): forge answered "already verified. Skipping verification" for both; its pages show **Exact Match** for both tokens (compiler 0.8.30+commit.73712a01, 700 runs, cancun), as Adityaraj reported.
- Sourcify (jobs from Adityaraj's forge run): `ddf704e8-a9f6-4909-b7a9-0e081ae65756` (mUSDC) and `ed70a4fe-dbf8-4eb5-818c-22d1be7882c6` (mMUMB) both completed with `already_verified`, match fields null.
