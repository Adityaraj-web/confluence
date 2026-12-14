#!/usr/bin/env bash
# P2-01 rehearsal: DeployV2 and DemoV2 broadcast on a local anvil fork of Unichain (chain id 130, pinned block).
# Every transaction goes to 127.0.0.1; the live node is only read, by anvil's fork. No private key: anvil
# impersonates the two accounts. Writes docs/evidence/p2-01-fork-run.txt and contracts/broadcast/p201-txs.json
# (the cost tool's input, not committed).
#
# Needs in the repo-root .env: UNICHAIN_RPC_URL, UNICHAIN_FORK_BLOCK, DEPLOYER_ADDRESS. TRADER_ADDRESS optional.
# Run from anywhere:  contracts/script/p201-fork-run.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

# A value already in the environment wins over .env, as with forge.
preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
: "${UNICHAIN_RPC_URL:?set in .env}" "${UNICHAIN_FORK_BLOCK:?set in .env}" "${DEPLOYER_ADDRESS:?set in .env}"
TRADER_ADDRESS=${TRADER_ADDRESS:-0x$(cast keccak "CONFLUENCE P2-01 fork trader" | tail -c 41)}
export TRADER_ADDRESS
PORT=${P201_PORT:-8546}
RPC=http://127.0.0.1:$PORT # the only endpoint anything is sent to
OUT=../docs/evidence/p2-01-fork-run.txt
TXS=broadcast/p201-txs.json
TMP=$(mktemp -d)

die() {
    echo "p201-fork-run: $*" >&2
    exit 1
}

if cast chain-id --rpc-url "$RPC" >/dev/null 2>&1; then die "port $PORT is already in use"; fi
anvil --fork-url "$UNICHAIN_RPC_URL" --fork-block-number "$UNICHAIN_FORK_BLOCK" --chain-id 130 --port "$PORT" \
    --silent &
ANVIL=$!
trap 'kill "$ANVIL" 2>/dev/null || true; rm -rf "$TMP"' EXIT
for _ in $(seq 1 100); do
    cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break
    sleep 0.2
done
[ "$(cast chain-id --rpc-url "$RPC")" = 130 ] || die "anvil did not come up as chain 130"

for who in "$DEPLOYER_ADDRESS" "$TRADER_ADDRESS"; do
    cast rpc anvil_impersonateAccount "$who" --rpc-url "$RPC" >/dev/null
    cast rpc anvil_setBalance "$who" 0xde0b6b3a7640000 --rpc-url "$RPC" >/dev/null # 1 ETH, on the fork only
done
NONCE=$(cast nonce "$DEPLOYER_ADDRESS" --rpc-url "$RPC")

# $1 log name, $2 script, $3 sender, rest: --sig and arguments.
script() {
    local name=$1 file=$2 sender=$3
    shift 3
    forge script "$file" "$@" --rpc-url "$RPC" --sender "$sender" --unlocked --broadcast --slow \
        >"$TMP/$name.log" 2>&1 || {
        cat "$TMP/$name.log" >&2
        die "$name failed"
    }
}
# The value after a console.log label.
logged() { grep -F "  $2" "$TMP/$1.log" | head -1 | awk '{print $NF}'; }

script deploy script/DeployV2.s.sol "$DEPLOYER_ADDRESS"
HOOK=$(logged deploy "predicted hook ")
LENS=$(logged deploy "predicted lens ")
cp broadcast/DeployV2.s.sol/130/run-latest.json "$TMP/deploy.json"

script setup script/DemoV2.s.sol "$DEPLOYER_ADDRESS" --sig "setup(address)" "$HOOK"
MUSDC=$(logged setup "predicted mUSDC")
MMUMB=$(logged setup "predicted mMUMB")
cp broadcast/DemoV2.s.sol/130/setup-latest.json "$TMP/setup.json"

for mode in swapExactIn swapExactOut; do
    cast rpc anvil_mine 1 --rpc-url "$RPC" >/dev/null # a block with no swap, so the quote is the next block's
    script "$mode" script/DemoV2.s.sol "$TRADER_ADDRESS" --sig "$mode(address,address,address,address)" \
        "$HOOK" "$LENS" "$MUSDC" "$MMUMB"
    cp "broadcast/DemoV2.s.sol/130/$mode-latest.json" "$TMP/$mode.json"
done

# Every broadcast transaction with its receipt, as the node holds them.
python3 -I - "$TMP" "$HOOK" >"$TMP/list" <<'PY'
import json, sys
known = {
    "0x1f98400000000000000000000000000000000004": "PoolManager",
    "0x000000000022d473030f116ddee9f6b43ac78ba3": "Permit2",
    "0x4529a01c7a0410167c5740c487a8de60232617bf": "PositionManager",
    "0xef740bf23acae26f6492b10de645d6b98dc8eaf3": "UniversalRouter",
    "0x1111113ccf1426a8e30e2bff5e005d929bf6a90a": "Aqua",
    sys.argv[2].lower(): "ConfluenceHook",
}
for group, name in (("deploy", "deploy"), ("setup", "setup"), ("swap", "swapExactIn"), ("swap", "swapExactOut")):
    for t in json.load(open(f"{sys.argv[1]}/{name}.json"))["transactions"]:
        fn = (t.get("function") or "").split("(")[0]
        who = t.get("contractName") or t.get("contractAddress") or ""
        who = known.get(who.lower(), who)
        label = f"{who}.{fn}" if fn else f"create {who}"
        if t.get("transactionType") == "CREATE2":
            label = f"CREATE2 factory: {who}"
        if name.startswith("swap"):
            label = f"UniversalRouter.execute ({name})"
        print(group, name, t["hash"], label.replace(" ", "_"))
PY
: >"$TMP/txs.jsonl"
while read -r group name hash label; do
    cast rpc eth_getTransactionByHash "$hash" --rpc-url "$RPC" >"$TMP/tx.json"
    cast rpc eth_getTransactionReceipt "$hash" --rpc-url "$RPC" >"$TMP/rc.json"
    python3 -I - "$TMP" "$group" "$name" "${label//_/ }" >>"$TMP/txs.jsonl" <<'PY'
import json, sys
d, group, step, label = sys.argv[1:5]
t, r = json.load(open(d + "/tx.json")), json.load(open(d + "/rc.json"))
n = lambda x: int(x, 16)
print(json.dumps({"group": group, "step": step, "label": label, "hash": t["hash"], "from": t["from"],
                  "to": t["to"], "created": r["contractAddress"], "nonce": n(t["nonce"]), "value": n(t["value"]),
                  "input": t["input"], "gas": n(t["gas"]), "gasUsed": n(r["gasUsed"]), "status": n(r["status"]),
                  "block": n(r["blockNumber"]), "logs": r["logs"]}))
PY
done <"$TMP/list"
python3 -I -c 'import json,sys; json.dump([json.loads(l) for l in open(sys.argv[1])], sys.stdout)' \
    "$TMP/txs.jsonl" >"$TXS"

EVENT="ConfluenceSwap(bytes32,bool,bool,int256,int24,int24,uint160,uint128,uint24,(bytes32,uint256,uint256,uint8)[])"
TOPIC=$(cast keccak "$EVENT")
DATA_TYPES="f()(bool,bool,int256,int24,int24,uint160,uint128,uint24,(bytes32,uint256,uint256,uint8)[])"

{
    echo "P2-01 fork rehearsal: DeployV2 + DemoV2, broadcast to a local anvil fork of Unichain"
    echo "Written by contracts/script/p201-fork-run.sh on $(date -u +%Y-%m-%dT%H:%MZ); commit $(git rev-parse --short HEAD)."
    echo "Nothing here was sent to a live network."
    echo
    echo "fork block        $UNICHAIN_FORK_BLOCK (chain id 130)"
    echo "deployer          $DEPLOYER_ADDRESS (impersonated; nonce on the fork at start: $NONCE)"
    echo "trader            $TRADER_ADDRESS (impersonated)"
    echo "tools             $(forge --version | head -1)"
    echo "compiler          $(forge config --json | python3 -I -c 'import json,sys; c=json.load(sys.stdin); print("solc %s, via_ir %s, optimizer_runs %s, evm %s" % (c["solc"], c["via_ir"], c["optimizer_runs"], c["evm_version"]))')"
    echo
    echo "== DeployV2 (predictions printed before broadcast; the script asserts each one after) =="
    sed -n '/== Logs ==/,/^## /p' "$TMP/deploy.log" | grep -v "^## \|== Logs ==\|^$"
    echo
    echo "== DemoV2 setup =="
    sed -n '/== Logs ==/,/^## /p' "$TMP/setup.log" | grep -v "^## \|== Logs ==\|^$"
    echo
    echo "== Transactions (from the node's receipts) =="
    python3 -I - "$TXS" <<'PY'
import json, sys
print(f'{"group":7} {"block":>9} {"nonce":>5} {"gas limit":>10} {"gas used":>10} st  tx hash  /  call')
for t in json.load(open(sys.argv[1])):
    print(f'{t["group"]:7} {t["block"]:>9} {t["nonce"]:>5} {t["gas"]:>10} {t["gasUsed"]:>10} {t["status"]:>2}  {t["hash"]}  {t["label"]}')
PY
} >"$OUT"

# The two swaps: the limit on the sent transaction, and the event from its receipt.
for mode in swapExactIn swapExactOut; do
    python3 -I - "$TXS" "$mode" "$TOPIC" "$HOOK" >"$TMP/$mode.rc" <<'PY'
import json, sys
t = [t for t in json.load(open(sys.argv[1])) if t["step"] == sys.argv[2]][-1]
logs = [l for l in t["logs"] if l["topics"][0] == sys.argv[3] and l["address"].lower() == sys.argv[4].lower()]
assert len(logs) == 1, "expected one ConfluenceSwap"
print(t["hash"], t["gas"], t["gasUsed"], t["status"], logs[0]["data"])
PY
    read -r HASH GAS USED STATUS DATA <"$TMP/$mode.rc"
    LIMIT=$(logged "$mode" "gas limit sent")
    [ "$STATUS" = 1 ] || die "$mode reverted"
    [ "$GAS" = "$LIMIT" ] || die "$mode: the transaction carries gas $GAS, the script set $LIMIT"
    cast decode-abi "$DATA_TYPES" "$DATA" >"$TMP/$mode.event"
    # The last value is the legs array: (hash, amountIn, amountOut, status); status 0 is FILLED.
    tail -1 "$TMP/$mode.event" | grep -q ", 0)\]$\|, 0), (" || die "$mode: no FILLED leg"
    {
        echo
        echo "== $mode: $HASH =="
        echo "eth_estimateGas of the sent call        $(logged "$mode" "estimate of this call")"
        echo "eth_estimateGas with no slippage bound  $(logged "$mode" "estimate with no bound")"
        echo "Lens minHookGas                        $(logged "$mode" "Lens minHookGas")"
        echo "gas limit on the transaction (G)       $GAS"
        echo "gas used (receipt)                     $USED"
        echo "G - gas used                           $((GAS - USED))"
        echo "quoted totalIn / totalOut              $(logged "$mode" "quoted totalIn") / $(logged "$mode" "quoted totalOut")"
        echo "ConfluenceSwap, decoded from the receipt:"
        paste -d' ' <(printf '%s\n' "  zeroForOne" "  exactIn" "  amountSpecified" "  snapTick" "  emaTick" \
            "  sqrtPriceX96" "  liquidity" "  swapFee" "  legs(hash,in,out,status)") "$TMP/$mode.event"
    } >>"$OUT"
done
echo "wrote ${OUT#../} and contracts/$TXS"
