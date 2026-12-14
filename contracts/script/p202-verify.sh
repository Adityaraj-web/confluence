#!/usr/bin/env bash
# P2-02 verification: submits the five contracts to Unichain's Blockscout (no key) and prints the Uniscan commands,
# which are run by hand with the owner's own Etherscan key. API submissions, not transactions. One contract failing
# does not stop the others. Reads deployments/unichain.json; writes docs/evidence/p2-02-verify.md.
# Run from anywhere:  contracts/script/p202-verify.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

REC=../deployments/unichain.json
OUT=../docs/evidence/p2-02-verify.md
BS=https://unichain.blockscout.com
[ -s "$REC" ] || {
    echo "p202-verify: $REC is missing" >&2
    exit 1
}
state() { # address: what Blockscout says
    curl -s -m 30 -A p202-verify "$BS/api/v2/smart-contracts/$1" |
        python3 -I -c 'import json,sys; print("verified" if json.load(sys.stdin).get("is_verified") else "NOT verified")' 2>/dev/null ||
        echo "status unreadable"
}
get() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["contracts"][sys.argv[2]][sys.argv[3]])' "$REC" "$1" "$2"; }
SETTINGS="--chain 130 --compiler-version 0.8.30 --num-of-optimizations 700 --via-ir --evm-version cancun --watch"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

{
    echo "# P2-02: explorer verification"
    echo
    echo "Written by \`contracts/script/p202-verify.sh\` (Blockscout). Settings: \`$SETTINGS\`."
    echo
    echo "| contract | address | Blockscout |"
    echo "| --- | --- | --- |"
} >"$OUT"
: >"$TMP/failures"
UNISCAN=""
for key in splitter splitterOut hook bandGuard lens; do
    name=$(get $key name)
    addr=$(get $key address)
    args=$(get $key constructorArgs)
    extra=()
    [ "$args" = 0x ] || extra=(--constructor-args "$args")
    # Blockscout rate-limits keyless requests: skip what is verified, and wait before each retry.
    status=$(state "$addr")
    for wait in ${P202_WAITS:-0 60 120 180 240}; do
        [ "$status" != verified ] || break
        sleep "$wait"
        # shellcheck disable=SC2086
        forge verify-contract "$addr" "src/$name.sol:$name" $SETTINGS "${extra[@]}" \
            --skip-is-verified-check --verifier blockscout --verifier-url "$BS/api/" >"$TMP/$name.log" 2>&1 || true
        sleep 20
        status=$(state "$addr")
    done
    echo "| $name | \`$addr\` | $status |" >>"$OUT"
    [ "$status" = verified ] || {
        echo "- $name: $(tail -5 "$TMP/$name.log" | tr '\n' ' ')" >>"$TMP/failures"
    }
    UNISCAN+="forge verify-contract $addr src/$name.sol:$name $SETTINGS ${extra[*]} --verifier etherscan --etherscan-api-key \"\$ETHERSCAN_API_KEY\""$'\n'
done
if [ -s "$TMP/failures" ]; then
    {
        echo
        echo "## Not verified on Blockscout"
        cat "$TMP/failures"
    } >>"$OUT"
fi
cat "$OUT"
printf '\nUniscan: run these yourself from contracts/, with your own key in ETHERSCAN_API_KEY:\n\n%s' "$UNISCAN"
