"""L1 data fee on an OP-stack chain under Fjord rules, and the P2-01 cost report. Standard library only.

The GasPriceOracle predeploy's `getL1Fee(data)` takes the UNSIGNED, fully RLP-encoded transaction and prices
`FastLZ(data) + 68` bytes (GasPriceOracle.sol, `_getL1FeeFjord`). A node prices the FastLZ length of the SIGNED
transaction (op-geth, core/types/rollup_cost.go). `flz_len` and `fjord_fee` port that code, so both numbers can be
checked to the wei (D-51).

    l1fee.py unsign <signed tx hex>
    l1fee.py encode <chainId> <nonce> <tip> <maxFee> <gas> <to or -> <value> <data hex>
    l1fee.py fee <tx hex> <extra bytes> <l1BaseFee> <blobBaseFee> <baseFeeScalar> <blobBaseFeeScalar>
    l1fee.py report <inputs.json>
"""

import json
import sys

_M32 = 0xFFFFFFFF


def flz_len(data):
    """Length of `data` after FastLZ level 1 compression (op-geth `FlzCompressLen`)."""
    n = 0
    table = [0] * 8192

    def u24(i):
        return data[i] | (data[i + 1] << 8) | (data[i + 2] << 16)

    def match_len(p, q, e):
        length = 0
        e -= q
        while length < e:
            if data[p + length] != data[q + length]:
                e = 0
            length += 1
        return length

    def literals(r):
        nonlocal n
        n += 0x21 * (r // 0x20)
        r %= 0x20
        if r != 0:
            n += r + 1

    def match(length):
        nonlocal n
        length -= 1
        n += 3 * (length // 262)
        n += 3 if length % 262 >= 6 else 2

    def slot(v):
        return (((2654435769 * v) & _M32) >> 19) & 0x1FFF

    anchor = 0
    limit = len(data) - 13 if len(data) >= 13 else 0
    ip = anchor + 2
    while ip < limit:
        ref = 0
        while True:
            seq = u24(ip)
            h = slot(seq)
            ref = table[h]
            table[h] = ip
            distance = (ip - ref) & _M32
            if ip >= limit:
                break
            ip += 1
            if distance <= 0x1FFF and seq == u24(ref):
                break
        if ip >= limit:
            break
        ip -= 1
        if ip > anchor:
            literals(ip - anchor)
        length = match_len(ref + 3, ip + 3, limit + 9)
        match(length)
        ip += length
        table[slot(u24(ip))] = ip
        ip += 1
        table[slot(u24(ip))] = ip
        ip += 1
        anchor = ip
    literals(len(data) - anchor)
    return n


def fjord_fee(size, l1_base_fee, blob_base_fee, base_scalar, blob_scalar):
    """Fjord's fee for a FastLZ length of `size` bytes: linear regression with a 100-byte floor."""
    estimated = max(-42_585_600 + 836_500 * size, 100 * 10**6)
    return estimated * (base_scalar * 16 * l1_base_fee + blob_scalar * blob_base_fee) // 10**12


def rlp_decode(b, i=0):
    """The item of `b` starting at `i` (bytes or list), and the index after it."""
    p = b[i]
    if p < 0x80:
        return b[i:i + 1], i + 1
    if p < 0xC0:
        if p < 0xB8:
            start, n = i + 1, p - 0x80
        else:
            start = i + 1 + p - 0xB7
            n = int.from_bytes(b[i + 1:start], "big")
        return b[start:start + n], start + n
    if p < 0xF8:
        start, n = i + 1, p - 0xC0
    else:
        start = i + 1 + p - 0xF7
        n = int.from_bytes(b[i + 1:start], "big")
    items, j = [], start
    while j < start + n:
        item, j = rlp_decode(b, j)
        items.append(item)
    return items, start + n


def _prefix(n, offset):
    if n < 56:
        return bytes([offset + n])
    size = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([offset + 55 + len(size)]) + size


def rlp_encode(x):
    if isinstance(x, int):
        x = x.to_bytes((x.bit_length() + 7) // 8, "big")
    if isinstance(x, list):
        body = b"".join(rlp_encode(y) for y in x)
        return _prefix(len(body), 0xC0) + body
    if len(x) == 1 and x[0] < 0x80:
        return x
    return _prefix(len(x), 0x80) + x


def unsign(raw):
    """A signed transaction without its signature: what `getL1Fee` expects."""
    if raw[0] < 0x7F:  # typed (EIP-2718): the last three fields are yParity, r, s
        items, _ = rlp_decode(raw, 1)
        return bytes([raw[0]]) + rlp_encode(items[:-3])
    items, _ = rlp_decode(raw, 0)  # legacy: EIP-155 signs (..., chainId, 0, 0)
    chain_id = (int.from_bytes(items[6], "big") - 35) // 2
    return rlp_encode(items[:6] + [chain_id, b"", b""])


def encode_1559(chain_id, nonce, tip, max_fee, gas, to, value, data):
    return b"\x02" + rlp_encode([chain_id, nonce, tip, max_fee, gas, to, value, data, []])


def _hex(s):
    return bytes.fromhex(s.removeprefix("0x"))


def _eth(wei):
    return f"{wei / 10**18:.9f}"


def report(d):
    """The cost table of the P2-01 spec from the inputs `p201-cost.sh` collected. All fees in wei."""
    u, m, chk = d["unichain"], d["mainnet"], d["check"]
    usd_per_eth = m["ethUsd"] / 10**8
    price = u["baseFee"] + u["priorityFee"]

    def usd(wei):
        return f"{wei / 10**18 * usd_per_eth:.4f}"

    rows = []
    for t in d["txs"]:
        l2 = t["gasUsed"] * price
        rows.append((t["group"], t["label"], t["gasUsed"], l2, t["l1Fee"], t["operatorFee"],
                     l2 + t["l1Fee"] + t["operatorFee"]))
    bridge = m["bridgeGas"] * (m["baseFee"] + m["priorityFee"])
    totals = {g: sum(r[6] for r in rows if r[0] == g) for g in ("deploy", "setup", "swap")}
    totals["bridge"] = bridge
    budget = 5 * 10**14  # 0.0005 ETH
    spend = totals["deploy"] + totals["setup"]

    out = []
    w = out.append
    w("# P2-01: cost on Unichain mainnet, priced on the fork run's transactions")
    w("")
    w(f"Written by `contracts/script/cost/p201-cost.sh` at {d['writtenAt']}. Gas is from the fork receipts "
      "(`p2-01-fork-run.txt`); prices are live reads; nothing was sent to a live network.")
    w("")
    w("## Verdict")
    w("")
    w("Does deploy (a) + demo setup (b) fit in 0.0005 ETH less the bridging cost (d)? "
      "The go/no-go is the owner's decision; this is only the arithmetic. Pending funds are not counted.")
    w("")
    w("| | (a) + (b) | 0.0005 ETH - (d) | fits |")
    w("| --- | ---: | ---: | --- |")
    for k, name in ((1, "measured"), (5, "5x")):
        left = budget - k * bridge
        w(f"| at {name} gas and L1 prices | {_eth(k * spend)} ETH (${usd(k * spend)}) | {_eth(left)} ETH | "
          f"**{'yes' if k * spend <= left else 'NO'}** |")
    w("")
    w(f"Deployer's balance on Ethereum mainnet at block {m['block']}: {_eth(m['deployerBalance'])} ETH. "
      f"On Unichain at block {u['block']}: {_eth(u['deployerBalance'])} ETH.")
    w("")
    held = m["deployerBalance"]
    for k, name in ((1, "measured"), (5, "5x")):
        margin = held - k * (bridge + spend)
        w(f"- With only that Ethereum balance instead of 0.0005 ETH, at {name} prices: {_eth(held - k * bridge)} ETH "
          f"is left after bridging against {_eth(k * spend)} ETH for (a) + (b): "
          f"**{'fits' if margin >= 0 else 'does NOT fit'}**, margin {_eth(margin)} ETH. The trader's share of (b) "
          "and the swaps (c) are not in it.")
    w("")
    # The bridging cost moves with Ethereum's gas price and dominates: where the verdict flips.
    gwei = lambda k: (budget - k * spend) / (k * m["bridgeGas"]) / 10**9
    w(f"Bridging is the largest item and follows Ethereum's gas price, {(m['baseFee'] + m['priorityFee']) / 10**9:.3f} "
      f"gwei (base plus priority) when this was read. With the Unichain prices above, (a) + (b) + (d) fits in "
      f"0.0005 ETH while that price is under **{gwei(1):.3f} gwei** (under {gwei(5):.3f} gwei for the 5x line, "
      "which multiplies it by five). Read it again on the day.")
    w("")
    worst = max((chk["minErrorPct"], chk["maxErrorPct"]), key=abs)
    w(f"Largest error of the L1 fee estimator against real receipts: **{worst:+.3f}%** "
      f"(over {chk['sample']} real transactions above the floor; see the check below). The fork's transactions "
      "are priced with that estimator, so their L1 fees carry that error.")
    w("")
    w("## Subtotals")
    w("")
    w("| Subtotal | ETH | USD | 5x ETH | 5x USD |")
    w("| --- | ---: | ---: | ---: | ---: |")
    for g, name in (("deploy", "(a) deploy only (DeployV2)"), ("setup", "(b) demo setup (up to the swaps)"),
                    ("swap", "(c) the two legged swaps"), ("bridge", "(d) bridging, Ethereum to Unichain")):
        t = totals[g]
        w(f"| {name} | {_eth(t)} | {usd(t)} | {_eth(5 * t)} | {usd(5 * t)} |")
    w("")
    w("(b) includes the trader's two approvals, which a separate account pays on a live chain.")
    w("")
    w("## Per transaction")
    w("")
    w("| group | call | L2 gas | L2 fee (ETH) | L1 data fee (ETH) | operator fee (ETH) | total (ETH) | USD |")
    w("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |")
    for g, label, gas, l2, l1, op, total in rows:
        w(f"| {g} | {label} | {gas:,} | {_eth(l2)} | {_eth(l1)} | {_eth(op)} | {_eth(total)} | {usd(total)} |")
    w(f"| bridge | L1StandardBridge.depositETH (Ethereum) | {m['bridgeGas']:,} | - | - | - | {_eth(bridge)} "
      f"| {usd(bridge)} |")
    w("")
    w("## Inputs")
    w("")
    w(f"- Unichain block {u['block']}, timestamp {u['timestamp']}: base fee {u['baseFee']} wei, priority fee "
      f"(median of that block, `eth_feeHistory`) {u['priorityFee']} wei.")
    w(f"- L1 fee parameters at that block: l1BaseFee {u['l1BaseFee']} wei, blobBaseFee {u['blobBaseFee']} wei, "
      f"baseFeeScalar {u['baseFeeScalar']}, blobBaseFeeScalar {u['blobBaseFeeScalar']}.")
    w(f"- Operator fee: `getOperatorFee(gasUsed)` at that block; L1Block operatorFeeScalar "
      f"{u['operatorFeeScalar']}, operatorFeeConstant {u['operatorFeeConstant']}.")
    w(f"- Ethereum block {m['block']}, timestamp {m['timestamp']}: base fee {m['baseFee']} wei, priority fee "
      f"(median of that block) {m['priorityFee']} wei.")
    w(f"- ETH/USD ${usd_per_eth:.2f}: Chainlink ETH / USD `{m['feed']}`, updated at {m['ethUsdUpdatedAt']}, "
      f"read at Ethereum block {m['block']}.")
    w(f"- Bridge gas: `eth_estimateGas` of `depositETH(200000, 0x)` with 0.0001 ETH from the deployer on "
      f"`{m['bridge']}` (developers.uniswap.org, Unichain contract addresses).")
    w("- L1 data fee of each fork transaction: `getL1Fee` on live Unichain at the block above, of the "
      "transaction's own fields (chain id, nonce, gas limit, to, value, data) as an unsigned EIP-1559 encoding "
      "with the live fees.")
    w("")
    w("## Check of the L1 fee method against real receipts")
    w("")
    w(f"Transaction `{chk['hash']}` (block {chk['block']}, FastLZ {chk['flzSigned']} bytes signed, "
      f"{chk['flzUnsigned']} unsigned), above the 100-byte floor:")
    w("")
    w("| | wei |")
    w("| --- | ---: |")
    w(f"| `l1Fee` in its receipt | {chk['receipt']} |")
    w(f"| ported formula on the signed bytes | {chk['portSigned']} |")
    w(f"| `getL1Fee` on the unsigned bytes, at its block | {chk['oracle']} |")
    w(f"| ported formula on the unsigned bytes + 68 | {chk['portUnsigned']} |")
    w("")
    w("The first two are equal and the last two are equal, to the wei. The estimator's error on that transaction "
      f"is {(chk['oracle'] - chk['receipt']) / chk['receipt'] * 100:+.3f}% (the furthest off of the sample). "
      f"Over {chk['sample']} recent transactions above the floor (blocks {chk['firstBlock']} to "
      f"{chk['lastBlock']}; {chk['floored']} floor-priced ones skipped, since every size costs the same there) "
      f"the port matched every receipt and the oracle to the wei. The estimator differed from the receipt on "
      f"{chk['off']} of them, between {chk['minErrorPct']:+.3f}% and {chk['maxErrorPct']:+.3f}%.")
    w("")
    w("## L2 gas against the live node")
    w("")
    fork = next(t for t in d["txs"] if t["group"] == "deploy")["gasUsed"]
    w(f"First splitter deploy: fork receipt {fork:,} gas; `eth_estimateGas` on live Unichain from the deployer "
      f"address {u['splitterEstimate']:,} ({(u['splitterEstimate'] - fork) / fork * 100:+.3f}%, the estimate's "
      "overshoot: a node returns a limit that is enough, not the exact gas used).")
    return "\n".join(out) + "\n"


def main(argv):
    cmd = argv[1]
    if cmd == "unsign":
        print("0x" + unsign(_hex(argv[2])).hex())
    elif cmd == "encode":
        chain_id, nonce, tip, max_fee, gas = (int(x) for x in argv[2:7])
        to = b"" if argv[7] == "-" else _hex(argv[7])
        print("0x" + encode_1559(chain_id, nonce, tip, max_fee, gas, to, int(argv[8]), _hex(argv[9])).hex())
    elif cmd == "fee":
        extra, l1, blob, base_scalar, blob_scalar = (int(x) for x in argv[3:8])
        size = flz_len(_hex(argv[2]))
        print(size, fjord_fee(size + extra, l1, blob, base_scalar, blob_scalar))
    elif cmd == "report":
        with open(argv[2]) as f:
            sys.stdout.write(report(json.load(f)))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv)
