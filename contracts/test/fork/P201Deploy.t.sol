// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm, VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "@1inch/aqua/src/interfaces/IAqua.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IV4Quoter} from "v4-periphery/src/interfaces/IV4Quoter.sol";

import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {ConfluenceSplitter, LegStatus} from "../../src/ConfluenceSplitter.sol";
import {ConfluenceSplitterOut} from "../../src/ConfluenceSplitterOut.sol";
import {StrategyTemplate} from "../../src/libraries/StrategyTemplate.sol";
import {DeployV2} from "../../script/DeployV2.s.sol";
import {DemoV2} from "../../script/DemoV2.s.sol";

/// @notice P2-01 acceptance: the deploy and demo scripts themselves, run on a Unichain fork at `UNICHAIN_FORK_BLOCK`
///         with the real deployer address. Skips without `UNICHAIN_RPC_URL`; with it set, a missing
///         `DEPLOYER_ADDRESS` fails.
contract P201DeployTest is Test {
    using PoolIdLibrary for PoolKey;
    using TransientStateLibrary for IPoolManager;

    IV4Quoter internal constant QUOTER = IV4Quoter(0xF885781cB68A0BE66AA2AC7eDa5Fe72Bde7dA907);

    /// @dev M3 (V2-07, V2-08): 1,000 USDC exact in with the M3 maker, and the exact output of that amount.
    uint256 internal constant M3_IN = 1_000e6;
    uint256 internal constant M3_OUT = 991549859869719173233;
    uint256 internal constant M3_OUT_PAID = 1_000_000_001;

    /// @dev Stripped runtime hashes, PROGRESS V2-12: first 8 bytes of keccak(code without the metadata trailer),
    ///      immutables as compiled (zero).
    bytes8 internal constant HASH_HOOK = 0x435ff420234af237;
    bytes8 internal constant HASH_SPLITTER = 0x4552f077300104a3;
    bytes8 internal constant HASH_SPLITTER_OUT = 0x52b4861658e95a32;
    bytes8 internal constant HASH_LENS = 0x47bf33a5d3e16543;
    bytes8 internal constant HASH_GUARD = 0x7193dcce66b4b215;

    address internal deployer;
    address internal trader;
    DeployV2 internal deployScript;
    DemoV2 internal demo;
    DeployV2.Deployment internal d;
    DemoV2.Env internal e;
    IPoolManager internal manager;

    /// @dev One entry of an artifact's `immutableReferences`; field order is the JSON keys' alphabetical order.
    struct Ref {
        uint256 length;
        uint256 start;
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
        string memory url = vm.envOr("UNICHAIN_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            vm.skip(true);
            return;
        }
        string memory dep = vm.envOr("DEPLOYER_ADDRESS", string(""));
        require(bytes(dep).length != 0, "P201: UNICHAIN_RPC_URL is set but DEPLOYER_ADDRESS is not; set it in .env");
        deployer = vm.parseAddress(dep);
        vm.createSelectFork(url, vm.envUint("UNICHAIN_FORK_BLOCK"));
        assertEq(block.chainid, 130, "not Unichain");

        deployScript = new DeployV2();
        demo = new DemoV2();
        manager = IPoolManager(deployScript.POOL_MANAGER());
        trader = demo.FORK_TRADER();
    }

    // ---------------------------------------------------------------- helpers

    function _deploy() internal {
        d = deployScript.deploy(deployer);
        e.deployer = deployer;
        e.trader = trader;
        e.hook = ConfluenceHook(d.hook);
        e.lens = ConfluenceLens(d.lens);
    }

    function _deployAndSetup() internal {
        _deploy();
        e = demo.setupWith(e);
        _nextBlock();
    }

    function _nextBlock() internal {
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 1);
    }

    /// @dev The contracts a recorded state diff shows as created, in creation order.
    function _created(Vm.AccountAccess[] memory acc) internal pure returns (address[] memory created) {
        uint256 n;
        created = new address[](acc.length);
        for (uint256 i; i < acc.length; i++) {
            if (acc[i].kind == VmSafe.AccountAccessKind.Create && !acc[i].reverted) created[n++] = acc[i].account;
        }
        assembly ("memory-safe") {
            mstore(created, n)
        }
    }

    function _key() internal view returns (PoolKey memory) {
        return demo.poolKey(e);
    }

    /// @dev What a node's estimator returns for a legged swap (GAS.md section 5): a pool-only limit. Measured here as
    ///      the gas a swap uses when the legs are gated off, plus the usual margin.
    function _estimateStandIn(bool exactIn, uint256 amount) internal returns (uint256 est) {
        uint256 snap = vm.snapshotState();
        uint256 g = gasleft();
        demo.swapWithGas(e, exactIn, amount, 1_000_000);
        est = (g - gasleft()) * 64 / 63 + 50_000;
        vm.revertToState(snap);
    }

    function _legs(Vm.Log[] memory logs) internal view returns (ConfluenceHook.Leg[] memory legs, bool emitted) {
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter != d.hook || logs[i].topics[0] != ConfluenceHook.ConfluenceSwap.selector) continue;
            (,,,,,,,, legs) = abi.decode(
                logs[i].data, (bool, bool, int256, int24, int24, uint160, uint128, uint24, ConfluenceHook.Leg[])
            );
            emitted = true;
        }
    }

    function _two(address who) internal view returns (uint256[2] memory r) {
        r[0] = IERC20(address(e.usdc)).balanceOf(who);
        r[1] = IERC20(address(e.mumb)).balanceOf(who);
    }

    function _book(bytes32 hash) internal view returns (Book memory b) {
        b.trader = _two(trader);
        b.wallet = _two(deployer);
        b.hook = _two(d.hook);
        b.pm = _two(address(manager));
        (b.virt[0],) = IAqua(demo.AQUA()).rawBalances(deployer, demo.ROUTER(), hash, address(e.usdc));
        (b.virt[1],) = IAqua(demo.AQUA()).rawBalances(deployer, demo.ROUTER(), hash, address(e.mumb));
    }

    function _assertHookClean() internal view {
        address[2] memory tokens = [address(e.usdc), address(e.mumb)];
        for (uint256 i; i < 2; i++) {
            assertEq(IERC20(tokens[i]).balanceOf(d.hook), 0, "hook holds tokens");
            assertEq(IERC20(tokens[i]).allowance(d.hook, demo.ROUTER()), 0, "hook allowance to the router");
            assertEq(IERC20(tokens[i]).allowance(d.hook, demo.AQUA()), 0, "hook allowance to Aqua");
            assertEq(IERC20(tokens[i]).allowance(d.hook, demo.PERMIT2()), 0, "hook allowance to Permit2");
            assertEq(IERC20(tokens[i]).allowance(d.hook, address(manager)), 0, "hook allowance to the manager");
        }
        assertEq(manager.getNonzeroDeltaCount(), 0, "deltas not zero");
    }

    function _quoterNumber(bool exactIn, uint256 amount) internal returns (uint256 n) {
        IV4Quoter.QuoteExactSingleParams memory p =
            IV4Quoter.QuoteExactSingleParams(_key(), demo.zeroForOne(e), uint128(amount), "");
        if (exactIn) (n,) = QUOTER.quoteExactInputSingle(p);
        else (n,) = QUOTER.quoteExactOutputSingle(p);
    }

    /// @dev The same swap with the maker unregistered (a real pool-only swap from the same state), then restored.
    function _poolOnly(bool exactIn, uint256 amount) internal returns (uint256 paid, uint256 got) {
        uint256 snap = vm.snapshotState();
        PoolKey memory key = _key();
        vm.prank(deployer);
        e.hook.unregister(key);
        uint256[2] memory b0 = _two(trader);
        demo.swapWithGas(e, exactIn, amount, 3_000_000);
        uint256[2] memory b1 = _two(trader);
        (paid, got) = (b0[0] - b1[0], b1[1] - b0[1]);
        vm.revertToState(snap);
    }

    function _leggedSwap(bool exactIn, uint256 amount) internal returns (uint256 paid, uint256 got) {
        assertEq(Currency.unwrap(_key().currency0), address(e.usdc), "mUSDC is currency0, as in M3");

        ConfluenceLens.Breakdown memory q = e.lens.quote(_key(), demo.zeroForOne(e), demo.specified(exactIn, amount));
        uint256 quoter = _quoterNumber(exactIn, amount);
        (uint256 poolPaid, uint256 poolGot) = _poolOnly(exactIn, amount);
        uint256 est = _estimateStandIn(exactIn, amount);

        bytes32 hash = e.hook.strategiesOf(_key().toId())[0].strategyHash;
        Book memory b0 = _book(hash);
        vm.recordLogs();
        uint256 gasLimit = demo.swap(e, exactIn, amount, est);
        (ConfluenceHook.Leg[] memory legs, bool emitted) = _legs(vm.getRecordedLogs());
        Book memory b1 = _book(hash);

        assertEq(gasLimit, q.minHookGas + est, "gas limit is minHookGas + the estimate");
        assertTrue(emitted, "no ConfluenceSwap");
        assertEq(legs.length, 1, "one slot");
        assertEq(legs[0].status, LegStatus.FILLED, "leg not filled");

        paid = b0.trader[0] - b1.trader[0];
        got = b1.trader[1] - b0.trader[1];
        assertEq(paid, q.totalIn, "paid = Lens");
        assertEq(got, q.totalOut, "got = Lens");
        assertEq(exactIn ? got : paid, quoter, "Lens = V4Quoter");
        if (exactIn) {
            assertEq(paid, amount, "exact in");
            assertGe(got, poolGot, "worse than pool-only");
        } else {
            assertEq(got, amount, "exact out");
            assertLe(paid, poolPaid, "worse than pool-only");
        }

        // Exact books: the leg moves the maker's wallet and Aqua balance; the manager nets the rest.
        assertEq(b1.wallet[0] - b0.wallet[0], legs[0].amountIn, "maker wallet mUSDC");
        assertEq(b0.wallet[1] - b1.wallet[1], legs[0].amountOut, "maker wallet mMUMB");
        assertEq(b1.virt[0] - b0.virt[0], legs[0].amountIn, "maker virtual mUSDC");
        assertEq(b0.virt[1] - b1.virt[1], legs[0].amountOut, "maker virtual mMUMB");
        assertEq(b1.pm[0] - b0.pm[0], paid - legs[0].amountIn, "manager mUSDC");
        assertEq(b0.pm[1] - b1.pm[1], got - legs[0].amountOut, "manager mMUMB");
        _assertHookClean();
    }

    // ---------------------------------------------------------------- acceptance

    function test_P201_deployWiring() public {
        assertGt(CREATE2_FACTORY.code.length, 0, "no CREATE2 factory on Unichain at the fork block");
        _deployAndSetup();

        assertEq(
            uint160(d.hook) & Hooks.ALL_HOOK_MASK,
            Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG,
            "hook flags"
        );
        assertEq(address(e.hook.poolManager()), 0x1F98400000000000000000000000000000000004, "PoolManager");
        assertEq(address(e.hook.splitter()), d.splitter, "splitter");
        assertEq(address(e.hook.splitterOut()), d.splitterOut, "splitterOut");
        assertEq(address(e.hook.bandGuard()), d.bandGuard, "guard address");
        assertGt(d.bandGuard.code.length, 0, "guard code");

        // The Lens takes everything from `key.hooks`: it calls the deployed splitters.
        PoolKey memory key = _key();
        bool zfo = demo.zeroForOne(e);
        vm.expectCall(d.splitter, abi.encodeWithSelector(ConfluenceSplitter.planExactIn.selector));
        e.lens.quote(key, zfo, -int256(M3_IN));
        vm.expectCall(d.splitterOut, abi.encodeWithSelector(ConfluenceSplitterOut.planExactOut.selector));
        e.lens.quote(key, zfo, int256(M3_OUT));
    }

    function test_P201_addressesMatchPrediction() public {
        uint64 nonce = vm.getNonce(deployer);
        DeployV2.Deployment memory p = deployScript.predict(deployer);
        vm.startStateDiffRecording();
        _deploy();
        address[] memory created = _created(vm.stopAndReturnStateDiff());

        // What the chain created, against what was predicted. (`deploy` returns its predictions, so comparing those
        // alone would prove nothing.)
        address[5] memory want = [p.splitter, p.splitterOut, p.hook, p.bandGuard, p.lens];
        assertEq(created.length, want.length, "number of contracts");
        for (uint256 i; i < want.length; i++) {
            assertEq(created[i], want[i], "created where predicted");
        }
        // And the predictions are what the nonce, the factory, the salt and the init code say.
        bytes memory initCode = abi.encodePacked(
            type(ConfluenceHook).creationCode, abi.encode(address(manager), p.splitter, p.splitterOut)
        );
        assertEq(p.splitter, vm.computeCreateAddress(deployer, nonce), "splitter from nonce");
        assertEq(p.splitterOut, vm.computeCreateAddress(deployer, nonce + 1), "splitterOut from nonce + 1");
        assertEq(p.hook, vm.computeCreate2Address(p.salt, keccak256(initCode), CREATE2_FACTORY), "hook from salt");
        assertEq(p.bandGuard, vm.computeCreateAddress(p.hook, 1), "guard from the hook");
        assertEq(p.lens, vm.computeCreateAddress(deployer, nonce + 3), "lens from nonce + 3");

        (address usdc, address mumb) = demo.predictTokens(deployer);
        e = demo.setupWith(e);
        assertEq(address(e.usdc), usdc, "mUSDC");
        assertEq(address(e.mumb), mumb, "mMUMB");
    }

    function test_P201_deploysOnlyOurContracts() public {
        vm.startStateDiffRecording();
        _deployAndSetup();
        address[] memory created = _created(vm.stopAndReturnStateDiff());

        address[7] memory want =
            [d.splitter, d.splitterOut, d.hook, d.bandGuard, d.lens, address(e.usdc), address(e.mumb)];
        assertEq(created.length, want.length, "number of contracts created");
        for (uint256 i; i < want.length; i++) {
            uint256 seen;
            for (uint256 j; j < created.length; j++) {
                if (created[j] == want[i]) seen++;
            }
            assertEq(seen, 1, "expected contract not created exactly once");
        }
    }

    function test_P201_strippedHashesMatchProgress() public {
        _deploy();
        _assertStripped("ConfluenceHook", d.hook, HASH_HOOK);
        _assertStripped("ConfluenceSplitter", d.splitter, HASH_SPLITTER);
        _assertStripped("ConfluenceSplitterOut", d.splitterOut, HASH_SPLITTER_OUT);
        _assertStripped("ConfluenceLens", d.lens, HASH_LENS);
        _assertStripped("BandGuardV2", d.bandGuard, HASH_GUARD);
    }

    /// @dev Zeroes every immutable the compiler lists for `name` in the on-chain code, drops the metadata trailer
    ///      (its length is its own last two bytes) and compares the hash.
    function _assertStripped(string memory name, address at, bytes8 want) internal view {
        bytes memory code = at.code;
        string memory json = vm.readFile(string.concat("./out/", name, ".sol/", name, ".json"));
        string memory path = ".deployedBytecode.immutableReferences";
        if (vm.keyExistsJson(json, path)) {
            string[] memory ids = vm.parseJsonKeys(json, path);
            for (uint256 i; i < ids.length; i++) {
                Ref[] memory refs = abi.decode(vm.parseJson(json, string.concat(path, ".", ids[i])), (Ref[]));
                for (uint256 j; j < refs.length; j++) {
                    for (uint256 k; k < refs[j].length; k++) {
                        code[refs[j].start + k] = 0;
                    }
                }
            }
        }
        uint256 trailer = (uint256(uint8(code[code.length - 2])) << 8) + uint8(code[code.length - 1]) + 2;
        uint256 len = code.length - trailer;
        bytes32 h;
        assembly ("memory-safe") {
            h := keccak256(add(code, 0x20), len)
        }
        assertEq(bytes8(h), want, name);
    }

    function test_P201_registerNeedsSeedSwap() public {
        _deploy();
        e = demo.deployTokens(e);
        demo.createPool(e);
        demo.ship(e);
        StrategyTemplate.Params memory p = demo.makerParams();
        PoolKey memory key = _key();

        vm.prank(deployer);
        vm.expectRevert(ConfluenceHook.AnchorNotInitialised.selector);
        e.hook.register(key, p);

        demo.seedSwap(e);
        vm.prank(deployer);
        e.hook.register(key, p);
        assertEq(e.hook.strategiesOf(key.toId()).length, 1, "registered");
    }

    function test_P201_leggedExactIn() public {
        _deployAndSetup();
        (uint256 paid, uint256 got) = _leggedSwap(true, M3_IN);
        assertEq(paid, M3_IN);
        assertEq(got, M3_OUT, "M3, to the wei");
    }

    function test_P201_leggedExactOut() public {
        _deployAndSetup();
        (uint256 paid, uint256 got) = _leggedSwap(false, M3_OUT);
        assertEq(got, M3_OUT);
        assertEq(paid, M3_OUT_PAID, "M3 mirror, to the raw unit");
    }

    function test_P201_estimateOnlyGasIsPoolOnly() public {
        _deployAndSetup();
        (uint256 poolPaid, uint256 poolGot) = _poolOnly(true, M3_IN);
        uint256 est = _estimateStandIn(true, M3_IN);
        assertLt(est, 1_290_000, "below the hook's gate");

        uint256[2] memory b0 = _two(trader);
        vm.recordLogs();
        demo.swapWithGas(e, true, M3_IN, est);
        (ConfluenceHook.Leg[] memory legs, bool emitted) = _legs(vm.getRecordedLogs());
        uint256[2] memory b1 = _two(trader);

        assertTrue(emitted, "no ConfluenceSwap");
        assertEq(legs.length, 1, "one slot");
        assertEq(legs[0].status, LegStatus.SKIP_GAS, "SKIP_GAS");
        assertEq(b0[0] - b1[0], poolPaid, "paid = pool-only");
        assertEq(b1[1] - b0[1], poolGot, "got = pool-only");
        _assertHookClean();
    }
}
