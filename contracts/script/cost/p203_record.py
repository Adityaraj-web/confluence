"""P2-03: writes the `demo` object of deployments/unichain.json, the live-run evidence and the real-cost table from the
broadcast files, forge's logs and the chain. Reads only. Stops if a receipt did not succeed, a swap leg is not FILLED,
a gas limit is not the D-55 formula, or a balance does not close to the wei.

usage: p203_record.py SETUP_RUN EXACTIN_RUN EXACTOUT_RUN LOGS_DIR OUT_JSON OUT_EVIDENCE OUT_COST
env:   P203_NODE (rpc), P203_FUNDING_TX, P203_BASE (default ../deployments/unichain.json),
       P203_POOL_SHARE_FLOOR (D-55, default 0), P203_GATE_DIR (default ../docs/evidence)
"""

import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("P202_NODE", os.environ.get("P203_NODE", ""))
import p202_record as p2  # noqa: E402

PM = "0x1F98400000000000000000000000000000000004"
POSITION_MANAGER = "0x4529A01c7A0410167c5740C487A8DE60232617bf"
ROUTER = "0xEf740bf23aCaE26f6492B10de645D6B98dC8Eaf3"
ORACLE = "0x420000000000000000000000000000000000000F"
TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
HOOK_GATE = 1_290_000
SETUP_TXS = 19
I = {"usdc": 0, "mumb": 1, "init": 5, "liquidity": 10, "seed": 12, "ship": 15, "register": 16}
UNICHAIN_EXPLORER = "https://uniscan.xyz/tx/"
BLOCKSCOUT = "https://unichain.blockscout.com/tx/"


def die(msg):
    sys.exit(f"p203-record: {msg}")


def cast(*args):
    return subprocess.run(["cast", *args], check=True, capture_output=True, text=True).stdout.strip()


def sint(word):
    v = int(word, 16)
    return v - (1 << 256) if v >= (1 << 255) else v


def eth(wei):
    return f"{wei / 10**18:.9f}"


def zero_addr():
    return "0x" + "00" * 20


class Tx:
    """One broadcast transaction with the chain's own view of it."""

    def __init__(self, entry, label):
        h = entry["hash"]
        self.hash = h
        t = p2.rpc("eth_getTransactionByHash", h)
        r = p2.rpc("eth_getTransactionReceipt", h)
        if t is None or r is None:
            die(f"{h}: not on chain")
        if int(r["status"], 16) != 1:
            die(f"{h} ({label}) failed: status {r['status']}")
        self.label = label
        self.sender = cast("to-check-sum-address", t["from"])
        self.nonce = int(t["nonce"], 16)
        self.to = cast("to-check-sum-address", t["to"]) if t.get("to") else zero_addr()
        self.value = int(t.get("value", "0x0"), 16)
        self.gas = int(t["gas"], 16)
        self.block = int(r["blockNumber"], 16)
        self.used = int(r["gasUsed"], 16)
        self.price = int(r["effectiveGasPrice"], 16)
        self.l1 = int(r.get("l1Fee") or "0x0", 16)
        data = cast("calldata", "getOperatorFee(uint256)", str(self.used))
        self.op = int(p2.rpc("eth_call", {"to": ORACLE, "data": data}, hex(self.block)), 16)
        self.fee = self.used * self.price + self.l1 + self.op
        self.receipt = r
        self.created = r.get("contractAddress")

    def logs(self, address, topic0):
        return [l for l in self.receipt["logs"] if l["address"].lower() == address.lower() and l["topics"][0].lower() == topic0.lower()]


def label_of(entry):
    fn = (entry.get("function") or "").split("(")[0]
    who = entry.get("contractName") or entry.get("contractAddress") or ""
    return f"{who}.{fn}" if fn else f"create {who}"


def logged(path, label):
    """The last number printed after `label` in forge's captured stdout."""
    found = None
    for line in open(path):
        m = re.search(re.escape(label) + r"\s+(\d+)\s*$", line)
        if m:
            found = int(m.group(1))
    if found is None:
        die(f"{path}: no '{label}'")
    return found


def swap_event(tx, hook, topic0):
    logs = tx.logs(hook, topic0)
    if len(logs) != 1:
        die(f"{tx.hash}: expected one ConfluenceSwap from the hook, found {len(logs)}")
    d = logs[0]["data"]
    w = [d[2 + 64 * i: 2 + 64 * (i + 1)] for i in range((len(d) - 2) // 64)]
    at = int(w[8], 16) // 32
    n = int(w[at], 16)
    legs = []
    for i in range(n):
        x = w[at + 1 + 4 * i: at + 5 + 4 * i]
        legs.append({"hash": "0x" + x[0], "in": int(x[1], 16), "out": int(x[2], 16), "status": int(x[3], 16)})
    return {"zeroForOne": int(w[0], 16) == 1, "exactIn": int(w[1], 16) == 1, "amountSpecified": sint(w[2]),
            "snapTick": sint(w[3]), "emaTick": sint(w[4]), "sqrtPriceX96": int(w[5], 16), "liquidity": int(w[6], 16),
            "swapFee": int(w[7], 16), "legs": legs}


def main(setup_run, in_run, out_run, logs_dir, out_json, out_ev, out_cost):
    node = os.environ["P203_NODE"]
    os.environ["P202_NODE"] = node
    funding_hash = os.environ.get("P203_FUNDING_TX") or die("P203_FUNDING_TX is not set")
    floor = int(os.environ.get("P203_POOL_SHARE_FLOOR", "0"))
    gate_dir = os.environ.get("P203_GATE_DIR", "../docs/evidence")
    base = json.load(open(os.environ.get("P203_BASE", "../deployments/unichain.json")))
    hook = base["contracts"]["hook"]["address"]
    topic0 = cast("keccak", "ConfluenceSwap(bytes32,bool,bool,int256,int24,int24,uint160,uint128,uint24,(bytes32,uint256,uint256,uint8)[])")

    setup_entries = json.load(open(setup_run))["transactions"]
    if len(setup_entries) != SETUP_TXS:
        die(f"{setup_run}: expected {SETUP_TXS} transactions, found {len(setup_entries)}")
    setup = [Tx(e, label_of(e)) for e in setup_entries]
    funding = Tx({"hash": funding_hash}, "funding transfer")
    swaps = {}
    for mode, path in (("exactIn", in_run), ("exactOut", out_run)):
        entries = json.load(open(path))["transactions"]
        if len(entries) != 1:
            die(f"{path}: expected 1 transaction, found {len(entries)}")
        swaps[mode] = Tx(entries[0], f"UniversalRouter.execute ({mode})")

    deployer = setup[0].sender
    trader = swaps["exactIn"].sender
    if swaps["exactOut"].sender != trader or setup[-1].sender != trader or setup[-2].sender != trader:
        die("the trader's transactions are not all from one account")
    if funding.sender != deployer or funding.to != trader or funding.value == 0:
        die("the funding transfer is not deployer -> trader with a value")
    d_txs = [funding] + setup[:-2]
    if [t.nonce for t in d_txs] != list(range(d_txs[0].nonce, d_txs[0].nonce + len(d_txs))) or any(t.sender != deployer for t in d_txs):
        die("the deployer's nonces are not consecutive from the funding transfer")
    t_txs = setup[-2:] + [swaps["exactIn"], swaps["exactOut"]]
    if [t.nonce for t in t_txs] != list(range(t_txs[0].nonce, t_txs[0].nonce + 4)):
        die("the trader's four nonces are not consecutive")
    order = [funding.block, setup[0].block, setup[I["init"]].block, setup[I["liquidity"]].block, setup[I["seed"]].block,
             setup[I["register"]].block, swaps["exactIn"].block, swaps["exactOut"].block]
    if order != sorted(order) or not (setup[I["init"]].block < setup[I["liquidity"]].block < setup[I["seed"]].block
                                      < setup[I["register"]].block < swaps["exactIn"].block < swaps["exactOut"].block):
        die(f"blocks out of order: {order}")
    check_block = swaps["exactOut"].block

    # ---- tokens
    def token(i, expect_dec):
        t = setup[i]
        addr = cast("to-check-sum-address", t.created)
        name = cast("call", addr, "name()(string)", "--rpc-url", node, "--block", str(check_block)).strip('"')
        sym = cast("call", addr, "symbol()(string)", "--rpc-url", node, "--block", str(check_block)).strip('"')
        dec = int(cast("call", addr, "decimals()(uint8)", "--rpc-url", node, "--block", str(check_block)).split()[0])
        if dec != expect_dec:
            die(f"{addr}: decimals {dec}")
        return {"address": addr, "tx": t.hash, "block": t.block, "nonce": t.nonce, "name": name, "symbol": sym,
                "decimals": dec, "constructorArgs": cast("abi-encode", "f(string,string,uint8)", name, sym, str(dec)),
                "blockscout": f"https://unichain.blockscout.com/address/{addr}?tab=contract",
                "uniscan": f"https://uniscan.xyz/address/{addr}#code"}

    usdc, mumb = token(I["usdc"], 6), token(I["mumb"], 18)

    # ---- the pool
    init = setup[I["init"]]
    init_logs = [l for l in init.receipt["logs"] if l["address"].lower() == PM.lower() and len(l["topics"]) == 4]
    if len(init_logs) != 1:
        die("expected one Initialize log")
    il = init_logs[0]
    w = [il["data"][2 + 64 * k: 2 + 64 * (k + 1)] for k in range(5)]
    pool_id = il["topics"][1]
    c0, c1 = (cast("to-check-sum-address", "0x" + il["topics"][k][-40:]) for k in (2, 3))
    slot = cast("index", "bytes32", pool_id, "6")
    slot0 = int(cast("call", PM, "extsload(bytes32)(bytes32)", slot, "--rpc-url", node, "--block", str(check_block)).split()[0], 16)
    pool = {"id": pool_id, "currency0": c0, "currency1": c1, "fee": int(w[0], 16), "tickSpacing": sint(w[1]),
            "hooks": cast("to-check-sum-address", "0x" + w[2][-40:]), "sqrtPriceX96": int(w[3], 16),
            "initTx": init.hash, "initBlock": init.block, "protocolFee": (slot0 >> 184) & 0xFFFFFF}
    if pool["hooks"].lower() != hook.lower():
        die("the pool's hook is not the live hook")

    # ---- liquidity and the maker
    liq = setup[I["liquidity"]]
    nft = [l for l in liq.receipt["logs"] if l["address"].lower() == POSITION_MANAGER.lower() and l["topics"][0].lower() == TRANSFER and len(l["topics"]) == 4]
    if len(nft) != 1:
        die("expected one position NFT Transfer")
    reg = setup[I["register"]]
    reg_topic = cast("keccak", "MakerRegistered(bytes32,address,bytes32,(uint32,uint16,uint16,bool,uint64),uint256)")
    mr = [l for l in reg.receipt["logs"] if l["address"].lower() == hook.lower() and l["topics"][0].lower() == reg_topic.lower()]
    if len(mr) != 1:
        die("expected one MakerRegistered")
    mw = [mr[0]["data"][2 + 64 * k: 2 + 64 * (k + 1)] for k in range(7)]
    maker = {"address": deployer, "strategyHash": "0x" + mw[0],
             "params": {"feeE9": int(mw[1], 16), "bandBps": int(mw[2], 16), "driftTicks": int(mw[3], 16),
                        "exclusive": int(mw[4], 16) == 1, "salt": int(mw[5], 16)},
             "shipTx": setup[I["ship"]].hash, "shipBlock": setup[I["ship"]].block,
             "registerTx": reg.hash, "registerBlock": reg.block}

    # ---- the swaps
    swap_out, evidence_swaps = {}, []
    for mode, tx in swaps.items():
        log = f"{logs_dir}/swap{mode[0].upper()}{mode[1:]}.log"
        est_b = logged(log, "estimate of this call")
        est_u = logged(log, "estimate with no bound")
        min_hook = logged(log, "Lens minHookGas")
        sent = logged(log, "gas limit sent")
        q_in, q_out = logged(log, "quoted totalIn"), logged(log, "quoted totalOut")
        want = max(est_b, min_hook + max(est_u, floor))
        if not (tx.gas == sent == want):
            die(f"{mode}: gas limit {tx.gas}, logged {sent}, D-55 formula {want}")
        if tx.gas < HOOK_GATE or tx.gas <= tx.used:
            die(f"{mode}: gas limit {tx.gas} against the gate {HOOK_GATE} / used {tx.used}")
        ev = swap_event(tx, hook, topic0)
        if len(ev["legs"]) != 1 or ev["legs"][0]["status"] != 0 or ev["legs"][0]["hash"] != maker["strategyHash"]:
            die(f"{mode}: the leg is not FILLED for our strategy: {ev['legs']}")
        paid = sum(int(l["data"], 16) for l in tx.logs(usdc["address"], TRANSFER) if "0x" + l["topics"][1][-40:] == trader.lower())
        got = sum(int(l["data"], 16) for l in tx.logs(mumb["address"], TRANSFER) if "0x" + l["topics"][2][-40:] == trader.lower())
        swap_out[mode] = {"tx": tx.hash, "block": tx.block,
                          "timestamp": int(p2.rpc("eth_getBlockByNumber", hex(tx.block), False)["timestamp"], 16),
                          "nonce": tx.nonce, "gasLimit": tx.gas, "gasUsed": tx.used, "estBounded": est_b,
                          "estUnbounded": est_u, "minHookGas": min_hook, "poolShareFloor": floor,
                          "quotedIn": q_in, "quotedOut": q_out, "paid": paid, "got": got,
                          "legIn": ev["legs"][0]["in"], "legOut": ev["legs"][0]["out"], "legStatus": 0,
                          "uniscan": UNICHAIN_EXPLORER + tx.hash, "blockscout": BLOCKSCOUT + tx.hash}
        evidence_swaps.append((mode, tx, swap_out[mode], ev))

    demo = {"trader": trader, "runCommit": subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip(),
            "formula": f"D-55: max(estBounded, minHookGas + max(estUnbounded, {floor}))",
            "funding": {"tx": funding.hash, "block": funding.block, "from": deployer, "to": trader, "nonce": funding.nonce, "wei": funding.value},
            "tokens": {"mUSDC": usdc, "mMUMB": mumb}, "pool": pool,
            "liquidity": {"tx": liq.hash, "block": liq.block, "positionId": int(nft[0]["topics"][3], 16)},
            "seedSwap": {"tx": setup[I["seed"]].hash, "block": setup[I["seed"]].block},
            "maker": maker,
            "setupTxs": [{"tx": t.hash, "block": t.block, "from": t.sender, "nonce": t.nonce, "to": t.to, "call": t.label} for t in setup],
            "swaps": swap_out, "checkBlock": check_block}
    record = dict(base)
    record["deployer"] = deployer
    record["demo"] = demo
    with open(out_json, "w") as f:
        json.dump(record, f, indent=2)
        f.write("\n")

    # ---- the balance identities, to the wei
    def identity(who, lo, entries, label):
        hi = check_block
        before, after = p2.balance(who, lo), p2.balance(who, hi)
        incoming = [] if before - after == sum(c for _, c in entries) else p2.unexplained(who, lo, hi, entries)
        got_in = sum(t["wei"] for t in incoming)
        if before - after + got_in != sum(c for _, c in entries):
            die(f"{label}: balance change {before - after} + incoming {got_in} != outgoing {sum(c for _, c in entries)}")
        return before, after, incoming

    d_entries = [(t.block, t.fee + t.value) for t in d_txs]
    t_entries = [(t.block, t.fee) for t in t_txs]
    d_id = identity(deployer, funding.block - 1, d_entries, "deployer")
    t_id = identity(trader, funding.block - 1, t_entries, "trader")

    # ---- cost table
    def p201(label):
        for line in open("../docs/evidence/p2-01-cost.md"):
            if line.startswith(f"| ({label})"):
                return round(float(line.split("|")[2]) * 10**18)
        return None

    def gate(mode):
        f = f"{gate_dir}/p2-03-go-gate-{mode}.json"
        return json.load(open(f))["expected"] if os.path.exists(f) else None

    groups = [("setup (deployer 17 + trader 2)", sum(t.fee for t in setup), p201("b"), gate("setup")),
              ("exact in", swaps["exactIn"].fee, None, gate("exactIn")),
              ("exact out", swaps["exactOut"].fee, None, gate("exactOut")),
              ("both swaps (P2-01 subtotal c)", swaps["exactIn"].fee + swaps["exactOut"].fee, p201("c"), None)]

    def vs(actual, predicted):
        if not predicted:
            return "-", "-"
        d = (actual - predicted) / predicted * 100
        return eth(predicted), f"{d:+.1f}%" + (" (over 10%)" if abs(d) > 10 else "")

    cost = ["# P2-03: real cost of the demo", "",
            "Written by `contracts/script/p203-record.sh`. Fees are from the receipts (L2 = gas used x effective gas price,",
            "L1 = `l1Fee`, operator = `getOperatorFee`). Nothing was sent by this script.", "",
            "| transaction | block | gas used | L2 fee | L1 fee | operator | total (ETH) |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for t in [funding] + setup + list(swaps.values()):
        cost.append(f"| {t.label} | {t.block} | {t.used:,} | {eth(t.used * t.price)} | {eth(t.l1)} | {eth(t.op)} | {eth(t.fee)} |")
    cost += ["", "| group | paid (ETH) | P2-01 | diff | go gate (expected) | diff |", "| --- | ---: | ---: | ---: | ---: | ---: |"]
    for name, actual, a, g in groups:
        pa, da = vs(actual, a)
        pg, dg = vs(actual, g)
        cost.append(f"| {name} | {eth(actual)} | {pa} | {da} | {pg} | {dg} |")
    total = sum(t.fee for t in [funding] + setup + list(swaps.values()))
    cost += ["", f"All {len(setup) + 3} transactions: **{eth(total)} ETH** in fees (the funding transfer's value is a transfer, not a cost).",
             "", "## Balance identities", ""]
    for who, name, (before, after, incoming), entries, lo in ((deployer, "deployer", d_id, d_entries, funding.block - 1), (trader, "trader", t_id, t_entries, funding.block - 1)):
        cost.append(f"- **{name}** `{who}`: balance at block {lo}: {before} wei; at block {check_block}: {after} wei. "
                    f"Outgoing (fees" + (" + the funding value" if name == "deployer" else "") + f"): {sum(c for _, c in entries)} wei. "
                    f"Incoming: {sum(t['wei'] for t in incoming)} wei. Balance change + incoming = outgoing, to the wei.")
        for t in incoming:
            cost.append(f"  - incoming {t['wei']} wei from `{t['from']}` in block {t['block']}, tx `{t['tx']}`")
    open(out_cost, "w").write("\n".join(cost) + "\n")

    # ---- the live-run evidence
    ev = ["P2-03 demo run, from the chain's own receipts", f"Written by contracts/script/p203-record.sh; commit {demo['runCommit']}.", "",
          f"trader   {trader}", f"deployer {deployer}", f"formula  {demo['formula']}", "",
          f"{'block':>9} {'sender':<8} {'nonce':>5} {'gas limit':>10} {'gas used':>10} st  tx hash  /  call"]
    for t in [funding] + setup + list(swaps.values()):
        who = "deployer" if t.sender == deployer else "trader"
        ev.append(f"{t.block:>9} {who:<8} {t.nonce:>5} {t.gas:>10} {t.used:>10}  1  {t.hash}  {t.label}")
    for mode, tx, s, e in evidence_swaps:
        ev += ["", f"== {mode}: {tx.hash} ==", f"explorer                              {s['uniscan']}",
               f"eth_estimateGas of the sent call       {s['estBounded']}",
               f"eth_estimateGas with no bound          {s['estUnbounded']}",
               f"Lens minHookGas                        {s['minHookGas']}",
               f"gas limit on the transaction (G)       {s['gasLimit']}  (= D-55 formula)",
               f"gas used (receipt)                     {s['gasUsed']}", f"G - gas used                           {s['gasLimit'] - s['gasUsed']}",
               f"Lens quote before the swap (in / out)  {s['quotedIn']} / {s['quotedOut']}",
               f"trader paid / received (Transfer logs) {s['paid']} / {s['got']}",
               "ConfluenceSwap, decoded from the real receipt:",
               f"  zeroForOne {e['zeroForOne']}  exactIn {e['exactIn']}  amountSpecified {e['amountSpecified']}",
               f"  snapTick {e['snapTick']}  emaTick {e['emaTick']}  sqrtPriceX96 {e['sqrtPriceX96']}  liquidity {e['liquidity']}  swapFee {e['swapFee']}",
               f"  leg 0: hash {e['legs'][0]['hash']}  in {e['legs'][0]['in']}  out {e['legs'][0]['out']}  status {e['legs'][0]['status']} (FILLED)"]
    open(out_ev, "w").write("\n".join(ev) + "\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
