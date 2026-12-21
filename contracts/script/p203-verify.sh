#!/usr/bin/env bash
# P2-03 verification of the two demo test tokens: submits them to Unichain's Blockscout (no key) and prints the
# Uniscan commands, which Adityaraj runs with his own Etherscan key. API submissions, not transactions. A partial match
# on Blockscout is expected for D-54's reason and is recorded, not fixed.
# The compiler settings are read from the ConfluenceTestToken artifact's metadata and checked against `forge config`;
# nothing is typed by hand. The constructor arguments come from deployments/unichain.json.
# Reads deployments/unichain.json; writes docs/evidence/p2-03-verify.md.
# Run from anywhere:  contracts/script/p203-verify.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

REC=${P203_DEPLOYMENTS:-../deployments/unichain.json}
OUT=${P203_VERIFY_OUT:-../docs/evidence/p2-03-verify.md}
ART=out/ConfluenceTestToken.sol/ConfluenceTestToken.json
BS=https://unichain.blockscout.com
[ -s "$REC" ] || {
    echo "p203-verify: $REC is missing" >&2
    exit 1
}
[ -s "$ART" ] || {
    echo "p203-verify: $ART is missing; run forge build first" >&2
    exit 1
}
# Compiler settings: artifact metadata, cross-checked against forge's own config.
SETTINGS=$(forge config --json | python3 -I -c '
import json, sys
cfg = json.load(sys.stdin)
meta = json.load(open(sys.argv[1]))["metadata"]
if isinstance(meta, str):
    meta = json.loads(meta)
s = meta["settings"]
ver = meta["compiler"]["version"]
runs = s["optimizer"]["runs"]
via = bool(s.get("viaIR"))
evm = s["evmVersion"]
assert ver.split("+")[0] == cfg["solc"], (ver, cfg["solc"])
assert runs == cfg["optimizer_runs"] and via == cfg["via_ir"] and evm == cfg["evm_version"], "artifact metadata differs from foundry.toml"
print(f"--chain 130 --compiler-version {ver} --num-of-optimizations {runs}" + (" --via-ir" if via else "") + f" --evm-version {evm} --watch")
' "$ART")
get() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["demo"]["tokens"][sys.argv[2]][sys.argv[3]])' "$REC" "$1" "$2"; }
state() { # address: what Blockscout says
    curl -s -m 30 -A p203-verify "$BS/api/v2/smart-contracts/$1" |
        python3 -I -c 'import json,sys; d=json.load(sys.stdin); print("verified" if d.get("is_verified") else "NOT verified")' 2>/dev/null ||
        echo "status unreadable"
}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
CONTRACT=script/mocks/ConfluenceTestToken.sol:ConfluenceTestToken
{
    echo "# P2-03: explorer verification of the two test tokens"
    echo
    echo "Written by \`contracts/script/p203-verify.sh\` (Blockscout). Settings, read from the artifact's metadata: \`$SETTINGS\`."
    echo
    echo "| token | address | Blockscout |"
    echo "| --- | --- | --- |"
} >"$OUT"
: >"$TMP/failures"
UNISCAN=""
for key in mUSDC mMUMB; do
    addr=$(get "$key" address)
    args=$(get "$key" constructorArgs)
    status=$(state "$addr")
    for wait in ${P203_WAITS:-0 60 120 180 240}; do
        [ "$status" != verified ] || break
        sleep "$wait"
        # shellcheck disable=SC2086
        forge verify-contract "$addr" "$CONTRACT" $SETTINGS --constructor-args "$args" \
            --skip-is-verified-check --verifier blockscout --verifier-url "$BS/api/" >"$TMP/$key.log" 2>&1 || true
        sleep 20
        status=$(state "$addr")
    done
    echo "| $key | \`$addr\` | $status |" >>"$OUT"
    [ "$status" = verified ] || echo "- $key: $(tail -5 "$TMP/$key.log" | tr '\n' ' ')" >>"$TMP/failures"
    UNISCAN+="forge verify-contract $addr $CONTRACT $SETTINGS --constructor-args $args --verifier etherscan --etherscan-api-key \"\$ETHERSCAN_API_KEY\""$'\n'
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
