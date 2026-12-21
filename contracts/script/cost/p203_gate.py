"""P2-03 go gate for one DemoV2 run: setup, exactIn or exactOut.

Simulates the run against the node (no --broadcast, no key), prices it at one live block, checks the spec's gate and
prints GO or NO GO. Reads only: sends nothing. Writes docs/evidence/p2-03-go-gate-<mode>.md and .json (or under
$P203_GATE_OUT for a rehearsal). Exit 1 on NO GO.

usage: p203_gate.py setup|exactIn|exactOut      (run from contracts/, by p203-go-gate.sh)
env:   UNICHAIN_RPC_URL (or P203_GATE_RPC), DEPLOYER_ADDRESS, TRADER_ADDRESS, P203_GATE_OUT
"""

import datetime
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import l1fee  # noqa: E402

ORACLE = "0x420000000000000000000000000000000000000F"
LIVE_DEPLOYER = "0xe4B6175C1549A20c57919c0EC776f50907FC61DD"
LIVE_TOKENS = ("0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68", "0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4")
ANVIL_PUBLIC = {a.lower() for a in (
    "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC")}
HOOK_GATE = 1_290_000
SLOT0_POOLS = 6
BREAKDOWN = ("(bool,uint256,uint256,uint256,uint256,uint256,uint256,bool,bool,int256,int24,int56,bool,uint8,uint256,"
             "(address,bytes32,uint256,uint256,uint8)[])")
KEY = "(address,address,uint24,int24,address)"


def die(msg):
    sys.exit(f"p203-go-gate: {msg}")


def run(*cmd, check=True, env=None):
    r = subprocess.run(list(cmd), capture_output=True, text=True, env=env)
    if check and r.returncode != 0:
        die(f"{' '.join(cmd[:3])} failed:\n{r.stdout[-1500:]}\n{r.stderr[-1500:]}")
    return r


def cast(*args):
    return run("cast", *args).stdout.strip()


def first_word(s):
    return s.split()[0]


DRY_DIRS = ("broadcast/DemoV2.s.sol/130/dry-run", "cache/DemoV2.s.sol/130/dry-run")
SWEPT = "out/p203-gate-dry-runs"


def dry_files():
    """Every file a simulation without --broadcast left where forge looks for a sequence."""
    found = []
    for d in DRY_DIRS:
        for root, _, names in os.walk(d):
            found += [os.path.join(root, n) for n in names]
    return sorted(found)


def sweep(tag):
    """Move those files out of forge's reach (kept under out/, git-ignored, as evidence of what the gate simulated).

    A dry-run sequence is not harmless: `forge script --resume` finds it and sends it, without simulating again
    (found at L4, D-56). So no run of this gate may leave one behind.
    """
    files = dry_files()
    if not files:
        return []
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    for f in files:
        dest = os.path.join(SWEPT, f"{stamp}-{tag}", f)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        os.replace(f, dest)
    for d in DRY_DIRS:
        for root, dirs, names in sorted(os.walk(d), reverse=True):
            if not names and not dirs:
                os.rmdir(root)
    return files


def main(mode):
    if mode == "sweep":  # one-off: clear what an earlier version of this gate left behind
        moved = sweep("manual")
        print(f"moved {len(moved)} file(s) to {SWEPT}: " + (", ".join(moved) or "none"))
        return
    if mode not in ("setup", "exactIn", "exactOut"):
        die("usage: p203_gate.py setup|exactIn|exactOut")
    left_before = dry_files()  # before this run touches anything
    try:
        gate(mode, left_before)
    finally:
        sweep(mode)  # also on NO GO, on a failed simulation and on any error


def gate(mode, left_before):
    node = os.environ.get("P203_GATE_RPC") or os.environ["UNICHAIN_RPC_URL"]
    deployer = os.environ["DEPLOYER_ADDRESS"]
    trader = os.environ.get("TRADER_ADDRESS", "")
    out_dir = os.environ.get("P203_GATE_OUT", "../docs/evidence")
    os.makedirs(out_dir, exist_ok=True)
    stem = f"{out_dir}/p2-03-go-gate-{mode}"
    if cast("chain-id", "--rpc-url", node) != "130":
        die("not Unichain")
    dep = json.load(open("../deployments/unichain.json"))
    hook, lens = dep["contracts"]["hook"]["address"], dep["contracts"]["lens"]["address"]
    live = deployer.lower() == LIVE_DEPLOYER.lower() and not os.environ.get("P203_GATE_RPC")

    checks = []

    def check(name, ok, detail):
        checks.append((name, bool(ok), detail))

    # ---- the nonces, tokens and the trader
    d_nonce = int(cast("nonce", deployer, "--rpc-url", node))
    d_pending = int(cast("nonce", deployer, "--rpc-url", node, "--block", "pending"))
    usdc = cast("compute-address", deployer, "--nonce", "5").split()[-1]
    mumb = cast("compute-address", deployer, "--nonce", "6").split()[-1]
    if mode != "setup":
        # After the setup the tokens are the deployer's nonce-5 and nonce-6 contracts, whatever its nonce is now.
        pass
    if not trader:
        die("TRADER_ADDRESS is not set")
    t_code = cast("code", trader, "--rpc-url", node)
    check("G0 trader: set, not an anvil account, not the fork trader",
          trader.lower() not in ANVIL_PUBLIC or bool(os.environ.get("P203_GATE_RPC")), trader)
    fork_trader = "0x" + cast("keccak", "CONFLUENCE P2-01 fork trader")[-40:]
    check("G0 trader is not the fork-only trader", trader.lower() != fork_trader.lower(), trader)
    if mode == "setup":
        check("G0 trader has no code", t_code == "0x", t_code[:12])

    # ---- the simulation
    env = dict(os.environ, DEPLOYER_ADDRESS=deployer, TRADER_ADDRESS=trader)
    sender = deployer if mode == "setup" else trader
    folder = "broadcast/DemoV2.s.sol/130/dry-run"
    fn = "setup" if mode == "setup" else f"swap{mode[0].upper()}{mode[1:]}"
    if os.path.exists(f"{folder}/{fn}-latest.json"):
        os.remove(f"{folder}/{fn}-latest.json")  # a stale file must never be read as this simulation's
    if mode == "setup":
        sig, args = "setup(address)", [hook]
    else:
        sig, args = f"swap{mode[0].upper()}{mode[1:]}(address,address,address,address)", [hook, lens, usdc, mumb]
    sim = run("forge", "script", "script/DemoV2.s.sol", "--sig", sig, *args, "--rpc-url", node, "--sender", sender,
              env=env, check=False)
    log = sim.stdout + sim.stderr
    if sim.returncode != 0:
        print(log[-3000:], file=sys.stderr)
        die("the simulation failed")
    dry = f"{folder}/{fn}-latest.json"
    if not os.path.exists(dry):
        die(f"no dry-run file {dry}")
    entries = json.load(open(dry))["transactions"]
    swept_now = sweep(mode)  # the simulation is in memory; nothing --resume could pick up stays on disk
    txs = [t["transaction"] for t in entries]
    labels = [(e.get("function") or "").split("(")[0] or f"create {e.get('contractName') or ''}".strip() for e in entries]
    want_n = 19 if mode == "setup" else 1
    check("G0 simulation holds the expected transactions", len(txs) == want_n, f"{len(txs)} (expected {want_n})")
    senders = sorted({t["from"].lower() for t in txs})

    def logged(label):
        for line in log.splitlines():
            if line.strip().startswith(label):
                return int(line.split()[-1])
        return None

    # ---- one live block for every price. A rehearsal simulates on an anvil fork, whose own base fee decays to a few wei
    #      after the empty blocks it mines, so prices and the oracle always come from the node in P203_PRICE_RPC (the live
    #      one); `b` is the block of the node the simulation ran on.
    pnode = os.environ.get("P203_PRICE_RPC") or node
    b = int(cast("block-number", "--rpc-url", node))
    bp = int(cast("block-number", "--rpc-url", pnode))
    ts = int(cast("block", str(bp), "-f", "timestamp", "--rpc-url", pnode))
    base = int(cast("block", str(bp), "-f", "baseFeePerGas", "--rpc-url", pnode))
    hist = json.loads(cast("rpc", "eth_feeHistory", "0x1", hex(bp), "[50]", "--rpc-url", pnode))
    tip = int(hist["reward"][0][0], 16)
    max_fee = 2 * base + tip
    price = base + tip

    def priced(t):
        gas = int(t["gas"], 16)
        to = t.get("to") or "-"
        data = t.get("input") or t["data"]
        unsigned = "0x" + l1fee.encode_1559(130, int(t["nonce"], 16), tip, max_fee, gas,
                                              b"" if to == "-" else bytes.fromhex(to[2:]), int(t.get("value", "0x0"), 16),
                                              bytes.fromhex(data[2:])).hex()
        l1 = int(first_word(cast("call", ORACLE, "getL1Fee(bytes)(uint256)", unsigned, "--rpc-url", pnode, "--block", str(bp))))
        op = int(first_word(cast("call", ORACLE, "getOperatorFee(uint256)(uint256)", str(gas), "--rpc-url", pnode,
                                 "--block", str(bp))))
        return gas, l1, op

    per = {s: {"cost": 0, "l1": 0, "gas": 0, "expected": 0, "max_fee": 0, "first_nonce": None} for s in senders}
    est_used = logged("estimate of this call")
    rows = []
    for t, label in zip(txs, labels):
        gas, l1, op = priced(t)
        rows.append((t["from"].lower(), int(t["nonce"], 16), label, gas, l1, op, gas * price + l1 + op, gas * max_fee + l1 + op))
        s = t["from"].lower()
        p = per[s]
        p["cost"] += gas * price + l1 + op
        p["l1"] += l1
        p["gas"] += gas
        p["max_fee"] += gas * max_fee + l1 + op + int(t.get("value", "0x0"), 16)
        # A deploy-style transaction's limit is forge's estimate x 1.3; a swap's is the D-55 limit, far above its use.
        used = est_used if (mode != "setup" and est_used) else gas * 100 // 130
        p["expected"] += used * price + l1 + op
        n = int(t["nonce"], 16)
        p["first_nonce"] = n if p["first_nonce"] is None else min(p["first_nonce"], n)

    # ---- the checks
    diff = run("git", "diff", "main", "--", "src").stdout
    dirty = run("git", "status", "--porcelain", "--", "src", "script", "test", "foundry.toml", "remappings.txt").stdout
    check("G1 src equals main; src, script, test, foundry.toml, remappings.txt committed", not diff and not dirty,
          "clean at " + cast_git())
    for s in senders:
        who = trader if s == trader.lower() else deployer
        latest = int(cast("nonce", who, "--rpc-url", node, "--block", str(b)))
        pending = int(cast("nonce", who, "--rpc-url", node, "--block", "pending"))
        check(f"G2 nonce of {who}: latest = pending = the simulation's",
              latest == pending == per[s]["first_nonce"], f"latest {latest}, pending {pending}, simulated {per[s]['first_nonce']}")
        bal = int(cast("balance", who, "--rpc-url", node, "--block", str(b)))
        check(f"G3 balance of {who} >= 3 x priced cost (gas limits)", bal >= 3 * per[s]["cost"],
              f"{eth(bal)} >= 3 x {eth(per[s]['cost'])} ({bal / max(per[s]['cost'], 1):.1f} x)")
        check(f"G4 balance of {who} >= its transactions at maxFeePerGas x gas limit + L1 fees + values (what the node requires)", bal >= per[s]["max_fee"],
              f"{eth(bal)} >= {eth(per[s]['max_fee'])}")

    zfo = usdc.lower() < mumb.lower()
    c0, c1 = (usdc, mumb) if zfo else (mumb, usdc)
    pool_id = cast("keccak", cast("abi-encode", f"f({KEY})", f"({c0},{c1},3000,60,{hook})"))
    slot = cast("index", "bytes32", pool_id, str(SLOT0_POOLS))
    slot0 = int(first_word(cast("call", "0x1F98400000000000000000000000000000000004", "extsload(bytes32)(bytes32)", slot,
                                "--rpc-url", node, "--block", str(b))), 16)

    if mode == "setup":
        expect_ok = (usdc.lower(), mumb.lower()) == tuple(x.lower() for x in LIVE_TOKENS) if live else True
        check("G5 predicted tokens are the plan's (live deployer)", expect_ok, f"mUSDC {usdc}, mMUMB {mumb}")
        check("G5 mUSDC < mMUMB (mUSDC is currency0)", zfo, f"{usdc} < {mumb}" if zfo else "reversed")
        check("G5 no code at the predicted tokens",
              cast("code", usdc, "--rpc-url", node) == "0x" and cast("code", mumb, "--rpc-url", node) == "0x", "none")
        check("G5 the pool is not initialised yet", slot0 == 0, f"pool id {pool_id}, slot0 {hex(slot0)}")
        check("G5 deployer nonce is 5 (the funding is mined)", d_nonce == 5 == d_pending, f"latest {d_nonce}, pending {d_pending}")
    else:
        slots = cast("call", hook, f"strategiesOf(bytes32)((address,(uint32,uint16,uint16,bool,uint64),bytes32)[])",
                     pool_id, "--rpc-url", node, "--block", str(b))
        check("G5 the registry holds exactly the deployer's strategy",
              slots.count("(0x") == 1 and slots.lower().count(deployer.lower()) == 1, slots[:160])
        spec = -1_000_000_000 if mode == "exactIn" else 991549859869719173233
        q = cast("call", lens, f"quote({KEY},bool,int256)({BREAKDOWN})", f"({c0},{c1},3000,60,{hook})",
                 "true" if zfo else "false", str(spec), "--rpc-url", node, "--block", str(b), "--json")
        v = json.loads(q)
        v = v[0] if len(v) == 1 and isinstance(v[0], list) else v
        plan_code, min_hook, pool_exact = int(v[13]), int(v[14]), v[7] in (True, "true")
        legs = v[15]
        ok_leg = len(legs) == 1 and int(legs[0][4]) == 0 and legs[0][0].lower() == deployer.lower()
        check("G5 Lens: planCode FILLED, minHookGas > 0, poolExact, one slot (ours) FILLED",
              plan_code == 0 and min_hook > 0 and pool_exact and ok_leg,
              f"planCode {plan_code}, minHookGas {min_hook}, poolExact {pool_exact}, legs {len(legs)}")
        gas = int(txs[0]["gas"], 16)
        check("G5 the simulated limit is at least the hook's gate", gas >= HOOK_GATE, f"{gas:,} >= {HOOK_GATE:,}")
        total_out, total_in = int(v[2]), int(v[1])
        pool_only_out, pool_only_in = int(v[6]), int(v[5])
        bound_note = None
        if mode == "exactIn":
            bound = total_out * (10_000 - 50) // 10_000
            bound_note = f"bound {bound} vs pool-only out {pool_only_out}: " + ("EXCLUDES a pool-only fill" if bound > pool_only_out else "ALLOWS a pool-only fill")
        else:
            bound = total_in * (10_000 + 50) // 10_000
            bound_note = f"bound {bound} vs pool-only in {pool_only_in}: " + ("EXCLUDES a pool-only fill" if bound < pool_only_in else "ALLOWS a pool-only fill")
        checks.append(("INFO the trader's bound against a pool-only fill", True, bound_note))
        logs = run("cast", "logs", "--rpc-url", node, "--from-block", str(max(b - 20_000, 0)), "--to-block", str(b),
                   "--address", "0x1F98400000000000000000000000000000000004", pool_id, check=False).stdout
        checks.append(("INFO pool logs, last 20,000 blocks (not gating)", True, f"{logs.count('blockNumber')} entries"))

    # G6: saved sequences
    check("G6 no dry-run sequence was left by an earlier run (forge --resume would send it)", not left_before,
          ", ".join(left_before) or "none")
    check("G6 this run left no dry-run sequence where forge --resume looks", not dry_files(),
          f"moved {len(swept_now)} file(s) to {SWEPT}; left: " + (", ".join(dry_files()) or "none"))
    saved = []
    for root in ("broadcast/DemoV2.s.sol/130", "cache/DemoV2.s.sol/130"):
        if os.path.isdir(root):
            saved += [f"{root}/{f}" for f in os.listdir(root) if f.endswith(".json") and not f.endswith(".recovery.json")]
    if mode == "setup":
        check("G6 no saved DemoV2 sequence on chain 130", not saved, ", ".join(saved) or "none")
    else:
        bad = []
        for f in saved:
            if f.endswith(f"{fn}-latest.json") or f.endswith(f"/{fn}-latest.json"):
                bad.append(f)
            if f.startswith("cache/"):
                continue  # forge's cache copies hold raw requests without hashes; broadcast/ holds the hashes
            for t in json.load(open(f)).get("transactions", []):
                r = run("cast", "receipt", t["hash"], "--rpc-url", node, "--json", check=False)
                if r.returncode != 0 or json.loads(r.stdout).get("status") not in ("0x1", 1, "1"):
                    bad.append(f"{f}:{t['hash']}")
        check("G6 every saved sequence is mined (status 1) and this run's has not been run", not bad, ", ".join(sorted(set(bad))) or "none")

    go = all(ok for _, ok, _ in checks)
    when = datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    md = [f"# P2-03 go gate: {mode}", "",
          f"Written by `contracts/script/p203-go-gate.sh {mode}`. A simulation without `--broadcast`; nothing was sent.", "",
          f"**{'GO' if go else 'NO GO'}** at Unichain block {b} ({when}), simulated as `{sender}`.", "",
          "| check | result | numbers |", "| --- | --- | --- |"]
    for name, ok, detail in checks:
        md.append(f"| {name} | {'pass' if ok else 'FAIL'} | {detail} |")
    md += ["", f"Prices, read at block {bp} of {'the live node' if pnode != node else 'the node'} ({when}): base fee {base} wei, "
           f"priority fee {tip} wei (median of that block), maxFeePerGas forge sends 2 x base + tip = {max_fee} wei. "
           f"The simulation ran at block {b}.", "",
           "| signer | nonce | call | gas limit | L1 fee (ETH) | operator (ETH) | at base + tip (ETH) | at maxFeePerGas (ETH) |",
           "| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |"]
    for s_, n_, label, gas, l1, op, at_price, at_max in rows:
        md.append(f"| `{s_}` | {n_} | {label} | {gas:,} | {eth(l1)} | {eth(op)} | {eth(at_price)} | {eth(at_max)} |")
    md += ["",
           "| signer | transactions | gas limits | L1 fees (ETH) | at the limits, base + tip (ETH) | expected (ETH) |", "| --- | ---: | ---: | ---: | ---: | ---: |"]
    for s, p in per.items():
        n = sum(1 for t in txs if t["from"].lower() == s)
        md.append(f"| `{s}` | {n} | {p['gas']:,} | {eth(p['l1'])} | {eth(p['cost'])} | {eth(p['expected'])} |")
    md += ["", "Simulation log:", "", "```"] + [l.strip() for l in log.splitlines() if any(
        k in l for k in ("predicted ", "estimate", "minHookGas", "gas limit sent", "quoted ", "trader"))] + ["```"]
    open(stem + ".md", "w").write("\n".join(md) + "\n")
    json.dump({"go": go, "mode": mode, "block": b, "expected": sum(p["expected"] for p in per.values()),
               "atLimits": sum(p["cost"] for p in per.values()),
               "perSigner": {s: {"expected": p["expected"], "cost": p["cost"], "balance": None} for s, p in per.items()}},
              open(stem + ".json", "w"), indent=2)
    print("\n".join(md))
    sys.exit(0 if go else 1)


def eth(wei):
    return f"{wei / 10**18:.9f}"


def cast_git():
    return run("git", "rev-parse", "--short", "HEAD").stdout.strip()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "")
