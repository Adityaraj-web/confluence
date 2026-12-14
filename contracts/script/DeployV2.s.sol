// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";

/// @notice Stub (P2-01, red first).
contract DeployV2 is Script {
    address public constant POOL_MANAGER = 0x1F98400000000000000000000000000000000004;

    struct Deployment {
        address splitter;
        address splitterOut;
        address hook;
        address bandGuard;
        address lens;
        bytes32 salt;
    }

    /// @notice Anyone may call (a script).
    function predict(address) public pure returns (Deployment memory) {
        revert("stub");
    }

    /// @notice Anyone may call (a script).
    function deploy(address) public pure returns (Deployment memory) {
        revert("stub");
    }
}
