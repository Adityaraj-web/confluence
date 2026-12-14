#!/usr/bin/env bash
# P2-02 go gate: simulates DeployV2 against live Unichain (no --broadcast, no key), prices it at one live block and
# says GO or NO GO. Reads only: sends nothing. Writes docs/evidence/p2-02-go-gate.md and .json; exits 1 on NO GO.
# Needs UNICHAIN_RPC_URL and DEPLOYER_ADDRESS in the repo-root .env. Run from anywhere:  contracts/script/p202-go-gate.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
: "${UNICHAIN_RPC_URL:?set in .env}" "${DEPLOYER_ADDRESS:?set in .env}"
U=$UNICHAIN_RPC_URL
ORACLE=0x420000000000000000000000000000000000000F
PY=script/cost/l1fee.py
MD=../docs/evidence/p2-02-go-gate.md
JSON=../docs/evidence/p2-02-go-gate.json
DRY=broadcast/DeployV2.s.sol/130/dry-run/run-latest.json
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

die() {
    echo "p202-go-gate: $*" >&2
    exit 1
}
call() { # block, signature, rest: arguments. The oracle's first returned word.
    local block=$1 sig=$2
    shift 2
    cast call $ORACLE "$sig" "$@" --rpc-url "$U" --block "$block" | awk 'NR==1{print $1}'
}

[ "$(cast chain-id --rpc-url "$U")" = 130 ] || die "not Unichain"

# The simulation. No --broadcast: nothing is signed or sent.
rm -f "$DRY"
forge script script/DeployV2.s.sol --rpc-url "$U" --sender "$DEPLOYER_ADDRESS" >"$TMP/sim.log" 2>&1 || {
    cat "$TMP/sim.log" >&2
    die "the simulation failed"
}
[ -s "$DRY" ] || die "no dry-run file"
logged() { grep -F "  $1" "$TMP/sim.log" | head -1 | awk '{print $NF}'; }
SIM_NONCE=$(logged "deployer nonce ")
REQUIRED=$(grep -F "Estimated amount required:" "$TMP/sim.log" | awk '{print $(NF-1)}')
[ -n "$REQUIRED" ] || die "forge printed no required amount"
REQUIRED_WEI=$(cast to-wei "$REQUIRED")

# One live block for every price.
B=$(cast block-number --rpc-url "$U")
TS=$(cast block "$B" -f timestamp --rpc-url "$U")
BASE=$(cast block "$B" -f baseFeePerGas --rpc-url "$U")
TIP=$(cast rpc eth_feeHistory 0x1 "$(cast to-hex "$B")" '[50]' --rpc-url "$U" |
    python3 -I -c 'import json,sys; print(int(json.load(sys.stdin)["reward"][0][0], 16))')
NONCE=$(cast nonce "$DEPLOYER_ADDRESS" --rpc-url "$U" --block "$B")
PENDING=$(cast nonce "$DEPLOYER_ADDRESS" --rpc-url "$U" --block pending)
BAL=$(cast balance "$DEPLOYER_ADDRESS" --rpc-url "$U" --block "$B")

python3 -I -c '
import json, sys
txs = json.load(open(sys.argv[1]))["transactions"]
assert len(txs) == 4, "expected 4 transactions, got %d" % len(txs)
for name, t in zip(("splitter", "splitterOut", "hook", "lens"), txs):
    x = t["transaction"]
    open(sys.argv[2] + "/" + name, "w").write(x.get("input") or x["data"])
    print(name, int(x["nonce"], 16), int(x["gas"], 16), x.get("to") or "-", int(x.get("value", "0x0"), 16))
' "$DRY" "$TMP" >"$TMP/txs"

: >"$TMP/priced"
while read -r name nonce gas to value; do
    unsigned=$(python3 -I $PY encode 130 "$nonce" "$TIP" $((2 * BASE + TIP)) "$gas" "$to" "$value" "$(cat "$TMP/$name")")
    echo "$name $gas $(call "$B" 'getL1Fee(bytes)(uint256)' "$unsigned")" \
        "$(call "$B" 'getOperatorFee(uint256)(uint256)' "$gas")" >>"$TMP/priced"
done <"$TMP/txs"

DIRTY=$(git status --porcelain -- src script test foundry.toml)
DIFF=$(git diff main -- src script/DeployV2.s.sol)
SAVED=""
for f in broadcast/DeployV2.s.sol/130/run-latest.json cache/DeployV2.s.sol/130/run-latest.json; do
    [ ! -e "$f" ] || SAVED="$SAVED $f"
done

export B TS BASE TIP NONCE PENDING BAL SIM_NONCE REQUIRED_WEI DIRTY DIFF SAVED DEPLOYER_ADDRESS
export COMMIT=$(git rev-parse --short HEAD)
export LOG=$TMP/sim.log
set +e
python3 -I - "$TMP/priced" "$JSON" >"$MD" <<'PY'
import datetime, json, os, sys
e = lambda k: int(os.environ[k])
price = e("BASE") + e("TIP")
rows = [l.split() for l in open(sys.argv[1])]
rows = [(n, int(g), int(l1), int(op)) for n, g, l1, op in rows]
# The limit prices the gate. A node's receipt is compared with the limit / 1.3, forge's default multiplier.
cost = sum(g * price + l1 + op for _, g, l1, op in rows)
predicted = {n: g * 100 // 130 * price + l1 + op for n, g, l1, op in rows}
l1 = sum(r[2] for r in rows)
eth = lambda w: f"{w / 10**18:.9f}"
bal = e("BAL")
checks = [
    ("G1 src and DeployV2 equal main; sources committed",
     not os.environ["DIFF"] and not os.environ["DIRTY"], f"HEAD {os.environ['COMMIT']}"),
    ("G2 nonce: latest = pending = the simulation's",
     e("NONCE") == e("PENDING") == e("SIM_NONCE"),
     f"latest {e('NONCE')}, pending {e('PENDING')}, simulated {e('SIM_NONCE')}"),
    ("G3 balance >= 3 x priced cost (gas limits)", bal >= 3 * cost,
     f"{eth(bal)} >= 3 x {eth(cost)} = {eth(3 * cost)} ({bal / cost:.1f} x)"),
    ("G4 balance >= forge's required amount + L1 fees", bal >= e("REQUIRED_WEI") + l1,
     f"{eth(bal)} >= {eth(e('REQUIRED_WEI'))} + {eth(l1)}"),
    ("G5 no saved broadcast sequence from a rehearsal", not os.environ["SAVED"],
     os.environ["SAVED"].strip() or "none"),
]
go = all(ok for _, ok, _ in checks)
when = datetime.datetime.fromtimestamp(e("TS"), datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
print("# P2-02 go gate\n")
print("Written by `contracts/script/p202-go-gate.sh`. A simulation without `--broadcast`; nothing was sent.\n")
print(f"**{'GO' if go else 'NO GO'}** at Unichain block {e('B')} ({when}), deployer `{os.environ['DEPLOYER_ADDRESS']}`.\n")
print("| check | result | numbers |\n| --- | --- | --- |")
for name, ok, detail in checks:
    print(f"| {name} | {'pass' if ok else 'FAIL'} | {detail} |")
print(f"\nPrices: base fee {e('BASE')} wei, priority fee {e('TIP')} wei.\n")
print("| contract | gas limit | L1 fee (ETH) | operator (ETH) | at the limit (ETH) | expected (ETH) |")
print("| --- | ---: | ---: | ---: | ---: | ---: |")
for n, g, f, op in rows:
    print(f"| {n} | {g:,} | {eth(f)} | {eth(op)} | {eth(g * price + f + op)} | {eth(predicted[n])} |")
print(f"| **total** | | | | **{eth(cost)}** | **{eth(sum(predicted.values()))}** |")
print("\nPredicted addresses (from the simulation's log):\n\n```")
for line in open(os.environ["LOG"]):
    if any(k in line for k in ("deployer nonce", "predicted ", "hook salt")):
        print(line.strip())
print("```")
json.dump({"go": go, "block": e("B"), "nonce": e("NONCE"), "balance": bal, "cost": cost, "predicted": predicted},
          open(sys.argv[2], "w"), indent=2)
sys.exit(0 if go else 1)
PY
STATUS=$?
cat "$MD"
exit $STATUS
