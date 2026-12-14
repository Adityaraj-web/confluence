// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {ConfluenceHook} from "../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../src/ConfluenceLens.sol";
import {StrategyTemplate} from "../src/libraries/StrategyTemplate.sol";
import {ConfluenceTestToken} from "./mocks/ConfluenceTestToken.sol";

/// @notice Stub (P2-01, red first).
contract DemoV2 is Script {
    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address public constant AQUA = 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a;
    address public constant ROUTER = 0x111111338c5091E8440b67B168bAe16a668AC0De;
    address public constant FORK_TRADER = address(uint160(uint256(keccak256("CONFLUENCE P2-01 fork trader"))));

    struct Env {
        address deployer;
        address trader;
        ConfluenceHook hook;
        ConfluenceLens lens;
        ConfluenceTestToken usdc;
        ConfluenceTestToken mumb;
    }

    function predictTokens(address) public pure returns (address, address) {
        revert("stub");
    }

    function setupWith(Env memory) public pure returns (Env memory) {
        revert("stub");
    }

    function deployTokens(Env memory) public pure returns (Env memory) {
        revert("stub");
    }

    function createPool(Env memory) public pure {
        revert("stub");
    }

    function seedSwap(Env memory) public pure {
        revert("stub");
    }

    function ship(Env memory) public pure {
        revert("stub");
    }

    function makerParams() public pure returns (StrategyTemplate.Params memory) {
        revert("stub");
    }

    function poolKey(Env memory) public pure returns (PoolKey memory) {
        revert("stub");
    }

    function zeroForOne(Env memory) public pure returns (bool) {
        revert("stub");
    }

    function specified(bool, uint256) public pure returns (int256) {
        revert("stub");
    }

    function swap(Env memory, bool, uint256, uint256) public pure returns (uint256) {
        revert("stub");
    }

    function swapWithGas(Env memory, bool, uint256, uint256) public pure {
        revert("stub");
    }
}
