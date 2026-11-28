// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {ConfluenceSplitter} from "../../src/ConfluenceSplitter.sol";
import {ConfluenceSplitterOut} from "../../src/ConfluenceSplitterOut.sol";

/// @notice V2-12 handler (skeleton, step 1: the public API with empty bodies, so the invariant test can be shown red).
contract V2Handler is Test {
    struct Env {
        ConfluenceHook hook;
        ConfluenceSplitter splitter;
        ConfluenceSplitterOut splitterOut;
        ConfluenceLens lens;
        IPoolManager manager;
        PoolSwapTest swapRouter;
        IERC20 mumb;
        address usdc;
        address aqua;
        address router;
        address trader;
        address arb;
        PoolKey[2] keys;
        uint160[2] limitDown;
        uint160[2] limitUp;
    }

    uint256 public constant N_MAKERS = 14;
    uint256 public constant N_PROPS = 12;

    // coverage
    uint256[10] public statusCount;
    uint256[4] public legsHist;
    uint256[2] public modeCount;

    constructor(Env memory) {}

    function doShip(uint256, uint256, uint32, uint16, uint16, uint256, uint256, bool) public {}
    function doRegister(uint256, uint256) public {}
    function doSwap(uint256, bool, bool, uint256, uint256, bool, bool) public {}

    function viol(uint256) external pure returns (uint256) {
        return 0;
    }

    function swap(uint256, uint256, uint256, uint256) external {}
    function shock(uint256, uint256, uint256) external {}
    function ship(uint256, uint256, uint256) external {}
    function register(uint256, uint256) external {}
    function unregister(uint256, uint256) external {}
    function evict(uint256, uint256, uint256) external {}
    function dock(uint256, uint256) external {}
    function spend(uint256, uint256, uint256) external {}
    function allowance(uint256, uint256) external {}
    function flashRegister(uint256, uint256) external {}
    function advance(uint256, uint256) external {}
    function refuseNextLeg() external {}
}
