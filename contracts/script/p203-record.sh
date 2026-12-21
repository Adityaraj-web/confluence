#!/usr/bin/env bash
# P2-03: records the demo from forge's broadcast files, its captured logs and the chain. Reads only: sends nothing.
# Writes the `demo` object into deployments/unichain.json, docs/evidence/p2-03-live-run.txt and p2-03-cost.md.
# Needs UNICHAIN_RPC_URL in the repo-root .env and P203_FUNDING_TX (the trader funding transfer's hash).
# The rehearsals point it elsewhere with P203_RPC_URL, P203_RUNS (the DemoV2/130 folder), P203_LOGS, P203_OUT,
# P203_EVIDENCE, P203_COST and P203_GATE_DIR.
# Run from anywhere:  P203_FUNDING_TX=0x... contracts/script/p203-record.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"

export P203_NODE=${P203_RPC_URL:-${UNICHAIN_RPC_URL:?set in .env}}
RUNS=${P203_RUNS:-broadcast/DemoV2.s.sol/130}
LOGS=${P203_LOGS:-broadcast/p203-logs}
OUT=${P203_OUT:-../deployments/unichain.json}
EVIDENCE=${P203_EVIDENCE:-../docs/evidence/p2-03-live-run.txt}
COST=${P203_COST:-../docs/evidence/p2-03-cost.md}
: "${P203_FUNDING_TX:?set P203_FUNDING_TX to the hash of the funding transfer}"
for f in "$RUNS/setup-latest.json" "$RUNS/swapExactIn-latest.json" "$RUNS/swapExactOut-latest.json" \
    "$LOGS/swapExactIn.log" "$LOGS/swapExactOut.log"; do
    [ -s "$f" ] || {
        echo "p203-record: $f is missing" >&2
        exit 1
    }
done
# A log holding the node's URL would put a key in the repo.
if grep -qF "$P203_NODE" "$LOGS"/*.log 2>/dev/null && [ -z "${P203_RPC_URL:-}" ]; then
    echo "p203-record: a log in $LOGS contains the RPC URL; remove it before recording" >&2
    exit 1
fi
python3 -I script/cost/p203_record.py "$RUNS/setup-latest.json" "$RUNS/swapExactIn-latest.json" \
    "$RUNS/swapExactOut-latest.json" "$LOGS" "$OUT" "$EVIDENCE" "$COST"
echo "wrote $OUT, $EVIDENCE and $COST"
