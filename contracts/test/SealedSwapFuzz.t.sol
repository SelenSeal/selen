// SPDX-License-Identifier: BSD-3-Clause
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SealedSwap, ISwapRouter02} from "../src/SealedSwap.sol";

/// A stand-in for Uniswap's SwapRouter02: takes the ETH, "pays" a mock token at a set rate, honours the minimum.
contract MockRouter {
    mapping(address => uint256) public balanceOf; // mock token balances, one token is enough here
    uint256 public rate = 2000; // tokens per ETH-wei unit
    bool public broken;

    function setRate(uint256 r) external { rate = r; }
    function setBroken(bool b) external { broken = b; }

    function exactInputSingle(ISwapRouter02.ExactInputSingleParams calldata p) external payable returns (uint256 out) {
        require(!broken, "pool down");
        require(msg.value == p.amountIn, "value");
        out = p.amountIn * rate;
        require(out >= p.amountOutMinimum, "Too little received");
        balanceOf[p.recipient] += out;
    }
}

/// An order owner whose wallet tries to re-enter the contract when it gets ETH back.
contract Reenterer {
    SealedSwap public swap;
    uint256 public id;
    uint256 public hits;
    constructor(SealedSwap s) { swap = s; }
    function place(bytes32 seal, uint64 expiry) external payable { id = swap.place{value: msg.value}(seal, expiry); }
    function refund() external { swap.refund(id); }
    receive() external payable {
        hits++;
        try swap.refund(id) {} catch {}
    }
}

/// An order owner that refuses ETH (some smart wallets do).
contract Refuser {
    SealedSwap public swap;
    uint256 public id;
    constructor(SealedSwap s) { swap = s; }
    function place(bytes32 seal, uint64 expiry) external payable { id = swap.place{value: msg.value}(seal, expiry); }
    function refund() external { swap.refund(id); }
}

contract SealedSwapFuzzTest is Test {
    SealedSwap swap;
    MockRouter router;
    address weth = address(0x4E7);
    address relayer = address(0xBEEF);
    address alice = address(0xA11CE);
    address tokenOut = address(0x70CE);
    uint24 constant FEE = 100;

    function setUp() public {
        router = new MockRouter();
        swap = new SealedSwap(address(router), weth, relayer, 0.05 ether);
        vm.deal(alice, 100 ether);
    }

    function _place(uint256 amount, uint256 minOut, address payout, bytes32 salt) internal returns (uint256 id) {
        bytes32 seal = swap.sealOf(alice, tokenOut, FEE, minOut, payout, salt);
        vm.prank(alice);
        id = swap.place{value: amount}(seal, uint64(block.timestamp + 1 hours));
    }

    // ----- the seal binds every detail -----
    function testFuzz_fill_needs_the_exact_seal(uint96 amt, uint256 minOut, address payout, bytes32 salt, uint8 which, bytes32 noise) public {
        uint256 amount = bound(amt, 1, 0.05 ether);
        minOut = bound(minOut, 0, amount * router.rate());
        vm.assume(payout != address(0) && noise != bytes32(0));
        uint256 id = _place(amount, minOut, payout, salt);
        address t = tokenOut; uint24 f = FEE; uint256 m = minOut; address p = payout; bytes32 s = salt;
        which = which % 5;
        if (which == 0) t = address(uint160(t) ^ uint160(uint256(noise)));
        if (which == 1) f = f ^ uint24(uint256(noise) | 1);
        if (which == 2) m = m ^ uint256(noise);
        if (which == 3) p = address(uint160(p) ^ uint160(uint256(noise)));
        if (which == 4) s = s ^ noise;
        vm.assume(!(t == tokenOut && f == FEE && m == minOut && p == payout && s == salt));
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.BadSeal.selector);
        swap.fill(id, t, f, m, p, s);
    }

    function testFuzz_fill_pays_the_sealed_payout_at_least_the_minimum(uint96 amt, uint256 minOut, address payout, bytes32 salt) public {
        uint256 amount = bound(amt, 1, 0.05 ether);
        minOut = bound(minOut, 0, amount * router.rate());
        vm.assume(payout != address(0));
        uint256 id = _place(amount, minOut, payout, salt);
        uint256 held = address(swap).balance;
        vm.prank(relayer);
        uint256 out = swap.fill(id, tokenOut, FEE, minOut, payout, salt);
        assertGe(out, minOut);
        assertEq(router.balanceOf(payout), out);
        assertEq(address(swap).balance, held - amount);
    }

    function testFuzz_below_minimum_reverts_and_order_stays_refundable(uint96 amt, bytes32 salt) public {
        uint256 amount = bound(amt, 1, 0.05 ether);
        uint256 minOut = amount * router.rate() + 1; // one more than the pool gives
        uint256 id = _place(amount, minOut, alice, salt);
        vm.prank(relayer);
        vm.expectRevert(bytes("Too little received"));
        swap.fill(id, tokenOut, FEE, minOut, alice, salt);
        uint256 before = alice.balance;
        vm.prank(alice);
        swap.refund(id);
        assertEq(alice.balance, before + amount);
    }

    function test_broken_pool_leaves_the_order_refundable() public {
        uint256 id = _place(0.01 ether, 0, alice, "s");
        router.setBroken(true);
        vm.prank(relayer);
        vm.expectRevert(bytes("pool down"));
        swap.fill(id, tokenOut, FEE, 0, alice, "s");
        uint256 before = alice.balance;
        vm.prank(alice);
        swap.refund(id);
        assertEq(alice.balance, before + 0.01 ether);
    }

    // ----- who may do what -----
    function testFuzz_only_the_relayer_fills(address caller) public {
        vm.assume(caller != relayer);
        uint256 id = _place(0.01 ether, 0, alice, "s");
        vm.prank(caller);
        vm.expectRevert(SealedSwap.NotRelayer.selector);
        swap.fill(id, tokenOut, FEE, 0, alice, "s");
    }

    function testFuzz_refund_always_goes_to_the_owner(address caller, uint256 wait) public {
        vm.assume(caller != alice && caller.code.length == 0 && uint160(caller) > 0x100);
        uint256 id = _place(0.02 ether, 0, alice, "s");
        wait = bound(wait, 0, 10 days);
        vm.warp(block.timestamp + wait);
        uint256 before = alice.balance;
        uint256 theirs = caller.balance;
        vm.prank(caller);
        if (wait <= 1 hours) {
            vm.expectRevert(SealedSwap.NotOwner.selector);
            swap.refund(id);
        } else {
            swap.refund(id);
            assertEq(alice.balance, before + 0.02 ether, "owner got it back");
            assertEq(caller.balance, theirs, "the caller got nothing");
        }
    }

    function testFuzz_owner_can_refund_any_time(uint256 wait) public {
        uint256 id = _place(0.03 ether, 0, alice, "s");
        vm.warp(block.timestamp + bound(wait, 0, 30 days));
        uint256 before = alice.balance;
        vm.prank(alice);
        swap.refund(id);
        assertEq(alice.balance, before + 0.03 ether);
    }

    function test_no_fill_after_expiry() public {
        uint256 id = _place(0.01 ether, 0, alice, "s");
        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.Expired.selector);
        swap.fill(id, tokenOut, FEE, 0, alice, "s");
    }

    // ----- every order closes once -----
    function test_no_refund_after_fill_and_no_fill_after_refund() public {
        uint256 a = _place(0.01 ether, 0, alice, "a");
        vm.prank(relayer);
        swap.fill(a, tokenOut, FEE, 0, alice, "a");
        vm.prank(alice);
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.refund(a);
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.fill(a, tokenOut, FEE, 0, alice, "a");

        uint256 b = _place(0.01 ether, 0, alice, "b");
        vm.prank(alice);
        swap.refund(b);
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.fill(b, tokenOut, FEE, 0, alice, "b");
        vm.prank(alice);
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.refund(b);
    }

    function test_unknown_order_is_closed() public {
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.fill(999, tokenOut, FEE, 0, alice, "x");
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.refund(999);
    }

    function test_reentrant_owner_is_paid_once() public {
        Reenterer r = new Reenterer(swap);
        vm.deal(address(r), 1 ether);
        bytes32 seal = swap.sealOf(address(r), tokenOut, FEE, 0, address(r), "r");
        r.place{value: 0.01 ether}(seal, uint64(block.timestamp + 1 hours));
        uint256 before = address(r).balance;
        r.refund();
        assertEq(address(r).balance, before + 0.01 ether, "paid exactly once");
        assertEq(r.hits(), 1);
        assertEq(address(swap).balance, 0);
    }

    /// Known limit (L-1 in the review): an owner wallet that refuses ETH cannot get a refund; the relayer can still fill
    /// the order before it expires.
    function test_owner_that_refuses_eth_cannot_be_refunded() public {
        Refuser r = new Refuser(swap);
        vm.deal(address(this), 1 ether);
        bytes32 seal = swap.sealOf(address(r), tokenOut, FEE, 0, address(r), "x");
        r.place{value: 0.01 ether}(seal, uint64(block.timestamp + 1 hours));
        vm.expectRevert(SealedSwap.SendFailed.selector);
        r.refund();
        uint256 id = r.id();
        vm.prank(relayer);
        swap.fill(id, tokenOut, FEE, 0, address(r), "x");
        assertEq(address(swap).balance, 0);
    }

    // ----- placing -----
    function testFuzz_cap_and_expiry_window(uint256 amount, uint64 ahead) public {
        amount = bound(amount, 0, 1 ether);
        ahead = uint64(bound(ahead, 0, 30 days));
        uint64 expiry = uint64(block.timestamp) + ahead;
        vm.prank(alice);
        if (amount == 0 || amount > 0.05 ether) {
            vm.expectRevert(SealedSwap.BadAmount.selector);
        } else if (ahead < 60 || ahead > 7 days) {
            vm.expectRevert(SealedSwap.BadExpiry.selector);
        }
        swap.place{value: amount}(bytes32("s"), expiry);
    }

    function test_paused_stops_new_orders_but_not_refunds_or_fills() public {
        uint256 id = _place(0.01 ether, 0, alice, "s");
        uint256 id2 = _place(0.01 ether, 0, alice, "t");
        swap.setSettings(relayer, 0.05 ether, true);
        vm.prank(alice);
        vm.expectRevert(SealedSwap.Paused.selector);
        swap.place{value: 0.01 ether}(bytes32("u"), uint64(block.timestamp + 1 hours));
        vm.prank(alice);
        swap.refund(id);
        vm.prank(relayer);
        swap.fill(id2, tokenOut, FEE, 0, alice, "t");
    }

    // ----- admin -----
    function testFuzz_only_owner_changes_settings(address caller) public {
        vm.assume(caller != address(this));
        vm.prank(caller);
        vm.expectRevert(SealedSwap.NotOwner.selector);
        swap.setSettings(caller, 1 ether, false);
    }

    function test_two_step_ownership() public {
        swap.transferOwnership(alice);
        assertEq(swap.owner(), address(this));
        vm.prank(address(0xBAD));
        vm.expectRevert(SealedSwap.NotOwner.selector);
        swap.acceptOwnership();
        vm.prank(alice);
        swap.acceptOwnership();
        assertEq(swap.owner(), alice);
    }

    function testFuzz_plain_eth_is_refused(address from) public {
        vm.assume(from != address(router));
        vm.deal(from, 1 ether);
        vm.prank(from);
        (bool ok,) = address(swap).call{value: 0.1 ether}("");
        assertFalse(ok);
    }
}

/// Random place / fill / refund / time moves by several people. Invariant: the contract always holds exactly the ETH of
/// its open orders, and every order closes at most once.
contract Handler is Test {
    SealedSwap public swap;
    MockRouter public router;
    address public relayer;
    address[3] public people = [address(0xA1), address(0xB2), address(0xC3)];
    uint256[] public ids;
    mapping(uint256 => bytes32) public saltOf;
    mapping(uint256 => address) public whoOf;
    uint256 public placed;
    uint256 public closedValue;
    uint256 public closes;

    constructor(SealedSwap s, MockRouter r, address rl) {
        swap = s; router = r; relayer = rl;
        for (uint256 i; i < 3; i++) vm.deal(people[i], 1000 ether);
    }

    function place(uint256 who, uint256 amount, bytes32 salt) external {
        address a = people[who % 3];
        amount = bound(amount, 1, 0.05 ether);
        bytes32 seal = swap.sealOf(a, address(0x70CE), 100, 0, a, salt);
        vm.prank(a);
        uint256 id = swap.place{value: amount}(seal, uint64(block.timestamp + 1 hours));
        ids.push(id); saltOf[id] = salt; whoOf[id] = a;
        placed += amount;
    }

    function fill(uint256 pick) external {
        if (ids.length == 0) return;
        uint256 id = ids[pick % ids.length];
        (, uint96 amount, uint64 expiry, bool done,) = swap.orders(id);
        if (done || block.timestamp > expiry) return;
        vm.prank(relayer);
        swap.fill(id, address(0x70CE), 100, 0, whoOf[id], saltOf[id]);
        closedValue += amount; closes++;
    }

    function refund(uint256 pick, uint256 by) external {
        if (ids.length == 0) return;
        uint256 id = ids[pick % ids.length];
        (address o, uint96 amount, uint64 expiry, bool done,) = swap.orders(id);
        if (done) return;
        address caller = by % 2 == 0 ? o : people[by % 3];
        if (caller != o && block.timestamp <= expiry) return;
        vm.prank(caller);
        swap.refund(id);
        closedValue += amount; closes++;
    }

    function wait(uint256 secs) external { vm.warp(block.timestamp + bound(secs, 0, 2 hours)); }
    function count() external view returns (uint256) { return ids.length; }
}

contract SealedSwapInvariantTest is Test {
    SealedSwap swap;
    MockRouter router;
    Handler h;

    function setUp() public {
        router = new MockRouter();
        swap = new SealedSwap(address(router), address(0x4E7), address(0xBEEF), 0.05 ether);
        h = new Handler(swap, router, address(0xBEEF));
        targetContract(address(h));
    }

    function invariant_holds_exactly_the_open_orders() public view {
        uint256 open;
        for (uint256 i = 1; i <= swap.count(); i++) {
            (, uint96 amount,, bool done,) = swap.orders(i);
            if (!done) open += amount;
        }
        assertEq(address(swap).balance, open);
        assertEq(address(swap).balance, h.placed() - h.closedValue());
    }

    function invariant_each_order_closes_once() public view {
        uint256 doneCount;
        for (uint256 i = 1; i <= swap.count(); i++) {
            (,,, bool done,) = swap.orders(i);
            if (done) doneCount++;
        }
        assertEq(doneCount, h.closes());
    }
}
