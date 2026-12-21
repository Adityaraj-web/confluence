// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "@1inch/aqua/src/interfaces/IAqua.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FixedPoint96} from "@uniswap/v4-core/src/libraries/FixedPoint96.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";

import {ConfluenceHook} from "../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../src/ConfluenceLens.sol";
import {StrategyTemplate} from "../src/libraries/StrategyTemplate.sol";
import {ConfluenceTestToken} from "./mocks/ConfluenceTestToken.sol";

interface IPermit2Allowance {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

interface IUniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

interface IPositionManagerLike {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
}

/// @notice The P2-01 rehearsal on top of a `DeployV2` deployment: two test tokens, a pool with seed liquidity, a seed
///         swap (the anchor), a maker that ships a template-T1 strategy and registers, and one legged swap in each
///         mode through Unichain's Universal Router. The pool and the maker are the M3 fixture's (V2-07).
///         The deployer is the liquidity provider and the maker; the swaps are the trader's.
///
///         Each swap is its own run, so that `eth_estimateGas` sees the state the previous transaction left:
///           forge script script/DemoV2.s.sol --sig "setup(address)" <hook> ...
///           forge script script/DemoV2.s.sol --sig "swapExactIn(address,address,address,address)" \
///               <hook> <lens> <mUSDC> <mMUMB> ...
///           forge script script/DemoV2.s.sol --sig "swapExactOut(address,address,address,address)" ...
///         with `--rpc-url <node> --unlocked --broadcast`, `DEPLOYER_ADDRESS` set, and `TRADER_ADDRESS` optional.
contract DemoV2 is Script {
    // Unichain. Sources: developers.uniswap.org v4 deployments, chain 130 (UniversalRouter, PositionManager,
    // Permit2); Aqua and the SwapVM router are the hook's own constants (D-33).
    address public constant UNIVERSAL_ROUTER = 0xEf740bf23aCaE26f6492B10de645D6B98dC8Eaf3;
    address public constant POSITION_MANAGER = 0x4529A01c7A0410167c5740C487A8DE60232617bf;
    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address public constant AQUA = 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a;
    address public constant ROUTER = 0x111111338c5091E8440b67B168bAe16a668AC0De;

    /// @notice The trader on a fork, when `TRADER_ADDRESS` is not set. No key exists for it.
    address public constant FORK_TRADER = address(uint160(uint256(keccak256("CONFLUENCE P2-01 fork trader"))));

    bytes1 private constant V4_SWAP = 0x10;

    uint24 public constant POOL_FEE = 3000;
    int24 public constant TICK_SPACING = 60;
    int24 public constant HALF_RANGE = 600;
    uint256 public constant SEED_USDC = 2_500e6;
    uint256 public constant SEED_MUMB = 2_500e18;
    uint256 public constant MAKER_USDC = 100_000e6;
    uint256 public constant MAKER_MUMB = 100_000e18;
    uint256 public constant SEED_SWAP = 1; // raw mUSDC: the 0.30% fee takes all of it, so the price does not move
    uint256 public constant TRADER_USDC = 10_000e6;
    /// @notice The exact-input swap (M3) and the exact-output swap: M3's output.
    uint256 public constant EXACT_IN = 1_000e6;
    uint256 public constant EXACT_OUT = 991549859869719173233;
    /// @notice The trader's slippage bound against the Lens quote.
    uint256 public constant SLIPPAGE_BPS = 50;

    error SwapFailed(bytes reason);
    error NoLegPlanned(uint8 planCode);

    struct Env {
        address deployer;
        address trader;
        ConfluenceHook hook;
        ConfluenceLens lens;
        ConfluenceTestToken usdc;
        ConfluenceTestToken mumb;
    }

    struct InSingle {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        bytes hookData;
    }

    struct OutSingle {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountOut;
        uint128 amountInMaximum;
        bytes hookData;
    }

    // =====================================================================================================
    // Entry points (one forge run each)
    // =====================================================================================================

    /// @notice Anyone may call (a script). Tokens, pool, liquidity, seed swap, maker, the trader's approvals.
    function setup(address hook) external returns (Env memory e) {
        e.deployer = vm.envAddress("DEPLOYER_ADDRESS");
        e.trader = vm.envOr("TRADER_ADDRESS", FORK_TRADER);
        e.hook = ConfluenceHook(hook);
        (address usdc, address mumb) = predictTokens(e.deployer);
        console.log("predicted mUSDC       ", usdc);
        console.log("predicted mMUMB       ", mumb);
        e = setupWith(e);
        require(address(e.usdc) == usdc && address(e.mumb) == mumb, "token address");
        console.log("trader                ", e.trader);
    }

    /// @notice Anyone may call (a script). The legged exact-input swap.
    function swapExactIn(address hook, address lens, address usdc, address mumb) external {
        _runSwap(_env(hook, lens, usdc, mumb), true, EXACT_IN);
    }

    /// @notice Anyone may call (a script). The legged exact-output swap.
    function swapExactOut(address hook, address lens, address usdc, address mumb) external {
        _runSwap(_env(hook, lens, usdc, mumb), false, EXACT_OUT);
    }

    // =====================================================================================================
    // Steps
    // =====================================================================================================

    /// @notice Anyone may call (a script). mUSDC and mMUMB's addresses, from the deployer's current nonce.
    function predictTokens(address deployer) public view returns (address usdc, address mumb) {
        uint64 nonce = vm.getNonce(deployer);
        return (vm.computeCreateAddress(deployer, nonce), vm.computeCreateAddress(deployer, nonce + 1));
    }

    /// @notice Anyone may call (a script).
    function setupWith(Env memory e) public returns (Env memory) {
        e = deployTokens(e);
        createPool(e);
        seedSwap(e);
        ship(e);
        register(e);
        approveTrader(e);
        return e;
    }

    /// @notice Anyone may call (a script); the transactions are the deployer's.
    function deployTokens(Env memory e) public returns (Env memory) {
        vm.startBroadcast(e.deployer);
        e.usdc = new ConfluenceTestToken("CONFLUENCE test token (no value) USDC", "mUSDC", 6);
        e.mumb = new ConfluenceTestToken("CONFLUENCE test token (no value) MUMB", "mMUMB", 18);
        e.usdc.mint(e.deployer, SEED_USDC + MAKER_USDC + SEED_SWAP);
        e.mumb.mint(e.deployer, SEED_MUMB + MAKER_MUMB);
        e.usdc.mint(e.trader, TRADER_USDC);
        vm.stopBroadcast();
        return e;
    }

    /// @notice Anyone may call (a script); the transactions are the deployer's. Price 1 mMUMB = 1 mUSDC, liquidity
    ///         of about 2,500 of each within 600 ticks of it.
    function createPool(Env memory e) public {
        PoolKey memory key = poolKey(e);
        bool usdc0 = zeroForOne(e);
        uint160 sqrtPriceX96 = usdc0 ? uint160(FixedPoint96.Q96 * 1e6) : uint160(FixedPoint96.Q96 / 1e6);
        int24 tick = TickMath.getTickAtSqrtPrice(sqrtPriceX96);
        int24 centre = (tick / TICK_SPACING) * TICK_SPACING;
        if (tick < 0 && tick % TICK_SPACING != 0) centre -= TICK_SPACING;
        int24 lower = centre - HALF_RANGE;
        int24 upper = centre + HALF_RANGE;
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmounts(
            sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(lower),
            TickMath.getSqrtPriceAtTick(upper),
            usdc0 ? SEED_USDC : SEED_MUMB,
            usdc0 ? SEED_MUMB : SEED_USDC
        );

        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key, lower, upper, uint256(liquidity), type(uint128).max, type(uint128).max, e.deployer, bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);

        vm.startBroadcast(e.deployer);
        e.hook.poolManager().initialize(key, sqrtPriceX96);
        _approvePermit2(address(e.usdc), POSITION_MANAGER);
        _approvePermit2(address(e.mumb), POSITION_MANAGER);
        IPositionManagerLike(POSITION_MANAGER).modifyLiquidities(abi.encode(actions, params), block.timestamp + 1 hours);
        vm.stopBroadcast();
    }

    /// @notice Anyone may call (a script); the transactions are the deployer's. Records the pool's anchor.
    function seedSwap(Env memory e) public {
        bytes memory data = _swapCall(e, true, SEED_SWAP, 0);
        vm.startBroadcast(e.deployer);
        IPermit2Allowance(PERMIT2).approve(address(e.usdc), UNIVERSAL_ROUTER, type(uint160).max, type(uint48).max);
        _call(data, 0);
        vm.stopBroadcast();
    }

    /// @notice The maker's strategy parameters (the M3 maker's). Anyone may call.
    function makerParams() public pure returns (StrategyTemplate.Params memory) {
        return StrategyTemplate.Params({feeE9: 3_000_000, bandBps: 200, driftTicks: 300, exclusive: true, salt: 0});
    }

    /// @notice Anyone may call (a script); the transactions are the maker's (the deployer).
    function ship(Env memory e) public {
        PoolKey memory key = poolKey(e);
        bytes memory program =
            StrategyTemplate.program(makerParams(), e.hook.poolManager(), key, address(e.hook.bandGuard()));
        address[] memory tokens = new address[](2);
        (tokens[0], tokens[1]) = (address(e.usdc), address(e.mumb));
        uint256[] memory amounts = new uint256[](2);
        (amounts[0], amounts[1]) = (MAKER_USDC, MAKER_MUMB);

        vm.startBroadcast(e.deployer);
        e.usdc.approve(AQUA, type(uint256).max);
        e.mumb.approve(AQUA, type(uint256).max);
        IAqua(AQUA).ship(ROUTER, abi.encode(StrategyTemplate.order(e.deployer, program)), tokens, amounts);
        vm.stopBroadcast();
    }

    /// @notice Anyone may call (a script); the transaction is the maker's (the deployer).
    function register(Env memory e) public {
        PoolKey memory key = poolKey(e);
        vm.startBroadcast(e.deployer);
        e.hook.register(key, makerParams());
        vm.stopBroadcast();
    }

    /// @notice Anyone may call (a script); the transactions are the trader's.
    function approveTrader(Env memory e) public {
        vm.startBroadcast(e.trader);
        _approvePermit2(address(e.usdc), UNIVERSAL_ROUTER);
        vm.stopBroadcast();
    }

    // =====================================================================================================
    // Swaps
    // =====================================================================================================

    /// @notice The pool of the rehearsal. Anyone may call.
    function poolKey(Env memory e) public pure returns (PoolKey memory) {
        bool usdc0 = zeroForOne(e);
        return PoolKey({
            currency0: Currency.wrap(usdc0 ? address(e.usdc) : address(e.mumb)),
            currency1: Currency.wrap(usdc0 ? address(e.mumb) : address(e.usdc)),
            fee: POOL_FEE,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(e.hook))
        });
    }

    /// @notice The direction of every swap here, mUSDC in: true when mUSDC is currency0. Anyone may call.
    function zeroForOne(Env memory e) public pure returns (bool) {
        return address(e.usdc) < address(e.mumb);
    }

    /// @notice v4's `amountSpecified`: negative for exact input. Anyone may call.
    function specified(bool exactIn, uint256 amount) public pure returns (int256) {
        // casting to 'int256' is safe: the amounts here are far below int128's maximum
        // forge-lint: disable-next-line(unsafe-typecast)
        return exactIn ? -int256(amount) : int256(amount);
    }

    /// @notice Anyone may call (a script); the transaction is the trader's. Sends the swap with the D-55 limit
    ///         `G = max(estimate, Lens.minHookGas + unbounded)`: `unbounded` is the pool's share (GAS.md section 5),
    ///         the `eth_estimateGas` of the same call with no slippage bound, so that a pool-only fill passes. With
    ///         the trader's bound in place `estimate` is already a limit at which the leg fills, so adding it to
    ///         `minHookGas` would count the legs twice (D-53). Returns the limit.
    /// @param estimate `eth_estimateGas` of the call as sent (with the trader's bound).
    /// @param unbounded `eth_estimateGas` of the same call with no bound.
    function swap(Env memory e, bool exactIn, uint256 amount, uint256 estimate, uint256 unbounded)
        public
        returns (uint256 gasLimit)
    {
        ConfluenceLens.Breakdown memory q = _quote(e, exactIn, amount);
        gasLimit = q.minHookGas + unbounded;
        if (estimate > gasLimit) gasLimit = estimate;
        _send(e, _swapCall(e, exactIn, amount, _bound(exactIn, q)), gasLimit);
        console.log("estimate of this call ", estimate);
        console.log("estimate with no bound", unbounded);
        console.log("Lens minHookGas       ", q.minHookGas);
        console.log("gas limit sent        ", gasLimit);
    }

    /// @notice Anyone may call (a script); the transaction is the trader's. The same swap with a given gas limit and
    ///         no slippage bound: for tests of what a gas limit does.
    function swapWithGas(Env memory e, bool exactIn, uint256 amount, uint256 gasLimit) public {
        _send(e, _swapCall(e, exactIn, amount, exactIn ? 0 : type(uint128).max), gasLimit);
    }

    function _runSwap(Env memory e, bool exactIn, uint256 amount) private {
        ConfluenceLens.Breakdown memory q = _quote(e, exactIn, amount);
        bytes memory data = _swapCall(e, exactIn, amount, _bound(exactIn, q));
        uint256 estimate = _rpcEstimate(e.trader, data);
        // The pool's share (D-55): the same swap with no bound, so a pool-only fill passes.
        uint256 unbounded = _rpcEstimate(e.trader, _swapCall(e, exactIn, amount, exactIn ? 0 : type(uint128).max));
        console.log("quoted totalIn        ", q.totalIn);
        console.log("quoted totalOut       ", q.totalOut);
        swap(e, exactIn, amount, estimate, unbounded);
    }

    function _quote(Env memory e, bool exactIn, uint256 amount)
        private
        view
        returns (ConfluenceLens.Breakdown memory q)
    {
        q = e.lens.quote(poolKey(e), zeroForOne(e), specified(exactIn, amount));
        if (q.minHookGas == 0) revert NoLegPlanned(q.planCode);
    }

    /// @dev The trader's bound: the least output (exact input) or the most input (exact output).
    function _bound(bool exactIn, ConfluenceLens.Breakdown memory q) private pure returns (uint256) {
        return exactIn ? q.totalOut * (10_000 - SLIPPAGE_BPS) / 10_000 : q.totalIn * (10_000 + SLIPPAGE_BPS) / 10_000;
    }

    /// @dev The Universal Router call: one V4_SWAP command (swap, SETTLE_ALL, TAKE_ALL). The router on Unichain takes
    ///      the single-swap parameters without `minHopPriceX36`.
    function _swapCall(Env memory e, bool exactIn, uint256 amount, uint256 bound) private view returns (bytes memory) {
        PoolKey memory key = poolKey(e);
        bool zfo = zeroForOne(e);
        (Currency cin, Currency cout) = zfo ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        bytes[] memory p = new bytes[](3);
        bytes memory actions;
        if (exactIn) {
            actions = abi.encodePacked(
                uint8(Actions.SWAP_EXACT_IN_SINGLE), uint8(Actions.SETTLE_ALL), uint8(Actions.TAKE_ALL)
            );
            // casting to 'uint128' is safe: the amounts and bounds here are below 2^128
            // forge-lint: disable-next-line(unsafe-typecast)
            p[0] = abi.encode(InSingle(key, zfo, uint128(amount), uint128(bound), ""));
            p[1] = abi.encode(cin, amount);
            p[2] = abi.encode(cout, bound);
        } else {
            actions = abi.encodePacked(
                uint8(Actions.SWAP_EXACT_OUT_SINGLE), uint8(Actions.SETTLE_ALL), uint8(Actions.TAKE_ALL)
            );
            // casting to 'uint128' is safe: the amounts and bounds here are below 2^128
            // forge-lint: disable-next-line(unsafe-typecast)
            p[0] = abi.encode(OutSingle(key, zfo, uint128(amount), uint128(bound), ""));
            p[1] = abi.encode(cin, bound);
            p[2] = abi.encode(cout, amount);
        }
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(actions, p);
        return abi.encodeCall(IUniversalRouter.execute, (abi.encodePacked(V4_SWAP), inputs, block.timestamp + 1 hours));
    }

    function _send(Env memory e, bytes memory data, uint256 gasLimit) private {
        vm.startBroadcast(e.trader);
        _call(data, gasLimit);
        vm.stopBroadcast();
    }

    /// @dev `gasLimit` 0 leaves the limit to forge. A limit given here is the one the broadcast transaction carries.
    function _call(bytes memory data, uint256 gasLimit) private {
        bool ok;
        bytes memory ret;
        if (gasLimit == 0) (ok, ret) = UNIVERSAL_ROUTER.call(data);
        else (ok, ret) = UNIVERSAL_ROUTER.call{gas: gasLimit}(data);
        if (!ok) revert SwapFailed(ret);
    }

    function _rpcEstimate(address from, bytes memory data) private returns (uint256 estimate) {
        bytes memory res = vm.rpc(
            "eth_estimateGas",
            string.concat(
                '[{"from":"',
                vm.toString(from),
                '","to":"',
                vm.toString(UNIVERSAL_ROUTER),
                '","data":"',
                vm.toString(data),
                '"}]'
            )
        );
        // A quantity comes back as its big-endian bytes.
        for (uint256 i; i < res.length; i++) {
            estimate = (estimate << 8) | uint8(res[i]);
        }
    }

    function _approvePermit2(address token, address spender) private {
        IERC20(token).approve(PERMIT2, type(uint256).max);
        IPermit2Allowance(PERMIT2).approve(token, spender, type(uint160).max, type(uint48).max);
    }

    function _env(address hook, address lens, address usdc, address mumb) private view returns (Env memory) {
        return Env({
            deployer: vm.envAddress("DEPLOYER_ADDRESS"),
            trader: vm.envOr("TRADER_ADDRESS", FORK_TRADER),
            hook: ConfluenceHook(hook),
            lens: ConfluenceLens(lens),
            usdc: ConfluenceTestToken(usdc),
            mumb: ConfluenceTestToken(mumb)
        });
    }
}
