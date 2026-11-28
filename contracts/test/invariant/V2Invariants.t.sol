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
    }

    /// @notice Non-vacuity, deterministic (D-22: Foundry resets counters per run, so no guard in `afterInvariant`).
    function test_V212_handlerReachesAllPaths() public {
        handler.doShip(0, 0, 3_000_000, 200, 300, 10_000e6, 10_000e18, true);
        handler.doRegister(0, 0);
        handler.doSwap(0, true, true, 100e6, 12_000_000, false, false);
        assertGt(handler.statusCount(0), 0, "a FILLED leg occurred");
    }
}
