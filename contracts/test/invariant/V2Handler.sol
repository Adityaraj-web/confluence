// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAqua} from "@1inch/aqua/src/interfaces/IAqua.sol";
import {ISwapVM} from "@1inch/swap-vm/src/interfaces/ISwapVM.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {ConfluenceHook} from "../../src/ConfluenceHook.sol";
import {ConfluenceLens} from "../../src/ConfluenceLens.sol";
import {ConfluenceSplitter, LegStatus} from "../../src/ConfluenceSplitter.sol";
import {ConfluenceSplitterOut} from "../../src/ConfluenceSplitterOut.sol";
import {StrategyTemplate} from "../../src/libraries/StrategyTemplate.sol";
import {V207Helpers} from "../base/SplitBase.t.sol";

/// @notice V2-12 handler. One checked swap (`doSwap`) is the heart: it takes a state snapshot, runs the SAME hooked pool
///         with both splitters etched to a reverting stub (every leg skipped: "pool-only", D-40's definition) at the
///         same gas limit, reverts, then runs the real swap and checks it against that reference and against exact
///         books. The other actions move the market: makers ship, dock, re-ship, spend, change allowances, register,
///         unregister, are evicted, flash-register; blocks and time advance; an outside actor shocks the price.
/// @dev `vm.revertToState` also rolls back this contract's storage, so the reference swap's results live in memory and
///      are written to storage only after the revert. Violations are counted per property (`viol`), never reverted on:
///      each invariant function of `V2InvariantsTest` asserts its own counter is 0, so a failure names the property.
///      An unexpected revert of a registry or maker action is a violation too (`P_UNEXPECTED`).
contract V2Handler is Test, V207Helpers {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    struct Env {
        ConfluenceHook hook;
        ConfluenceSplitter splitter;
        ConfluenceSplitterOut splitterOut;
        ConfluenceLens lens;
        IPoolManager manager;
        PoolSwapTest swapRouter;
        IERC20 mumb;
        address usdc;
        address aqua;
        address router;
        address trader;
        address arb;
        PoolKey[2] keys;
        uint160[2] limitDown;
        uint160[2] limitUp;
    }

    // ------------------------------------------------------------------ properties (one counter each)
    uint256 internal constant P_STATUS = 0; // status codes valid, one leg per slot, <= MAX_LEGS, >= MIN_LEG_BPS
    uint256 internal constant P_NEVER_WORSE = 1;
    uint256 internal constant P_NEVER_REVERT = 2;
    uint256 internal constant P_BOOKS = 3; // exact books: trader, PoolManager, every maker, a skipped slot moves nothing
    uint256 internal constant P_BAND = 4;
    uint256 internal constant P_DRIFT = 5;
    uint256 internal constant P_SUMS = 6; // legs + pool = the trade; a short fill only at the price limit
    uint256 internal constant P_ANCHOR = 7;
    uint256 internal constant P_LENS = 8;
    uint256 internal constant P_UNEXPECTED = 9; // an action reverted with an error that is not on its allow-list
    uint256 public constant N_PROPS = 10;

    uint256 public constant N_MAKERS = 14; // 0..11 ordinary, 12 and 13 flash attackers
    uint256 internal constant GATE = 1_290_000; // D-40: RESERVE_MAX + MIN_LEG_GAS
    uint256 internal constant PLENTY = 8_000_000; // gas limit at or above which the Lens must equal the swap
    address internal constant SINK = address(0xdead);

    struct Strat {
        address maker;
        uint8 pool;
        StrategyTemplate.Params p;
        bytes32 hash;
        uint256[2] shipped; // USDC, MUMB
        uint256[2] inn;
        uint256[2] out;
        bool docked;
    }

    struct Books {
        uint256[2] actor;
        uint256[2] pm;
        uint256[2] hk;
        uint256[2][14] wallet;
        uint256[2][6] virt;
    }

    ConfluenceHook public hook;
    ConfluenceSplitter internal splitter;
    ConfluenceSplitterOut internal splitterOut;
    ConfluenceLens internal lens;
    IPoolManager internal manager;
    PoolSwapTest internal swapRouter;
    IERC20 internal mumb;
    address internal usdc;
    address internal aqua;
    address internal router;
    address internal trader;
    address internal arb;
    PoolKey[2] internal keys;
    uint160[2] internal limitDown;
    uint160[2] internal limitUp;

    address[14] public makers;
    mapping(address => uint256) internal makerIdx1;
    Strat[] internal strats;
    mapping(bytes32 => uint256) internal stratIdx1;
    mapping(uint256 => mapping(uint256 => uint256)) internal cur1; // [maker][pool] => strat index + 1
    int256[2][14] internal ext; // external moves of each maker's wallet: funding, spending, flash repay
    uint64 internal saltCtr;
    bool internal pendingRefuse;

    uint256[N_PROPS] public viol;
    string[N_PROPS] public firstMsg;

    // ------------------------------------------------------------------ coverage (non-vacuity, logged)
    uint256[10] public statusCount;
    uint256[4] public legsHist;
    uint256[2] public modeCount; // exact in, exact out
    uint256 public nSwaps;
    uint256 public nReverted;
    uint256 public nBothReverted;
    uint256 public nNeverRevertChecked;
    uint256 public nOutOfScope;
    uint256 public nLensChecked;
    uint256 public nLimitSkipped;
    uint256 public nRegisterOk;
    uint256 public nRegisterRefused;
    uint256 public nEvictOk;
    uint256 public nFlash;
    uint256 public nFlashEvicted;
    uint256 public nShortFill;

    constructor(Env memory e) {
        hook = e.hook;
        splitter = e.splitter;
        splitterOut = e.splitterOut;
        lens = e.lens;
        manager = e.manager;
        swapRouter = e.swapRouter;
        mumb = e.mumb;
        usdc = e.usdc;
        aqua = e.aqua;
        router = e.router;
        trader = e.trader;
        arb = e.arb;
        for (uint256 i; i < 2; i++) {
            keys[i] = e.keys[i];
            limitDown[i] = e.limitDown[i];
            limitUp[i] = e.limitUp[i];
        }
        for (uint256 i; i < N_MAKERS; i++) {
            address a = makeAddr(string.concat("hmaker", vm.toString(i)));
            makers[i] = a;
            makerIdx1[a] = i + 1;
            vm.startPrank(a);
            IERC20(usdc).approve(aqua, type(uint256).max);
            mumb.approve(aqua, type(uint256).max);
            vm.stopPrank();
        }
        address[2] memory who = [trader, arb];
        for (uint256 i; i < 2; i++) {
            deal(usdc, who[i], 5_000_000e6);
            deal(address(mumb), who[i], 5_000_000e18);
            vm.startPrank(who[i]);
            IERC20(usdc).approve(address(swapRouter), type(uint256).max);
            mumb.approve(address(swapRouter), type(uint256).max);
            vm.stopPrank();
        }
    }

    // =====================================================================================================
    // Fuzz entry points (seeds in, directed arguments out). `doX` are the directed forms the tests call.
    // =====================================================================================================

    function swap(uint256 poolSeed, uint256 sizeSeed, uint256 gasSeed, uint256 flags) external {
        bool zfo = flags & 1 == 1;
        bool exactIn = flags & 2 == 2;
        uint256 g = _gas(gasSeed);
        doSwap(poolSeed % 2, zfo, exactIn, _size(sizeSeed, zfo == exactIn), g, false, false);
    }

    function shock(uint256 poolSeed, uint256 sizeSeed, uint256 dirSeed) external {
        bool zfo = dirSeed & 1 == 1;
        doSwap(poolSeed % 2, zfo, true, _size(sizeSeed, zfo) * 4, 12_000_000, false, true);
    }

    function ship(uint256 makerSeed, uint256 poolSeed, uint256 shapeSeed) external {
        uint32[3] memory fees = [uint32(500_000), 3_000_000, 10_000_000];
        uint16[3] memory bands = [uint16(50), 200, 1000];
        uint16[3] memory drifts = [uint16(100), 300, 2000];
        uint256[4] memory depth = [uint256(300), 2_000, 10_000, 100_000];
        uint256 d = depth[(shapeSeed >> 8) % 4];
        doShip(
            makerSeed % 12,
            poolSeed % 2,
            fees[shapeSeed % 3],
            bands[(shapeSeed >> 2) % 3],
            drifts[(shapeSeed >> 4) % 3],
            d * 1e6,
            d * 1e18,
            (shapeSeed >> 6) % 4 != 0
        );
        // Most ships are followed by their registration (the maker joins the market); some are not (a re-ship).
        if ((shapeSeed >> 10) % 4 != 0) doRegister(makerSeed % 12, poolSeed % 2);
    }

    /// @dev The first maker at or after `seed` that has a strategy in `pool` (else `seed` itself): the actions below
    ///      mostly act on makers that have something to act on, so the market is populated and churns.
    function _shipped(uint256 seed, uint256 pool) internal view returns (uint256) {
        for (uint256 i; i < 12; i++) {
            uint256 m = (seed % 12 + i) % 12;
            if (cur1[m][pool] != 0) return m;
        }
        return seed % 12;
    }

    function register(uint256 makerSeed, uint256 poolSeed) external {
        doRegister(_shipped(makerSeed, poolSeed % 2), poolSeed % 2);
    }

    function unregister(uint256 makerSeed, uint256 poolSeed) external {
        doUnregister(_shipped(makerSeed, poolSeed % 2), poolSeed % 2);
    }

    function evict(uint256 callerSeed, uint256 makerSeed, uint256 poolSeed) external {
        doEvict(callerSeed % N_MAKERS, _shipped(makerSeed, poolSeed % 2), poolSeed % 2);
    }

    function dock(uint256 makerSeed, uint256 poolSeed) external {
        doDock(_shipped(makerSeed, poolSeed % 2), poolSeed % 2);
    }

    function spend(uint256 makerSeed, uint256 tokenSeed, uint256 bpsSeed) external {
        doSpend(_shipped(makerSeed, tokenSeed >> 1), tokenSeed % 2, bpsSeed % 10_001);
    }

    function allowance(uint256 makerSeed, uint256 onSeed) external {
        doAllowance(makerSeed % 12, onSeed % 2 == 1);
    }

    function flashRegister(uint256 attackerSeed, uint256 poolSeed) external {
        doFlash(12 + attackerSeed % 2, poolSeed % 2);
    }

    function advance(uint256 blocksSeed, uint256 secondsSeed) external {
        uint256[4] memory dts = [uint256(12), 12, 60, 600];
        doAdvance(1 + blocksSeed % 3, dts[secondsSeed % 4]);
    }

    function refuseNextLeg() external {
        pendingRefuse = true;
    }

    function _gas(uint256 s) internal pure returns (uint256) {
        uint256 k = s % 5;
        uint256 r = (s >> 8);
        if (k == 0 || k == 3) return 12_000_000;
        if (k == 1) return 285_000 + r % 5_715_000;
        if (k == 2) return GATE - 500_000 + (r % 21) * 50_000;
        return 3_000_000 + r % 9_000_000;
    }

    /// @dev Input or output units: `usdcUnits` true means 6 decimals.
    function _size(uint256 s, bool usdcUnits) internal pure returns (uint256) {
        uint256[7] memory base = [uint256(1), 20, 100, 300, 600, 1000, 2500];
        uint256 n = base[s % 7] * (50 + (s >> 4) % 101) / 100;
        if (n == 0) n = 1;
        return usdcUnits ? n * 1e6 : n * 1e18;
    }

    // =====================================================================================================
    // Maker and registry actions
    // =====================================================================================================

    function doShip(
        uint256 m,
        uint256 pool,
        uint32 fee,
        uint16 band,
        uint16 drift,
        uint256 usdcAmt,
        uint256 mumbAmt,
        bool exclusive
    ) public {
        _ship(m % N_MAKERS, pool % 2, fee, band, drift, usdcAmt, mumbAmt, exclusive);
    }

    function _ship(
        uint256 m,
        uint256 pool,
        uint32 fee,
        uint16 band,
        uint16 drift,
        uint256 usdcAmt,
        uint256 mumbAmt,
        bool exclusive
    ) internal returns (uint256 sIdx) {
        address a = makers[m];
        _fund(m, usdcAmt, mumbAmt);
        StrategyTemplate.Params memory p = StrategyTemplate.Params({
            feeE9: fee, bandBps: band, driftTicks: drift, exclusive: exclusive, salt: ++saltCtr
        });
        bytes memory prog = StrategyTemplate.program(p, manager, keys[pool], address(hook.bandGuard()));
        address[] memory tokens = new address[](2);
        tokens[0] = usdc;
        tokens[1] = address(mumb);
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = usdcAmt;
        amounts[1] = mumbAmt;
        vm.prank(a);
        bytes32 h = IAqua(aqua).ship(router, abi.encode(StrategyTemplate.order(a, prog)), tokens, amounts);
        Strat storage s = strats.push();
        s.maker = a;
        s.pool = uint8(pool);
        s.p = p;
        s.hash = h;
        s.shipped = [usdcAmt, mumbAmt];
        sIdx = strats.length - 1;
        stratIdx1[h] = strats.length;
        cur1[m][pool] = strats.length;
    }

    function _fund(uint256 m, uint256 usdcAmt, uint256 mumbAmt) internal {
        address a = makers[m];
        deal(usdc, a, IERC20(usdc).balanceOf(a) + usdcAmt);
        deal(address(mumb), a, mumb.balanceOf(a) + mumbAmt);
        ext[m][0] += int256(usdcAmt);
        ext[m][1] += int256(mumbAmt);
    }

    function doRegister(uint256 m, uint256 pool) public {
        m %= N_MAKERS;
        pool %= 2;
        uint256 c = cur1[m][pool];
        StrategyTemplate.Params memory p = c == 0
            ? StrategyTemplate.Params({feeE9: 3_000_000, bandBps: 200, driftTicks: 300, exclusive: true, salt: 0})
            : strats[c - 1].p;
        vm.prank(makers[m]);
        try hook.register(keys[pool], p) {
            nRegisterOk++;
        } catch (bytes memory r) {
            bytes4 sel = _sel(r);
            if (
                sel == ConfluenceHook.StrategyNotShipped.selector || sel == ConfluenceHook.StrategyDocked.selector
                    || sel == ConfluenceHook.NoDepth.selector || sel == ConfluenceHook.DepthTooLow.selector
            ) nRegisterRefused++;
            else _fail(P_UNEXPECTED, "register reverted with an unexpected error");
        }
    }

    function doUnregister(uint256 m, uint256 pool) public {
        m %= N_MAKERS;
        vm.prank(makers[m]);
        try hook.unregister(keys[pool % 2]) {}
        catch (bytes memory r) {
            if (_sel(r) != ConfluenceHook.NotRegistered.selector) _fail(P_UNEXPECTED, "unregister: unexpected error");
        }
    }

    function doEvict(uint256 caller, uint256 m, uint256 pool) public {
        vm.prank(makers[caller % N_MAKERS]);
        try hook.evict(keys[pool % 2], makers[m % N_MAKERS]) {
            nEvictOk++;
        } catch (bytes memory r) {
            bytes4 sel = _sel(r);
            if (sel != ConfluenceHook.NotRegistered.selector && sel != ConfluenceHook.NotEvictable.selector) {
                _fail(P_UNEXPECTED, "evict: unexpected error");
            }
        }
    }

    function doDock(uint256 m, uint256 pool) public {
        m %= N_MAKERS;
        pool %= 2;
        uint256 c = cur1[m][pool];
        if (c == 0 || strats[c - 1].docked) return;
        address[] memory tokens = new address[](2);
        tokens[0] = usdc;
        tokens[1] = address(mumb);
        vm.prank(makers[m]);
        IAqua(aqua).dock(router, strats[c - 1].hash, tokens);
        strats[c - 1].docked = true;
    }

    function doSpend(uint256 m, uint256 tokenSel, uint256 bps) public {
        m %= N_MAKERS;
        tokenSel %= 2;
        IERC20 t = tokenSel == 0 ? IERC20(usdc) : IERC20(address(mumb));
        uint256 amount = t.balanceOf(makers[m]) * (bps > 10_000 ? 10_000 : bps) / 10_000;
        if (amount == 0) return;
        vm.prank(makers[m]);
        require(t.transfer(SINK, amount), "spend");
        ext[m][tokenSel] -= int256(amount);
    }

    function doAllowance(uint256 m, bool on) public {
        m %= N_MAKERS;
        uint256 v = on ? type(uint256).max : 0;
        vm.startPrank(makers[m]);
        IERC20(usdc).approve(aqua, v);
        mumb.approve(aqua, v);
        vm.stopPrank();
    }

    /// @dev V2-10 scenario 6: borrow depth, ship, register, repay, all in one call. The strategy stays shipped with its
    ///      virtual balance; the wallet is emptied, so its real depth is zero and the slot is underfunded.
    function doFlash(uint256 attacker, uint256 pool) public {
        attacker = 12 + attacker % 2;
        pool %= 2;
        ConfluenceHook.Slot[] memory before_ = hook.strategiesOf(keys[pool].toId());
        _ship(attacker, pool, 3_000_000, 200, 300, 500_000e6, 500_000e18, true);
        doRegister(attacker, pool);
        nFlash++;
        ConfluenceHook.Slot[] memory after_ = hook.strategiesOf(keys[pool].toId());
        if (before_.length == 6 && after_.length == 6) {
            bool held;
            for (uint256 i; i < 6; i++) {
                if (after_[i].maker == makers[attacker]) held = true;
            }
            if (held) nFlashEvicted++;
        }
        address a = makers[attacker];
        uint256 u = IERC20(usdc).balanceOf(a);
        uint256 mm = mumb.balanceOf(a);
        vm.startPrank(a);
        require(IERC20(usdc).transfer(SINK, u), "repay");
        require(mumb.transfer(SINK, mm), "repay");
        vm.stopPrank();
        ext[attacker][0] -= int256(u);
        ext[attacker][1] -= int256(mm);
    }

    function doAdvance(uint256 blocks, uint256 secs) public {
        vm.roll(block.number + blocks);
        vm.warp(block.timestamp + secs);
    }

    // =====================================================================================================
    // The checked swap
    // =====================================================================================================

    struct Ctx {
        uint256 pool;
        bool zfo;
        bool exactIn;
        uint256 amount;
        int256 spec;
        uint160 limit;
        uint256 gas;
        address actor;
        PoolKey key;
        PoolId id;
        bool inScope;
        bool haveLens;
        ConfluenceLens.Breakdown q;
        ConfluenceHook.Slot[] slots;
        Books pre;
        int24 tickPre;
        int24 snapPre;
        bool freshPre;
        bool gOk;
        uint256 gPaid;
        uint256 gGot;
        bool rOk;
        uint256 rPaid;
        uint256 rGot;
    }

    function doSwap(uint256 pool, bool zfo, bool exactIn, uint256 amount, uint256 gasLimit, bool refuse, bool shockSwap)
        public
    {
        Ctx memory c;
        c.pool = pool % 2;
        c.zfo = zfo;
        c.exactIn = exactIn;
        c.amount = amount;
        c.spec = exactIn ? -int256(amount) : int256(amount);
        c.gas = gasLimit;
        c.actor = shockSwap ? arb : trader;
        c.key = keys[c.pool];
        c.id = c.key.toId();
        c.limit = zfo ? limitDown[c.pool] : limitUp[c.pool];
        if (pendingRefuse) {
            refuse = true;
            pendingRefuse = false;
        }

        (uint160 sqrtP, int24 tick,,) = manager.getSlot0(c.id);
        if (zfo ? sqrtP <= c.limit : sqrtP >= c.limit) {
            nLimitSkipped++;
            return;
        }
        c.tickPre = tick;
        try lens.quote(c.key, zfo, c.spec) returns (ConfluenceLens.Breakdown memory q) {
            c.q = q;
            c.haveLens = true;
            c.inScope = q.poolOnlyExact;
        } catch {}
        c.slots = hook.strategiesOf(c.id);
        c.pre = _books(c);
        (c.snapPre,, c.freshPre) = hook.anchorOfX(c.id);

        // The reference: the same hooked pool, every leg skipped. Memory only; storage is written after the revert.
        uint256 snap = vm.snapshotState();
        vm.etch(address(splitter), hex"5f5ffd");
        vm.etch(address(splitterOut), hex"5f5ffd");
        (c.gOk, c.gPaid, c.gGot) = _try(c);
        vm.revertToStateAndDelete(snap);

        if (refuse) vm.mockCallRevert(router, abi.encodeWithSelector(ISwapVM.swap.selector), "refused");
        vm.recordLogs();
        (c.rOk, c.rPaid, c.rGot) = _try(c);
        if (refuse) vm.clearMockedCalls();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        nSwaps++;
        modeCount[exactIn ? 0 : 1]++;
        if (!c.rOk) {
            nReverted++;
            if (!c.gOk) {
                nBothReverted++;
            } else if (c.inScope) {
                nNeverRevertChecked++;
                _fail(P_NEVER_REVERT, "hooked swap reverted where the pool-only reference passed (in scope)");
            } else {
                nOutOfScope++;
            }
            return;
        }
        if (c.gOk) {
            if (c.inScope) nNeverRevertChecked++;
            else nOutOfScope++;
            _neverWorse(c);
        }
        (ConfluenceHook.Leg[] memory legs, bool emitted) = _legsFrom(logs, address(hook));
        if (!emitted) {
            _fail(P_STATUS, "no ConfluenceSwap event");
            return;
        }
        _checkLegs(c, legs);
        _checkBooks(c, legs);
        _checkAnchorAndGuard(c, legs);
        if (!refuse && c.gas >= PLENTY && c.haveLens && c.q.poolExact) _checkLens(c, legs);
        _tally(c, legs);
    }

    function _try(Ctx memory c) internal returns (bool ok, uint256 paid, uint256 got) {
        (address tIn, address tOut) = c.zfo ? (usdc, address(mumb)) : (address(mumb), usdc);
        uint256 inB = IERC20(tIn).balanceOf(c.actor);
        uint256 outB = IERC20(tOut).balanceOf(c.actor);
        vm.prank(c.actor);
        try swapRouter.swap{gas: c.gas}(
            c.key,
            IPoolManager.SwapParams({zeroForOne: c.zfo, amountSpecified: c.spec, sqrtPriceLimitX96: c.limit}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        ) {
            ok = true;
            paid = inB - IERC20(tIn).balanceOf(c.actor);
            got = IERC20(tOut).balanceOf(c.actor) - outB;
        } catch {}
    }

    function _books(Ctx memory c) internal view returns (Books memory b) {
        b.actor = [IERC20(usdc).balanceOf(c.actor), mumb.balanceOf(c.actor)];
        b.pm = [IERC20(usdc).balanceOf(address(manager)), mumb.balanceOf(address(manager))];
        b.hk = [IERC20(usdc).balanceOf(address(hook)), mumb.balanceOf(address(hook))];
        for (uint256 j; j < N_MAKERS; j++) {
            b.wallet[j] = [IERC20(usdc).balanceOf(makers[j]), mumb.balanceOf(makers[j])];
        }
        for (uint256 i; i < c.slots.length && i < 6; i++) {
            (uint256 vu,) = IAqua(aqua).rawBalances(c.slots[i].maker, router, c.slots[i].strategyHash, usdc);
            (uint256 vm_,) = IAqua(aqua).rawBalances(c.slots[i].maker, router, c.slots[i].strategyHash, address(mumb));
            b.virt[i] = [vu, vm_];
        }
    }

    /// @dev Never worse than the pool-only reference, minus one unit of rounding (V2-07, V2-08).
    function _neverWorse(Ctx memory c) internal {
        if (c.exactIn) {
            if (c.rPaid < c.gPaid) {
                _fail(P_NEVER_WORSE, "exact in: the hooked swap took less input than pool-only");
            } else if (c.rPaid == c.gPaid && c.rGot + 1 < c.gGot) {
                _fail(P_NEVER_WORSE, "exact in: less output than pool-only");
            }
        } else {
            if (c.rGot < c.gGot) {
                _fail(P_NEVER_WORSE, "exact out: less output than pool-only");
            } else if (c.rGot == c.gGot && c.rPaid > c.gPaid + 1) {
                _fail(P_NEVER_WORSE, "exact out: more input than pool-only");
            }
        }
    }

    function _checkLegs(Ctx memory c, ConfluenceHook.Leg[] memory legs) internal {
        if (legs.length != c.slots.length || legs.length > hook.MAX_STRATEGIES()) {
            _fail(P_STATUS, "one leg entry per registered slot, at most MAX_STRATEGIES");
            return;
        }
        uint256 filled;
        for (uint256 i; i < legs.length; i++) {
            ConfluenceHook.Leg memory l = legs[i];
            if (l.strategyHash != c.slots[i].strategyHash) _fail(P_STATUS, "leg order is slot order");
            if (l.status > LegStatus.MAX_CODE) {
                _fail(P_STATUS, "status code out of range");
                continue;
            }
            statusCount[l.status]++;
            if (l.status == LegStatus.FILLED) {
                filled++;
                uint256 basis = c.exactIn ? l.amountIn : l.amountOut;
                if (basis * 10_000 < hook.MIN_LEG_BPS() * c.amount) _fail(P_STATUS, "a filled leg under MIN_LEG_BPS");
            } else if (l.amountIn != 0 || l.amountOut != 0) {
                _fail(P_BOOKS, "a skipped slot reports an amount");
            }
        }
        if (filled > hook.MAX_LEGS()) _fail(P_STATUS, "more than MAX_LEGS legs filled");
        legsHist[filled > 3 ? 3 : filled]++;
    }

    /// @dev Exact books (SplitBase._assertBooks, as handler checks): the PoolManager kept the pool's share of the input;
    ///      the actor got the legs plus what left the PoolManager; every maker's wallet moved by exactly its leg (and
    ///      nobody else's); each slot's Aqua virtual balance too; legs + pool = the trade, a short fill only at the limit.
    function _checkBooks(Ctx memory c, ConfluenceHook.Leg[] memory legs) internal {
        Books memory post = _books(c);
        (uint256 iIn, uint256 iOut) = c.zfo ? (uint256(0), uint256(1)) : (uint256(1), uint256(0));
        uint256 sumIn;
        uint256 sumOut;
        int256[2][14] memory delta;
        for (uint256 i; i < legs.length && i < 6; i++) {
            sumIn += legs[i].amountIn;
            sumOut += legs[i].amountOut;
            uint256 mi = makerIdx1[c.slots[i].maker];
            if (mi == 0) {
                _fail(P_BOOKS, "slot maker unknown to the handler");
                continue;
            }
            delta[mi - 1][iIn] += int256(legs[i].amountIn);
            delta[mi - 1][iOut] -= int256(legs[i].amountOut);
            if (post.virt[i][iIn] != c.pre.virt[i][iIn] + legs[i].amountIn) _fail(P_BOOKS, "slot Aqua balance in");
            if (post.virt[i][iOut] + legs[i].amountOut != c.pre.virt[i][iOut]) _fail(P_BOOKS, "slot Aqua balance out");
        }
        if (post.pm[iIn] != c.pre.pm[iIn] + c.rPaid - sumIn) _fail(P_BOOKS, "PoolManager input: paid - legs");
        if (post.actor[iOut] != c.pre.actor[iOut] + sumOut + (c.pre.pm[iOut] - post.pm[iOut])) {
            _fail(P_BOOKS, "actor output = legs + the pool's leg");
        }
        if (post.hk[0] != 0 || post.hk[1] != 0) _fail(P_BOOKS, "hook holds tokens after the swap");
        for (uint256 j; j < N_MAKERS; j++) {
            for (uint256 t; t < 2; t++) {
                if (int256(post.wallet[j][t]) != int256(c.pre.wallet[j][t]) + delta[j][t]) {
                    _fail(P_BOOKS, "a maker wallet moved by other than its leg");
                }
            }
        }
        bool atLimit;
        {
            (uint160 sqrtPost,,,) = manager.getSlot0(c.id);
            atLimit = sqrtPost == c.limit;
        }
        uint256 done = c.exactIn ? c.rPaid : c.rGot;
        if (done > c.amount) _fail(P_SUMS, "filled more than the trade");
        if (done < c.amount) {
            nShortFill++;
            if (!atLimit) _fail(P_SUMS, "a short fill that did not end at the price limit");
        }
    }

    function _checkAnchorAndGuard(Ctx memory c, ConfluenceHook.Leg[] memory legs) internal {
        (int24 snap, int56 emaX, bool fresh) = hook.anchorOfX(c.id);
        if (!fresh) _fail(P_ANCHOR, "anchor not stored after a swap");
        if (c.freshPre) {
            if (snap != c.snapPre) _fail(P_ANCHOR, "snapshot moved inside a block");
        } else if (snap != c.tickPre) {
            _fail(P_ANCHOR, "snapshot is not the pool tick before the block's first swap");
        }
        for (uint256 i; i < legs.length; i++) {
            if (legs[i].status != LegStatus.FILLED) continue;
            uint256 si = stratIdx1[legs[i].strategyHash];
            if (si == 0) {
                _fail(P_BAND, "filled leg of an unknown strategy");
                continue;
            }
            StrategyTemplate.Params memory p = strats[si - 1].p;
            int256 gap = int256(snap) * 65_536 - int256(emaX);
            uint256 dist = uint256(gap < 0 ? -gap : gap);
            if (dist > uint256(p.driftTicks) * 65_536) _fail(P_DRIFT, "a leg filled while the drift limit was broken");
            if (!_inBand(snap, c.zfo, c.exactIn, legs[i].amountIn, legs[i].amountOut, p.feeE9, p.bandBps)) {
                _fail(P_BAND, "a leg filled outside the band of the block's snapshot");
            }
        }
    }

    /// @dev The guard's check re-derived from the fee rules (`Fee.sol:86-98`): the guard sees the curve's net input.
    function _inBand(int24 snap, bool zfo, bool exactIn, uint256 gIn, uint256 out, uint32 fee, uint16 band)
        internal
        pure
        returns (bool)
    {
        uint256 net;
        if (exactIn) {
            net = gIn - Math.ceilDiv(gIn * fee, 1e9);
        } else {
            uint256 n0 = gIn * (1e9 - fee) / 1e9;
            bool found;
            for (uint256 n = n0 > 1 ? n0 - 1 : 0; n <= n0 + 2; n++) {
                if (n + Math.ceilDiv(n * fee, 1e9 - fee) == gIn) {
                    net = n;
                    found = true;
                    break;
                }
            }
            if (!found) return false;
        }
        if (net == 0 || out == 0) return false;
        uint256 s = TickMath.getSqrtPriceAtTick(snap);
        uint256 shift = s < 2 ** 127 ? 192 : 96;
        uint256 ref = shift == 192 ? s * s : FullMath.mulDiv(s, s, 2 ** 96);
        (uint256 num, uint256 den) = zfo ? (out, net) : (net, out);
        uint256 exec = FullMath.mulDiv(num, 1 << shift, den);
        uint256 diff = exec > ref ? exec - ref : ref - exec;
        return diff <= FullMath.mulDiv(ref, band, 10_000);
    }

    function _checkLens(Ctx memory c, ConfluenceHook.Leg[] memory legs) internal {
        if (c.exactIn ? c.rPaid != c.amount : c.rGot != c.amount) return; // a short fill is bounded by my price limit
        nLensChecked++;
        if (c.q.totalIn != c.rPaid || c.q.totalOut != c.rGot) _fail(P_LENS, "Lens totals differ from the swap");
        if (c.q.legs.length != legs.length) {
            _fail(P_LENS, "Lens leg count differs");
            return;
        }
        for (uint256 i; i < legs.length; i++) {
            if (
                c.q.legs[i].status != legs[i].status || c.q.legs[i].amountIn != legs[i].amountIn
                    || c.q.legs[i].amountOut != legs[i].amountOut
            ) _fail(P_LENS, "Lens leg differs from the event");
        }
    }

    function _tally(Ctx memory c, ConfluenceHook.Leg[] memory legs) internal {
        (uint256 iIn, uint256 iOut) = c.zfo ? (uint256(0), uint256(1)) : (uint256(1), uint256(0));
        for (uint256 i; i < legs.length; i++) {
            if (legs[i].status != LegStatus.FILLED) continue;
            uint256 si = stratIdx1[legs[i].strategyHash];
            if (si == 0) continue;
            strats[si - 1].inn[iIn] += legs[i].amountIn;
            strats[si - 1].out[iOut] += legs[i].amountOut;
        }
    }

    // =====================================================================================================
    // State-based checks the invariant functions call
    // =====================================================================================================

    /// @dev The hook holds no token and no ETH, and every allowance it or the router could leave is 0.
    function hookClean() external view returns (bool) {
        address h = address(hook);
        return IERC20(usdc).balanceOf(h) == 0 && mumb.balanceOf(h) == 0 && h.balance == 0
            && IERC20(usdc).allowance(h, router) == 0 && mumb.allowance(h, router) == 0
            && IERC20(usdc).allowance(router, aqua) == 0 && mumb.allowance(router, aqua) == 0;
    }

    /// @dev Per pool: at most MAX_STRATEGIES slots, one slot per maker, distinct hashes, and each hash is the template
    ///      order rebuilt from the slot (what `register` verified).
    function registryOk() external view returns (bool) {
        for (uint256 p; p < 2; p++) {
            ConfluenceHook.Slot[] memory s = hook.strategiesOf(keys[p].toId());
            if (s.length > hook.MAX_STRATEGIES()) return false;
            for (uint256 i; i < s.length; i++) {
                for (uint256 j = i + 1; j < s.length; j++) {
                    if (s[i].maker == s[j].maker || s[i].strategyHash == s[j].strategyHash) return false;
                }
                bytes memory prog = StrategyTemplate.program(s[i].params, manager, keys[p], address(hook.bandGuard()));
                if (StrategyTemplate.strategyHash(StrategyTemplate.order(s[i].maker, prog)) != s[i].strategyHash) {
                    return false;
                }
            }
        }
        return true;
    }

    /// @dev Per-strategy value conserved through fills: an undocked strategy's Aqua virtual balance equals what it
    ///      shipped plus its fills; each maker's wallet equals its external moves (funding, spending, repaying) plus the
    ///      fills of all its strategies (docked ones included): `pull` and `push` are the only things that move a wallet
    ///      (D-22). Returns the first failing (strategy or maker) index + 1, or 0.
    function valueConserved() external view returns (uint256 bad) {
        for (uint256 k; k < strats.length; k++) {
            Strat storage s = strats[k];
            if (s.docked) continue;
            (uint256 vu,) = IAqua(aqua).rawBalances(s.maker, router, s.hash, usdc);
            (uint256 vm_,) = IAqua(aqua).rawBalances(s.maker, router, s.hash, address(mumb));
            if (vu + s.out[0] != s.shipped[0] + s.inn[0] || vm_ + s.out[1] != s.shipped[1] + s.inn[1]) return k + 1;
        }
        for (uint256 j; j < N_MAKERS; j++) {
            int256 u = ext[j][0];
            int256 m = ext[j][1];
            for (uint256 k; k < strats.length; k++) {
                if (strats[k].maker != makers[j]) continue;
                u += int256(strats[k].inn[0]) - int256(strats[k].out[0]);
                m += int256(strats[k].inn[1]) - int256(strats[k].out[1]);
            }
            if (int256(IERC20(usdc).balanceOf(makers[j])) != u || int256(mumb.balanceOf(makers[j])) != m) return j + 1;
        }
    }

    function strategyCount() external view returns (uint256) {
        return strats.length;
    }

    // =====================================================================================================
    // Internals
    // =====================================================================================================

    function _fail(uint256 prop, string memory why) internal {
        if (viol[prop]++ == 0) firstMsg[prop] = why;
    }

    function _sel(bytes memory r) internal pure returns (bytes4 s) {
        if (r.length >= 4) {
            assembly {
                s := mload(add(r, 32))
            }
        }
    }
}
