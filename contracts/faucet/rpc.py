"""What the faucet's gate and record share. Standard library only. The node's URL is never printed."""

import json
import os
import subprocess
import sys
import urllib.request

DEPLOYMENTS = "../deployments/unichain.json"
POOL_MANAGER = "0x1F98400000000000000000000000000000000004"
ORACLE = "0x420000000000000000000000000000000000000F"
CLAIMS = 1_000
CLAIM_USDC = 10**3 * 10**6
CLAIM_MUMB = 10**3 * 10**18

NODE = os.environ.get("FAUCET_GATE_RPC") or os.environ["UNICHAIN_RPC_URL"]


def redact(text):
    for url in (NODE, os.environ.get("UNICHAIN_RPC_URL")):
        if url:
            text = text.replace(url, "<rpc>")
    return text


def die(msg):
    sys.exit(redact(f"p302-faucet: {msg}"))


def rpc(method, *params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": list(params)}).encode()
    req = urllib.request.Request(NODE, body, {"content-type": "application/json", "user-agent": "p302"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            out = json.load(r)
    except Exception as e:  # the message can carry the URL
        die(f"{method} failed: {redact(str(e))}")
    if "error" in out:
        die(f"{method}: {redact(json.dumps(out['error']))}")
    return out["result"]


def cast(*args):
    r = subprocess.run(["cast", *args], capture_output=True, text=True)
    if r.returncode != 0:
        die(f"cast {args[0]} failed: {r.stderr[-800:]}")
    return r.stdout.strip()


def deployments():
    with open(DEPLOYMENTS) as f:
        return json.load(f)


def constructor_args(d):
    pool = d["demo"]["pool"]
    return cast("abi-encode", "f(address,bytes32,address,address,uint256,uint256,uint160)", POOL_MANAGER, pool["id"],
                pool["currency0"], pool["currency1"], str(CLAIM_USDC), str(CLAIM_MUMB), str(pool["sqrtPriceX96"]))


def creation_code():
    with open("out-faucet/TestTokenFaucet.sol/TestTokenFaucet.json") as f:
        return json.load(f)["bytecode"]["object"]


def next_call(to):
    """`next()` of the faucet: (token, amount)."""
    out = rpc("eth_call", {"to": to, "data": cast("calldata", "next()")}, "latest")
    return "0x" + out[26:66], int(out[66:], 16)


def balance_of(token, who, block="latest"):
    return int(rpc("eth_call", {"to": token, "data": cast("calldata", "balanceOf(address)", who)}, block), 16)
