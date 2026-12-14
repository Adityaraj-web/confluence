// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";

import {ConfluenceHook} from "../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../src/ConfluenceLens.sol";
import {ConfluenceSplitter} from "../src/ConfluenceSplitter.sol";
import {ConfluenceSplitterOut} from "../src/ConfluenceSplitterOut.sol";

/// @notice Deploys the CONFLUENCE v2 contracts and nothing else: both splitters, the hook (which deploys its
///         BandGuardV2) and the Lens, on Unichain. P2-02 runs this file unchanged. `script/Setup.s.sol` is v1 only.
///         Aqua, the SwapVM router and the PoolManager are used where they are.
///
///         Every address is predicted from the deployer, its nonce and the mined salt, printed before anything is
///         sent, and checked after. Run from `contracts/` with `DEPLOYER_ADDRESS` set, against a node that holds
///         that account:
///           forge script script/DeployV2.s.sol --rpc-url <node> --sender $DEPLOYER_ADDRESS --unlocked --broadcast
contract DeployV2 is Script {
    /// @notice Uniswap v4 PoolManager on Unichain (D-33; developers.uniswap.org, v4 deployments, chain 130).
    address public constant POOL_MANAGER = 0x1F98400000000000000000000000000000000004;
    uint256 public constant CHAIN_ID = 130;

    error WrongChain(uint256 chainId);
    error NoCreate2Factory(address factory);
    error NoPoolManager(address poolManager);
    error FactoryCreateFailed();
    error AddressMismatch(string what, address predicted, address actual);

    struct Deployment {
        address splitter;
        address splitterOut;
        address hook;
        address bandGuard;
        address lens;
        bytes32 salt;
    }

    /// @notice Anyone may call (a script). Deploys from `DEPLOYER_ADDRESS`.
    function run() external returns (Deployment memory) {
        return deploy(vm.envAddress("DEPLOYER_ADDRESS"));
    }

    /// @notice Anyone may call (a script). The addresses `deploy(deployer)` will create from the deployer's current
    ///         nonce: two CREATEs, one call to the CREATE2 factory (the hook), one CREATE (the Lens).
    /// @dev The salt is mined after the splitters' addresses are known: they are in the hook's creation code.
    ///      HookMiner hashes the whole init code for every salt (some 5,000 gas each, up to 160,444 salts), more
    ///      than a script's gas limit on Unichain (the block's, 60M) allows. Gas is not metered while mining: it is
    ///      local work, never sent.
    function predict(address deployer) public returns (Deployment memory p) {
        uint64 nonce = vm.getNonce(deployer);
        p.splitter = vm.computeCreateAddress(deployer, nonce);
        p.splitterOut = vm.computeCreateAddress(deployer, nonce + 1);
        vm.pauseGasMetering();
        (p.hook, p.salt) = HookMiner.find(
            CREATE2_FACTORY,
            uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG),
            type(ConfluenceHook).creationCode,
            _hookArgs(p.splitter, p.splitterOut)
        );
        vm.resumeGasMetering();
        p.bandGuard = vm.computeCreateAddress(p.hook, 1); // a contract's first nonce
        p.lens = vm.computeCreateAddress(deployer, nonce + 3);
    }

    /// @notice Anyone may call (a script); the transactions are `deployer`'s.
    function deploy(address deployer) public returns (Deployment memory d) {
        if (block.chainid != CHAIN_ID) revert WrongChain(block.chainid);
        if (CREATE2_FACTORY.code.length == 0) revert NoCreate2Factory(CREATE2_FACTORY);
        if (POOL_MANAGER.code.length == 0) revert NoPoolManager(POOL_MANAGER);

        d = predict(deployer);
        _log(deployer, d);

        vm.startBroadcast(deployer);
        address splitter = address(new ConfluenceSplitter());
        address splitterOut = address(new ConfluenceSplitterOut());
        // The factory takes `salt ++ initCode`. Called by hand, so a test takes the path a broadcast takes.
        (bool ok,) = CREATE2_FACTORY.call(
            abi.encodePacked(d.salt, type(ConfluenceHook).creationCode, _hookArgs(splitter, splitterOut))
        );
        if (!ok) revert FactoryCreateFailed();
        address lens = address(new ConfluenceLens());
        vm.stopBroadcast();

        _check("splitter", d.splitter, splitter);
        _check("splitterOut", d.splitterOut, splitterOut);
        _check("hook", d.hook, d.hook.code.length == 0 ? address(0) : d.hook);
        _check("bandGuard", d.bandGuard, address(ConfluenceHook(d.hook).bandGuard()));
        _check("lens", d.lens, lens);
    }

    function _hookArgs(address splitter, address splitterOut) private pure returns (bytes memory) {
        return abi.encode(IPoolManager(POOL_MANAGER), splitter, splitterOut);
    }

    function _check(string memory what, address predicted, address actual) private view {
        if (predicted != actual || actual.code.length == 0) revert AddressMismatch(what, predicted, actual);
    }

    /// @dev The predictions and what P2-02 needs to verify the sources later.
    function _log(address deployer, Deployment memory p) private view {
        console.log("deployer              ", deployer);
        console.log("deployer nonce        ", vm.getNonce(deployer));
        console.log("predicted splitter    ", p.splitter);
        console.log("predicted splitterOut ", p.splitterOut);
        console.log("predicted hook        ", p.hook);
        console.log("predicted bandGuard   ", p.bandGuard);
        console.log("predicted lens        ", p.lens);
        console.log("CREATE2 factory       ", CREATE2_FACTORY);
        console.log("hook salt             ", vm.toString(p.salt));
        console.log("hook init code hash   ");
        console.logBytes32(
            keccak256(abi.encodePacked(type(ConfluenceHook).creationCode, _hookArgs(p.splitter, p.splitterOut)))
        );
        console.log("hook constructor args ");
        console.logBytes(_hookArgs(p.splitter, p.splitterOut));
    }
}
