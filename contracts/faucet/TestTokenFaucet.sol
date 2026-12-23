// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IPoolManagerSlots {
    function extsload(bytes32 slot) external view returns (bytes32);
}

interface ITestToken {
    function balanceOf(address who) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @notice Gives one claim a day of whichever test token the demo pool is short of. No owner, no withdrawal.
contract TestTokenFaucet {
    error TooSoon(uint256 at);
    error Empty(address token);

    event Claimed(address indexed to, address indexed token, uint256 amount);

    uint256 public constant COOLDOWN = 1 days;
    /// @dev v4-core StateLibrary: `mapping(PoolId => Pool.State) pools` is slot 6 of the PoolManager.
    uint256 private constant POOLS_SLOT = 6;

    address public immutable poolManager;
    /// @notice The demo pool's first state word, read with `extsload`.
    bytes32 public immutable slot0;
    address public immutable token0;
    address public immutable token1;
    uint256 public immutable amount0;
    uint256 public immutable amount1;
    /// @notice The price the pool was opened at.
    uint160 public immutable centre;

    /// @notice When an address may claim again.
    mapping(address => uint256) public claimableAt;

    constructor(
        address poolManager_,
        bytes32 poolId,
        address token0_,
        address token1_,
        uint256 amount0_,
        uint256 amount1_,
        uint160 centre_
    ) {
        poolManager = poolManager_;
        slot0 = keccak256(abi.encode(poolId, POOLS_SLOT));
        (token0, token1, amount0, amount1, centre) = (token0_, token1_, amount0_, amount1_, centre_);
    }

    /// @notice The token and amount the next claim gives. Anyone may call.
    function next() public view returns (address token, uint256 amount) {
        // slot0's low 160 bits are sqrtPriceX96. Below the centre the pool is short of token1.
        uint160 price = uint160(uint256(IPoolManagerSlots(poolManager).extsload(slot0)));
        return price < centre ? (token1, amount1) : (token0, amount0);
    }

    /// @notice Pays the caller one claim. Anyone may call, once per COOLDOWN.
    function claim() external returns (address token, uint256 amount) {
        uint256 at = claimableAt[msg.sender];
        if (block.timestamp < at) revert TooSoon(at);
        (token, amount) = next();
        if (ITestToken(token).balanceOf(address(this)) < amount) revert Empty(token);
        claimableAt[msg.sender] = block.timestamp + COOLDOWN;
        if (!ITestToken(token).transfer(msg.sender, amount)) revert Empty(token);
        emit Claimed(msg.sender, token, amount);
    }
}
