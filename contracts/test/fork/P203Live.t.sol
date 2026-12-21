// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IAqua} from "@1inch/aqua/src/interfaces/IAqua.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {IV4Quoter} from "v4-periphery/src/interfaces/IV4Quoter.sol";

import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {LegStatus} from "../../src/ConfluenceSplitter.sol";
import {StrategyTemplate} from "../../src/libraries/StrategyTemplate.sol";
import {DemoV2} from "../../script/DemoV2.s.sol";
import {ConfluenceTestToken} from "../../script/mocks/ConfluenceTestToken.sol";
import {DeployChecks} from "../base/DeployChecks.sol";
import {SignedTxDecoder} from "../base/SignedTxDecoder.sol";

interface IPositionOwner {
    function ownerOf(uint256 id) external view returns (address);
}

/// @notice P2-03 acceptance: the demo pool and the two live swaps named in the `demo` object of
///         `deployments/unichain.json`, checked on a Unichain fork. Everything is read from that file and from the
///         chain: transactions from their signed bytes, the swaps from the logs of the swap's own block, the state a
///         swap saw from a fork at the block before it. Skips without `UNICHAIN_RPC_URL`, without the file or without
///         its `demo` object. `P203_RPC_URL` and `P203_DEPLOYMENTS` point the same checks at the anvil rehearsals.
contract P203LiveTest is DeployChecks, SignedTxDecoder {
    using PoolIdLibrary for PoolKey;

    IV4Quoter internal constant QUOTER = IV4Quoter(0xF885781cB68A0BE66AA2AC7eDa5Fe72Bde7dA907);
    address internal constant POOL_MANAGER = 0x1F98400000000000000000000000000000000004;
    /// @dev The hook skips every leg below this much gas at `beforeSwap` (D-40): `RESERVE_MAX + MIN_LEG_GAS`.
    uint256 internal constant HOOK_GATE = 1_290_000;
    /// @dev D-55: the floor under the pool's share in the gas limit (0: the share is the unbounded estimate itself).
    uint256 internal constant POOL_SHARE_FLOOR = 0;

    /// @dev setup() sends these 19 transactions in this order (DemoV2.setupWith); the last two are the trader's.
    uint256 internal constant SETUP_TXS = 19;
    uint256 internal constant I_USDC = 0;
    uint256 internal constant I_MUMB = 1;
    uint256 internal constant I_INIT = 5;
    uint256 internal constant I_LIQUIDITY = 10;
    uint256 internal constant I_SEED = 12;
    uint256 internal constant I_SHIP = 15;
    uint256 internal constant I_REGISTER = 16;

    string internal json;
    DemoV2 internal demo;
    DemoV2.Env internal e;
    address internal deployer;
    address internal trader;

    /// @dev What the chain says about one swap, from the logs of its transaction.
    struct Facts {
        uint256 paid;
        uint256 got;
        uint256 legIn;
        uint256 legOut;
        uint8 legStatus;
        bytes32 legHash;
        uint256 legs;
    }

    /// @dev Balances of one swap's parties; index 0 is mUSDC, 1 is mMUMB.
    struct Book {
        uint256[2] trader;
        uint256[2] wallet;
        uint256[2] virt;
        uint256[2] hook;
        uint256[2] pm;
    }

    function setUp() public {
        string memory url = vm.envOr("P203_RPC_URL", vm.envOr("UNICHAIN_RPC_URL", string("")));
        string memory path = vm.envOr("P203_DEPLOYMENTS", string("../deployments/unichain.json"));
        if (bytes(url).length == 0 || !vm.isFile(path)) {
            vm.skip(true);
            return;
        }
        json = vm.readFile(path);
        if (!vm.keyExistsJson(json, ".demo")) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(url, _u("checkBlock"));
        assertEq(block.chainid, 130, "not Unichain");

        demo = new DemoV2();
        vm.makePersistent(address(demo));
        deployer = vm.parseJsonAddress(json, ".deployer");
        trader = _a("trader");
        e.deployer = deployer;
        e.trader = trader;
        e.hook = ConfluenceHook(vm.parseJsonAddress(json, ".contracts.hook.address"));
        e.lens = ConfluenceLens(vm.parseJsonAddress(json, ".contracts.lens.address"));
        e.usdc = ConfluenceTestToken(_a("tokens.mUSDC.address"));
        e.mumb = ConfluenceTestToken(_a("tokens.mMUMB.address"));
    }

    // ---------------------------------------------------------------- the file

    function _a(string memory k) internal view returns (address) {
        return vm.parseJsonAddress(json, string.concat(".demo.", k));
    }

    function _b(string memory k) internal view returns (bytes32) {
        return vm.parseJsonBytes32(json, string.concat(".demo.", k));
    }

    function _u(string memory k) internal view returns (uint256) {
        return vm.parseJsonUint(json, string.concat(".demo.", k));
    }

    function _s(string memory k) internal view returns (string memory) {
        return vm.parseJsonString(json, string.concat(".demo.", k));
    }

    function _setup(uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat("setupTxs[", vm.toString(i), "].", field);
    }

    function _key() internal view returns (PoolKey memory) {
        return demo.poolKey(e);
    }

    function _quantity(uint256 n) internal pure returns (string memory) {
        bytes memory h = bytes(vm.toString(bytes32(n)));
        uint256 at = 2;
        while (at < h.length - 1 && h[at] == "0") at++;
        bytes memory out = new bytes(2 + h.length - at);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i = at; i < h.length; i++) {
            out[2 + i - at] = h[i];
        }
        return string(out);
    }

    /// @dev `who`'s nonce after `blockNo`, one RPC read, no fork roll.
    function _nonceAt(address who, uint256 blockNo) internal returns (uint256) {
        bytes memory r = vm.rpc(
            "eth_getTransactionCount", string.concat('["', vm.toString(who), '","', _quantity(blockNo), '"]')
        );
        return _number(r);
    }

    /// @dev One transaction proven from its signed bytes: they hash to `hash` and recover to `from`, with this nonce and
    ///      `to`; and the nonce was consumed in `blockNo` (a transaction by `from` with that nonce mined there, no
    ///      earlier and no later). No cheatcode decodes a receipt, so success rests on the record script reading status
    ///      1 (D-54) and on what the tests below read from the chain's logs.
    function _prove(string memory name, bytes32 hash, address from, uint256 nonce, address to, uint256 blockNo)
        internal
        returns (bytes memory data, uint256 gasLimit, uint256 value)
    {
        bytes memory raw = _rawTx(hash);
        assertEq(keccak256(raw), hash, string.concat(name, ": tx hash"));
        address sender;
        uint256 txNonce;
        address txTo;
        (sender, txNonce, txTo, data, gasLimit, value) = _decode1559Full(raw);
        assertEq(sender, from, string.concat(name, ": sender"));
        assertEq(txNonce, nonce, string.concat(name, ": nonce"));
        assertEq(txTo, to, string.concat(name, ": to"));
        assertLe(_nonceAt(from, blockNo - 1), nonce, string.concat(name, ": mined before its block"));
        assertGt(_nonceAt(from, blockNo), nonce, string.concat(name, ": not mined in its block"));
    }

    // ---------------------------------------------------------------- the chain's own logs

    function _logs(uint256 blockNo, address emitter, bytes32 topic0, bytes32 topic1, bool withTopic1)
        internal
        returns (Vm.EthGetLogs[] memory)
    {
        bytes32[] memory topics = new bytes32[](withTopic1 ? 2 : 1);
        topics[0] = topic0;
        if (withTopic1) topics[1] = topic1;
        return vm.eth_getLogs(blockNo, blockNo, emitter, topics);
    }

    function _only(Vm.EthGetLogs[] memory logs, bytes32 txHash, string memory what) internal pure {
        for (uint256 i; i < logs.length; i++) {
            assertEq(logs[i].transactionHash, txHash, what);
        }
    }

    /// @dev No other transaction in the swap's block touched the pool, the hook or the two tokens: every such log of the
    ///      block belongs to the swap's own transaction. So the state at the end of the previous block is the state the
    ///      swap saw, as far as these contracts go.
    function _assertQuiet(uint256 blockNo, bytes32 txHash, PoolId id) internal {
        bytes32 pid = PoolId.unwrap(id);
        _only(_logs(blockNo, address(e.usdc), IERC20.Transfer.selector, 0, false), txHash, "mUSDC moved by another tx");
        _only(_logs(blockNo, address(e.mumb), IERC20.Transfer.selector, 0, false), txHash, "mMUMB moved by another tx");
        bytes32[5] memory hookEvents = [
            ConfluenceHook.ConfluenceSwap.selector,
            ConfluenceHook.AnchorUpdated.selector,
            ConfluenceHook.MakerRegistered.selector,
            ConfluenceHook.MakerUnregistered.selector,
            ConfluenceHook.MakerEvicted.selector
        ];
        for (uint256 i; i < hookEvents.length; i++) {
            _only(_logs(blockNo, address(e.hook), hookEvents[i], 0, false), txHash, "hook touched by another tx");
        }
        bytes32[4] memory poolEvents = [
            IPoolManager.Swap.selector,
            IPoolManager.ModifyLiquidity.selector,
            IPoolManager.Donate.selector,
            IPoolManager.Initialize.selector
        ];
        for (uint256 i; i < poolEvents.length; i++) {
            _only(_logs(blockNo, POOL_MANAGER, poolEvents[i], pid, true), txHash, "pool touched by another tx");
        }
    }

    /// @dev What one swap did, from the chain: its ConfluenceSwap and the Transfer logs of its own transaction.
    function _facts(string memory which) internal returns (Facts memory f) {
        bytes32 txHash = _b(string.concat("swaps.", which, ".tx"));
        uint256 blockNo = _u(string.concat("swaps.", which, ".block"));
        PoolId id = _key().toId();

        Vm.EthGetLogs[] memory cs = _logs(blockNo, address(e.hook), ConfluenceHook.ConfluenceSwap.selector, PoolId.unwrap(id), true);
        uint256 seen;
        for (uint256 i; i < cs.length; i++) {
            if (cs[i].transactionHash != txHash) continue;
            seen++;
            (bool zfo, bool exactIn, int256 spec,,,,,, ConfluenceHook.Leg[] memory legs) = abi.decode(
                cs[i].data, (bool, bool, int256, int24, int24, uint160, uint128, uint24, ConfluenceHook.Leg[])
            );
            assertEq(zfo, demo.zeroForOne(e), "direction");
            assertEq(exactIn, keccak256(bytes(which)) == keccak256("exactIn"), "mode");
            assertEq(spec, demo.specified(exactIn, exactIn ? demo.EXACT_IN() : demo.EXACT_OUT()), "amountSpecified");
            f.legs = legs.length;
            if (legs.length != 0) {
                f.legHash = legs[0].strategyHash;
                f.legIn = legs[0].amountIn;
                f.legOut = legs[0].amountOut;
                f.legStatus = legs[0].status;
            }
        }
        assertEq(seen, 1, "one ConfluenceSwap from the live hook in the swap's transaction");

        // The trader's paid and received amounts, from the Transfer logs of the swap's transaction only.
        Vm.EthGetLogs[] memory tin = _logs(blockNo, address(e.usdc), IERC20.Transfer.selector, 0, false);
        Vm.EthGetLogs[] memory tout = _logs(blockNo, address(e.mumb), IERC20.Transfer.selector, 0, false);
        for (uint256 i; i < tin.length; i++) {
            if (tin[i].transactionHash == txHash && address(uint160(uint256(tin[i].topics[1]))) == trader) {
                f.paid += abi.decode(tin[i].data, (uint256));
            }
        }
        for (uint256 i; i < tout.length; i++) {
            if (tout[i].transactionHash == txHash && address(uint160(uint256(tout[i].topics[2]))) == trader) {
                f.got += abi.decode(tout[i].data, (uint256));
            }
        }
    }

    /// @dev The state the swap saw: the fork at the block before it, with the swap's own block number and timestamp.
    ///      `rollFork(txHash)` would replay the block's transactions, an OP deposit among them; with the block shown
    ///      quiet this is the same state for what the swap reads.
    function _stateSeen(string memory which) internal {
        uint256 blockNo = _u(string.concat("swaps.", which, ".block"));
        uint256 ts = _u(string.concat("swaps.", which, ".timestamp"));
        vm.rollFork(blockNo);
        assertEq(block.timestamp, ts, "recorded timestamp");
        vm.rollFork(blockNo - 1);
        vm.roll(blockNo);
        vm.warp(ts);
    }

    function _two(address who) internal view returns (uint256[2] memory r) {
        r[0] = IERC20(address(e.usdc)).balanceOf(who);
        r[1] = IERC20(address(e.mumb)).balanceOf(who);
    }

    function _book(bytes32 hash) internal view returns (Book memory b) {
        b.trader = _two(trader);
        b.wallet = _two(deployer);
        b.hook = _two(address(e.hook));
        b.pm = _two(POOL_MANAGER);
        (b.virt[0],) = IAqua(demo.AQUA()).rawBalances(deployer, demo.ROUTER(), hash, address(e.usdc));
        (b.virt[1],) = IAqua(demo.AQUA()).rawBalances(deployer, demo.ROUTER(), hash, address(e.mumb));
    }

    /// @dev The same swap with the maker unregistered (a real pool-only swap from this state), then restored.
    function _poolOnly(bool exactIn, uint256 amount) internal returns (uint256 paid, uint256 got) {
        uint256 snap = vm.snapshotState();
        PoolKey memory key = _key(); // an external call: it must come before the prank
        vm.prank(deployer);
        e.hook.unregister(key);
        uint256[2] memory b0 = _two(trader);
        demo.swapWithGas(e, exactIn, amount, 3_000_000);
        uint256[2] memory b1 = _two(trader);
        (paid, got) = (b0[0] - b1[0], b1[1] - b0[1]);
        vm.revertToState(snap);
    }

    function _quoter(bool exactIn, uint256 amount) internal returns (uint256 n) {
        IV4Quoter.QuoteExactSingleParams memory p =
            IV4Quoter.QuoteExactSingleParams(_key(), demo.zeroForOne(e), uint128(amount), "");
        if (exactIn) (n,) = QUOTER.quoteExactInputSingle(p);
        else (n,) = QUOTER.quoteExactOutputSingle(p);
    }

    // ---------------------------------------------------------------- acceptance

    function test_P203_demoFileMatchesChain() public {
        uint256 checkBlock = _u("checkBlock");
        assertEq(block.number, checkBlock, "forked at checkBlock");
        PoolKey memory key = _key();

        // Tokens: the deployer's CREATE addresses at the recorded nonces, with the recorded name, symbol, decimals.
        _assertToken("mUSDC", I_USDC, "mUSDC", 6);
        _assertToken("mMUMB", I_MUMB, "mMUMB", 18);

        // The pool: the hash of the recorded key (our hook, fee 3000, spacing 60), initialised with the recorded price.
        assertEq(address(key.hooks), address(e.hook), "hooks is the live hook");
        assertEq(key.fee, 3000, "fee");
        assertEq(key.tickSpacing, 60, "spacing");
        assertEq(Currency.unwrap(key.currency0), _a("pool.currency0"), "currency0");
        assertEq(Currency.unwrap(key.currency1), _a("pool.currency1"), "currency1");
        assertLt(uint160(Currency.unwrap(key.currency0)), uint160(Currency.unwrap(key.currency1)), "currency order");
        assertEq(PoolId.unwrap(key.toId()), _b("pool.id"), "pool id is the hash of the key");
        (uint160 sqrtP,, uint24 protocolFee,) = StateLibrary.getSlot0(IPoolManager(POOL_MANAGER), key.toId());
        assertGt(sqrtP, 0, "pool not initialised");
        assertEq(protocolFee, _u("pool.protocolFee"), "protocol fee");
        Vm.EthGetLogs[] memory init =
            _logs(_u("pool.initBlock"), POOL_MANAGER, IPoolManager.Initialize.selector, _b("pool.id"), true);
        assertEq(init.length, 1, "one Initialize");
        assertEq(init[0].transactionHash, _b("pool.initTx"), "Initialize is the recorded transaction");
        (,,, uint160 initPrice,) = abi.decode(init[0].data, (uint24, int24, IHooks, uint160, int24));
        assertEq(uint256(initPrice), _u("pool.sqrtPriceX96"), "initial price");

        // The maker: exactly one strategy, the deployer's, whose hash is rebuilt from the recorded parameters.
        ConfluenceHook.Slot[] memory slots = e.hook.strategiesOf(key.toId());
        assertEq(slots.length, 1, "exactly one registered strategy");
        assertEq(slots[0].maker, deployer, "maker");
        assertEq(slots[0].strategyHash, _b("maker.strategyHash"), "strategy hash");
        StrategyTemplate.Params memory want = demo.makerParams();
        assertEq(slots[0].params.feeE9, want.feeE9, "feeE9");
        assertEq(slots[0].params.bandBps, want.bandBps, "bandBps");
        assertEq(slots[0].params.driftTicks, want.driftTicks, "driftTicks");
        assertEq(slots[0].params.exclusive, want.exclusive, "exclusive");
        assertEq(slots[0].params.salt, want.salt, "salt");
        bytes memory program = StrategyTemplate.program(want, IPoolManager(POOL_MANAGER), key, address(e.hook.bandGuard()));
        assertEq(
            StrategyTemplate.strategyHash(StrategyTemplate.order(deployer, program)),
            _b("maker.strategyHash"),
            "hash rebuilt from the parameters"
        );
        assertEq(IPositionOwner(demo.POSITION_MANAGER()).ownerOf(_u("liquidity.positionId")), deployer, "position owner");

        // Every transaction, from its signed bytes.
        _proveFunding();
        _proveSetup();
        _proveSwap("exactIn");
        _proveSwap("exactOut");

        // The order of events.
        assertLt(_u("pool.initBlock"), _u("liquidity.block"), "init < liquidity");
        assertLt(_u("liquidity.block"), _u("seedSwap.block"), "liquidity < seed swap");
        assertLt(_u("seedSwap.block"), _u("maker.registerBlock"), "seed swap < register");
        assertLt(_u("maker.registerBlock"), _u("swaps.exactIn.block"), "register < exact in");
        assertLt(_u("swaps.exactIn.block"), _u("swaps.exactOut.block"), "exact in < exact out");
        assertEq(_u("swaps.exactOut.block"), checkBlock, "checkBlock is the exact-out swap's block");
        assertEq(_u("swaps.exactOut.block"), block.number, "block");
    }

    function _assertToken(string memory name, uint256 index, string memory symbol, uint8 decimals) internal {
        string memory k = string.concat("tokens.", name, ".");
        address token = _a(string.concat(k, "address"));
        uint256 nonce = _u(string.concat(k, "nonce"));
        assertEq(token, vm.computeCreateAddress(deployer, nonce), string.concat(name, ": CREATE address"));
        assertEq(IERC20Metadata(token).name(), _s(string.concat(k, "name")), string.concat(name, ": name"));
        assertEq(IERC20Metadata(token).symbol(), symbol, string.concat(name, ": symbol"));
        assertEq(_s(string.concat(k, "symbol")), symbol, string.concat(name, ": recorded symbol"));
        assertEq(IERC20Metadata(token).decimals(), decimals, string.concat(name, ": decimals"));
        assertEq(_u(string.concat(k, "decimals")), decimals, string.concat(name, ": recorded decimals"));
        assertEq(ConfluenceTestToken(token).deployer(), deployer, string.concat(name, ": deployer"));

        bytes32 hash = _b(string.concat(k, "tx"));
        assertEq(hash, vm.parseJsonBytes32(json, string.concat(".demo.", _setup(index, "tx"))), string.concat(name, ": setupTxs"));
        (bytes memory data,,) = _prove(name, hash, deployer, nonce, address(0), _u(string.concat(k, "block")));
        assertEq(
            keccak256(data),
            keccak256(abi.encodePacked(type(ConfluenceTestToken).creationCode, abi.encode(IERC20Metadata(token).name(), symbol, decimals))),
            string.concat(name, ": creation data")
        );
    }

    function _proveFunding() internal {
        (, , uint256 value) = _prove(
            "funding", _b("funding.tx"), deployer, _u("funding.nonce"), trader, _u("funding.block")
        );
        assertEq(_a("funding.from"), deployer, "funding from");
        assertEq(_a("funding.to"), trader, "funding to");
        assertEq(value, _u("funding.wei"), "funding value");
        assertLe(_u("funding.block"), _u("tokens.mUSDC.block"), "funding before the tokens");
    }

    function _proveSetup() internal {
        assertTrue(vm.keyExistsJson(json, string.concat(".demo.", _setup(SETUP_TXS - 1, "tx"))), "19 setup transactions");
        assertFalse(vm.keyExistsJson(json, string.concat(".demo.", _setup(SETUP_TXS, "tx"))), "no 20th setup transaction");
        uint256 last;
        uint256 deployerNonce = _u("funding.nonce");
        uint256 traderNonce = type(uint256).max;
        for (uint256 i; i < SETUP_TXS; i++) {
            bytes32 hash = vm.parseJsonBytes32(json, string.concat(".demo.", _setup(i, "tx")));
            address from = vm.parseJsonAddress(json, string.concat(".demo.", _setup(i, "from")));
            uint256 nonce = vm.parseJsonUint(json, string.concat(".demo.", _setup(i, "nonce")));
            address to = vm.parseJsonAddress(json, string.concat(".demo.", _setup(i, "to")));
            uint256 blockNo = vm.parseJsonUint(json, string.concat(".demo.", _setup(i, "block")));
            assertGe(blockNo, last, "setup transactions in block order");
            last = blockNo;
            if (i < SETUP_TXS - 2) {
                assertEq(from, deployer, "setup: deployer's transactions first");
                assertEq(nonce, ++deployerNonce, "setup: deployer's nonces are consecutive after the funding");
            } else {
                assertEq(from, trader, "setup: trader's two approvals last");
                if (traderNonce == type(uint256).max) traderNonce = nonce;
                assertEq(nonce, traderNonce++, "setup: trader's nonces are consecutive");
            }
            if (i == I_USDC || i == I_MUMB) {
                assertEq(to, address(0), "setup: a creation");
                // proven in full by _assertToken
            } else {
                _prove(string.concat("setup ", vm.toString(i)), hash, from, nonce, to, blockNo);
            }
        }
        // Named transactions are the entries of the list they claim to be.
        assertEq(_b("pool.initTx"), vm.parseJsonBytes32(json, string.concat(".demo.", _setup(I_INIT, "tx"))), "init tx");
        assertEq(vm.parseJsonAddress(json, string.concat(".demo.", _setup(I_INIT, "to"))), POOL_MANAGER, "init to");
        assertEq(_u("pool.initBlock"), vm.parseJsonUint(json, string.concat(".demo.", _setup(I_INIT, "block"))), "init block");
        assertEq(_b("liquidity.tx"), vm.parseJsonBytes32(json, string.concat(".demo.", _setup(I_LIQUIDITY, "tx"))), "liquidity tx");
        assertEq(vm.parseJsonAddress(json, string.concat(".demo.", _setup(I_LIQUIDITY, "to"))), demo.POSITION_MANAGER(), "liquidity to");
        assertEq(_u("liquidity.block"), vm.parseJsonUint(json, string.concat(".demo.", _setup(I_LIQUIDITY, "block"))), "liquidity block");
        assertEq(_b("seedSwap.tx"), vm.parseJsonBytes32(json, string.concat(".demo.", _setup(I_SEED, "tx"))), "seed tx");
        assertEq(vm.parseJsonAddress(json, string.concat(".demo.", _setup(I_SEED, "to"))), demo.UNIVERSAL_ROUTER(), "seed to");
        assertEq(_u("seedSwap.block"), vm.parseJsonUint(json, string.concat(".demo.", _setup(I_SEED, "block"))), "seed block");
        assertEq(_b("maker.shipTx"), vm.parseJsonBytes32(json, string.concat(".demo.", _setup(I_SHIP, "tx"))), "ship tx");
        assertEq(vm.parseJsonAddress(json, string.concat(".demo.", _setup(I_SHIP, "to"))), demo.AQUA(), "ship to");
        assertEq(_b("maker.registerTx"), vm.parseJsonBytes32(json, string.concat(".demo.", _setup(I_REGISTER, "tx"))), "register tx");
        assertEq(vm.parseJsonAddress(json, string.concat(".demo.", _setup(I_REGISTER, "to"))), address(e.hook), "register to");
        assertEq(_u("maker.registerBlock"), vm.parseJsonUint(json, string.concat(".demo.", _setup(I_REGISTER, "block"))), "register block");
        // Nothing else was sent by the two accounts.
        assertEq(vm.getNonce(deployer), deployerNonce + 1, "deployer's nonce at checkBlock");
    }

    function _proveSwap(string memory which) internal {
        string memory k = string.concat("swaps.", which, ".");
        _prove(which, _b(string.concat(k, "tx")), trader, _u(string.concat(k, "nonce")), demo.UNIVERSAL_ROUTER(), _u(string.concat(k, "block")));
    }

    function test_P203_liveExactIn() public {
        _checkSwap(true);
    }

    function test_P203_liveExactOut() public {
        _checkSwap(false);
    }

    function _checkSwap(bool exactIn) internal {
        string memory which = exactIn ? "exactIn" : "exactOut";
        uint256 amount = exactIn ? demo.EXACT_IN() : demo.EXACT_OUT();
        PoolKey memory key = _key();
        bytes32 strategy = _b("maker.strategyHash");

        // What the chain says (logs of the swap's own transaction), and that the block was quiet.
        Facts memory f = _facts(which);
        _assertQuiet(_u(string.concat("swaps.", which, ".block")), _b(string.concat("swaps.", which, ".tx")), key.toId());
        assertEq(f.legs, 1, "one slot");
        assertEq(f.legHash, strategy, "our strategy");
        assertEq(f.legStatus, LegStatus.FILLED, "leg FILLED in the real receipt's event");
        assertEq(exactIn ? f.paid : f.got, amount, "the exact side");

        // The recorded numbers are the chain's numbers.
        assertEq(f.paid, _u(string.concat("swaps.", which, ".paid")), "recorded paid");
        assertEq(f.got, _u(string.concat("swaps.", which, ".got")), "recorded got");
        assertEq(f.legIn, _u(string.concat("swaps.", which, ".legIn")), "recorded legIn");
        assertEq(f.legOut, _u(string.concat("swaps.", which, ".legOut")), "recorded legOut");

        // At the state the swap saw.
        _stateSeen(which);
        ConfluenceLens.Breakdown memory q = e.lens.quote(key, demo.zeroForOne(e), demo.specified(exactIn, amount));
        assertEq(q.planCode, LegStatus.FILLED, "Lens plans a leg");
        assertEq(q.legs.length, 1, "Lens: one slot");
        assertEq(q.legs[0].strategyHash, strategy, "Lens: our strategy");
        assertEq(q.legs[0].status, LegStatus.FILLED, "Lens: leg FILLED");
        assertEq(q.legs[0].amountIn, f.legIn, "leg in = Lens leg");
        assertEq(q.legs[0].amountOut, f.legOut, "leg out = Lens leg");
        assertEq(q.totalIn, f.paid, "paid = Lens totalIn");
        assertEq(q.totalOut, f.got, "got = Lens totalOut");
        assertTrue(q.poolExact && q.poolOnlyExact, "Lens is exact");
        assertEq(exactIn ? f.got : f.paid, _quoter(exactIn, amount), "live result = V4Quoter");

        (uint256 poolPaid, uint256 poolGot) = _poolOnly(exactIn, amount);
        if (exactIn) {
            assertEq(poolGot, q.poolOnlyOut, "pool-only swap = Lens poolOnlyOut");
            assertGe(f.got, poolGot, "worse than pool-only");
            console.log("exact in: live out        ", f.got);
            console.log("exact in: pool-only out   ", poolGot);
            console.log("exact in: gain (bps)      ", (f.got - poolGot) * 10_000 / poolGot);
            console.log("exact in equals M3 (1=yes)", f.got == M3_OUT ? 1 : 0);
        } else {
            assertEq(poolPaid, q.poolOnlyIn, "pool-only swap = Lens poolOnlyIn");
            assertLe(f.paid, poolPaid, "worse than pool-only");
            console.log("exact out: live in        ", f.paid);
            console.log("exact out: pool-only in   ", poolPaid);
            console.log("exact out: saved (bps)    ", (poolPaid - f.paid) * 10_000 / poolPaid);
        }
    }

    function test_P203_liveBooks() public {
        _books("exactIn");
        _books("exactOut");
        // The hook holds nothing and approves nothing at checkBlock.
        vm.rollFork(_u("checkBlock"));
        address[2] memory tokens = [address(e.usdc), address(e.mumb)];
        for (uint256 i; i < 2; i++) {
            assertEq(IERC20(tokens[i]).balanceOf(address(e.hook)), 0, "hook holds tokens");
            assertEq(IERC20(tokens[i]).allowance(address(e.hook), demo.ROUTER()), 0, "hook allowance to the router");
            assertEq(IERC20(tokens[i]).allowance(address(e.hook), demo.AQUA()), 0, "hook allowance to Aqua");
            assertEq(IERC20(tokens[i]).allowance(address(e.hook), demo.PERMIT2()), 0, "hook allowance to Permit2");
            assertEq(IERC20(tokens[i]).allowance(address(e.hook), POOL_MANAGER), 0, "hook allowance to the manager");
        }
    }

    function _books(string memory which) internal {
        uint256 blockNo = _u(string.concat("swaps.", which, ".block"));
        Facts memory f = _facts(which);
        _assertQuiet(blockNo, _b(string.concat("swaps.", which, ".tx")), _key().toId());
        bytes32 hash = _b("maker.strategyHash");

        vm.rollFork(blockNo - 1);
        Book memory b0 = _book(hash);
        vm.rollFork(blockNo);
        Book memory b1 = _book(hash);

        assertEq(b0.trader[0] - b1.trader[0], f.paid, string.concat(which, ": trader paid"));
        assertEq(b1.trader[1] - b0.trader[1], f.got, string.concat(which, ": trader got"));
        assertEq(b1.wallet[0] - b0.wallet[0], f.legIn, string.concat(which, ": maker wallet mUSDC"));
        assertEq(b0.wallet[1] - b1.wallet[1], f.legOut, string.concat(which, ": maker wallet mMUMB"));
        assertEq(b1.virt[0] - b0.virt[0], f.legIn, string.concat(which, ": maker Aqua balance mUSDC"));
        assertEq(b0.virt[1] - b1.virt[1], f.legOut, string.concat(which, ": maker Aqua balance mMUMB"));
        assertEq(b1.pm[0] - b0.pm[0], f.paid - f.legIn, string.concat(which, ": PoolManager mUSDC"));
        assertEq(b0.pm[1] - b1.pm[1], f.got - f.legOut, string.concat(which, ": PoolManager mMUMB"));
        assertEq(b1.hook[0], 0, string.concat(which, ": hook mUSDC"));
        assertEq(b1.hook[1], 0, string.concat(which, ": hook mMUMB"));
    }

    function test_P203_gasLimitAsDecided() public {
        _gas("exactIn");
        _gas("exactOut");
    }

    /// @dev D-55: `G = max(estBounded, minHookGas + max(estUnbounded, POOL_SHARE_FLOOR))`, read from the signed bytes.
    function _gas(string memory which) internal {
        string memory k = string.concat("swaps.", which, ".");
        (, uint256 limit,) = _prove(
            which, _b(string.concat(k, "tx")), trader, _u(string.concat(k, "nonce")), demo.UNIVERSAL_ROUTER(), _u(string.concat(k, "block"))
        );
        uint256 bounded = _u(string.concat(k, "estBounded"));
        uint256 unbounded = _u(string.concat(k, "estUnbounded"));
        uint256 share = unbounded > POOL_SHARE_FLOOR ? unbounded : POOL_SHARE_FLOOR;
        uint256 want = _u(string.concat(k, "minHookGas")) + share;
        if (bounded > want) want = bounded;
        assertEq(limit, want, string.concat(which, ": gas limit is the D-55 formula"));
        assertEq(limit, _u(string.concat(k, "gasLimit")), string.concat(which, ": recorded limit"));
        assertGe(limit, HOOK_GATE, string.concat(which, ": at least the hook's gate"));
        assertGt(limit, _u(string.concat(k, "gasUsed")), string.concat(which, ": above the gas used"));
    }
}
