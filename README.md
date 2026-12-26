# CONFLUENCE

**Live site: https://confluence-app.vercel.app/**

A Uniswap v4 pool that blends its own liquidity with makers' 1inch Aqua strategies in one swap,
priced on-chain, never worse than the pool alone.

![Confluence's home page: one swap, fed by two waters](docs/site-home.png)

It is an unaudited prototype on Unichain, and its test tokens have no value.

## What you can do

- [Home](https://confluence-app.vercel.app/): a quote for one swap, from the live contracts, with no wallet.
- [Swap](https://confluence-app.vercel.app/swap): rehearse the real transaction, or send it from your wallet with free test tokens.
- [Activity](https://confluence-app.vercel.app/activity): every swap the pool has had, and who filled it.
- [Maker](https://confluence-app.vercel.app/maker): the maker's rules, fills and books.
- [X-ray](https://confluence-app.vercel.app/xray): one swap, call by call, until nothing is owed.
- [Lab](https://confluence-app.vercel.app/lab): change the amount, the pool and the makers, and have the real contracts check the split.
- [Docs](https://confluence-app.vercel.app/docs): how one swap works, on one page.

## How one swap works

1. You swap on an ordinary Uniswap v4 pool, with empty `hookData`.
2. Inside `beforeSwap`, the hook works out the best split between the pool and the registered makers.
3. For each maker's part it calls 1inch's `AquaSwapVMRouter`, and the maker pays from their own wallet.
4. The maker's guard, `BandGuardV2`, refuses a fill too far from the price the block opened at.
5. If a maker can't fill, the pool takes that part too.
6. The pool fills the rest, and you get one payment.

The same, drawn: [confluence-app.vercel.app/docs](https://confluence-app.vercel.app/docs).

```mermaid
flowchart TD
    T[Trader] --> U[Universal Router]
    U --> P[Uniswap v4 PoolManager]
    P -- beforeSwap --> H[ConfluenceHook]
    H -- asks for the split --> S[ConfluenceSplitter<br>ConfluenceSplitterOut]
    H -- each maker's part --> R[1inch AquaSwapVMRouter]
    R -- checks the price --> G[BandGuardV2]
    R --> A[1inch Aqua]
    A -- moves the tokens --> W[Maker's wallet]
```

## What has run

On 21 December 2026 a swap of 1,000 mUSDC, with empty `hookData`, went through Unichain's Universal Router
([the transaction](https://uniscan.xyz/tx/0x0bdc5396778975814804c9ced1e18a966bc0b54ebce0cb6d3a11922cf4251eb4)).
551.312543 mUSDC of it went to the maker.

| | mMUMB |
| --- | ---: |
| The pool alone would have given | 984.934194542570551127 |
| This swap gave | 991.549859869719173233 |
| The difference | 6.615665327148622106 |

The evidence:

- [the swap of 21 December, from its receipt](docs/evidence/p2-03-live-run.txt)
- [a claim from the faucet and swaps from the swap page](docs/evidence/p3-02-live.md)
- [the index behind Activity and Maker](docs/evidence/p3-03-index.md)
- [the data behind the X-ray and the lab](docs/evidence/p3-04-inside.md)

## On Unichain

Chain id 130.

| | Address |
| --- | --- |
| ConfluenceHook | [`0xb2921D8c278033538c5Bda5ED366e73C1de14088`](https://uniscan.xyz/address/0xb2921D8c278033538c5Bda5ED366e73C1de14088#code) |
| BandGuardV2 | [`0x417C6F66bAE642106d81926D22320F07CAd41FCc`](https://uniscan.xyz/address/0x417C6F66bAE642106d81926D22320F07CAd41FCc#code) |
| ConfluenceSplitter | [`0x42f341b4f3dD385fE091d949B6359765aB6bCCFa`](https://uniscan.xyz/address/0x42f341b4f3dD385fE091d949B6359765aB6bCCFa#code) |
| ConfluenceSplitterOut | [`0xb6Fce96d09668F8b27498975b30d828dE233c240`](https://uniscan.xyz/address/0xb6Fce96d09668F8b27498975b30d828dE233c240#code) |
| ConfluenceLens | [`0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476`](https://uniscan.xyz/address/0x8083b46Dd7F0ec0083A7464d5155A1f2582E3476#code) |
| mUSDC (test token, 6 decimals) | [`0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68`](https://uniscan.xyz/address/0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68) |
| mMUMB (test token, 18 decimals) | [`0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4`](https://uniscan.xyz/address/0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4) |
| Faucet | [`0x7866cc42c076D44be8e25c505e2d0F275e14bbA4`](https://uniscan.xyz/address/0x7866cc42c076D44be8e25c505e2d0F275e14bbA4) |
| Pool id | `0x5221a5866b6b4df5540522daf5b04607b3e5cc31808b8310e57757ad5823c263` |

The faucet's source is not yet verified on an explorer.

## Run it

You need Node 22, pnpm and Foundry. The site needs no key and no fork.

```bash
git clone --recurse-submodules https://github.com/Adityaraj-web/confluence.git
cd confluence
pnpm --dir web install --frozen-lockfile
pnpm --dir web dev
```

```bash
pnpm --dir web test    # the site's unit tests
```

The contract tests run on forks, so `.env` needs archive RPC URLs for Ethereum mainnet and Unichain.

```bash
cp .env.example .env    # then put your two RPC URLs in it
cd contracts
forge build
forge test -vvv
```

## Known limits

- No outside audit.
- Test tokens with no value.
- No owner: nobody can change, pause or repair the contracts.
- No fee-on-transfer tokens.
- A rival can push a small maker out for a block.
- A swap too big for the pool can lose the maker's part and stop short.
- A plain gas estimate can leave the maker out ([the gas rule](docs/GAS.md#5-your-gas-limit-do-not-use-eth_estimategas-alone-integrators-wallets-the-phase-3-ui)).

Every known risk: [docs/THREATS.md](docs/THREATS.md).

## Where things are

- [`contracts/`](contracts/): the contracts and their tests. `src/v1/` is the frozen hackathon code.
- [`reference/`](reference/): the Python model the maths is checked against.
- [`web/`](web/): the site.
- [`scripts/`](scripts/): v1's local demo, from the hackathon. `reference/sdk/` uses its packages.
- [`deployments/`](deployments/): what is on chain.
- [`docs/`](docs/): [design](docs/ARCHITECTURE.md), [gas](docs/GAS.md), [risks](docs/THREATS.md), [decisions](docs/DECISIONS.md) and [the log](docs/PROGRESS.md).
- [`FEEDBACK.md`](FEEDBACK.md): what we found building with Uniswap.

## AI, licence and credits

The code was written with Claude Code, one spec at a time: a plan approved before code,
tests shown failing before they pass, and each decision written down ([the rules](CLAUDE.md)).

[MIT licence](LICENSE), Copyright (c) 2026 Adityaraj Paul.

Built on Uniswap v4, 1inch Aqua and SwapVM (used as deployed, not modified), OpenZeppelin Contracts,
solidity-utils, forge-std, React, Vite, Tailwind and viem.

## Initially built at ETHGlobal Mumbai

5 to 7 November 2026, by **Adityaraj Paul and Ayush Bhowmick**.
v1 was a v4 hook that filled part of a swap from one maker's Aqua strategy, at a split worked out off-chain and passed in as a hint.
It was entered for the Uniswap “Build with Uniswap” and 1inch “Build an Aqua App” prizes.
The code, its README and its links are at the tag [`v1-hackathon`](https://github.com/Adityaraj-web/confluence/tree/v1-hackathon).
Thanks to the 1inch and Uniswap mentors at ETHGlobal Mumbai.

v2 is a solo continuation by Adityaraj.
