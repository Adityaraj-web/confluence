// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, Vm} from "forge-std/Test.sol";
import {TestTokenFaucet, ITestToken, IPoolManagerSlots} from "./TestTokenFaucet.sol";
import {DeployFaucet, IMintable} from "./DeployFaucet.s.sol";

// The live contracts, through interfaces only: this profile compiles nothing of the protocol.
interface IToken is ITestToken {
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

interface IUniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct ExactInputSingle {
    PoolKey poolKey;
    bool zeroForOne;
    uint128 amountIn;
    uint128 amountOutMinimum;
    bytes hookData;
}

/// @notice A token that claims again from inside its own transfer.
contract Reentrant {
    TestTokenFaucet public faucet;
    bytes public seen;

    function set(TestTokenFaucet faucet_) external {
        faucet = faucet_;
    }

    function balanceOf(address) external pure returns (uint256) {
        return type(uint256).max;
    }

    function transfer(address, uint256) external returns (bool) {
        try faucet.claim() {}
        catch (bytes memory reason) {
            seen = reason;
        }
        return true;
    }
}

contract TestTokenFaucetTest is Test {
    /// @dev A block of Unichain before any faucet: the deployer's nonce is 22. Pinned, so these tests stay the same
    ///      after the live deploy and after strangers swap.
    uint256 constant FORK_BLOCK = 67_292_800;

    address constant POOL_MANAGER = 0x1F98400000000000000000000000000000000004;
    address constant UNIVERSAL_ROUTER = 0xEf740bf23aCaE26f6492B10de645D6B98dC8Eaf3;
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    /// @dev 2^96 * 10^6: price 1 for a 6-decimal and an 18-decimal token.
    uint160 constant CENTRE = uint160(1_000_000) << 96;
    int24 constant CENTRE_TICK = 276_324;

    uint256 constant USDC_CLAIM = 1_000e6;
    uint256 constant MUMB_CLAIM = 1_000e18;

    string json;
    address deployer;
    address token0;
    address token1;
    address hook;
    bytes32 poolId;
    TestTokenFaucet faucet;

    function setUp() public {
        vm.createSelectFork(vm.envString("UNICHAIN_RPC_URL"), FORK_BLOCK);
        assertEq(block.chainid, 130, "not Unichain");
        json = vm.readFile("../deployments/unichain.json");
        deployer = vm.parseJsonAddress(json, ".deployer");
        token0 = vm.parseJsonAddress(json, ".demo.pool.currency0");
        token1 = vm.parseJsonAddress(json, ".demo.pool.currency1");
        hook = vm.parseJsonAddress(json, ".contracts.hook.address");
        poolId = vm.parseJsonBytes32(json, ".demo.pool.id");
        faucet = _faucet(token0, token1);
        _mint(token0, address(faucet), USDC_CLAIM * 100);
        _mint(token1, address(faucet), MUMB_CLAIM * 100);
    }

    function _faucet(address a, address b) internal returns (TestTokenFaucet) {
        return new TestTokenFaucet(POOL_MANAGER, poolId, a, b, USDC_CLAIM, MUMB_CLAIM, CENTRE);
    }

    function _mint(address token, address to, uint256 amount) internal {
        vm.prank(deployer);
        IMintable(token).mint(to, amount);
    }

    function _slot0() internal view returns (bytes32) {
        return keccak256(abi.encode(poolId, uint256(6)));
    }

    function _tick() internal view returns (int24) {
        return int24(int256(uint256(IPoolManagerSlots(POOL_MANAGER).extsload(_slot0())) >> 160));
    }

    /// @dev The pool's price, written directly: `next()` reads nothing else.
    function _setPrice(uint160 price) internal {
        vm.mockCall(POOL_MANAGER, abi.encodeCall(IPoolManagerSlots.extsload, (_slot0())), abi.encode(uint256(price)));
    }

    // ---------------------------------------------------------------- which token

    function test_P302_nextGivesWhatThePoolIsShortOf() public {
        _setPrice(CENTRE - 1);
        (address token, uint256 amount) = faucet.next();
        assertEq(token, token1, "below the centre");
        assertEq(amount, MUMB_CLAIM);
        _setPrice(CENTRE);
        (token, amount) = faucet.next();
        assertEq(token, token0, "at the centre");
        assertEq(amount, USDC_CLAIM);
        _setPrice(CENTRE + 1);
        (token,) = faucet.next();
        assertEq(token, token0, "above the centre");
    }

    /// The pool stood below its centre at the pinned block.
    function test_P302_nextReadsTheLivePool() public view {
        assertLt(_tick(), CENTRE_TICK);
        (address token,) = faucet.next();
        assertEq(token, token1);
    }

    // ---------------------------------------------------------------- claim

    function test_P302_claimPaysTheCallerAndSaysSo() public {
        address who = makeAddr("visitor");
        vm.expectEmit(address(faucet));
        emit TestTokenFaucet.Claimed(who, token1, MUMB_CLAIM);
        vm.prank(who);
        (address token, uint256 amount) = faucet.claim();
        assertEq(token, token1);
        assertEq(amount, MUMB_CLAIM);
        assertEq(IToken(token1).balanceOf(who), MUMB_CLAIM);
        assertEq(IToken(token1).balanceOf(address(faucet)), MUMB_CLAIM * 99);
        assertEq(faucet.claimableAt(who), block.timestamp + 1 days);
    }

    function test_P302_oncePerDay() public {
        address who = makeAddr("visitor");
        vm.startPrank(who);
        faucet.claim();
        uint256 at = faucet.claimableAt(who);
        vm.warp(at - 1);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.TooSoon.selector, at));
        faucet.claim();
        vm.warp(at);
        faucet.claim();
        vm.stopPrank();
        assertEq(IToken(token1).balanceOf(who), MUMB_CLAIM * 2);
    }

    function test_P302_emptyRevertsAndSetsNoCooldown() public {
        TestTokenFaucet empty = _faucet(token0, token1);
        _mint(token1, address(empty), MUMB_CLAIM - 1);
        address who = makeAddr("visitor");
        vm.prank(who);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.Empty.selector, token1));
        empty.claim();
        assertEq(empty.claimableAt(who), 0);
    }

    function test_P302_cooldownIsSetBeforeTheTransfer() public {
        Reentrant token = new Reentrant();
        TestTokenFaucet re = _faucet(address(token), address(token));
        token.set(re);
        re.claim();
        bytes memory seen = token.seen();
        assertEq(bytes4(seen), TestTokenFaucet.TooSoon.selector);
    }

    /// No owner and no withdrawal: whatever is called on it, only `claim` moves a token, and only to the caller.
    function testFuzz_P302_nothingButClaimMovesTokens(bytes4 selector, bytes32 a, bytes32 b, address who) public {
        vm.assume(selector != TestTokenFaucet.claim.selector && who != address(faucet));
        uint256 held0 = IToken(token0).balanceOf(address(faucet));
        uint256 held1 = IToken(token1).balanceOf(address(faucet));
        vm.prank(who);
        (bool ok,) = address(faucet).call(abi.encodePacked(selector, a, b));
        ok;
        assertEq(IToken(token0).balanceOf(address(faucet)), held0);
        assertEq(IToken(token1).balanceOf(address(faucet)), held1);
    }

    function test_P302_noOtherFunctionMovesTokens() public {
        bytes[8] memory calls = [
            abi.encodeCall(faucet.next, ()),
            abi.encodeCall(faucet.claimableAt, (address(this))),
            abi.encodeCall(faucet.COOLDOWN, ()),
            abi.encodeWithSignature("poolManager()"),
            abi.encodeWithSignature("slot0()"),
            abi.encodeWithSignature("token0()"),
            abi.encodeWithSignature("amount0()"),
            abi.encodeWithSignature("centre()")
        ];
        uint256 held1 = IToken(token1).balanceOf(address(faucet));
        for (uint256 i; i < calls.length; ++i) {
            (bool ok,) = address(faucet).call(calls[i]);
            assertTrue(ok);
        }
        assertEq(IToken(token1).balanceOf(address(faucet)), held1);
    }

    // ---------------------------------------------------------------- the deploy script

    function test_P302_deployScript() public {
        // A fresh fork: setUp's own mints count against the deployer's nonce.
        vm.createSelectFork(vm.envString("UNICHAIN_RPC_URL"), FORK_BLOCK);
        assertEq(vm.getNonce(deployer), 22);
        TestTokenFaucet deployed = new DeployFaucet().run();
        assertEq(vm.getNonce(deployer), 25, "three transactions");
        assertEq(address(deployed), vm.computeCreateAddress(deployer, 22));
        assertEq(IToken(token0).balanceOf(address(deployed)), 1_000_000e6);
        assertEq(IToken(token1).balanceOf(address(deployed)), 1_000_000e18);
        assertEq(deployed.centre(), CENTRE);
        assertEq(deployed.slot0(), _slot0());
        (address token, uint256 amount) = deployed.next();
        assertEq(token, token1);
        assertEq(amount, MUMB_CLAIM);
    }

    // ---------------------------------------------------------------- the pool, through the live router

    /// Exact input through Unichain's Universal Router, as the page sends it. Returns the maker's leg status.
    function _swap(address who, bool zeroForOne, uint256 amount) internal returns (uint8 status) {
        (address tokenIn, address tokenOut) = zeroForOne ? (token0, token1) : (token1, token0);
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            ExactInputSingle(PoolKey(token0, token1, 3000, 60, hook), zeroForOne, uint128(amount), 0, "")
        );
        params[1] = abi.encode(tokenIn, amount);
        params[2] = abi.encode(tokenOut, uint256(0));
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(bytes(hex"060c0f"), params);

        vm.startPrank(who);
        IToken(tokenIn).approve(PERMIT2, amount);
        IPermit2(PERMIT2).approve(tokenIn, UNIVERSAL_ROUTER, uint160(amount), uint48(block.timestamp + 1200));
        vm.recordLogs();
        IUniversalRouter(UNIVERSAL_ROUTER).execute(hex"10", inputs, block.timestamp + 1200);
        vm.stopPrank();
        return _legStatus();
    }

    function _legStatus() internal view returns (uint8) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 topic = keccak256(
            "ConfluenceSwap(bytes32,bool,bool,int256,int24,int24,uint160,uint128,uint24,(bytes32,uint256,uint256,uint8)[])"
        );
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != hook || logs[i].topics[0] != topic) continue;
            (,,,,,,,, Leg[] memory legs) =
                abi.decode(logs[i].data, (bool, bool, int256, int24, int24, uint160, uint128, uint24, Leg[]));
            return legs[0].status;
        }
        revert("no ConfluenceSwap");
    }

    struct Leg {
        bytes32 strategyHash;
        uint256 amountIn;
        uint256 amountOut;
        uint8 status;
    }

    function _nextBlock() internal {
        vm.roll(block.number + 60);
        vm.warp(block.timestamp + 60);
    }

    /// Forty visitors a minute apart, each swapping the whole claim, every third swapping back: the pool stays by its
    /// centre and the maker fills every time.
    function test_P302_claimsRecentre() public {
        for (uint256 i; i < 40; ++i) {
            address who = makeAddr(string.concat("visitor", vm.toString(i)));
            _nextBlock();
            vm.prank(who);
            (address token, uint256 amount) = faucet.claim();
            bool zeroForOne = token == token0;
            assertEq(_swap(who, zeroForOne, amount), 0, "maker filled");
            if (i % 3 == 2) {
                _nextBlock();
                address back = zeroForOne ? token1 : token0;
                assertEq(_swap(who, !zeroForOne, IToken(back).balanceOf(who)), 0, "maker filled, back");
            }
            if (i >= 2) {
                int24 away = _tick() - CENTRE_TICK;
                assertLe(away < 0 ? -away : away, 120, "within 120 ticks");
            }
        }
    }

    /// @dev What `pnpm --dir web pool` gives for this state (test_P302_poolAdvice holds the same figure).
    uint256 constant FLOOR_REPAIR = 1_614_019_888_732_665_784_448;

    /// Spec finding 6: someone runs the pool to the floor with no price limit; one swap of the amount the tool gives
    /// ends at the maker's price, and the maker is back once the EMA has caught up.
    function test_P302_floorAndBack() public {
        address vandal = makeAddr("vandal");
        _mint(token0, vandal, 5_000e6);
        _nextBlock();
        _swap(vandal, true, 5_000e6);
        assertEq(_tick(), -887_272, "at the floor");

        address repairer = makeAddr("repairer");
        _mint(token1, repairer, FLOOR_REPAIR);
        _nextBlock();
        _swap(repairer, false, FLOOR_REPAIR);
        assertApproxEqAbs(_tick(), 276_103, 1, "the maker's price");

        _mint(token0, repairer, 100e6);
        vm.roll(block.number + 720);
        vm.warp(block.timestamp + 720);
        assertEq(_swap(repairer, true, 100e6), 0, "maker back");
    }
}
