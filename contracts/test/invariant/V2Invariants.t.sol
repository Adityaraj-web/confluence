// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {Vm} from "forge-std/Vm.sol";
import {IAqua} from "@1inch/aqua/src/interfaces/IAqua.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {LegStatus} from "../../src/ConfluenceSplitter.sol";
import {StrategyTemplate} from "../../src/libraries/StrategyTemplate.sol";
import {RegistryBase} from "../base/RegistryBase.t.sol";
import {V207Helpers} from "../base/SplitBase.t.sol";
import {V2Handler} from "./V2Handler.sol";

/// @notice V2-12: stateful fuzzing of the whole market (both pools, 14 makers, the registry, the anchor, both modes,
///         random gas limits). Step 1 (red first): the handler is a skeleton, so coverage is empty.
/// forge-config: default.invariant.runs = 24
/// forge-config: default.invariant.depth = 50
/// forge-config: default.invariant.fail-on-revert = true
contract V2InvariantsTest is RegistryBase {
    V2Handler internal handler;
    PoolKey internal gap;
    int24 internal gapLower;
    int24 internal gapUpper;

    struct GapPos {
        int24 lower;
        int24 upper;
        uint128 liquidity;
    }

    /// @dev `SplitBase.setUp` is not virtual, so this suite extends `RegistryBase` and carries its own copy of the
    ///      gapped pool of `SplitBase._gapKey` (deep liquidity on c +- 480, seven thin positions making ticks, a gap,
    ///      deep liquidity beyond), spacing 30, so it is a second hooked pool next to `keyV2`.
    function _makeGap() internal returns (PoolKey memory k) {
        int24 c = _floorToSpacing(TickMath.getTickAtSqrtPrice(anchorSqrtPriceX96(true)));
        GapPos[] memory pos = new GapPos[](10);
        pos[0] = GapPos(c - 480, c + 480, 4e16);
        for (uint256 i; i < 7; i++) {
            int24 d = 60 * int24(int256(i + 1));
            pos[i + 1] = GapPos(c - d, c + d, 4e14);
        }
        pos[8] = GapPos(c - 1200, c - 540, 4e16);
        pos[9] = GapPos(c + 540, c + 1200, 4e16);
        gapLower = c - 1200;
        gapUpper = c + 1200;
        k = PoolKey({
            currency0: Currency.wrap(USDC),
            currency1: Currency.wrap(address(mumb)),
            fee: 3000,
            tickSpacing: 30,
            hooks: IHooks(address(hookV2))
        });
        manager.initialize(k, anchorSqrtPriceX96(true));
        deal(USDC, deployer, 1e15);
        vm.startPrank(deployer);
        mumb.mint(deployer, 1e27);
        IERC20(USDC).approve(address(liquidityRouter), type(uint256).max);
        mumb.approve(address(liquidityRouter), type(uint256).max);
        for (uint256 i; i < pos.length; i++) {
            liquidityRouter.modifyLiquidity(
                k,
                IPoolManager.ModifyLiquidityParams({
                    tickLower: pos[i].lower,
                    tickUpper: pos[i].upper,
                    liquidityDelta: int256(uint256(pos[i].liquidity)),
                    salt: bytes32(0)
                }),
                ""
            );
        }
        vm.stopPrank();
    }

    function setUp() public override {
        super.setUp();
        gap = _makeGap();
        _swap(keyV2, trader, true, -1, "");
        _swap(gap, trader, true, -1, "");

        V2Handler.Env memory e;
        e.hook = hookV2;
        e.splitter = hookV2.splitter();
        e.splitterOut = hookV2.splitterOut();
        e.lens = new ConfluenceLens();
        e.manager = manager;
        e.swapRouter = swapRouter;
        e.mumb = mumb;
        e.usdc = USDC;
        e.aqua = AQUA;
        e.router = ROUTER;
        e.trader = trader;
        e.arb = makeAddr("arb");
        e.keys[0] = keyV2;
        e.keys[1] = gap;
        e.limitDown[0] = TickMath.getSqrtPriceAtTick(tickLower);
        e.limitUp[0] = TickMath.getSqrtPriceAtTick(tickUpper);
        e.limitDown[1] = TickMath.getSqrtPriceAtTick(gapLower);
        e.limitUp[1] = TickMath.getSqrtPriceAtTick(gapUpper);
        handler = new V2Handler(e);
        // A populated market from the first call: four makers on each pool, different fees, depths and guards.
        uint32[4] memory fees = [uint32(3_000_000), 500_000, 10_000_000, 3_000_000];
        uint256[4] memory depth = [uint256(100_000), 20_000, 60_000, 5_000];
        for (uint256 p; p < 2; p++) {
            for (uint256 i; i < 4; i++) {
                handler.doShip(i + 4 * p, p, fees[i], 200, 300, depth[i] * 1e6, depth[i] * 1e18, true);
                handler.doRegister(i + 4 * p, p);
            }
        }
        targetContract(address(handler));
        bytes4[] memory sel = new bytes4[](17);
        sel[0] = V2Handler.swap.selector;
        sel[1] = V2Handler.swap.selector;
        sel[2] = V2Handler.swap.selector;
        sel[3] = V2Handler.swap.selector;
        sel[4] = V2Handler.shock.selector;
        sel[5] = V2Handler.ship.selector;
        sel[6] = V2Handler.ship.selector;
        sel[7] = V2Handler.register.selector;
        sel[8] = V2Handler.unregister.selector;
        sel[9] = V2Handler.evict.selector;
        sel[10] = V2Handler.dock.selector;
        sel[11] = V2Handler.spend.selector;
        sel[12] = V2Handler.allowance.selector;
        sel[13] = V2Handler.advance.selector;
        sel[14] = V2Handler.advance.selector;
        sel[15] = V2Handler.flashRegister.selector;
        sel[16] = V2Handler.refuseNextLeg.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sel}));
    }

    // ---------------------------------------------------------------- invariants (one function per property)

    function _noViolation(uint256 prop, string memory name) internal view {
        assertEq(handler.viol(prop), 0, string.concat(name, ": ", handler.firstMsg(prop)));
    }

    function invariant_V212_hookHoldsNothingAndAllowancesZero() public view {
        assertTrue(handler.hookClean(), "hook balance or an allowance is not zero");
    }

    function invariant_V212_registryBounded() public view {
        assertTrue(
            handler.registryOk(), "registry: > MAX_STRATEGIES, duplicate maker or hash, or a hash not the template"
        );
    }

    function invariant_V212_statusCodesAndLegsValid() public view {
        _noViolation(0, "status/legs");
    }

    function invariant_V212_neverWorseThanPoolOnly() public view {
        _noViolation(1, "never worse");
    }

    function invariant_V212_neverRevertsWherePoolOnlyPasses() public view {
        _noViolation(2, "never reverts");
    }

    function invariant_V212_booksExactAndDeltasNet() public view {
        _noViolation(3, "books");
    }

    function invariant_V212_noFillOutsideTheBand() public view {
        _noViolation(4, "band");
    }

    function invariant_V212_noFillWhileDriftBroken() public view {
        _noViolation(5, "drift");
    }

    function invariant_V212_legsPlusPoolEqualTheTrade() public view {
        _noViolation(6, "sums");
    }

    function invariant_V212_anchorConstantWithinABlock() public view {
        _noViolation(7, "anchor");
    }

    function invariant_V212_lensEqualsTheSwap() public view {
        _noViolation(8, "lens");
    }

    function invariant_V212_noUnexpectedRevert() public view {
        _noViolation(9, "unexpected revert");
    }

    function invariant_V212_makerValueConservedPerStrategy() public view {
        assertEq(handler.valueConserved(), 0, "a strategy's virtual balance or a maker's wallet is not conserved");
    }

    /// @notice Non-vacuity, deterministic (D-22: Foundry resets counters per run, so no guard in `afterInvariant`).
    ///         Every status code 0 to 9 and 0, 1, 2 and 3 filled legs occur, in both modes, through the handler's own
    ///         directed entry points, with every property still clean at the end.
    function test_V212_handlerReachesAllPaths() public {
        uint256 hi = 12_000_000;
        // FILLED, three legs, both modes (pool 0 has four makers); two legs with a smaller trade
        handler.doSwap(0, true, true, 1_000e6, hi, false, false);
        handler.doSwap(0, true, false, 990e18, hi, false, false);
        handler.doSwap(0, false, true, 1_000e18, hi, false, false);
        handler.doSwap(1, true, true, 300e6, hi, false, false);
        // zero legs: a trade so small that every leg is under MIN_LEG_BPS or rounds away
        handler.doSwap(0, true, true, 1, hi, false, false);
        // SKIP_GAS: below the gate (RESERVE_MAX + MIN_LEG_GAS = 1,290,000)
        handler.doSwap(0, true, true, 1_000e6, 1_000_000, false, false);
        // SKIP_REVERT: the router refuses a planned leg
        handler.doSwap(0, true, true, 1_000e6, hi, true, false);
        // SKIP_PLAN: the plan call is cut short of its gas just above the gate
        for (uint256 g = 1_300_000; g <= 1_800_000 && handler.statusCount(9) == 0; g += 25_000) {
            handler.doSwap(1, g % 2 == 0, true, 20e6, g, false, false);
        }
        // SKIP_UNDERFUNDED: a docked strategy, and a drained wallet
        handler.doDock(0, 0);
        handler.doSpend(1, 0, 10_000);
        handler.doSwap(0, true, true, 1_000e6, hi, false, false);
        // SKIP_DRIFT then SKIP_BAND: an outside shock moves pool 0 by about 6% (its makers stand aside while it
        // happens, or they would absorb it); the next block's snapshot is the shocked price, the EMA lags (drift), later
        // the EMA catches up and the makers' curves are simply out of band
        for (uint256 m; m < 4; m++) {
            handler.doUnregister(m, 0);
        }
        handler.doSwap(0, true, true, 2_500e6, hi, false, true);
        for (uint256 m; m < 4; m++) {
            handler.doRegister(m, 0);
        }
        handler.doAdvance(1, 12);
        handler.doSwap(0, false, true, 100e18, hi, false, false);
        handler.doAdvance(1, 3_600);
        handler.doSwap(0, false, true, 100e18, hi, false, false);
        // SKIP_MATH: a reserve above 2^128 (a strategy shipped with a huge virtual balance)
        handler.doShip(9, 0, 3_000_000, 200, 300, 2 ** 129, 10_000e18, true);
        handler.doRegister(9, 0);
        handler.doSwap(0, false, true, 100e18, hi, false, false);
        // SKIP_NOT_BETTER (V2-07's recipe): pool 1's walk is truncated for a big trade, one thin maker with a wide band
        // is the only leg, and the pool's share runs past the walk, so the split cannot be shown better than pool-only
        for (uint256 m = 4; m < 8; m++) {
            handler.doUnregister(m, 1);
        }
        handler.doShip(4, 1, 3_000_000, 600, 300, 300e6, 300e18, true);
        handler.doRegister(4, 1);
        for (uint256 a = 1_500e6; a <= 6_000e6 && handler.statusCount(8) == 0; a += 250e6) {
            handler.doSwap(1, true, true, a, hi, false, false);
        }
        // exactly one leg: the thin maker alone
        handler.doSwap(1, false, true, 100e18, hi, false, false);
        handler.doSwap(1, true, true, 100e6, hi, false, false);
        // flash-loaned depth and a registry that churns
        handler.doFlash(12, 0);
        handler.doFlash(13, 1);
        for (uint256 s; s < 10; s++) {
            assertGt(
                handler.statusCount(s) + (s == 0 ? 0 : 0), 0, string.concat("status code reached: ", vm.toString(s))
            );
        }
        for (uint256 n; n < 4; n++) {
            assertGt(handler.legsHist(n), 0, string.concat("legs filled reached: ", vm.toString(n)));
        }
        assertGt(handler.modeCount(0), 0, "exact in");
        assertGt(handler.modeCount(1), 0, "exact out");
        _allClean();
    }

    function _allClean() internal view {
        for (uint256 p; p < handler.N_PROPS(); p++) {
            assertEq(handler.viol(p), 0, handler.firstMsg(p));
        }
        assertTrue(handler.hookClean(), "hook clean");
        assertTrue(handler.registryOk(), "registry ok");
        assertEq(handler.valueConserved(), 0, "value conserved");
    }

    /// @notice The F08 suite retires after this one covers its properties (D-48 has the table). Each F08 invariant maps
    ///         to a V2 invariant below; this test drives the market through the handler and then calls each mapped one.
    ///         F08 `hookHoldsNothing` -> `hookHoldsNothingAndAllowancesZero`; `makerValueConserved` ->
    ///         `makerValueConservedPerStrategy`; `noAquaFillOutsideBand` -> `noFillOutsideTheBand`;
    ///         `splitNeverWorseThanPoolOnly` -> `neverWorseThanPoolOnly`.
    function test_V212_f08PropertiesAreCovered() public {
        handler.doSwap(0, true, true, 1_000e6, 12_000_000, false, false);
        handler.doSwap(1, false, false, 300e6, 12_000_000, false, false);
        invariant_V212_hookHoldsNothingAndAllowancesZero();
        invariant_V212_makerValueConservedPerStrategy();
        invariant_V212_noFillOutsideTheBand();
        invariant_V212_neverWorseThanPoolOnly();
        assertGt(handler.statusCount(0), 0, "the properties were checked on real fills");
    }

    /// @dev Logging only (D-22: no pass/fail on per-run counters, Foundry resets state between runs).
    function afterInvariant() public view {
        uint256[10] memory st;
        for (uint256 i; i < 10; i++) {
            st[i] = handler.statusCount(i);
        }
        console2.log(
            "swaps / reverted / bothReverted / lensChecked",
            handler.nSwaps(),
            handler.nReverted(),
            handler.nBothReverted()
        );
        console2.log(
            "neverRevertChecked / outOfScope / lensChecked / limitSkipped",
            handler.nNeverRevertChecked(),
            handler.nOutOfScope(),
            handler.nLensChecked()
        );
        console2.log("status FILLED/REVERT/BAND/DRIFT/UNDERFUNDED", st[0], st[1], st[2]);
        console2.log("   ", st[3], st[4]);
        console2.log("status MINLEG/GAS/MATH/NOTBETTER/PLAN", st[5], st[6], st[7]);
        console2.log("   ", st[8], st[9]);
        console2.log("legs filled 0/1/2/3", handler.legsHist(0), handler.legsHist(1), handler.legsHist(2));
        console2.log("   3:", handler.legsHist(3));
        console2.log(
            "registerOk/refused evictOk flash flashEvicted",
            handler.nRegisterOk(),
            handler.nRegisterRefused(),
            handler.nEvictOk()
        );
        console2.log("   ", handler.nFlash(), handler.nFlashEvicted());
    }
}

/// @notice V2-12 pins: flash-loaned depth eviction accepted as a residual risk (V2-10 scenario 6, THREATS.md row 6),
///         and the M3 numbers unchanged. Registry of six makers with depth 1,000 to 6,000 on each side.
contract V2PinsTest is RegistryBase, V207Helpers {
    uint256 internal constant M3_OUT = 991549859869719173233;

    function setUp() public override {
        super.setUp();
        _swap(keyV2, trader, true, -1, ""); // one raw unit: the fee takes it all, the pool stays the v1 demo pool
        vm.prank(deployer);
        mumb.mint(trader, 100_000e18);
    }

    function _clean() internal view {
        assertEq(IERC20(USDC).balanceOf(address(hookV2)), 0, "hook USDC");
        assertEq(mumb.balanceOf(address(hookV2)), 0, "hook MUMB");
        assertEq(address(hookV2).balance, 0, "hook ETH");
        assertEq(IERC20(USDC).allowance(address(hookV2), ROUTER), 0, "hook -> router USDC");
        assertEq(mumb.allowance(address(hookV2), ROUTER), 0, "hook -> router MUMB");
        assertEq(IERC20(USDC).allowance(ROUTER, AQUA), 0, "router -> Aqua USDC");
        assertEq(mumb.allowance(ROUTER, AQUA), 0, "router -> Aqua MUMB");
    }

    function _salted(uint64 salt) internal pure returns (StrategyTemplate.Params memory p) {
        p = _p();
        p.salt = salt;
    }

    /// @dev Borrow `amt` of each token, ship, register, repay: one transaction's worth of depth.
    function _flash(address a, uint256 amt, uint64 salt) internal {
        _fund(a, amt * 1e18, amt * 1e6);
        _ship(a, _salted(salt), amt * 1e18, amt * 1e6);
        vm.prank(a);
        hookV2.register(keyV2, _salted(salt));
        uint256 u = IERC20(USDC).balanceOf(a);
        uint256 m = mumb.balanceOf(a);
        vm.startPrank(a);
        IERC20(USDC).transfer(address(0xbeef), u);
        mumb.transfer(address(0xbeef), m);
        vm.stopPrank();
    }

    function _got(bool zfo, uint256 amount) internal returns (uint256 got) {
        BalanceDelta d = _swap(keyV2, trader, zfo, -int256(amount), "");
        got = uint256(uint128(zfo ? mumbAmount(d) : usdcAmount(d)));
    }

    /// @dev The same swap with every slot unregistered, from the current state (restored).
    function _gotPoolOnly(bool zfo, uint256 amount) internal returns (uint256 got) {
        uint256 snap = vm.snapshotState();
        ConfluenceHook.Slot[] memory sl = hookV2.strategiesOf(idV2);
        for (uint256 i; i < sl.length; i++) {
            vm.prank(sl[i].maker);
            hookV2.unregister(keyV2);
        }
        got = _got(zfo, amount);
        require(vm.revertToStateAndDelete(snap), "revert failed");
    }

    function test_V212_flashEvictionIsResidual() public {
        _fill(6);
        address victim = makers[0];
        bytes32 vHash = hookV2.strategiesOf(idV2)[0].strategyHash;
        uint256 vU = IERC20(USDC).balanceOf(victim);
        uint256 vM = mumb.balanceOf(victim);
        (uint256 vv0,) = IAqua(AQUA).rawBalances(victim, ROUTER, vHash, address(mumb));
        (uint256 vu0,) = IAqua(AQUA).rawBalances(victim, ROUTER, vHash, USDC);

        vm.recordLogs();
        _flash(makers[7], 1_500, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 evicted;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(hookV2) && logs[i].topics[0] == ConfluenceHook.MakerEvicted.selector) {
                evicted++;
                assertEq(address(uint160(uint256(logs[i].topics[2]))), victim, "the victim was evicted");
                (, ConfluenceHook.EvictReason r) = abi.decode(logs[i].data, (bytes32, ConfluenceHook.EvictReason));
                assertEq(uint8(r), uint8(ConfluenceHook.EvictReason.DISPLACED), "displaced");
            }
        }
        assertEq(evicted, 1, "one eviction");
        assertFalse(_isRegistered(victim), "the smallest real maker lost its slot");
        assertTrue(_isRegistered(makers[7]), "the borrowed depth holds the slot");

        // No value moved: the victim's wallet, Aqua balances and strategy are untouched.
        assertEq(IERC20(USDC).balanceOf(victim), vU, "victim wallet USDC");
        assertEq(mumb.balanceOf(victim), vM, "victim wallet MUMB");
        (uint256 vv1,) = IAqua(AQUA).rawBalances(victim, ROUTER, vHash, address(mumb));
        (uint256 vu1,) = IAqua(AQUA).rawBalances(victim, ROUTER, vHash, USDC);
        assertEq(vv1, vv0, "victim Aqua MUMB");
        assertEq(vu1, vu0, "victim Aqua USDC");

        // A swap in between: never worse than pool-only, the attacker's emptied slot is only underfunded.
        uint256 po = _gotPoolOnly(true, 1_000e6);
        vm.recordLogs();
        uint256 got = _got(true, 1_000e6);
        (ConfluenceHook.Leg[] memory legs,) = _legsFrom(vm.getRecordedLogs(), address(hookV2));
        assertGe(got + 1, po, "never worse than pool-only");
        assertEq(_countStatus(legs, LegStatus.SKIP_UNDERFUNDED), 1, "exactly the attacker's slot is underfunded");
        _clean();

        // Anyone frees the slot; the victim registers again at no cost.
        vm.prank(address(0xCAFE));
        hookV2.evict(keyV2, makers[7]);
        assertFalse(_isRegistered(makers[7]), "the emptied slot is evictable by anyone");
        _register(victim, _p());
        assertTrue(_isRegistered(victim), "the victim is back");
        _clean();
    }

    /// @dev The attack repeats every block: the same victim, again, with a fresh strategy (new salt) each time.
    function test_V212_flashEvictionRepeatsEachBlock() public {
        _fill(6);
        address victim = makers[0];
        for (uint256 round; round < 3; round++) {
            _flash(makers[7], 1_500, uint64(round + 1));
            assertFalse(_isRegistered(victim), "evicted again");
            vm.prank(address(0xCAFE));
            hookV2.evict(keyV2, makers[7]);
            _register(victim, _p());
            assertTrue(_isRegistered(victim), "back again");
            assertEq(hookV2.strategiesOf(idV2).length, 6, "registry full again");
            vm.roll(block.number + 1);
            vm.warp(block.timestamp + 12);
            _swap(keyV2, trader, true, -1, ""); // the next block's first swap
            _clean();
        }
    }

    /// @dev A competitor already in the registry has a motive: with the victim gone its flow goes to the others. The
    ///      competitor needs a second address for the loan (a registered maker re-registering only replaces its own
    ///      slot). Cost to the attacker: gas plus the loan fee; nothing of anyone's moves.
    function test_V212_flashEvictionByACompetitorGivesItTheVictimsFlow() public {
        // Six makers of equal depth (1,000); the victim (slot 0, so the one a tie evicts) is the cheapest (0.05% fee),
        // so it is among the three legs a trade fills. With six makers of 1,000 to 6,000 the shallowest has no flow at
        // all (MAX_LEGS is 3): the motive below needs the shallow maker to be competitive on price.
        StrategyTemplate.Params memory cheap = _p();
        cheap.feeE9 = 500_000;
        _join(makers[0], 1_000e18, 1_000e6, cheap);
        for (uint256 i = 1; i < 6; i++) {
            _join(makers[i], 1_000e18, 1_000e6, _p());
        }
        bytes32 vHash = hookV2.strategiesOf(idV2)[0].strategyHash;
        bytes32 cHash = hookV2.strategiesOf(idV2)[5].strategyHash; // the competitor, already in the registry
        uint256 po = _gotPoolOnly(true, 1_000e6);

        uint256 s0 = vm.snapshotState();
        vm.recordLogs();
        uint256 withVictim = _got(true, 1_000e6);
        (ConfluenceHook.Leg[] memory l0,) = _legsFrom(vm.getRecordedLogs(), address(hookV2));
        require(vm.revertToStateAndDelete(s0), "revert failed");

        _flash(makers[8], 1_500, 1); // the competitor's sybil evicts the victim
        assertFalse(_isRegistered(makers[0]), "the victim lost its slot");
        vm.recordLogs();
        uint256 without = _got(true, 1_000e6);
        (ConfluenceHook.Leg[] memory l1,) = _legsFrom(vm.getRecordedLogs(), address(hookV2));

        assertGt(_legIn(l0, vHash), 0, "the victim had flow while it was in the registry");
        assertGt(_legIn(l1, cHash), _legIn(l0, cHash), "the competitor now takes more of the trade");
        assertEq(_countStatus(l1, LegStatus.SKIP_UNDERFUNDED), 1, "the sybil's slot is underfunded, nothing else");
        assertGe(withVictim + 1, po, "never worse than pool-only (victim in)");
        assertGe(without + 1, po, "never worse than pool-only (victim evicted)");
        _clean();
    }

    function _legIn(ConfluenceHook.Leg[] memory legs, bytes32 h) internal pure returns (uint256) {
        for (uint256 i; i < legs.length; i++) {
            if (legs[i].strategyHash == h) return legs[i].amountIn;
        }
        return 0;
    }

    /// @notice M3 and its mirror, unchanged by V2-12 (hook not touched): 1,000 USDC with the 100,000-deep maker.
    function test_V212_m3AndMirrorUnchanged() public {
        uint256 s = vm.snapshotState();
        _join(makers[0], 100_000e18, 100_000e6, _p());
        uint256 got = _got(true, 1_000e6);
        assertEq(got, M3_OUT, "M3: 1,000 USDC with empty hookData");
        _clean();
        require(vm.revertToStateAndDelete(s), "revert failed");

        _join(makers[0], 100_000e18, 100_000e6, _p());
        uint256 usdcBefore = IERC20(USDC).balanceOf(trader);
        BalanceDelta d = _swap(keyV2, trader, true, int256(M3_OUT), "");
        assertEq(uint256(uint128(mumbAmount(d))), M3_OUT, "mirror: exact output delivered");
        assertEq(usdcBefore - IERC20(USDC).balanceOf(trader), 1_000_000_001, "mirror: 1,000,000,001 raw USDC");
        _clean();
    }
}
