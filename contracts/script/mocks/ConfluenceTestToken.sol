// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title ConfluenceTestToken
/// @notice A valueless test ERC-20 for the P2-01 rehearsal and demo, named so it cannot pass for a real token.
contract ConfluenceTestToken is ERC20 {
    /// @dev Caller of `mint` is not the account that deployed this token.
    error NotDeployer();

    /// @notice The account allowed to mint: the deployer.
    address public immutable deployer;
    uint8 private immutable _decimals;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        deployer = msg.sender;
        _decimals = decimals_;
    }

    /// @notice The token's decimals, set at deployment. Anyone may call.
    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    /// @notice Mint `amount` to `to`. Only the deployer may call.
    function mint(address to, uint256 amount) external {
        if (msg.sender != deployer) revert NotDeployer();
        _mint(to, amount);
    }
}
