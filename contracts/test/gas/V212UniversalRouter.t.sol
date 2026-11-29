// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";

import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {LegStatus} from "../../src/ConfluenceSplitter.sol";
import {SplitBase} from "../base/SplitBase.t.sol";

interface IPermit2Allowance {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// @notice V2-12, assigned from V2-11 (Adityaraj, Nov 28): the gas-limit sweep of V2-11 (D-20's method, 78 limits, the
///         same five fixtures) with the swap sent through the Universal Router instead of `PoolSwapTest`. D-20's stated
///         residual risk was that the reserve was measured with a router that does little after `beforeSwap`; the
///         Universal Router settles through Permit2 and takes after the swap, so it needs more.
/// @dev Pass: wherever the pool-only reference (the same hooked pool, both splitters etched to a reverting stub) passes,
///      the hooked swap passes, on every fixture whose pool path fits the walk bound (0, 2, 3, 4). Fixture 1 (past the
///      bound) is pinned as in V2-11. ANY failing limit outside the pin is a finding to report, not to absorb: no
///      constant is changed here. `report` mode counts failures instead of asserting, to give the numbers.
///      [VERIFY] answered by the probe test: the router's `V4_SWAP` command byte, the `execute` selector and the
///      layout of the single-swap parameters (with or without `minHopPriceX36`, which the periphery in `lib/` has).
contract V212UniversalRouterTest is SplitBase {
    address internal constant UR = 0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    bytes1 internal constant V4_SWAP = 0x10;
    uint256 internal constant EXACT_IN_USDC = 1_000e6;
    uint256 internal constant EXACT_OUT_MUMB = 990e18;

    struct InSingle {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        bytes hookData;
    }

    struct InSingleMH {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        uint256 minHopPriceX36;
        bytes hookData;
    }

    struct OutSingle {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountOut;
        uint128 amountInMaximum;
        bytes hookData;
    }

    struct OutSingleMH {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountOut;
        uint128 amountInMaximum;
        uint256 minHopPriceX36;
        bytes hookData;
    }

    /// @dev Which parameter layout the deployed router accepts; set by `_probeLayout`.
    bool internal withMinHop;
    /// @dev `UR_REPORT=1` counts failures instead of asserting, to give the numbers of a finding.
    bool internal report;

    function _approvals() internal {
        vm.startPrank(trader);
        IERC20(USDC).approve(PERMIT2, type(uint256).max);
        mumb.approve(PERMIT2, type(uint256).max);
        IPermit2Allowance(PERMIT2).approve(USDC, UR, type(uint160).max, type(uint48).max);
        IPermit2Allowance(PERMIT2).approve(address(mumb), UR, type(uint160).max, type(uint48).max);
        vm.stopPrank();
    }

    function _inputs(PoolKey memory k, bool zfo, bool exactIn, uint256 amount, bool mh)
        internal
        pure
        returns (bytes[] memory inputs)
    {
        Currency cIn = zfo ? k.currency0 : k.currency1;
        Currency cOut = zfo ? k.currency1 : k.currency0;
        bytes[] memory params = new bytes[](3);
        bytes memory actions;
        if (exactIn) {
            // forge-lint: disable-next-line(unsafe-typecast)
            uint128 a = uint128(amount);
            params[0] = mh ? abi.encode(InSingleMH(k, zfo, a, 0, 0, "")) : abi.encode(InSingle(k, zfo, a, 0, ""));
            params[1] = abi.encode(cIn, amount);
            params[2] = abi.encode(cOut, uint256(0));
            actions = abi.encodePacked(
                uint8(Actions.SWAP_EXACT_IN_SINGLE), uint8(Actions.SETTLE_ALL), uint8(Actions.TAKE_ALL)
            );
        } else {
            // forge-lint: disable-next-line(unsafe-typecast)
            uint128 a = uint128(amount);
            params[0] = mh
                ? abi.encode(OutSingleMH(k, zfo, a, type(uint128).max, 0, ""))
                : abi.encode(OutSingle(k, zfo, a, type(uint128).max, ""));
            params[1] = abi.encode(cIn, uint256(type(uint128).max));
            params[2] = abi.encode(cOut, amount);
            actions = abi.encodePacked(
                uint8(Actions.SWAP_EXACT_OUT_SINGLE), uint8(Actions.SETTLE_ALL), uint8(Actions.TAKE_ALL)
            );
        }
        inputs = new bytes[](1);
        inputs[0] = abi.encode(actions, params);
    }

    /// @dev One swap through the Universal Router at gas limit `g`, as the trader. True if it did not revert.
    function _ur(PoolKey memory k, bool zfo, bool exactIn, uint256 amount, uint256 g) internal returns (bool ok) {
        bytes[] memory inputs = _inputs(k, zfo, exactIn, amount, withMinHop);
        bytes memory data = abi.encodeWithSignature(
            "execute(bytes,bytes[],uint256)", abi.encodePacked(V4_SWAP), inputs, block.timestamp + 1 hours
        );
        vm.prank(trader);
        (ok,) = UR.call{gas: g}(data);
    }

    function _probeLayout(PoolKey memory k, uint256 amount) internal returns (bool found) {
        for (uint256 i; i < 2; i++) {
            withMinHop = i == 1;
            uint256 s = vm.snapshotState();
            bool ok = _ur(k, true, true, amount, 12_000_000);
            vm.revertToState(s);
            if (ok) return true;
        }
    }

    // ------------------------------------------------------------------------------------------ fixtures (V2-11's)

    function _gasMakers(PoolKey memory k, uint256 legs) internal {
        uint256[3] memory depth = [uint256(100_000), 80_000, 60_000];
        for (uint256 i; i < legs; i++) {
            _joinM(k, makers[i], depth[i] * 1e18, depth[i] * 1e6, _p());
        }
    }

    function _fixture(uint256 id, bool exactIn) internal returns (PoolKey memory k, uint256 amount) {
        if (id == 3) {
            k = keyV2;
            _initExact(k);
            _threeMakers();
            _joinM(k, makers[3], 50_000e18, 50_000e6, _p());
            _joinM(k, makers[4], 1_000e18, 1_000e6, _p());
            _joinM(k, makers[5], 30_000e18, 30_000e6, _pf(FEE_100));
            amount = exactIn ? EXACT_IN_USDC : EXACT_OUT_MUMB;
        } else {
            k = _gapKey();
            _initExact(k);
            _gasMakers(k, id == 0 ? 1 : 3);
            if (id == 4) {
                amount = exactIn ? 600e6 : 500e18;
            } else {
                uint256 usdc = id == 0 ? 1_000 : (id == 1 ? 2_500 : 100);
                amount = exactIn ? usdc * 1e6 : (usdc * 99 / 100) * 1e18;
            }
        }
        _nextBlock(12);
    }

    function _limits() internal pure returns (uint256[] memory l) {
        l = new uint256[](78);
        uint256 n;
        for (uint256 g = 285_000; g <= 500_000; g += 5_000) {
            l[n++] = g;
        }
        for (uint256 g = 550_000; g <= 1_000_000; g += 50_000) {
            l[n++] = g;
        }
        for (uint256 g = 1_100_000; g <= 3_000_000; g += 100_000) {
            l[n++] = g;
        }
        l[n++] = 3_500_000;
        l[n++] = 4_000_000;
        l[n++] = 5_000_000;
        l[n++] = 6_000_000;
    }

    /// @dev V2-11's pin for fixture 1 (the pool crosses more ticks than the walk bound): a window of at most this many
    ///      failing limits, all inside `[lo, hi]`. Every other fixture has no window.
    function _pin(uint256 id, bool exactIn, bool burn) internal pure returns (uint256 count, uint256 lo, uint256 hi) {
        if (id != 1) return (0, 0, 0);
        if (!exactIn) return (2, 1_500_000, 1_600_000);
        return burn ? (12, 1_500_000, 3_000_000) : (3, 1_500_000, 1_700_000);
    }

    function _skipLegs() internal {
        vm.etch(address(splitter), hex"5f5ffd");
        vm.etch(address(splitterOut), hex"5f5ffd");
    }

    function _sweepFixtures(bool exactIn, bool burn) internal {
        report = vm.envOr("UR_REPORT", false);
        _approvals();
        uint256 base = vm.snapshotState();
        uint256 findings;
        for (uint256 id; id < 5; id++) {
            vm.revertToState(base);
            (PoolKey memory k, uint256 amount) = _fixture(id, exactIn);
            if (burn) vm.etch(address(hookV2.bandGuard()), _burnerCode());
            if (id == 0 && !_probeLayout(k, exactIn ? amount : 600e6)) {
                // The probe is exact in; fall back to asserting nothing but name the cause.
                revert("Universal Router: no parameter layout accepted (see the [VERIFY] in the contract header)");
            }
            uint256 checked;
            uint256 failures;
            uint256 minFail = type(uint256).max;
            uint256 maxFail;
            uint256[] memory limits = _limits();
            for (uint256 i; i < limits.length; i++) {
                uint256 s = vm.snapshotState();
                _skipLegs();
                bool poolOk = _ur(k, true, exactIn, amount, limits[i]);
                vm.revertToState(s);
                if (!poolOk) continue;
                checked++;
                bool ok = _ur(k, true, exactIn, amount, limits[i]);
                if (!ok) {
                    failures++;
                    if (limits[i] < minFail) minFail = limits[i];
                    maxFail = limits[i];
                }
                vm.revertToState(s);
            }
            if (checked == 0 && id == 1 && !exactIn) {
                // The Universal Router sends no price limit, so an exact-output swap for more MUMB than the gapped pool
                // holds in its walked range runs into empty liquidity and reverts at EVERY gas limit, hooked or not
                // (PoolSwapTest, which V2-11 used, passes a limit and fills partly). There is no reference to compare.
                console2.log("UR exact-out fixture 1: the pool-only reference reverts at every limit; not comparable");
                continue;
            }
            (uint256 pc, uint256 plo, uint256 phi) = _pin(id, exactIn, burn);
            bool within = failures == 0 || (failures <= pc && minFail >= plo && maxFail <= phi);
            console2.log(
                exactIn ? "UR exact-in" : "UR exact-out", burn ? "burning guard, fixture" : "legit, fixture", id
            );
            console2.log("   limits where pool-only passes / hooked failures", checked, failures);
            if (failures > 0) console2.log("   lowest / highest failing limit", minFail, maxFail);
            if (!within) findings++;
            if (!report) {
                assertGe(checked, 15, "the pool alone passes at enough limits");
                assertTrue(
                    within, "FINDING: a failing gas-limit window through the Universal Router outside the V2-11 pin"
                );
            }
        }
        if (report) console2.log("fixtures with a window outside the pin", findings);
    }

    /// @notice The probe: the router accepts a V4 swap on the hooked pool at plenty of gas and the legs fill, so the
    ///         sweep below is not testing a swap that never reaches the hook's legs.
    function test_V212_universalRouterFillsLegsAtPlentyOfGas() public {
        _approvals();
        (PoolKey memory k, uint256 amount) = _fixture(0, true);
        assertTrue(_probeLayout(k, amount), "a parameter layout of the deployed router accepts the swap");
        vm.recordLogs();
        assertTrue(_ur(k, true, true, amount, 12_000_000), "the swap through the Universal Router passes");
        (ConfluenceHook.Leg[] memory legs, bool emitted) = _legsFrom(vm.getRecordedLogs(), address(hookV2));
        assertTrue(emitted, "the hook ran");
        assertEq(_countStatus(legs, LegStatus.FILLED), 1, "the maker leg filled");
        _assertClean();
        console2.log("UR parameter layout has minHopPriceX36:", withMinHop);
    }

    function test_V212_universalRouterSweep_exactIn() public {
        _sweepFixtures(true, false);
    }

    function test_V212_universalRouterSweep_exactOut() public {
        _sweepFixtures(false, false);
    }

    /// @dev The burning guard is its own pair of tests: V2-11's burning sweep used about 992M of Foundry's per-test gas
    ///      limit (about 1.07e9), so exact in and exact out do not share one.
    function test_V212_universalRouterSweep_burningGuard_exactIn() public {
        _sweepFixtures(true, true);
    }

    function test_V212_universalRouterSweep_burningGuard_exactOut() public {
        _sweepFixtures(false, true);
    }
}
