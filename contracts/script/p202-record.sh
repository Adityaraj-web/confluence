#!/usr/bin/env bash
# P2-02: records the deployment from forge's broadcast file and the chain. Reads only: sends nothing.
# Writes deployments/unichain.json and docs/evidence/p2-02-cost.md. Needs UNICHAIN_RPC_URL in the repo-root .env.
# The rehearsal points it elsewhere with P202_RPC_URL, P202_RUN, P202_DEPLOYMENTS and P202_COST.
# Run from anywhere:  contracts/script/p202-record.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"

export P202_NODE=${P202_RPC_URL:-${UNICHAIN_RPC_URL:?set in .env}}
RUN=${P202_RUN:-broadcast/DeployV2.s.sol/130/run-latest.json}
OUT=${P202_DEPLOYMENTS:-../deployments/unichain.json}
COST=${P202_COST:-../docs/evidence/p2-02-cost.md}
GATE=${P202_GATE:-../docs/evidence/p2-02-go-gate.json}
[ -s "$RUN" ] || {
    echo "p202-record: $RUN is missing" >&2
    exit 1
}
COMPILER=$(forge config --json | python3 -I -c 'import json,sys; c=json.load(sys.stdin); print(json.dumps({"solc": c["solc"], "viaIr": c["via_ir"], "optimizerRuns": c["optimizer_runs"], "evmVersion": c["evm_version"]}))')
python3 -I script/cost/p202_record.py "$RUN" "$OUT" "$COST" "$(git rev-parse main)" "$COMPILER" "$GATE"
echo "wrote $OUT and $COST"
