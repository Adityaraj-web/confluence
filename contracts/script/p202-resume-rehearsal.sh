#!/usr/bin/env bash
# P2-02 resume rehearsal: DeployV2 broadcast on a local anvil fork of Unichain, killed partway, finished with
# `forge script --resume`, then recorded and checked with the P202 tests. Everything is sent to 127.0.0.1; the live
# node is only read, by anvil's fork. The deployer is anvil's public dev account 0. forge signs locally with that
# published test key (from .env.example, never .env), as the real run signs locally from its keystore.
#
#   A: killed after the first splitter is sent; it is then mined. A transfer to the deployer lands mid-run.
#   B: killed after the second splitter is sent; the pending transaction is then dropped.
#
# Refuses to start if broadcast/ or cache/ already holds a saved DeployV2 run for chain 130.
# Needs UNICHAIN_RPC_URL in the repo-root .env. Run from anywhere:  contracts/script/p202-resume-rehearsal.sh
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
: "${UNICHAIN_RPC_URL:?set in .env}"

WHO=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266   # anvil dev account 0 (public)
OTHER=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 # anvil dev account 1 (public)
export DEPLOYER_ADDRESS=$WHO
KEY=$(grep -E '^DEPLOYER_PRIVATE_KEY=' ../.env.example | cut -d= -f2) # anvil's published key, local anvil only
[ "$(cast wallet address --private-key "$KEY")" = "$WHO" ] || {
    echo "p202-rehearsal: .env.example does not hold anvil's dev key 0" >&2
    exit 1
}
PORT=${P202_PORT:-8547}
RPC=http://127.0.0.1:$PORT # the only endpoint anything is sent to
OUT=out/p202-rehearsal
SAVED=(broadcast/DeployV2.s.sol/130 cache/DeployV2.s.sol/130)
# Refuse to start over a saved run: this script moves these folders into $OUT, which its next run deletes, and they
# may be the record of a real broadcast. A dry run alone (dry-run/) is not a saved run. Keep this above everything
# that moves or deletes.
for d in "${SAVED[@]}"; do
    for f in "$d"/run-*.json; do
        [ ! -e "$f" ] || {
            echo "p202-rehearsal: refusing to start: $f is a saved run." >&2
            echo "  It may be the record of a live broadcast. Back up $d and move it away yourself, then run again." >&2
            exit 1
        }
    done
done
rm -rf "$OUT"
mkdir -p "$OUT"
ANVIL=

die() {
    echo "p202-rehearsal: $*" >&2
    exit 1
}
# Saved sequences must not survive: a later --resume on mainnet would pick one up.
set_aside() { # $1: folder to move them into
    local d
    for d in "${SAVED[@]}"; do
        if [ -d "$d" ]; then
            mkdir -p "$1/$(dirname "$d")"
            mv "$d" "$1/$d"
        fi
    done
}
trap '[ -z "$ANVIL" ] || kill "$ANVIL" 2>/dev/null || true; set_aside "$OUT/leftover"' EXIT
set_aside "$OUT/before"

forge build >/dev/null

pending() { cast rpc txpool_status --rpc-url "$RPC" | python3 -I -c 'import json,sys; print(int(json.load(sys.stdin)["pending"],16))'; }
wait_pending() {
    for _ in $(seq 1 600); do
        [ "$(pending)" = 1 ] && return 0
        sleep 0.5
    done
    die "no pending transaction"
}
deploy() { forge script script/DeployV2.s.sol --rpc-url "$RPC" --sender "$WHO" --private-key "$KEY" --slow "$@"; }

scenario() { # $1: A or B
    local name=$1 dir=$OUT/$1 forge_pid start
    mkdir -p "$dir"
    cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && die "port $PORT is already in use"
    # --network ethereum: an OP anvil takes an L1 fee that its receipts do not report (measured), so the record
    # script's balance check could not close. A live receipt reports it as l1Fee.
    anvil --fork-url "$UNICHAIN_RPC_URL" --chain-id 130 --network ethereum --port "$PORT" --silent &
    ANVIL=$!
    for _ in $(seq 1 150); do
        cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break
        sleep 0.2
    done
    cast rpc anvil_setCode "$WHO" 0x --rpc-url "$RPC" >/dev/null # the dev account may carry a 7702 delegation
    cast rpc anvil_setBalance "$WHO" 0xde0b6b3a7640000 --rpc-url "$RPC" >/dev/null
    cast rpc evm_setAutomine false --rpc-url "$RPC" >/dev/null
    start=$(cast nonce "$WHO" --rpc-url "$RPC")

    # forge itself, not the `deploy` function: a backgrounded function is a subshell, and killing it leaves forge running.
    forge script script/DeployV2.s.sol --rpc-url "$RPC" --sender "$WHO" --private-key "$KEY" --slow --broadcast \
        >"$dir/first.log" 2>&1 &
    forge_pid=$!
    wait_pending
    if [ "$name" = B ]; then
        cast rpc anvil_mine 1 --rpc-url "$RPC" >/dev/null # the first splitter
        for _ in $(seq 1 600); do
            [ "$(cast nonce "$WHO" --rpc-url "$RPC" --block pending)" = $((start + 2)) ] && break
            sleep 0.5
        done
        wait_pending
    fi
    sleep 2 # forge has the hash on disk
    kill -9 "$forge_pid"
    wait "$forge_pid" 2>/dev/null || true
    ! pgrep -f "forge script script/DeployV2.s.sol --rpc-url $RPC" >/dev/null || die "$name: forge survived the kill"
    if [ "$name" = A ]; then
        cast rpc anvil_mine 1 --rpc-url "$RPC" >/dev/null
    else
        cast rpc anvil_dropAllTransactions --rpc-url "$RPC" >/dev/null
    fi
    local mid=$(($(cast nonce "$WHO" --rpc-url "$RPC") - start))
    [ "$mid" = 1 ] || die "$name: expected 1 mined transaction at the interruption, got $mid"
    cast rpc evm_setAutomine true --rpc-url "$RPC" >/dev/null
    if [ "$name" = A ]; then # an incoming transfer between the first and last deploy block
        cast send "$WHO" --value 1234 --from "$OTHER" --unlocked --rpc-url "$RPC" >/dev/null
    fi

    deploy --resume >"$dir/resume.log" 2>&1 || {
        cat "$dir/resume.log" >&2
        die "$name: resume failed"
    }
    [ "$(cast nonce "$WHO" --rpc-url "$RPC")" = $((start + 4)) ] || die "$name: nonce after resume"
    for c in splitter splitterOut hook bandGuard lens; do
        a=$(grep -F "  predicted $c " "$dir/first.log" | awk '{print $NF}')
        [ -n "$a" ] || die "$name: no prediction for $c"
        [ "$(cast code "$a" --rpc-url "$RPC")" != 0x ] || die "$name: no code at predicted $c $a"
        echo "$name: $c at predicted $a"
    done

    P202_RPC_URL=$RPC P202_DEPLOYMENTS=$dir/unichain.json P202_COST=$dir/cost.md P202_GATE=$dir/no-gate.json \
        script/p202-record.sh
    P202_RPC_URL=$RPC P202_DEPLOYMENTS=./$dir/unichain.json \
        forge test --match-path test/fork/P202Live.t.sol --no-storage-caching >"$dir/tests.log" 2>&1 || {
        tail -20 "$dir/tests.log" >&2
        die "$name: P202 tests"
    }
    grep "PASS\|Suite result" "$dir/tests.log"
    grep "incoming" "$dir/cost.md" || true
    if [ "${P202_KEEP:-}" = "$name" ]; then
        echo "anvil left running on $RPC (pid $ANVIL) for the mutation checks"
        ANVIL=
        set_aside "$dir"
        exit 0
    fi
    set_aside "$dir"
    kill "$ANVIL"
    wait "$ANVIL" 2>/dev/null || true
    ANVIL=
}

for s in ${P202_SCENARIOS:-A B}; do scenario "$s"; done
echo "resume rehearsal passed"
