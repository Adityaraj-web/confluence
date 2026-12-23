// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {TestTokenFaucet} from "./TestTokenFaucet.sol";

interface IMintable {
    function mint(address to, uint256 amount) external;
}

/// @notice P3-02: deploys the faucet for the recorded demo pool and mints 1,000 claims of each test token to it.
///         Three transactions from the deployer, who alone may mint. Every address comes from
///         deployments/unichain.json.
///           FOUNDRY_PROFILE=faucet forge script faucet/DeployFaucet.s.sol:DeployFaucet --rpc-url ... --sender ...
contract DeployFaucet is Script {
    /// @notice One claim: 1,000 whole tokens.
    uint256 public constant CLAIM_USDC = 1_000e6;
    uint256 public constant CLAIM_MUMB = 1_000e18;
    uint256 public constant CLAIMS = 1_000;

    function run() external returns (TestTokenFaucet faucet) {
        string memory json = vm.readFile("../deployments/unichain.json");
        address token0 = vm.parseJsonAddress(json, ".demo.pool.currency0");
        address token1 = vm.parseJsonAddress(json, ".demo.pool.currency1");

        vm.startBroadcast(vm.parseJsonAddress(json, ".deployer"));
        faucet = new TestTokenFaucet(
            // Unichain's v4 PoolManager (D-33).
            0x1F98400000000000000000000000000000000004,
            vm.parseJsonBytes32(json, ".demo.pool.id"),
            token0,
            token1,
            CLAIM_USDC,
            CLAIM_MUMB,
            uint160(vm.parseJsonUint(json, ".demo.pool.sqrtPriceX96"))
        );
        IMintable(token0).mint(address(faucet), CLAIM_USDC * CLAIMS);
        IMintable(token1).mint(address(faucet), CLAIM_MUMB * CLAIMS);
        vm.stopBroadcast();
        console.log("faucet", address(faucet));
    }
}
