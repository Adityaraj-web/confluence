// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {ConfluenceSplitter} from "../../src/ConfluenceSplitter.sol";
import {ConfluenceSplitterOut} from "../../src/ConfluenceSplitterOut.sol";
import {DeployV2} from "../../script/DeployV2.s.sol";
import {DemoV2} from "../../script/DemoV2.s.sol";
import {DeployChecks} from "../base/DeployChecks.sol";
import {SignedTxDecoder} from "../base/SignedTxDecoder.sol";

/// @notice P2-02 acceptance: the live deployment named in `deployments/unichain.json`, checked on a Unichain fork at
///         the file's `checkBlock`. Skips without `UNICHAIN_RPC_URL` or before the file exists. `P202_RPC_URL` and
///         `P202_DEPLOYMENTS` point the same checks at the anvil rehearsal.
contract P202LiveTest is DeployChecks, SignedTxDecoder {
    address internal constant POOL_MANAGER = 0x1F98400000000000000000000000000000000004;

    string internal json;
    address internal deployer;

    function setUp() public {
        string memory url = vm.envOr("P202_RPC_URL", vm.envOr("UNICHAIN_RPC_URL", string("")));
        string memory path = vm.envOr("P202_DEPLOYMENTS", string("../deployments/unichain.json"));
        if (bytes(url).length == 0 || !vm.isFile(path)) {
            vm.skip(true);
            return;
        }
        json = vm.readFile(path);
        deployer = vm.parseJsonAddress(json, ".deployer");
        vm.createSelectFork(url, vm.parseJsonUint(json, ".checkBlock"));
        assertEq(block.chainid, 130, "not Unichain");
    }

    // ---------------------------------------------------------------- the file

    function _addr(string memory name) internal view returns (address) {
        return vm.parseJsonAddress(json, string.concat(".contracts.", name, ".address"));
    }

    function _txHash(string memory name) internal view returns (bytes32) {
        return vm.parseJsonBytes32(json, string.concat(".contracts.", name, ".tx"));
    }

    function _block(string memory name) internal view returns (uint256) {
        return vm.parseJsonUint(json, string.concat(".contracts.", name, ".block"));
    }

    // ---------------------------------------------------------------- acceptance

    function test_P202_liveWiring() public {
        address hook = _addr("hook");
        address lens = _addr("lens");
        address splitter = _addr("splitter");
        address splitterOut = _addr("splitterOut");
        assertGt(hook.code.length, 0, "hook has no code");
        _assertHookWiring(hook, POOL_MANAGER, splitter, splitterOut, _addr("bandGuard"));

        // A pool on the live hook, on the fork only, so the live Lens has something to quote.
        DemoV2 demo = new DemoV2();
        DemoV2.Env memory e;
        e.deployer = deployer;
        e.trader = demo.FORK_TRADER();
        e.hook = ConfluenceHook(hook);
        e.lens = ConfluenceLens(lens);
        e = demo.setupWith(e);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 1);
        _assertLensReadsThroughHooks(e.lens, demo.poolKey(e), demo.zeroForOne(e), splitter, splitterOut);
    }

    function test_P202_liveHashesMatchProgress() public view {
        _assertStripped("ConfluenceHook", _addr("hook"), HASH_HOOK);
        _assertStripped("ConfluenceSplitter", _addr("splitter"), HASH_SPLITTER);
        _assertStripped("ConfluenceSplitterOut", _addr("splitterOut"), HASH_SPLITTER_OUT);
        _assertStripped("ConfluenceLens", _addr("lens"), HASH_LENS);
        _assertStripped("BandGuardV2", _addr("bandGuard"), HASH_GUARD);
    }

    /// @dev No cheatcode decodes a receipt, so each transaction is proven from single-value reads: the signed bytes
    ///      hash to the recorded hash and recover to the deployer, their data is the artifact's creation code, their
    ///      nonce was consumed in the recorded block, and the code appears in that block (a failed creation leaves
    ///      none).
    function test_P202_deploymentsFileMatchesChain() public {
        assertEq(vm.parseJsonUint(json, ".chainId"), 130, "chain id");
        uint64 start = uint64(vm.parseJsonUint(json, ".startNonce"));
        bytes32 salt = vm.parseJsonBytes32(json, ".salt");
        address splitter = _addr("splitter");
        address splitterOut = _addr("splitterOut");
        address hook = _addr("hook");
        address factory = vm.parseJsonAddress(json, ".create2Factory");
        assertEq(factory, CREATE2_FACTORY, "factory");

        bytes memory hookInit = abi.encodePacked(
            type(ConfluenceHook).creationCode, abi.encode(IPoolManager(POOL_MANAGER), splitter, splitterOut)
        );
        assertEq(splitter, vm.computeCreateAddress(deployer, start), "splitter creator");
        assertEq(splitterOut, vm.computeCreateAddress(deployer, start + 1), "splitterOut creator");
        assertEq(hook, vm.computeCreate2Address(salt, keccak256(hookInit), factory), "hook from factory and salt");
        assertEq(_addr("lens"), vm.computeCreateAddress(deployer, start + 3), "lens creator");
        assertEq(_addr("bandGuard"), vm.computeCreateAddress(hook, 1), "guard creator");
        assertEq(address(ConfluenceHook(hook).bandGuard()), _addr("bandGuard"), "guard");
        assertEq(_txHash("bandGuard"), _txHash("hook"), "guard tx");
        assertEq(_block("bandGuard"), _block("hook"), "guard block");

        _assertTx("splitter", start, address(0), type(ConfluenceSplitter).creationCode);
        _assertTx("splitterOut", start + 1, address(0), type(ConfluenceSplitterOut).creationCode);
        _assertTx("hook", start + 2, factory, abi.encodePacked(salt, hookInit));
        _assertTx("lens", start + 3, address(0), type(ConfluenceLens).creationCode);

        assertEq(_block("lens"), vm.parseJsonUint(json, ".checkBlock"), "checkBlock is the last deploy block");
        assertEq(vm.getNonce(deployer), start + 4, "deployer nonce");
    }

    function _assertTx(string memory name, uint64 nonce, address to, bytes memory data) internal {
        bytes32 hash = _txHash(name);
        bytes memory raw = vm.rpc("eth_getRawTransactionByHash", string.concat("[\"", vm.toString(hash), "\"]"));
        assertEq(keccak256(raw), hash, string.concat(name, ": tx hash"));
        (address from, uint256 txNonce, address txTo, bytes memory txData) = _decode1559(raw);
        assertEq(from, deployer, string.concat(name, ": sender"));
        assertEq(txNonce, nonce, string.concat(name, ": nonce"));
        assertEq(txTo, to, string.concat(name, ": to"));
        assertEq(keccak256(txData), keccak256(data), string.concat(name, ": data"));

        address at = _addr(name);
        uint256 blockNumber = _block(name);
        uint256 checkBlock = block.number;
        vm.rollFork(blockNumber - 1);
        assertLe(vm.getNonce(deployer), nonce, string.concat(name, ": mined before its block"));
        assertEq(at.code.length, 0, string.concat(name, ": code before its block"));
        vm.rollFork(blockNumber);
        assertGt(vm.getNonce(deployer), nonce, string.concat(name, ": not mined in its block"));
        assertGt(at.code.length, 0, string.concat(name, ": no code in its block"));
        vm.rollFork(checkBlock);
    }
}
