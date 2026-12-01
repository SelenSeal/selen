// SPDX-License-Identifier: BSD-3-Clause
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SealedSwap} from "../src/SealedSwap.sol";

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
}

/// Runs against a fork of Robinhood Chain: forge test --match-contract SealedSwapForkTest --fork-url <rpc>
contract SealedSwapForkTest is Test {
    address constant ROUTER = 0xCaf681a66D020601342297493863E78C959E5cb2; // SwapRouter02
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    uint24 constant FEE = 100;

    SealedSwap swap;
    address relayer = address(0xBEEF);
    address alice = address(0xA11CE);
    address payout = address(0xFEED);
    bytes32 salt = keccak256("salt");

    function setUp() public {
        swap = new SealedSwap(ROUTER, WETH, relayer, 0.05 ether);
        vm.deal(alice, 1 ether);
    }

    function _place(uint256 amount, uint256 minOut) internal returns (uint256 id) {
        bytes32 seal = swap.sealOf(alice, USDG, FEE, minOut, payout, salt);
        vm.prank(alice);
        id = swap.place{value: amount}(seal, uint64(block.timestamp + 1 hours));
    }

    function test_fill_pays_the_sealed_payout() public {
        uint256 id = _place(0.01 ether, 1e6); // at least 1 USDG
        uint256 before = IERC20(USDG).balanceOf(payout);
        vm.prank(relayer);
        uint256 out = swap.fill(id, USDG, FEE, 1e6, payout, salt);
        assertGt(out, 1e6);
        assertEq(IERC20(USDG).balanceOf(payout) - before, out);
        assertEq(address(swap).balance, 0);
        (,,, bool done,) = swap.orders(id);
        assertTrue(done);
    }

    function test_relayer_cannot_change_the_order() public {
        uint256 id = _place(0.01 ether, 1e6);
        vm.startPrank(relayer);
        vm.expectRevert(SealedSwap.BadSeal.selector);
        swap.fill(id, USDG, FEE, 1e6, relayer, salt); // pay itself
        vm.expectRevert(SealedSwap.BadSeal.selector);
        swap.fill(id, USDG, FEE, 0, payout, salt); // lower minimum
        vm.expectRevert(SealedSwap.BadSeal.selector);
        swap.fill(id, USDG, 3000, 1e6, payout, salt); // other pool
        vm.stopPrank();
    }

    function test_only_relayer_fills() public {
        uint256 id = _place(0.01 ether, 1e6);
        vm.prank(alice);
        vm.expectRevert(SealedSwap.NotRelayer.selector);
        swap.fill(id, USDG, FEE, 1e6, payout, salt);
    }

    function test_minimum_is_enforced() public {
        uint256 id = _place(0.01 ether, 1_000_000e6); // a million USDG for 0.01 ETH: impossible
        vm.prank(relayer);
        vm.expectRevert();
        swap.fill(id, USDG, FEE, 1_000_000e6, payout, salt);
        (,,, bool done,) = swap.orders(id);
        assertFalse(done); // still open, so the owner can take it back
        uint256 b = alice.balance;
        vm.prank(alice);
        swap.refund(id);
        assertEq(alice.balance - b, 0.01 ether);
    }

    function test_owner_refunds_any_time_others_after_expiry() public {
        uint256 id = _place(0.02 ether, 1e6);
        vm.prank(address(0xBAD));
        vm.expectRevert(SealedSwap.NotOwner.selector);
        swap.refund(id);
        vm.warp(block.timestamp + 2 hours);
        uint256 b = alice.balance;
        vm.prank(address(0xBAD));
        swap.refund(id); // after expiry anyone may, and the ETH still goes to alice
        assertEq(alice.balance - b, 0.02 ether);
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.fill(id, USDG, FEE, 1e6, payout, salt);
    }

    function test_no_fill_after_expiry_or_twice() public {
        uint256 id = _place(0.01 ether, 1e6);
        vm.prank(relayer);
        swap.fill(id, USDG, FEE, 1e6, payout, salt);
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.Closed.selector);
        swap.fill(id, USDG, FEE, 1e6, payout, salt);
        uint256 id2 = _place(0.01 ether, 1e6);
        vm.warp(block.timestamp + 2 hours);
        vm.prank(relayer);
        vm.expectRevert(SealedSwap.Expired.selector);
        swap.fill(id2, USDG, FEE, 1e6, payout, salt);
    }

    function test_cap_expiry_and_pause() public {
        bytes32 seal = swap.sealOf(alice, USDG, FEE, 1, payout, salt);
        vm.startPrank(alice);
        vm.expectRevert(SealedSwap.BadAmount.selector);
        swap.place{value: 0.06 ether}(seal, uint64(block.timestamp + 1 hours));
        vm.expectRevert(SealedSwap.BadExpiry.selector);
        swap.place{value: 0.01 ether}(seal, uint64(block.timestamp + 10));
        vm.expectRevert(SealedSwap.BadExpiry.selector);
        swap.place{value: 0.01 ether}(seal, uint64(block.timestamp + 8 days));
        vm.stopPrank();
        swap.setSettings(relayer, 0.05 ether, true);
        vm.prank(alice);
        vm.expectRevert(SealedSwap.Paused.selector);
        swap.place{value: 0.01 ether}(seal, uint64(block.timestamp + 1 hours));
    }

    function test_plain_eth_refused() public {
        vm.prank(alice);
        (bool ok,) = address(swap).call{value: 0.01 ether}("");
        assertFalse(ok);
    }
}
