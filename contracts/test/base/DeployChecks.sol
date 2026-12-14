// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {ConfluenceSplitter} from "../../src/ConfluenceSplitter.sol";
import {ConfluenceSplitterOut} from "../../src/ConfluenceSplitterOut.sol";

/// @notice The checks of a v2 deployment, shared by the fork rehearsal (P2-01) and the live deployment (P2-02).
abstract contract DeployChecks is Test {
    /// @dev M3 (V2-07, V2-08): 1,000 USDC exact in with the M3 maker, and the exact output of that amount.
    uint256 internal constant M3_IN = 1_000e6;
    uint256 internal constant M3_OUT = 991549859869719173233;

    /// @dev Stripped runtime hashes, PROGRESS V2-12: first 8 bytes of keccak(code without the metadata trailer),
    ///      immutables as compiled (zero).
    bytes8 internal constant HASH_HOOK = 0x435ff420234af237;
    bytes8 internal constant HASH_SPLITTER = 0x4552f077300104a3;
    bytes8 internal constant HASH_SPLITTER_OUT = 0x52b4861658e95a32;
    bytes8 internal constant HASH_LENS = 0x47bf33a5d3e16543;
    bytes8 internal constant HASH_GUARD = 0x7193dcce66b4b215;

    /// @dev One entry of an artifact's `immutableReferences`; field order is the JSON keys' alphabetical order.
    struct Ref {
        uint256 length;
        uint256 start;
    }

    /// @dev The hook's permission bits and everything it reads.
    function _assertHookWiring(
        address hookAddr,
        address poolManager,
        address splitter,
        address splitterOut,
        address guard
    ) internal view {
        ConfluenceHook hook = ConfluenceHook(hookAddr);
        assertEq(
            uint160(hookAddr) & Hooks.ALL_HOOK_MASK,
            Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG,
            "hook flags"
        );
        assertEq(address(hook.poolManager()), poolManager, "PoolManager");
        assertEq(address(hook.splitter()), splitter, "splitter");
        assertEq(address(hook.splitterOut()), splitterOut, "splitterOut");
        assertEq(address(hook.bandGuard()), guard, "guard address");
        assertGt(guard.code.length, 0, "guard code");
    }

    /// @dev The Lens takes everything from `key.hooks`: it calls the deployed splitters.
    function _assertLensReadsThroughHooks(
        ConfluenceLens lens,
        PoolKey memory key,
        bool zeroForOne,
        address splitter,
        address splitterOut
    ) internal {
        vm.expectCall(splitter, abi.encodeWithSelector(ConfluenceSplitter.planExactIn.selector));
        lens.quote(key, zeroForOne, -int256(M3_IN));
        vm.expectCall(splitterOut, abi.encodeWithSelector(ConfluenceSplitterOut.planExactOut.selector));
        lens.quote(key, zeroForOne, int256(M3_OUT));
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
}
