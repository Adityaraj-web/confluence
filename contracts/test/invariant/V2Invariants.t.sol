// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {RegistryBase} from "../base/RegistryBase.t.sol";
import {V2Handler} from "./V2Handler.sol";

/// @notice V2-12: stateful fuzzing of the whole market (both pools, 14 makers, the registry, the anchor, both modes,
///         random gas limits). Step 1 (red first): the handler is a skeleton, so coverage is empty.
/// forge-config: default.invariant.runs = 32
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
        targetContract(address(handler));
        bytes4[] memory sel = new bytes4[](12);
        sel[0] = V2Handler.swap.selector;
        sel[1] = V2Handler.swap.selector;
        sel[2] = V2Handler.swap.selector;
        sel[3] = V2Handler.shock.selector;
        sel[4] = V2Handler.ship.selector;
        sel[5] = V2Handler.register.selector;
        sel[6] = V2Handler.unregister.selector;
        sel[7] = V2Handler.evict.selector;
        sel[8] = V2Handler.dock.selector;
        sel[9] = V2Handler.spend.selector;
        sel[10] = V2Handler.allowance.selector;
        sel[11] = V2Handler.advance.selector;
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
        assertTrue(handler.registryOk(), "registry: > MAX_STRATEGIES, duplicate maker or hash, or a hash not the template");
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
    function test_V212_handlerReachesAllPaths() public {
        handler.doShip(0, 0, 3_000_000, 200, 300, 10_000e6, 10_000e18, true);
        handler.doRegister(0, 0);
        handler.doSwap(0, true, true, 100e6, 12_000_000, false, false);
        assertGt(handler.statusCount(0), 0, "a FILLED leg occurred");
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
}
