#!/usr/bin/env bash
# P2-03 go gate: simulates one DemoV2 run (setup, exactIn or exactOut) against live Unichain with no --broadcast and no
# key, prices it at one live block and says GO or NO GO. Reads only: sends nothing. Writes
# docs/evidence/p2-03-go-gate-<mode>.md and .json; exits 1 on NO GO.
# Needs UNICHAIN_RPC_URL, DEPLOYER_ADDRESS and TRADER_ADDRESS in the repo-root .env.
# Run from anywhere:  contracts/script/p203-go-gate.sh setup|exactIn|exactOut
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
: "${UNICHAIN_RPC_URL:?set in .env}" "${DEPLOYER_ADDRESS:?set in .env}" "${TRADER_ADDRESS:?set in .env}"
exec python3 -I script/cost/p203_gate.py "${1:?usage: p203-go-gate.sh setup|exactIn|exactOut}"
