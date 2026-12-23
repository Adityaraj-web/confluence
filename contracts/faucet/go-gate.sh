#!/usr/bin/env bash
# P3-02 go gate for the faucet's three transactions. Reads only: sends nothing, takes no key and never runs
# `forge script`, so it can leave no saved sequence for a later `--resume` to send. Writes
# docs/evidence/p3-02-faucet-gate.md (or $FAUCET_GATE_OUT); exits 1 on NO GO.
# Needs UNICHAIN_RPC_URL in the repo-root .env (FAUCET_GATE_RPC points it elsewhere for a rehearsal).
# Run from anywhere:  contracts/faucet/go-gate.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
: "${UNICHAIN_RPC_URL:?set in .env}"
export FOUNDRY_PROFILE=faucet
exec python3 -I faucet/gate.py
