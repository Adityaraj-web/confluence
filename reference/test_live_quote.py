"""Independent check of web/src/data/recorded.json (P3-01).

From the chain state stored in the record, the reference model reproduces what the deployed Lens and V4Quoter
answered at that block, to the wei (one figure on the ladder to 1e-9, see below), applying every cap the contracts apply: drift, the band at the start and at
both ends, the maker's wallet and allowance, the PoolManager's balance of the input token, the guard's smallest
fill and MIN_LEG_BPS. Ports MakerVenue.caps (D-34) here; venues.py and waterfill.py are used unchanged.

Run: python3 -m unittest reference/test_live_quote.py
"""

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import venues as vn  # noqa: E402
import waterfill as wf  # noqa: E402

RECORD = Path(__file__).resolve().parent.parent / "web" / "src" / "data" / "recorded.json"

E9 = 10**9
BPS = 10_000
MIN_LEG_BPS = 50  # ConfluenceSplitter.MIN_LEG_BPS
MAX_AMOUNT = 2**128 - 1
X192_SQRT_LIMIT = 2**127
AMOUNT = {"zeroForOne": 10**9, "oneForZero": 10**21}  # 1,000 tokens of the input


def div_up(a, b):
    return -(-a // b)


def gross_max(n, fee):
    return min(div_up((n + 1) * E9, E9 - fee) - 1, MAX_AMOUNT)


def band(snap_tick, band_bps):
    s = vn.sqrt_price_at_tick(snap_tick)
    shift, ref = (192, s * s) if s < X192_SQRT_LIMIT else (96, s * s // 2**96)
    lim = ref * band_bps // BPS
    return shift, ref - lim, ref + lim


def start_in_band(b, zero_in, x, y):
    shift, lo, hi = b
    one = 1 << shift
    if zero_in:
        return lo * x <= y * one and y * one <= hi * x
    return x * one <= hi * y and lo * y <= x * one


def band_range(b, zero_in, x, y):
    """MakerVenue._bandRange: the smallest and largest net input the guard is proven to pass, or None."""
    shift, lo, hi = b
    num, den = (lo, 1 << shift) if zero_in else (1 << shift, hi + 1)
    cx = div_up(num * x, den)
    if cx >= y or y - cx <= 1:
        return None
    n_min = 4 * div_up(x, y - cx - 1) + 2
    if num == 0:
        n_max = MAX_AMOUNT
    else:
        w = y * den // num
        if w >= x + MAX_AMOUNT:
            n_max = MAX_AMOUNT
        else:
            if w <= x:
                return None
            nr = w - x
            m = 4 * div_up(w * w, y * nr) + 2
            if m >= nr:
                return None
            n_max = nr - m

    def ok(n):
        return div_up(num * n, den) + 1 <= n * y // (x + n)

    if n_min > n_max or n_max > MAX_AMOUNT or not (ok(n_min) and ok(n_max)):
        return None
    return n_min, n_max


class Record:
    def __init__(self):
        r = json.loads(RECORD.read_text())
        self.raw = r
        self.zero = {"zeroForOne": True, "oneForZero": False}
        ticks = tuple((t["tick"], int(t["liquidityNet"])) for t in r["ticks"])
        s0 = r["slot0"]
        self.pool = vn.PoolState(
            int(s0["sqrtPriceX96"]), int(r["liquidity"]), s0["tick"], s0["lpFee"], ticks,
            r["pool"]["key"]["tickSpacing"],
        )
        self.snap = r["anchor"]["snapTick"]
        self.ema = int(r["anchor"]["emaTickX"])
        self.pm = [int(v) for v in r["poolManagerBalance"]]

    def caps(self, direction, strategy, maker):
        """(x, y, fee, capMin, capIn) in gross input, or None when the contracts would skip the maker."""
        zero_in = self.zero[direction]
        i, o = (0, 1) if zero_in else (1, 0)
        p = strategy  # feeE9, bandBps, driftTicks as strategiesOf gave them
        if abs(self.snap * 2**16 - self.ema) > p["driftTicks"] * 2**16:
            return None
        x, y = int(maker["aqua"][i]), int(maker["aqua"][o])
        fee = p["feeE9"]
        out_cap = min(y, int(maker["wallet"][o]), int(maker["allowance"][o]))
        if not x or not y or not out_cap or not self.pm[i]:
            return None
        b = band(self.snap, p["bandBps"])
        if not start_in_band(b, zero_in, x, y):
            return None
        rng = band_range(b, zero_in, x, y)
        if rng is None:
            return None
        cap_min = div_up(rng[0] * E9, E9 - fee)
        g_out = MAX_AMOUNT
        if out_cap + 1 < y:
            n_out = div_up((out_cap + 1) * x, y - out_cap - 1) - 1
            g_out = gross_max(min(n_out, MAX_AMOUNT), fee)
        cap_in = min(gross_max(rng[1], fee), g_out, self.pm[i], MAX_AMOUNT)
        if cap_in < cap_min:
            return None
        return x, y, fee, cap_min, cap_in

    def quote(self, direction, amount):
        """(totalOut, legIn, legOut, poolOnlyOut) of an exact-input swap with the record's one maker."""
        zero_in = self.zero[direction]
        pool_only = vn.pool_swap_exact_in(self.pool, amount, zero_in).amount_out
        caps = self.caps(direction, self.raw["strategies"][0], self.raw["makers"][0])
        leg = 0
        if caps is not None:
            x, y, fee, cap_min, cap_in = caps
            pool = [vn.Venue(s.x, s.y, s.fee_e9, s.cap_in)
                    for s in vn.pool_segments(self.pool, zero_in, integer=True)]
            self.assert_single_segment(pool)
            share = wf.solve_exact_in_int(pool + [vn.Venue(x, y, fee, cap_in)], amount)[1]
            i = 0 if zero_in else 1
            share = min(share, self.pm[i])
            if share and share >= cap_min and share * BPS >= amount * MIN_LEG_BPS:
                leg = share
        leg_out = vn.cp_out_int(vn.Venue(caps[0], caps[1], caps[2]), leg) if leg else 0
        pool_out = vn.pool_swap_exact_in(self.pool, amount - leg, zero_in).amount_out
        if leg and pool_out + leg_out < pool_only:
            return pool_only, 0, 0, pool_only
        return pool_out + leg_out, leg, leg_out, pool_only

    @staticmethod
    def assert_single_segment(pool):
        # The demo pool has one position, so each direction has one range with liquidity. If that stops being
        # true, this check must learn to walk ranges (waterfill.solve_pool_exact_in) before it is trusted.
        assert len(pool) == 1, "the recorded pool has more than one range"


def lens_figures(lens):
    filled = [leg for leg in lens["legs"] if leg["status"] == 0]
    return (int(lens["totalOut"]), sum(int(leg["amountIn"]) for leg in filled),
            sum(int(leg["amountOut"]) for leg in filled), int(lens["poolOnlyOut"]))


class LiveQuoteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = Record()

    def test_P301_record_has_one_maker_and_no_protocol_fee(self):
        self.assertEqual(len(self.r.raw["strategies"]), 1)
        self.assertEqual(self.r.raw["slot0"]["protocolFee"], 0)
        self.assertEqual(self.r.raw["makers"][0]["maker"], self.r.raw["strategies"][0]["maker"])
        self.assertEqual(sum(net for _, net in self.r.pool.ticks), 0)

    def test_P301_caps_equal_makerLimits(self):
        limits = self.r.raw["makerLimits"][0]
        for direction in AMOUNT:
            with self.subTest(direction):
                caps = self.r.caps(direction, self.r.raw["strategies"][0], self.r.raw["makers"][0])
                self.assertEqual(limits[direction]["statusIn"], 0)
                self.assertEqual(caps[3:], (int(limits[direction]["minIn"]), int(limits[direction]["maxIn"])))

    def test_P301_quote_of_1000_both_directions(self):
        for direction, amount in AMOUNT.items():
            with self.subTest(direction):
                rec = self.r.raw["quotes"][direction]
                self.assertEqual(int(rec["amount"]), amount)
                got = self.r.quote(direction, amount)
                self.assertEqual(got, lens_figures(rec["lens"]))
                self.assertEqual(got[0], int(rec["quoterOut"]))
                self.assertGreater(got[1], 0)

    def test_P301_every_full_ladder_rung(self):
        for direction in AMOUNT:
            unit = AMOUNT[direction] // 1000
            rungs = self.r.raw["ladders"][direction]
            self.assertEqual([int(g["amount"]) for g in rungs], [n * unit for n in range(50, 3001, 50)])
            for rung in rungs:
                lens = rung["lens"]
                if int(lens["totalIn"]) != int(rung["amount"]) or not lens["poolExact"]:
                    continue
                with self.subTest(direction=direction, amount=rung["amount"]):
                    total, leg_in, leg_out, pool_only = self.r.quote(direction, int(rung["amount"]))
                    want_total, want_in, want_out, want_pool_only = lens_figures(lens)
                    self.assertEqual((total, leg_out, pool_only), (want_total, want_out, want_pool_only))
                    # On ladder steps only, the maker's input is checked to 1e-9 relative (D-63): the figure V2-01
                    # uses for SplitMath against the V2-00 vectors (docs/specs/V2-01-splitmath.md:29). It is needed
                    # at reverse 2,900: PoolVenue starts a new segment at the bitmap word edge (D-30) and
                    # venues.pool_segments does not.
                    self.assertLessEqual(abs(leg_in - want_in) * 10**9, want_in)

    def test_P301_the_pool_manager_cap_binds_in_reverse(self):
        top = self.r.raw["ladders"]["oneForZero"][-1]
        _, leg_in, _, _ = self.r.quote("oneForZero", int(top["amount"]))
        self.assertEqual(leg_in, self.r.pm[1])
        self.assertEqual(leg_in, lens_figures(top["lens"])[1])


if __name__ == "__main__":
    unittest.main()
