# P3-02: explorer verification of the faucet

Written by `contracts/faucet/verify.sh`. Settings, read from the artifact's metadata: `--chain 130 --compiler-version 0.8.30+commit.73712a01 --num-of-optimizations 700 --via-ir --evm-version cancun`.

| address | Blockscout |
| --- | --- |
| `0x7866cc42c076D44be8e25c505e2d0F275e14bbA4` | status unreadable |

Not submitted: Blockscout's API answered with a Cloudflare browser challenge. Submit in a browser instead:
upload `contracts/out-faucet/standard-input.json` as standard JSON input, compiler and settings as above.
