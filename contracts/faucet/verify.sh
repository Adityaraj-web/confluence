#!/usr/bin/env bash
# P3-02: submits the deployed faucet's source to Unichain's Blockscout (no key) and prints the Uniscan command, which
# Adityaraj runs with his own Etherscan key. An API submission, not a transaction. A partial match is expected for
# D-54's reason and is recorded, not fixed.
# The compiler settings are read from the faucet artifact's metadata; the address and constructor arguments from
# `demo.faucet` in deployments/unichain.json. Nothing is typed by hand. Writes docs/evidence/p3-02-faucet-verify.md.
# Run from anywhere:  contracts/faucet/verify.sh [--print]
#   --print  show the command and build the submission locally; sends nothing.
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/
export FOUNDRY_PROFILE=faucet

REC=${FAUCET_DEPLOYMENTS:-../deployments/unichain.json}
OUT=${FAUCET_VERIFY_OUT:-../docs/evidence/p3-02-faucet-verify.md}
ART=out-faucet/TestTokenFaucet.sol/TestTokenFaucet.json
CONTRACT=faucet/TestTokenFaucet.sol:TestTokenFaucet
BS=https://unichain.blockscout.com
[ -s "$ART" ] || { echo "verify: $ART is missing; run FOUNDRY_PROFILE=faucet forge build first" >&2; exit 1; }

read -r ADDR ARGS < <(python3 -I -c '
import json, sys
f = json.load(open(sys.argv[1]))["demo"].get("faucet")
if not f: sys.exit("verify: no demo.faucet in the record; deploy and record.py first")
print(f["address"], f["constructorArgs"])' "$REC")
SETTINGS=$(python3 -I -c '
import json, sys
meta = json.load(open(sys.argv[1]))["metadata"]
if isinstance(meta, str): meta = json.loads(meta)
s = meta["settings"]
print("--chain 130 --compiler-version", meta["compiler"]["version"], "--num-of-optimizations", s["optimizer"]["runs"],
      "--via-ir" if s.get("viaIR") else "", "--evm-version", s["evmVersion"])' "$ART")
SUBMIT="forge verify-contract $ADDR $CONTRACT $SETTINGS --constructor-args $ARGS"
BLOCKSCOUT="$SUBMIT --skip-is-verified-check --watch --verifier blockscout --verifier-url $BS/api/"
UNISCAN="$SUBMIT --watch --verifier etherscan --etherscan-api-key \"\$ETHERSCAN_API_KEY\""

if [ "${1:-}" = --print ]; then
    # shellcheck disable=SC2086
    $SUBMIT --show-standard-json-input | python3 -I -c '
import json, sys
d = json.load(sys.stdin)
print("submission builds: sources", ", ".join(sorted(d["sources"])))'
    printf '\n%s\n\nUniscan, with your own key:\n\n%s\n' "$BLOCKSCOUT" "$UNISCAN"
    exit 0
fi

state() {
    curl -s -m 30 -A p302-verify "$BS/api/v2/smart-contracts/$ADDR" |
        python3 -I -c 'import json,sys; print("verified" if json.load(sys.stdin).get("is_verified") else "NOT verified")' 2>/dev/null ||
        echo "status unreadable"
}
# The same submission as a file, for Blockscout's upload form.
$SUBMIT --show-standard-json-input >out-faucet/standard-input.json
LOG=$(mktemp)
trap 'rm -f "$LOG"' EXIT
status=$(state)
CHALLENGE=""
# Keyless submissions are rate limited: retried with waits.
for wait in ${FAUCET_WAITS:-0 60 120 180 240}; do
    [ "$status" != verified ] || break
    sleep "$wait"
    $BLOCKSCOUT >"$LOG" 2>&1 || true
    # A browser challenge in the API's place: not something to retry or get round.
    if grep -q "Just a moment" "$LOG"; then CHALLENGE=1; break; fi
    sleep 20
    status=$(state)
done
{
    echo "# P3-02: explorer verification of the faucet"
    echo
    echo "Written by \`contracts/faucet/verify.sh\`. Settings, read from the artifact's metadata: \`$SETTINGS\`."
    echo
    echo "| address | Blockscout |"
    echo "| --- | --- |"
    echo "| \`$ADDR\` | $status |"
    if [ -n "$CHALLENGE" ]; then
        echo
        echo "Not submitted: Blockscout's API answered with a Cloudflare browser challenge. Submit in a browser instead:"
        echo "upload \`contracts/out-faucet/standard-input.json\` as standard JSON input, compiler and settings as above."
    elif [ "$status" != verified ]; then
        echo
        echo "Last answer: $(tail -5 "$LOG" | tr '\n' ' ' | cut -c1-600)"
    fi
} >"$OUT"
cat "$OUT"
printf '\nUniscan: run this yourself from contracts/, with FOUNDRY_PROFILE=faucet and your own key:\n\n%s\n' "$UNISCAN"
[ "$status" = verified ]
