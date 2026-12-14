"""P2-02: writes deployments/unichain.json and the real-cost evidence from the broadcast file and the chain.

Reads only. Stops if a receipt did not succeed, or if the deployer's balance change over the deploy blocks is not
the sum of the fees, unless every difference is an incoming transfer it can name.

usage: p202_record.py BROADCAST_JSON OUT_JSON OUT_MD MAIN_COMMIT COMPILER [GATE_JSON]
The node is read from $P202_NODE.
"""

import json
import os
import subprocess
import sys
import urllib.request

FACTORY = "0x4e59b44847b379578588920cA78FbF26c0B4956C"
ORACLE = "0x420000000000000000000000000000000000000F"
NAMES = ["splitter", "splitterOut", "hook", "lens"]
CONTRACTS = {"splitter": "ConfluenceSplitter", "splitterOut": "ConfluenceSplitterOut", "hook": "ConfluenceHook",
             "bandGuard": "BandGuardV2", "lens": "ConfluenceLens"}
P201 = {"splitter": "create ConfluenceSplitter", "splitterOut": "create ConfluenceSplitterOut",
        "hook": "CREATE2 factory: ConfluenceHook", "lens": "create ConfluenceLens"}


def die(msg):
    sys.exit(f"p202-record: {msg}")


def rpc(method, *params):
    req = urllib.request.Request(
        os.environ["P202_NODE"],
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": list(params)}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "p202-record"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        body = json.load(r)
    if "error" in body:
        die(f"{method}: {body['error']}")
    return body["result"]


def cast(*args):
    return subprocess.run(["cast", *args], check=True, capture_output=True, text=True).stdout.strip()


def balance(who, block):
    return int(rpc("eth_getBalance", who, hex(block)), 16)


def named_transfers(who, block):
    """Direct value transfers and deposit mints to `who` in one block."""
    found = []
    for t in rpc("eth_getBlockByNumber", hex(block), True)["transactions"]:
        if (t.get("to") or "").lower() != who.lower():
            continue
        wei = int(t.get("value", "0x0"), 16)
        if int(t.get("type", "0x0"), 16) == 126:
            wei = max(wei, int(t.get("mint") or "0x0", 16))
        if wei:
            found.append({"block": block, "tx": t["hash"], "from": t["from"], "wei": wei})
    return found


def unexplained(who, lo, hi, fees):
    """Incoming transfers in (lo, hi]. Outgoing is all ours (the nonce says so), so every difference is incoming and
    bisection cannot cancel one against another."""
    diff = balance(who, hi) - balance(who, lo) + sum(f for b, f in fees if lo < b <= hi)
    if diff == 0:
        return []
    if diff < 0:
        die(f"{-diff} wei left the deployer in blocks {lo + 1}..{hi} beyond the fees")
    if hi - lo > 1:
        mid = (lo + hi) // 2
        return unexplained(who, lo, mid, fees) + unexplained(who, mid, hi, fees)
    found = named_transfers(who, hi)
    named = sum(t["wei"] for t in found)
    if named != diff:
        die(f"block {hi}: {diff} wei arrived, direct transfers explain {named}; stop and find the rest")
    return found


def p201_predictions():
    rows = {}
    with open("../docs/evidence/p2-01-cost.md") as f:
        for line in f:
            cell = [c.strip() for c in line.split("|")]
            if len(cell) > 8 and cell[1] == "deploy":
                rows[cell[2]] = round(float(cell[7]) * 10**18)
    return {n: rows[label] for n, label in P201.items()}


def eth(wei):
    return f"{wei / 10**18:.9f}"


def main(run_path, out_json, out_md, main_commit, compiler, gate_path=None):
    with open(run_path) as f:
        run = json.load(f)
    sent = run["transactions"]
    if len(sent) != 4:
        die(f"expected 4 transactions in {run_path}, found {len(sent)}")
    receipts, txs = [], []
    for t in sent:
        r = rpc("eth_getTransactionReceipt", t["hash"])
        if r is None:
            die(f"no receipt for {t['hash']}")
        if int(r["status"], 16) != 1:
            die(f"{t['hash']} failed")
        receipts.append(r)
        txs.append(rpc("eth_getTransactionByHash", t["hash"]))

    deployer = cast("to-check-sum-address", txs[0]["from"])
    start = int(txs[0]["nonce"], 16)
    if [int(t["nonce"], 16) for t in txs] != list(range(start, start + 4)):
        die("the four nonces are not consecutive")
    blocks = [int(r["blockNumber"], 16) for r in receipts]
    if blocks != sorted(blocks):
        die("blocks out of order")
    end_nonce = int(rpc("eth_getTransactionCount", deployer, hex(blocks[-1])), 16)
    if end_nonce != start + 4:
        die(f"the deployer's nonce at block {blocks[-1]} is {end_nonce}, not {start + 4}")

    address = {}
    for name, t, r in zip(NAMES, sent, receipts):
        address[name] = cast("to-check-sum-address", r["contractAddress"] or t["contractAddress"])
    guard = rpc("eth_call", {"to": address["hook"], "data": cast("sig", "bandGuard()")}, hex(blocks[-1]))
    address["bandGuard"] = cast("to-check-sum-address", "0x" + guard[-40:])

    salt = txs[2]["input"][:66]
    hook_args = cast("abi-encode", "f(address,address,address)", "0x1F98400000000000000000000000000000000004",
                     address["splitter"], address["splitterOut"])

    contracts = {}
    for name in ["splitter", "splitterOut", "hook", "bandGuard", "lens"]:
        i = NAMES.index("hook" if name == "bandGuard" else name)
        a = address[name]
        contracts[name] = {
            "name": CONTRACTS[name],
            "address": a,
            "tx": sent[i]["hash"],
            "block": blocks[i],
            "creator": {"hook": FACTORY, "bandGuard": address["hook"]}.get(name, deployer),
            "constructorArgs": hook_args if name == "hook" else "0x",
            "blockscout": f"https://unichain.blockscout.com/address/{a}?tab=contract",
            "uniscan": f"https://uniscan.xyz/address/{a}#code",
        }
    record = {
        "chainId": int(rpc("eth_chainId"), 16),
        "deployer": deployer,
        "startNonce": start,
        "salt": salt,
        "create2Factory": FACTORY,
        "checkBlock": blocks[-1],
        "compiler": json.loads(compiler),
        "mainCommit": main_commit,
        "deployCommit": run.get("commit"),
        "contracts": contracts,
    }

    # Real cost, per transaction, and the balance check.
    cost = []
    for name, r, b in zip(NAMES, receipts, blocks):
        used = int(r["gasUsed"], 16)
        l2 = used * int(r["effectiveGasPrice"], 16)
        l1 = int(r.get("l1Fee") or "0x0", 16)
        data = cast("calldata", "getOperatorFee(uint256)", str(used))
        op = int(rpc("eth_call", {"to": ORACLE, "data": data}, hex(b)), 16)
        cost.append({"name": name, "block": b, "gasUsed": used, "l2": l2, "l1": l1, "op": op, "total": l2 + l1 + op})

    lo, hi = blocks[0] - 1, blocks[-1]
    fees = [(c["block"], c["total"]) for c in cost]
    total = sum(c["total"] for c in cost)
    before, after = balance(deployer, lo), balance(deployer, hi)
    incoming = [] if before - after == total else unexplained(deployer, lo, hi, fees)
    if before - after + sum(t["wei"] for t in incoming) != total:
        die(f"balance change {before - after} plus incoming does not equal the fees {total}")

    p201 = p201_predictions()
    gate = None
    if gate_path and os.path.exists(gate_path):
        with open(gate_path) as f:
            gate = json.load(f)["predicted"]

    lines = [
        "# P2-02: real cost of the deploy",
        "",
        "Written by `contracts/script/p202-record.sh`. Fees are from the receipts (L2 = gas used x effective gas price,",
        "L1 = `l1Fee`, operator = `getOperatorFee`). Nothing was sent by this script.",
        "",
        "| contract | gas used | L2 fee | L1 fee | operator | total (ETH) | P2-01 | diff | go gate | diff |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]

    def versus(actual, predicted):
        if predicted is None:
            return "-", "-"
        d = (actual - predicted) / predicted * 100
        return eth(predicted), f"{d:+.1f}%" + (" (over 10%)" if abs(d) > 10 else "")

    for c in cost:
        a, b = versus(c["total"], p201[c["name"]])
        g, h = versus(c["total"], gate and gate[c["name"]])
        lines.append(f"| {c['name']} | {c['gasUsed']:,} | {eth(c['l2'])} | {eth(c['l1'])} | {eth(c['op'])} "
                     f"| {eth(c['total'])} | {a} | {b} | {g} | {h} |")
    a, b = versus(total, sum(p201.values()))
    g, h = versus(total, gate and sum(gate[n] for n in NAMES))
    lines.append(f"| **total** | | | | | **{eth(total)}** | {a} | {b} | {g} | {h} |")
    lines += ["", "## Balance check",
              f"Deployer balance at block {lo}: {before} wei; at block {hi}: {after} wei.",
              f"Fees: {total} wei. Incoming transfers: {sum(t['wei'] for t in incoming)} wei. "
              f"Balance change + incoming = fees, to the wei."]
    for t in incoming:
        lines.append(f"- incoming {t['wei']} wei from `{t['from']}` in block {t['block']}, tx `{t['tx']}`")

    with open(out_json, "w") as f:
        json.dump(record, f, indent=2)
        f.write("\n")
    with open(out_md, "w") as f:
        f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
