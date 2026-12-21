"""P2-03 rehearsal 1: D-55 measurements on a local anvil fork. Standard library only. Sends only to the node it is given
(a fork on 127.0.0.1; the node holds the impersonated trader).

usage: p203_measure.py RPC TRADER TO CALLDATA HOOK EST_BOUNDED EST_UNBOUNDED MIN_HOOK_GAS CONFLUENCESWAP_TOPIC0 MAX_FEE TIP

For each candidate gas limit it takes a snapshot, sends the call, reads the receipt (status, gas used, the hook's
ConfluenceSwap leg status) and reverts. Then it searches the lowest limit at which the leg fills (status 1 and leg
FILLED), 1,000 gas resolution. Prints one JSON object.
"""

import json
import sys
import time
import urllib.request

FILLED = 0


def rpc(url, method, *params):
    req = urllib.request.Request(
        url, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": list(params)}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "p203-measure"})
    with urllib.request.urlopen(req, timeout=120) as r:
        body = json.load(r)
    if "error" in body:
        raise RuntimeError(f"{method}: {body['error']}")
    return body["result"]


def legs_of(log):
    """Leg tuples (hash, in, out, status) from a ConfluenceSwap log's data."""
    words = [log["data"][2 + 64 * i: 2 + 64 * (i + 1)] for i in range((len(log["data"]) - 2) // 64)]
    at = int(words[8], 16) // 32
    n = int(words[at], 16)
    out = []
    for i in range(n):
        w = words[at + 1 + 4 * i: at + 5 + 4 * i]
        out.append({"hash": "0x" + w[0], "in": int(w[1], 16), "out": int(w[2], 16), "status": int(w[3], 16)})
    return out


def swap_legs(receipt, hook, topic0):
    for log in receipt["logs"]:
        if log["address"].lower() == hook.lower() and log["topics"][0].lower() == topic0.lower():
            return legs_of(log)
    return None


def trial(url, trader, to, data, hook, topic0, gas, fees):
    snap = rpc(url, "evm_snapshot")
    try:
        try:
            h = rpc(url, "eth_sendTransaction", {"from": trader, "to": to, "data": data, "gas": hex(gas),
                                                   "maxFeePerGas": hex(fees[0]), "maxPriorityFeePerGas": hex(fees[1])})
        except RuntimeError as e:
            return {"gas": gas, "sent": False, "error": str(e)[:160], "filled": False}
        r = None
        for attempt in range(60):
            r = rpc(url, "eth_getTransactionReceipt", h)
            if r is not None:
                break
            if attempt == 20:
                rpc(url, "evm_mine")  # automine did not include it
            time.sleep(0.1)
        if r is None:
            return {"gas": gas, "sent": True, "error": "no receipt after mining a block", "filled": False}
        legs = swap_legs(r, hook, topic0) if int(r["status"], 16) == 1 else None
        status = legs[0]["status"] if legs else None
        return {"gas": gas, "sent": True, "status": int(r["status"], 16), "gasUsed": int(r["gasUsed"], 16),
                "legStatus": status, "filled": int(r["status"], 16) == 1 and status == FILLED}
    finally:
        rpc(url, "evm_revert", snap)


def main(argv):
    url, trader, to, data, hook = argv[1:6]
    est_b, est_u, min_hook = (int(x) for x in argv[6:9])
    topic0 = argv[9]
    fees = (int(argv[10]), int(argv[11]))
    cands = {
        "A  minHookGas + est_bounded": min_hook + est_b,
        "B  max(est_bounded, minHookGas + est_unbounded)": max(est_b, min_hook + est_u),
        "B300 max(est_bounded, minHookGas + max(est_unbounded, 300000))": max(est_b, min_hook + max(est_u, 300_000)),
        "C  est_bounded x 130/100": est_b * 130 // 100,
        "C0 est_bounded": est_b,
        "U  est_unbounded (pool-only limit)": est_u,
    }
    results = {name: trial(url, trader, to, data, hook, topic0, g, fees) for name, g in cands.items()}
    hi = cands["A  minHookGas + est_bounded"]
    lo = est_u
    if not trial(url, trader, to, data, hook, topic0, hi, fees)["filled"]:
        gmin = None
    else:
        while hi - lo > 1000:
            mid = (lo + hi) // 2
            if trial(url, trader, to, data, hook, topic0, mid, fees)["filled"]:
                hi = mid
            else:
                lo = mid
        gmin = hi
    out = {"estBounded": est_b, "estUnbounded": est_u, "minHookGas": min_hook, "candidates": results, "gMin": gmin}
    for name, g in cands.items():
        r = results[name]
        r["room"] = None if gmin is None else g - gmin
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main(sys.argv)
