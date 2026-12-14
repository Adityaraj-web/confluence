#!/usr/bin/env bash
# P2-01 cost: prices every transaction of the fork run at today's Unichain and Ethereum prices and writes
# docs/evidence/p2-01-cost.md. Reads only (eth_call, eth_estimateGas, blocks, receipts, balances): sends nothing.
# Stops if the L1 fee method does not match a real receipt to the wei.
#
# Needs in the repo-root .env: UNICHAIN_RPC_URL, MAINNET_RPC_URL, DEPLOYER_ADDRESS; and
# contracts/broadcast/p201-txs.json from p201-fork-run.sh.
# Run from anywhere:  contracts/script/cost/p201-cost.sh
set -euo pipefail
cd "$(dirname "$0")/../.." # contracts/

# A value already in the environment wins over .env, as with forge.
preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
: "${UNICHAIN_RPC_URL:?set in .env}" "${MAINNET_RPC_URL:?set in .env}" "${DEPLOYER_ADDRESS:?set in .env}"
U=$UNICHAIN_RPC_URL
M=$MAINNET_RPC_URL
TXS=broadcast/p201-txs.json
[ -s "$TXS" ] || {
    echo "p201-cost: run contracts/script/p201-fork-run.sh first ($TXS is missing)" >&2
    exit 1
}
OUT=../docs/evidence/p2-01-cost.md
SAMPLE=${P201_SAMPLE:-50}
PY=script/cost/l1fee.py
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

ORACLE=0x420000000000000000000000000000000000000F
L1BLOCK=0x4200000000000000000000000000000000000015
FEED=0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419   # Chainlink ETH / USD, Ethereum
BRIDGE=0x81014F44b0a345033bB2b3B21C7a1A308B35fEeA # Unichain's L1StandardBridgeProxy, Ethereum

die() {
    echo "p201-cost: $*" >&2
    exit 1
}
# $1 rpc, $2 block, $3 contract, $4 signature, rest: arguments. The first returned word as a plain number.
call() {
    local rpc=$1 block=$2 to=$3 sig=$4
    shift 4
    cast call "$to" "$sig" "$@" --rpc-url "$rpc" --block "$block" | awk 'NR==1{print $1}'
}
l1_params() { # block
    echo "$(call "$U" "$1" $ORACLE 'l1BaseFee()(uint256)') $(call "$U" "$1" $ORACLE 'blobBaseFee()(uint256)')" \
        "$(call "$U" "$1" $ORACLE 'baseFeeScalar()(uint32)') $(call "$U" "$1" $ORACLE 'blobBaseFeeScalar()(uint32)')"
}
tip() { # rpc, block: the median priority fee paid in that block
    cast rpc eth_feeHistory 0x1 "$(cast to-hex "$2")" '[50]' --rpc-url "$1" |
        python3 -I -c 'import json,sys; print(int(json.load(sys.stdin)["reward"][0][0], 16))'
}

[ "$(call "$U" latest $ORACLE 'isFjord()(bool)')" = true ] || die "Fjord is not active: the formula does not apply"

# ---- 1. the method, against real receipts, to the wei
# SAMPLE recent transactions priced above the 100-byte floor. At the floor every size costs the same, so those
# prove nothing about the method and are only counted.
HEAD=$(($(cast block-number --rpc-url "$U") - 5))
: >"$TMP/sample"
n=$HEAD
count=0
floored=0
while [ "$count" -lt "$SAMPLE" ]; do
    [ "$n" -gt $((HEAD - 600)) ] || die "fewer than $SAMPLE above-floor transactions in 600 blocks"
    read -r l1 blob bs bbs <<<"$(l1_params "$n")"
    floor=$(python3 -I $PY fee 0x 0 "$l1" "$blob" "$bs" "$bbs" | awk '{print $2}')
    cast rpc eth_getBlockReceipts "$(cast to-hex "$n")" --rpc-url "$U" | python3 -I -c '
import json, sys
for r in json.load(sys.stdin):
    if int(r["type"], 16) != 126:  # a deposit pays no L1 fee
        print(r["transactionHash"], int(r.get("l1Fee", "0x0"), 16))
' >"$TMP/block"
    while read -r h receipt; do
        [ "$count" -lt "$SAMPLE" ] || break
        if [ "$receipt" -le "$floor" ]; then
            floored=$((floored + 1))
            continue
        fi
        raw=$(cast rpc eth_getRawTransactionByHash "$h" --rpc-url "$U" | tr -d '"')
        unsigned=$(python3 -I $PY unsign "$raw")
        read -r flzs ports <<<"$(python3 -I $PY fee "$raw" 0 "$l1" "$blob" "$bs" "$bbs")"
        read -r flzu portu <<<"$(python3 -I $PY fee "$unsigned" 68 "$l1" "$blob" "$bs" "$bbs")"
        oracle=$(call "$U" "$n" $ORACLE 'getL1Fee(bytes)(uint256)' "$unsigned")
        [ "$ports" = "$receipt" ] || die "port(signed) $ports != receipt l1Fee $receipt for $h"
        [ "$oracle" = "$portu" ] || die "getL1Fee $oracle != port(unsigned+68) $portu for $h"
        echo "$h $n $receipt $ports $oracle $portu $flzs $flzu" >>"$TMP/sample"
        count=$((count + 1))
    done <"$TMP/block"
    n=$((n - 1))
done
export FLOORED=$floored

# ---- 2. prices, from one Unichain block and one Ethereum block
UB=$(cast block-number --rpc-url "$U")
MB=$(cast block-number --rpc-url "$M")
read -r UL1 UBLOB UBS UBBS <<<"$(l1_params "$UB")"
UBASE=$(cast block "$UB" -f baseFeePerGas --rpc-url "$U")
UTIP=$(tip "$U" "$UB")
UTS=$(cast block "$UB" -f timestamp --rpc-url "$U")
OPS=$(call "$U" "$UB" $L1BLOCK 'operatorFeeScalar()(uint32)')
OPC=$(call "$U" "$UB" $L1BLOCK 'operatorFeeConstant()(uint64)')
UBAL=$(cast balance "$DEPLOYER_ADDRESS" --rpc-url "$U" --block "$UB")
MBASE=$(cast block "$MB" -f baseFeePerGas --rpc-url "$M")
MTIP=$(tip "$M" "$MB")
MTS=$(cast block "$MB" -f timestamp --rpc-url "$M")
MBAL=$(cast balance "$DEPLOYER_ADDRESS" --rpc-url "$M" --block "$MB")
ROUND=$(cast call $FEED 'latestRoundData()(uint80,int256,uint256,uint256,uint80)' --rpc-url "$M" --block "$MB")
ETHUSD=$(echo "$ROUND" | awk 'NR==2{print $1}')
ETHUSD_AT=$(echo "$ROUND" | awk 'NR==4{print $1}')
DEPOSIT=$(cast calldata 'depositETH(uint32,bytes)' 200000 0x)
BRIDGE_GAS=$(cast to-dec "$(cast rpc eth_estimateGas \
    "{\"from\":\"$DEPLOYER_ADDRESS\",\"to\":\"$BRIDGE\",\"value\":\"0x5af3107a4000\",\"data\":\"$DEPOSIT\"}" \
    --rpc-url "$M" | tr -d '"')")
FIRST=$(python3 -I -c 'import json,sys; print([t for t in json.load(open(sys.argv[1])) if t["group"]=="deploy"][0]["input"])' "$TXS")
SPLIT_EST=$(cast to-dec "$(cast rpc eth_estimateGas "{\"from\":\"$DEPLOYER_ADDRESS\",\"data\":\"$FIRST\"}" \
    --rpc-url "$U" | tr -d '"')")

# ---- 3. each fork transaction: L1 data fee and operator fee on live Unichain
python3 -I -c '
import json, sys
for i, t in enumerate(json.load(open(sys.argv[1]))):
    open(f"{sys.argv[2]}/input{i}", "w").write(t["input"])
    print(i, t["nonce"], t["gas"], t["to"] or "-", t["value"], t["gasUsed"])
' "$TXS" "$TMP" >"$TMP/txlist"
: >"$TMP/fees"
while read -r i nonce gas to value used; do
    unsigned=$(python3 -I $PY encode 130 "$nonce" "$UTIP" $((2 * UBASE + UTIP)) "$gas" "$to" "$value" \
        "$(cat "$TMP/input$i")")
    echo "$(call "$U" "$UB" $ORACLE 'getL1Fee(bytes)(uint256)' "$unsigned")" \
        "$(call "$U" "$UB" $ORACLE 'getOperatorFee(uint256)(uint256)' "$used")" >>"$TMP/fees"
done <"$TMP/txlist"

# ---- 4. the report
export UB UTS UBASE UTIP UL1 UBLOB UBS UBBS OPS OPC UBAL SPLIT_EST
export MB MTS MBASE MTIP MBAL ETHUSD ETHUSD_AT BRIDGE_GAS FEED BRIDGE
python3 -I - "$TXS" "$TMP/fees" "$TMP/sample" >"$TMP/inputs.json" <<'PY'
import datetime, json, os, sys
e = lambda k: int(os.environ[k])
txs = json.load(open(sys.argv[1]))
for t, line in zip(txs, open(sys.argv[2])):
    t["l1Fee"], t["operatorFee"] = (int(x) for x in line.split())
    for k in ("input", "logs"):
        del t[k]
sample = [line.split() for line in open(sys.argv[3])]
rows = [dict(zip(("hash", "block", "receipt", "portSigned", "oracle", "portUnsigned", "flzSigned",
                  "flzUnsigned"), [r[0]] + [int(x) for x in r[1:]])) for r in sample]
error = lambda r: (r["oracle"] - r["receipt"]) / r["receipt"] * 100
# The named example: the above-floor transaction where the estimator is furthest off.
check = dict(max(rows, key=lambda r: abs(error(r))))
errors = [error(r) for r in rows]
check.update(sample=len(rows), floored=e("FLOORED"), firstBlock=min(r["block"] for r in rows),
             lastBlock=max(r["block"] for r in rows), off=sum(1 for x in errors if x != 0),
             minErrorPct=min(errors), maxErrorPct=max(errors))
json.dump({
    "writtenAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
    "check": check,
    "txs": txs,
    "unichain": {"block": e("UB"), "timestamp": e("UTS"), "baseFee": e("UBASE"), "priorityFee": e("UTIP"),
                 "l1BaseFee": e("UL1"), "blobBaseFee": e("UBLOB"), "baseFeeScalar": e("UBS"),
                 "blobBaseFeeScalar": e("UBBS"), "operatorFeeScalar": e("OPS"), "operatorFeeConstant": e("OPC"),
                 "deployerBalance": e("UBAL"), "splitterEstimate": e("SPLIT_EST")},
    "mainnet": {"block": e("MB"), "timestamp": e("MTS"), "baseFee": e("MBASE"), "priorityFee": e("MTIP"),
                "deployerBalance": e("MBAL"), "ethUsd": e("ETHUSD"), "ethUsdUpdatedAt": e("ETHUSD_AT"),
                "bridgeGas": e("BRIDGE_GAS"), "feed": os.environ["FEED"], "bridge": os.environ["BRIDGE"]},
}, sys.stdout)
PY
python3 -I $PY report "$TMP/inputs.json" >"$OUT"
echo "wrote ${OUT#../}"
