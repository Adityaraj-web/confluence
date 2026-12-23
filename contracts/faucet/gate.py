"""P3-02 go gate for the faucet deploy (nonces 22, 23, 24). Simulates the three transactions from the deployer on the
node's latest state, prices them at one block and prints GO or NO GO. Reads only. usage: go-gate.sh"""

import datetime
import glob
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../script/cost"))
import l1fee  # noqa: E402
from rpc import (CLAIMS, CLAIM_MUMB, CLAIM_USDC, ORACLE, cast, constructor_args, creation_code, deployments, die,  # noqa: E402
                 redact, rpc)

NONCE = 22
COST_LIMIT = 5 * 10**12  # 0.000005 ETH
OUT = os.environ.get("FAUCET_GATE_OUT", "../docs/evidence/p3-02-faucet-gate.md")
# Where forge could have left a sequence that `--resume` would send.
SAVED = ("broadcast-faucet", "cache-faucet", "broadcast/DeployFaucet.s.sol", "cache/DeployFaucet.s.sol")


def eth(wei):
    return f"{wei / 10**18:.12f}"


def main():
    build = subprocess.run(["forge", "build"], capture_output=True, text=True)
    if build.returncode != 0:
        die(f"forge build failed:\n{build.stdout[-1500:]}\n{build.stderr[-800:]}")

    d = deployments()
    deployer = d["deployer"]
    token0, token1 = d["demo"]["pool"]["currency0"], d["demo"]["pool"]["currency1"]
    block = rpc("eth_getBlockByNumber", "latest", False)
    number = int(block["number"], 16)
    checks = []

    def check(name, ok, detail):
        checks.append((name, ok, detail))

    check("chain is Unichain (130)", int(rpc("eth_chainId"), 16) == 130, "")
    latest = int(rpc("eth_getTransactionCount", deployer, "latest"), 16)
    pending = int(rpc("eth_getTransactionCount", deployer, "pending"), 16)
    check(f"deployer nonce is {NONCE}, latest and pending", latest == pending == NONCE, f"{latest}, {pending}")
    env = os.environ.get("DEPLOYER_ADDRESS")
    check("DEPLOYER_ADDRESS, if set, is the recorded deployer", not env or env.lower() == deployer.lower(), "")
    saved = [f for root in SAVED for f in glob.glob(f"{root}/**/run-*.json", recursive=True)]
    check("no saved sequence", not saved, ", ".join(saved))
    dirty = subprocess.run(["git", "status", "--porcelain", "--", "faucet", "foundry.toml", "../deployments"],
                           capture_output=True, text=True).stdout.strip()
    check("sources are committed", not dirty, dirty)

    faucet = cast("compute-address", deployer, "--nonce", str(NONCE)).split()[-1]
    data = creation_code() + constructor_args(d)[2:]
    txs = [
        ("deploy TestTokenFaucet", None, data),
        ("mint 1,000,000 mUSDC", token0, cast("calldata", "mint(address,uint256)", faucet, str(CLAIM_USDC * CLAIMS))),
        ("mint 1,000,000 mMUMB", token1, cast("calldata", "mint(address,uint256)", faucet, str(CLAIM_MUMB * CLAIMS))),
    ]
    calls = [{"from": deployer, "input": i, **({"to": t} if t else {})} for _, t, i in txs]
    calls.append({"from": deployer, "to": faucet, "input": cast("calldata", "next()")})
    for token in (token0, token1):
        calls.append({"from": deployer, "to": token, "input": cast("calldata", "balanceOf(address)", faucet)})
    results = rpc("eth_simulateV1", {"blockStateCalls": [{"calls": calls}], "validation": False},
                  block["number"])[0]["calls"]
    ran = all(r["status"] == "0x1" for r in results)
    check("the three transactions succeed in eth_simulateV1", ran,
          "" if ran else redact(str([r.get("error") for r in results if r["status"] != "0x1"])))
    if ran:
        answer = results[3]["returnData"]
        check("next() on the simulated faucet answers", answer[26:66].lower() in (token0[2:].lower(), token1[2:].lower()),
              "0x" + answer[26:66])
        check("it holds 1,000 claims of each",
              (int(results[4]["returnData"], 16), int(results[5]["returnData"], 16))
              == (CLAIM_USDC * CLAIMS, CLAIM_MUMB * CLAIMS), "")

    base = int(block["baseFeePerGas"], 16)
    tip = int(rpc("eth_maxPriorityFeePerGas"), 16)
    price = 2 * base + tip
    rows, total = [], 0
    for i, (label, to, payload) in enumerate(txs):
        gas = int(results[i]["gasUsed"], 16)
        if to is None:
            gas = max(gas, int(rpc("eth_estimateGas", {"from": deployer, "input": payload}, block["number"]), 16))
        unsigned = "0x" + l1fee.encode_1559(130, NONCE + i, tip, price, gas,
                                            bytes.fromhex(to[2:]) if to else b"", 0, bytes.fromhex(payload[2:])).hex()
        l1 = int(rpc("eth_call", {"to": ORACLE, "data": cast("calldata", "getL1Fee(bytes)", unsigned)},
                     block["number"]), 16)
        cost = gas * price + l1
        total += cost
        rows.append(f"| {label} | {NONCE + i} | {gas:,} | {eth(gas * price)} | {eth(l1)} | {eth(cost)} |")
    balance = int(rpc("eth_getBalance", deployer, block["number"]), 16)
    check("cost at 2 x base fee + tip, L1 fee included, is at most 0.000005 ETH", total <= COST_LIMIT, eth(total))
    check("balance is at least 3 x the cost", balance >= 3 * total, eth(balance))

    go = all(ok for _, ok, _ in checks)
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    text = "\n".join([
        "# P3-02: go gate for the faucet deploy", "",
        f"**{'GO' if go else 'NO GO'}** at block {number} ({now}). Written by `contracts/faucet/go-gate.sh`; "
        "it read the chain and sent nothing.", "",
        f"Faucet address if deployed at nonce {NONCE}: `{faucet}`. Deployer `{deployer}`.",
        f"Base fee {base} wei, priority fee {tip} wei, priced at {price} wei per gas.", "",
        "| check | result | |", "| --- | --- | --- |",
        *[f"| {n} | {'pass' if ok else 'FAIL'} | {info} |" for n, ok, info in checks], "",
        "| transaction | nonce | gas | L2 fee (ETH) | L1 fee (ETH) | total (ETH) |",
        "| --- | ---: | ---: | ---: | ---: | ---: |", *rows, f"| **total** | | | | | **{eth(total)}** |", "",
    ])
    text = redact(text)
    with open(OUT, "w") as f:
        f.write(text)
    print(text)
    print(f"{'GO' if go else 'NO GO'}: {OUT}")
    sys.exit(0 if go else 1)


if __name__ == "__main__":
    main()
