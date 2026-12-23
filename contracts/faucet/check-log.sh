#!/usr/bin/env bash
# P3-02: run before pasting or keeping a deploy log. If it holds the RPC URL, the URL is replaced with <rpc>.
# Usage: contracts/faucet/check-log.sh [log ...]   (default: broadcast-faucet/logs/deploy.log)
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/
preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
: "${UNICHAIN_RPC_URL:?set in .env}"
files=("$@")
[ ${#files[@]} -gt 0 ] || files=(broadcast-faucet/logs/deploy.log)
python3 -I - "${files[@]}" <<'PY'
import os, sys
url = os.environ["UNICHAIN_RPC_URL"]
for path in sys.argv[1:]:
    with open(path, errors="replace") as f:
        text = f.read()
    n = text.count(url)
    if n:
        with open(path, "w") as f:
            f.write(text.replace(url, "<rpc>"))
    print(f"{path}: the RPC URL was there {n} times and is removed" if n else f"{path}: clean")
PY
