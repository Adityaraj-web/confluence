#!/usr/bin/env bash
# P2-03 rehearsals on a local anvil fork of Unichain (chain id 130, `--network ethereum`: the record script's l1Fee term
# is not rehearsed, D-54). Everything is sent to 127.0.0.1; the live node is only read, by anvil's fork.
#
#   p203-rehearsal.sh 1   Real addresses (DEPLOYER_ADDRESS, TRADER_ADDRESS, impersonated): the trader's funding transfer,
#                         the go gates, setup, then for each swap the D-55 measurements and the broadcast; the record
#                         script and the P203 tests run against the result. Writes docs/evidence/p2-03-rehearsal-1.txt.
#   p203-rehearsal.sh 2   Local signers: anvil's published accounts 0 and 1 (from .env.example) imported as two TEMPORARY
#                         keystores, then the exact commands of docs/DEPLOY.md (L4, L6, L8) with one forge run signing
#                         `setup` for both accounts, killed midway and finished with the DEPLOY.md --resume text.
#                         Writes docs/evidence/p2-03-rehearsal-2.txt.
#
# Refuses to start if a saved DemoV2 sequence for chain 130 exists in broadcast/ or cache/ (it may be the record of a live
# run), or if broadcast/p203-logs exists. Its own sequences are moved into out/p203-rehearsal/<n>/ on exit.
# Needs UNICHAIN_RPC_URL, DEPLOYER_ADDRESS and (mode 1) TRADER_ADDRESS in the repo-root .env.
# Run from anywhere:  contracts/script/p203-rehearsal.sh 1|2
set -euo pipefail
cd "$(dirname "$0")/.." # contracts/

preset=$(export -p)
set -a
# shellcheck disable=SC1091
. ../.env
set +a
eval "$preset"
MODE=${1:?usage: p203-rehearsal.sh 1|2}
[ "$MODE" = 1 ] || [ "$MODE" = 2 ] || {
    echo "usage: p203-rehearsal.sh 1|2" >&2
    exit 1
}
: "${UNICHAIN_RPC_URL:?set in .env}" "${DEPLOYER_ADDRESS:?set in .env}"
LIVE_DEPLOYER=$DEPLOYER_ADDRESS

die() {
    echo "p203-rehearsal: $*" >&2
    exit 1
}

# ---- guards: nothing is moved or started before these pass
SAVED=(broadcast/DemoV2.s.sol/130 cache/DemoV2.s.sol/130)
for d in "${SAVED[@]}"; do
    for f in "$d"/run-*.json "$d"/*-latest.json; do
        [ ! -e "$f" ] || die "refusing to start: $f is a saved run (it may be the record of a live run). Back up $d and move it away yourself."
    done
done
[ ! -e broadcast/p203-logs ] || die "refusing to start: broadcast/p203-logs exists (the live run's logs)"

PORT=$((8547 + MODE))
RPC=http://127.0.0.1:$PORT # the only endpoint anything is sent to
OUT=out/p203-rehearsal/$MODE
EV=../docs/evidence/p2-03-rehearsal-$MODE.txt
rm -rf "$OUT"
mkdir -p "$OUT/logs" "$OUT/gates"
ANVIL=
KS=$HOME/.foundry/keystores
K0=p203-rehearsal-anvil0
K1=p203-rehearsal-anvil1
KEYSTORES_MADE=0

cleanup() {
    [ -z "$ANVIL" ] || kill "$ANVIL" 2>/dev/null || true
    # Saved sequences must not survive: a later --resume on mainnet would pick one up.
    for d in "${SAVED[@]}"; do
        if [ -d "$d" ]; then
            mkdir -p "$OUT/leftover/$(dirname "$d")"
            mv "$d" "$OUT/leftover/$d"
        fi
    done
    if [ "$KEYSTORES_MADE" = 1 ]; then
        # exactly these two files; no globs
        rm -f "$KS/$K0" "$KS/$K1"
        echo "keystores after the rehearsal:" && ls -1 "$KS"
    fi
}
trap cleanup EXIT

hook=$(python3 -I -c 'import json; print(json.load(open("../deployments/unichain.json"))["contracts"]["hook"]["address"])')
lens=$(python3 -I -c 'import json; print(json.load(open("../deployments/unichain.json"))["contracts"]["lens"]["address"])')
UR=0xEf740bf23aCaE26f6492B10de645D6B98dC8Eaf3
SWAP_TOPIC=$(cast keccak "ConfluenceSwap(bytes32,bool,bool,int256,int24,int24,uint160,uint128,uint24,(bytes32,uint256,uint256,uint8)[])")

cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && die "port $PORT is already in use"
FORK_BLOCK=$(cast block-number --rpc-url "$UNICHAIN_RPC_URL")
# The fork's gas prices are the live ones (base fee and the median priority fee of the fork block), so that funding and
# fees are rehearsed at the prices the live runs pay. anvil's own default (about 1 gwei) is 2,000 times higher.
BASE_FEE=$(cast block "$FORK_BLOCK" -f baseFeePerGas --rpc-url "$UNICHAIN_RPC_URL")
TIP=$(cast rpc eth_feeHistory 0x1 "$(cast to-hex "$FORK_BLOCK")" '[50]' --rpc-url "$UNICHAIN_RPC_URL" |
    python3 -I -c 'import json,sys; print(max(int(json.load(sys.stdin)["reward"][0][0], 16), 1))')
MAX_FEE=$((2 * BASE_FEE + TIP))
anvil --fork-url "$UNICHAIN_RPC_URL" --fork-block-number "$FORK_BLOCK" --chain-id 130 --network ethereum --port "$PORT" \
    --base-fee "$BASE_FEE" --gas-price "$MAX_FEE" --silent &
ANVIL=$!
for _ in $(seq 1 150); do
    cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break
    sleep 0.2
done
[ "$(cast chain-id --rpc-url "$RPC")" = 130 ] || die "anvil did not come up as chain 130"
forge build >/dev/null

rpc() { cast rpc "$@" --rpc-url "$RPC"; }
logged() { grep -F "  $2" "$OUT/logs/$1.log" | tail -1 | awk '{print $NF}'; }
nonce() { cast nonce "$1" --rpc-url "$RPC"; }
gate() { # $1: setup|exactIn|exactOut. The go gate, against the fork.
    P203_GATE_RPC=$RPC P203_PRICE_RPC=$UNICHAIN_RPC_URL P203_GATE_OUT=$OUT/gates script/p203-go-gate.sh "$1" >"$OUT/gates/$1.txt" 2>&1 || {
        cat "$OUT/gates/$1.txt" >&2
        die "the $1 gate said NO GO"
    }
    grep -m1 "GO" "$OUT/gates/$1.txt"
}
mode_fn() { [ "$1" = exactIn ] && echo swapExactIn || echo swapExactOut; }
# The text of a marked command block of docs/DEPLOY.md (the exact string Adityaraj will type).
block() {
    python3 -I - "$1" <<'PY'
import re, sys
t = open("../docs/DEPLOY.md").read()
m = re.search(r"<!-- p203:%s -->\n```bash\n(.*?)\n```" % re.escape(sys.argv[1]), t, re.S)
if not m:
    sys.exit("no block " + sys.argv[1])
print(m.group(1))
PY
}

{
    echo "P2-03 rehearsal $MODE: anvil fork of live Unichain (chain id 130), every transaction sent to $RPC"
    echo "Written by contracts/script/p203-rehearsal.sh $MODE on $(date -u +%Y-%m-%dT%H:%MZ); commit $(git rev-parse --short HEAD)."
    echo "Nothing here was sent to a live network."
    echo
    echo "fork block   $FORK_BLOCK"
    echo "gas prices   base fee $BASE_FEE wei, priority fee $TIP wei, max fee $MAX_FEE wei (live, at the fork block)"
    echo "tools        $(forge --version | head -1), $(anvil --version | head -1)"
    echo "hook / lens  $hook / $lens"
} >"$EV"

# =====================================================================================================================
if [ "$MODE" = 1 ]; then
    : "${TRADER_ADDRESS:?set TRADER_ADDRESS in .env (rehearsal 1 uses the real trader)}"
    D=$DEPLOYER_ADDRESS
    T=$TRADER_ADDRESS
    export DEPLOYER_ADDRESS TRADER_ADDRESS
    for who in "$D" "$T"; do rpc anvil_impersonateAccount "$who" >/dev/null; done
    [ "$(nonce "$D")" = 4 ] || die "the deployer's nonce on the fork is $(nonce "$D"), not 4"
    [ "$(cast code "$T" --rpc-url "$RPC")" = 0x ] || die "the trader has code"
    FUND=${P203_FUND_WEI:-30000000000000}
    {
        echo "deployer     $D (impersonated), nonce $(nonce "$D"), balance $(cast balance "$D" --rpc-url "$RPC") wei"
        echo "trader       $T (impersonated), nonce $(nonce "$T"), balance $(cast balance "$T" --rpc-url "$RPC") wei"
        echo "funding      $FUND wei"
        echo
    } >>"$EV"

    FUND_TX=$(cast send "$T" --value "$FUND" --from "$D" --unlocked --rpc-url "$RPC" --json | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["transactionHash"])')
    [ "$(nonce "$D")" = 5 ] || die "funding did not take nonce 4"
    echo "funding transfer $FUND_TX"

    echo "== go gate: setup (against the fork) ==" | tee -a "$EV"
    gate setup | tee -a "$EV"
    forge script script/DemoV2.s.sol --sig "setup(address)" "$hook" --rpc-url "$RPC" --sender "$D" --unlocked --broadcast --slow \
        >"$OUT/logs/setup.log" 2>&1 || {
        tail -30 "$OUT/logs/setup.log" >&2
        die "setup failed"
    }
    USDC=$(logged setup "predicted mUSDC")
    MUMB=$(logged setup "predicted mMUMB")
    [ "$(nonce "$D")" = 22 ] || die "the deployer's nonce after setup is $(nonce "$D"), not 22"
    {
        echo
        echo "== setup (19 transactions: the deployer's 17 from nonce 5, the trader's 2 approvals) =="
        echo "predicted mUSDC $USDC"
        echo "predicted mMUMB $MUMB"
        echo "deployer nonce after: $(nonce "$D") (22); trader nonce after: $(nonce "$T")"
        echo "mUSDC is currency0: $([ "$(printf '%s\n%s\n' "${USDC,,}" "${MUMB,,}" | sort | head -1)" = "${USDC,,}" ] && echo yes || echo NO)"
    } | tee -a "$EV"

    for mode in exactIn exactOut; do
        fn=$(mode_fn $mode)
        rpc anvil_mine 1 >/dev/null # a block with no swap, so the quote is the next block's
        {
            echo
            echo "== go gate: $mode =="
        } | tee -a "$EV"
        gate "$mode" | tee -a "$EV"
        # The dry run: the numbers and the exact calldata.
        forge script script/DemoV2.s.sol --sig "$fn(address,address,address,address)" "$hook" "$lens" "$USDC" "$MUMB" \
            --rpc-url "$RPC" --sender "$T" >"$OUT/logs/$fn.dry.log" 2>&1 || {
            tail -30 "$OUT/logs/$fn.dry.log" >&2
            die "$fn dry run failed"
        }
        EST_B=$(grep -F "  estimate of this call" "$OUT/logs/$fn.dry.log" | tail -1 | awk '{print $NF}')
        EST_U=$(grep -F "  estimate with no bound" "$OUT/logs/$fn.dry.log" | tail -1 | awk '{print $NF}')
        MINH=$(grep -F "  Lens minHookGas" "$OUT/logs/$fn.dry.log" | tail -1 | awk '{print $NF}')
        DATA=$(python3 -I -c 'import json,sys; t=json.load(open(sys.argv[1]))["transactions"][0]["transaction"]; print(t.get("input") or t["data"])' \
            "broadcast/DemoV2.s.sol/130/dry-run/$fn-latest.json")
        # Its own dry-run sequence is not left where forge --resume (or the next gate) would find it.
        python3 -I script/cost/p203_gate.py sweep >/dev/null
        python3 -I script/cost/p203_measure.py "$RPC" "$T" "$UR" "$DATA" "$hook" "$EST_B" "$EST_U" "$MINH" "$SWAP_TOPIC" "$MAX_FEE" "$TIP" \
            >"$OUT/measure-$mode.json"
        {
            echo
            echo "== D-55 measurements: $mode (state: the block after an empty block, before the swap) =="
            python3 -I - "$OUT/measure-$mode.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
print(f"est_bounded {m['estBounded']:,}   est_unbounded {m['estUnbounded']:,}   Lens minHookGas {m['minHookGas']:,}   lowest limit with the leg FILLED {m['gMin']:,}")
print(f"{'candidate':<66} {'limit':>10} {'status':>6} {'leg':>4} {'gas used':>10} {'room over lowest':>17}")
for name, r in m["candidates"].items():
    leg = "-" if r.get("legStatus") is None else r["legStatus"]
    print(f"{name:<66} {r['gas']:>10,} {r.get('status','-'):>6} {leg:>4} {r.get('gasUsed','-'):>10} {('-' if r.get('room') is None else format(r['room'], ',')):>17}")
PY
        } | tee -a "$EV"
        forge script script/DemoV2.s.sol --sig "$fn(address,address,address,address)" "$hook" "$lens" "$USDC" "$MUMB" \
            --rpc-url "$RPC" --sender "$T" --unlocked --broadcast >"$OUT/logs/$fn.log" 2>&1 || {
            tail -30 "$OUT/logs/$fn.log" >&2
            die "$fn failed"
        }
        echo "broadcast $fn: gas limit sent $(logged "$fn" "gas limit sent")" | tee -a "$EV"
    done

    P203_RPC_URL=$RPC P203_RUNS=broadcast/DemoV2.s.sol/130 P203_LOGS=$OUT/logs P203_OUT=$OUT/unichain.json \
        P203_EVIDENCE=$OUT/live-run.txt P203_COST=$OUT/cost.md P203_GATE_DIR=$OUT/gates P203_FUNDING_TX=$FUND_TX \
        script/p203-record.sh | tee -a "$EV"
    {
        echo
        echo "== record: $OUT/live-run.txt =="
        cat "$OUT/live-run.txt"
        echo
        echo "== cost: $OUT/cost.md (fees at the fork's own gas prices, which are not the live ones: this only proves the"
        echo "   script and the identities; the gates above price at the live node) =="
        cat "$OUT/cost.md"
    } >>"$EV"
    echo
    echo "== P203 tests against this fork =="
    set +e
    P203_RPC_URL=$RPC P203_DEPLOYMENTS=./$OUT/unichain.json forge test --match-path test/fork/P203Live.t.sol --no-storage-caching --rpc-timeout 600 -vv \
        >"$OUT/tests.log" 2>&1
    set -e
    { echo; echo "== P203 tests against this fork (impersonated senders carry no real signature) =="; grep -E "PASS|FAIL|Suite result|exact |Logs:" "$OUT/tests.log"; } | tee -a "$EV"

# =====================================================================================================================
else
    D=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 # anvil dev account 0 (public)
    T=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 # anvil dev account 1 (public)
    KEY0=$(grep -E '^DEPLOYER_PRIVATE_KEY=' ../.env.example | cut -d= -f2)
    KEY1=$(grep -E '^PRIYA_PRIVATE_KEY=' ../.env.example | cut -d= -f2)
    [ "$(cast wallet address --private-key "$KEY0")" = "$D" ] || die ".env.example does not hold anvil's dev key 0"
    [ "$(cast wallet address --private-key "$KEY1")" = "$T" ] || die ".env.example does not hold anvil's dev key 1"
    export DEPLOYER_ADDRESS=$D TRADER_ADDRESS=$T

    echo "keystores before:" | tee -a "$EV"
    ls -1 "$KS" | tee -a "$EV"
    [ ! -e "$KS/$K0" ] || die "$KS/$K0 already exists; remove it yourself"
    [ ! -e "$KS/$K1" ] || die "$KS/$K1 already exists; remove it yourself"
    KEYSTORES_MADE=1
    PWF=$OUT/empty.pw
    : >"$PWF"
    cast wallet import "$K0" --private-key "$KEY0" --unsafe-password "" >/dev/null
    cast wallet import "$K1" --private-key "$KEY1" --unsafe-password "" >/dev/null
    [ "$(cast wallet address --account "$K0" --password-file "$PWF")" = "$D" ] || die "the temporary keystore $K0 does not give $D"

    for who in "$D" "$T"; do
        rpc anvil_setCode "$who" 0x >/dev/null # the dev accounts may carry a 7702 delegation
        rpc anvil_setBalance "$who" 0xde0b6b3a7640000 >/dev/null
    done
    # The trader's funding transfer, signed by the deployer's keystore (the nonce before the tokens, as live).
    FUND=${P203_FUND_WEI:-30000000000000}
    FUND_TX=$(cast send "$T" --value "$FUND" --account "$K0" --password-file "$PWF" --rpc-url "$RPC" --json |
        python3 -I -c 'import json,sys; print(json.load(sys.stdin)["transactionHash"])')
    D_START=$(nonce "$D")
    T_START=$(nonce "$T")
    read -r USDC MUMB < <(python3 -I -c '
import subprocess, sys
d, n = sys.argv[1], int(sys.argv[2])
f = lambda k: subprocess.run(["cast", "compute-address", d, "--nonce", str(k)], capture_output=True, text=True).stdout.split()[-1]
print(f(n), f(n + 1))' "$D" "$D_START")
    {
        echo "signers      anvil accounts 0 and 1 (public keys from .env.example), as temporary keystores $K0 and $K1 with an empty password file"
        echo "deployer     $D, nonce $D_START;  trader $T, nonce $T_START"
        echo "tokens       mUSDC $USDC, mMUMB $MUMB (other nonces than live: only the mechanics are checked)"
    } | tee -a "$EV"

    # The text Adityaraj will type, with the substitutions this rehearsal needs. Each is listed in the evidence file.
    rehearsed() { # $1: block name; prints the command to run
        local live
        live=$(block "$1")
        local cmd=${live//confluence-deployer/$K0}
        cmd=${cmd//confluence-trader/$K1}
        cmd=${cmd//0xB9Ed1d6a8cE11823c212E1EED8Cc09A00E766A68/$USDC}
        cmd=${cmd//0xCF9DF1427DFf7E574e1454a4D2f0260030Ee81F4/$MUMB}
        cmd=$(printf '%s' "$cmd" | python3 -I -c 'import re,sys; print(re.sub(r" 2>&1 \| tee -a broadcast/p203-logs/\w+\.log", "", sys.stdin.read()))')
        printf '%s' "$cmd"
    }
    # ---- setup: one forge run signs for two accounts; killed midway; finished with the DEPLOY.md --resume text
    rpc evm_setAutomine false >/dev/null
    pending() { rpc txpool_status | python3 -I -c 'import json,sys; print(int(json.load(sys.stdin)["pending"],16))'; }
    wait_pending() {
        for _ in $(seq 1 1200); do
            [ "$(pending)" -ge 1 ] && return 0
            sleep 0.25
        done
        die "no pending transaction"
    }
    cmd=$(rehearsed setup)
    extra="--password-file $PWF --password-file $PWF"
    {
        echo
        echo "== setup (L4): live text, then the command run =="
        block setup
        echo "-- run as: $cmd $extra   (substitutions: the two keystore names, the two token addresses, the tee redirect removed, two --password-file added)"
    } >>"$EV"
    (export UNICHAIN_RPC_URL=$RPC; bash -c "$cmd $extra" >"$OUT/logs/setup.log" 2>&1) &
    FORGE_WRAPPER=$!
    KILL_AFTER=6 # deployer transactions mined before the kill
    for i in $(seq 1 $KILL_AFTER); do
        wait_pending
        rpc anvil_mine 1 >/dev/null
        for _ in $(seq 1 200); do
            [ "$(nonce "$D")" = $((D_START + i)) ] && break
            sleep 0.25
        done
    done
    wait_pending # the 7th is sent and pending
    sleep 2      # forge has its hash on disk
    pkill -9 -f "forge script script/DemoV2.s.sol --sig setup" || true
    wait "$FORGE_WRAPPER" 2>/dev/null || true
    ! pgrep -f "forge script script/DemoV2.s.sol --sig setup" >/dev/null || die "forge survived the kill"
    rpc anvil_dropAllTransactions >/dev/null
    mid=$(($(nonce "$D") - D_START))
    [ "$mid" = $KILL_AFTER ] || die "expected $KILL_AFTER mined deployer transactions at the interruption, got $mid"
    rpc evm_setAutomine true >/dev/null
    {
        echo "setup killed after $mid of the deployer's 17 transactions were mined (the next one pending, then dropped)."
    } >>"$EV"

    RESUME=$(rehearsed setup-resume)
    {
        echo
        echo "== resume (the DEPLOY.md --resume text) =="
        block setup-resume
        echo "-- run as: $RESUME $extra"
    } >>"$EV"
    (export UNICHAIN_RPC_URL=$RPC; bash -c "$RESUME $extra" >"$OUT/logs/setup.resume.log" 2>&1) || {
        tail -30 "$OUT/logs/setup.resume.log" >&2
        die "resume failed"
    }
    [ "$(nonce "$D")" = $((D_START + 17)) ] || die "deployer nonce after resume: $(nonce "$D"), expected $((D_START + 17))"
    [ "$(nonce "$T")" = $((T_START + 2)) ] || die "trader nonce after resume: $(nonce "$T"), expected $((T_START + 2))"
    {
        echo "after resume: deployer nonce $(nonce "$D") (= start + 17), trader nonce $(nonce "$T") (= start + 2)"
        echo "tokens have code: mUSDC $([ "$(cast code "$USDC" --rpc-url "$RPC")" != 0x ] && echo yes || echo NO), mMUMB $([ "$(cast code "$MUMB" --rpc-url "$RPC")" != 0x ] && echo yes || echo NO)"
    } | tee -a "$EV"

    # ---- the swaps, with the exact DEPLOY.md text, signed by the trader's keystore
    for mode in exactIn exactOut; do
        fn=$(mode_fn $mode)
        rpc anvil_mine 1 >/dev/null
        {
            echo
            echo "== $mode (L6/L8): live text, then the command run =="
            block "swap-$mode"
        } >>"$EV"
        scmd=$(rehearsed "swap-$mode")
        echo "-- run as: $scmd --password-file $PWF   (same substitutions, one password file)" >>"$EV"
        (export UNICHAIN_RPC_URL=$RPC; bash -c "$scmd --password-file $PWF" >"$OUT/logs/$fn.log" 2>&1) || {
            tail -30 "$OUT/logs/$fn.log" >&2
            die "$fn failed"
        }
        echo "broadcast $fn: gas limit sent $(logged "$fn" "gas limit sent"), estimates $(logged "$fn" "estimate of this call") / $(logged "$fn" "estimate with no bound"), minHookGas $(logged "$fn" "Lens minHookGas")" | tee -a "$EV"
    done

    # ---- the record, the P203 tests (all five must pass with real signatures) and the three mutations
    P203_RPC_URL=$RPC P203_RUNS=broadcast/DemoV2.s.sol/130 P203_LOGS=$OUT/logs P203_OUT=$OUT/unichain.json \
        P203_EVIDENCE=$OUT/live-run.txt P203_COST=$OUT/cost.md P203_GATE_DIR=$OUT/gates P203_FUNDING_TX=$FUND_TX \
        script/p203-record.sh | tee -a "$EV"
    {
        echo
        echo "== record: $OUT/live-run.txt =="
        cat "$OUT/live-run.txt"
        echo
        echo "(The fees in $OUT/cost.md are priced at the fork's own gas prices, which are not the live ones; this record only"
        echo " proves the script and the identities. The real cost is read from live receipts.)"
    } >>"$EV"
    p203_tests() { # $1: deployments file; prints the test lines
        P203_RPC_URL=$RPC P203_DEPLOYMENTS=./$1 forge test --match-path test/fork/P203Live.t.sol --no-storage-caching --rpc-timeout 600 -vv 2>&1 |
            grep -E "^\[(PASS|FAIL)|Suite result|exact (in|out):" || true
    }
    {
        echo
        echo "== P203 tests against this record (local signers: the signed-bytes checks hold) =="
        p203_tests "$OUT/unichain.json" | tee "$OUT/tests.txt"
    } | tee -a "$EV" >/dev/null
    grep -q "5 passed; 0 failed" "$OUT/tests.txt" || die "the P203 tests did not all pass on this record"
    python3 -I - "$OUT/unichain.json" "$OUT" <<'PY'
import json, sys
src, out = sys.argv[1:3]
def save(name, mutate):
    d = json.load(open(src))
    mutate(d["demo"])
    json.dump(d, open(f"{out}/mutant-{name}.json", "w"), indent=2)
def swap_hashes(m):
    a, b = m["swaps"]["exactIn"]["tx"], m["swaps"]["exactOut"]["tx"]
    m["swaps"]["exactIn"]["tx"], m["swaps"]["exactOut"]["tx"] = b, a
def wrong_strategy(m):
    h = m["maker"]["strategyHash"]
    m["maker"]["strategyHash"] = h[:-2] + ("00" if h[-2:] != "00" else "01")
def unbounded_plus_one(m):
    m["swaps"]["exactIn"]["estUnbounded"] += 1
save("swapped-hashes", swap_hashes)
save("wrong-strategy-hash", wrong_strategy)
save("estUnbounded-plus-1", unbounded_plus_one)
PY
    for m in swapped-hashes wrong-strategy-hash estUnbounded-plus-1; do
        {
            echo
            echo "== mutation: $m (applied, run, restored: the original record is untouched) =="
            p203_tests "$OUT/mutant-$m.json" | tee "$OUT/mutant-$m.txt"
        } | tee -a "$EV" >/dev/null
        grep -q "FAIL" "$OUT/mutant-$m.txt" || die "mutation $m did not make any test fail"
    done
    echo "mutations: all three fail the tests; the unmutated record passes 5 of 5" | tee -a "$EV"
fi

echo
echo "wrote ${EV#../}"
if [ "${P203_KEEP:-}" = "$MODE" ]; then
    echo "anvil left running on $RPC (pid $ANVIL) for the mutation checks"
    ANVIL=
fi
echo "rehearsal $MODE passed"
