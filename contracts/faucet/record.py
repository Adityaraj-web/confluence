"""P3-02: records the deployed faucet in deployments/unichain.json as `demo.faucet`, from its three transactions.
Everything is read back from the chain. Reads only: sends nothing.

usage (from contracts/):  FOUNDRY_PROFILE=faucet python3 -I faucet/record.py <deployTx> <mintUsdcTx> <mintMumbTx>
env: UNICHAIN_RPC_URL; FAUCET_GATE_RPC and FAUCET_RECORD_OUT point a rehearsal elsewhere."""

import glob
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rpc import (CLAIMS, CLAIM_MUMB, CLAIM_USDC, DEPLOYMENTS, NODE, balance_of, cast, constructor_args,  # noqa: E402
                 creation_code, deployments, die, next_call, rpc)

OUT = os.environ.get("FAUCET_RECORD_OUT", DEPLOYMENTS)


def main(hashes):
    if len(hashes) != 3:
        die(__doc__)
    # A log holding the node's URL would put a key in the repo.
    for log in glob.glob("broadcast-faucet/logs/*.log"):
        with open(log, errors="replace") as f:
            if NODE in f.read():
                die(f"{log} contains the RPC URL; run faucet/check-log.sh first")

    d = deployments()
    deployer = d["deployer"]
    token0, token1 = d["demo"]["pool"]["currency0"], d["demo"]["pool"]["currency1"]
    txs, receipts = [], []
    for i, h in enumerate(hashes):
        tx, receipt = rpc("eth_getTransactionByHash", h), rpc("eth_getTransactionReceipt", h)
        if not tx or not receipt:
            die(f"no transaction {h}")
        if receipt["status"] != "0x1":
            die(f"{h} failed on chain")
        if tx["from"].lower() != deployer.lower() or int(tx["nonce"], 16) != 22 + i:
            die(f"{h} is not the deployer's nonce {22 + i}")
        txs.append(tx)
        receipts.append(receipt)

    args = constructor_args(d)
    if txs[0]["to"] is not None or txs[0]["input"].lower() != (creation_code() + args[2:]).lower():
        die("the first transaction is not this faucet's creation code and arguments")
    faucet = cast("to-check-sum-address", receipts[0]["contractAddress"])
    for tx, token, amount in ((txs[1], token0, CLAIM_USDC * CLAIMS), (txs[2], token1, CLAIM_MUMB * CLAIMS)):
        if tx["to"].lower() != token.lower() or tx["input"] != cast("calldata", "mint(address,uint256)", faucet, str(amount)):
            die(f"{tx['hash']} is not the mint of {amount} to the faucet")
    token, amount = next_call(faucet)
    if token.lower() not in (token0.lower(), token1.lower()):
        die("next() does not name a pool token")
    held = balance_of(token0, faucet), balance_of(token1, faucet)

    commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip()
    d["demo"]["faucet"] = {
        "address": faucet,
        "tx": hashes[0],
        "block": int(receipts[0]["blockNumber"], 16),
        "nonce": 22,
        "runCommit": commit,
        "constructorArgs": args,
        "amounts": {"mUSDC": CLAIM_USDC, "mMUMB": CLAIM_MUMB},
        "mints": [{"tx": h, "block": int(r["blockNumber"], 16), "nonce": 23 + i}
                  for i, (h, r) in enumerate(zip(hashes[1:], receipts[1:]))],
        "blockscout": f"https://unichain.blockscout.com/address/{faucet}?tab=contract",
        "uniscan": f"https://uniscan.xyz/address/{faucet}#code",
    }
    with open(OUT, "w") as f:
        f.write(json.dumps(d, indent=2) + "\n")
    print(f"faucet {faucet}; holds {held[0]} mUSDC (raw) and {held[1]} mMUMB (wei); next gives {amount} of {token}")
    print(f"wrote demo.faucet to {OUT}")


if __name__ == "__main__":
    main(sys.argv[1:])
