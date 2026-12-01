// SPDX-License-Identifier: BSD-3-Clause
pragma solidity 0.8.28;

import "forge-std/Test.sol";
import "../src/SelenFeeRouter.sol";

/* ---------- stand-ins for Pons, its escrow and the v4 PoolManager, etched at the real addresses ---------- */

contract MockToken {
    mapping(address => uint256) public balanceOf;
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function transfer(address to, uint256 a) external returns (bool) {
        require(balanceOf[msg.sender] >= a, "bal");
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }
}

contract MockEscrow {
    mapping(address => uint256) public balanceOf;
    function credit(address r) external payable { balanceOf[r] += msg.value; }
    function claim() external {
        uint256 a = balanceOf[msg.sender];
        balanceOf[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: a}("");
        require(ok, "claim send");
    }
}

contract MockCurve {
    MockToken public tok;
    uint256 public pending;      // creator fees sitting on the curve
    uint256 public rate = 1000;  // tokens per wei
    function setToken(MockToken t) external { tok = t; }
    function addFees() external payable { pending += msg.value; }
    function sweepFees(uint256) external {
        address r = MockFactory(0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e).recipientOf(address(tok));
        require(msg.sender == r, "not recipient");
        uint256 p = pending;
        pending = 0;
        MockEscrow(0xd3AFEB2a57f70eF218Aa82451c51B2fb0416Ac9e).credit{value: p}(r);
    }
    function buy(uint256 quoteIn, uint256 minOut, address recipient) external payable returns (uint256 out) {
        require(msg.value == quoteIn, "value");
        out = quoteIn * rate;
        require(out >= minOut, "slippage");
        tok.mint(recipient, out);
    }
}

contract MockFactory {
    mapping(address => IPonsFactory.LaunchedToken) internal recs;
    function set(IPonsFactory.LaunchedToken memory r) external { recs[r.token] = r; }
    function recipientOf(address t) external view returns (address) { return recs[t].creatorFeeRecipient; }
    function setPhase(address t, uint8 p) external { recs[t].phase = p; }
    function getLaunchedToken(address t) external view returns (IPonsFactory.LaunchedToken memory) { return recs[t]; }
    function transferCreatorFeeRecipient(address t, address to) external {
        require(msg.sender == recs[t].creatorFeeRecipient, "not recipient");
        recs[t].creatorFeeRecipient = to;
    }
    function memeHook() external pure returns (address) { return address(0x4004); }
}

contract MockPoolManager {
    MockToken public tok;
    uint256 public constant RATE = 500;   // a constant: vm.etch copies code, not storage
    uint256 public settled;
    function setToken(MockToken t) external { tok = t; }
    function unlock(bytes calldata data) external returns (bytes memory) {
        return SelenFeeRouter(payable(msg.sender)).unlockCallback(data);
    }
    function swap(IPoolManagerMin.PoolKey memory key, IPoolManagerMin.SwapParams memory p, bytes calldata) external view returns (int256) {
        require(key.currency0 == address(0) && key.currency1 == address(tok) && key.hooks == address(0x4004), "key");
        require(p.zeroForOne && p.amountSpecified < 0, "params");
        uint256 inAmt = uint256(-p.amountSpecified);
        int256 d0 = -int256(inAmt);
        int256 d1 = int256(inAmt * RATE);
        return (d0 << 128) | int256(uint256(uint128(uint256(d1))));
    }
    function settle() external payable returns (uint256) { settled += msg.value; return msg.value; }
    function take(address currency, address to, uint256 amount) external { require(currency == address(tok), "cur"); tok.mint(to, amount); }
}

contract Refuser { receive() external payable { revert("no"); } }

contract SelenFeeRouterTest is Test {
    address constant FACTORY = 0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e;
    address constant ESCROW = 0xd3AFEB2a57f70eF218Aa82451c51B2fb0416Ac9e;
    address constant PM = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant MKT = address(0xA11CE);
    address constant DEVW = address(0xB0B);
    address constant KEEPER = address(0xC0FFEE);

    SelenFeeRouter r;
    MockToken tok;
    MockCurve curve;

    function setUp() public {
        vm.etch(FACTORY, address(new MockFactory()).code);
        vm.etch(ESCROW, address(new MockEscrow()).code);
        vm.etch(PM, address(new MockPoolManager()).code);
        tok = new MockToken();
        curve = new MockCurve();
        curve.setToken(tok);
        MockPoolManager(PM).setToken(tok);
        r = new SelenFeeRouter(MKT, DEVW, KEEPER);
        _record(address(r), false, address(0), 0);
        r.bindToken(address(tok));
        vm.deal(address(this), 1000 ether);
    }

    function _record(address recipient, bool buyback, address pair, uint8 phase) internal {
        IPonsFactory.LaunchedToken memory rec;
        rec.token = address(tok);
        rec.curve = address(curve);
        rec.creatorFeeRecipient = recipient;
        rec.pairToken = pair;
        rec.creatorTaxBps = 300;
        rec.buybackEnabled = buyback;
        rec.phase = phase;
        rec.poolFee = 0;
        rec.tickSpacing = 200;
        rec.exists = true;
        MockFactory(FACTORY).set(rec);
    }

    function _fees(uint256 onCurve, uint256 inEscrow) internal {
        if (onCurve > 0) curve.addFees{value: onCurve}();
        if (inEscrow > 0) MockEscrow(ESCROW).credit{value: inEscrow}(address(r));
    }

    /* ---------- binding ---------- */

    function test_bind_checks() public {
        SelenFeeRouter r2 = new SelenFeeRouter(MKT, DEVW, KEEPER);
        vm.expectRevert(SelenFeeRouter.NotOurToken.selector);
        r2.bindToken(address(tok));   // Pons names r, not r2
        _record(address(r2), true, address(0), 0);
        vm.expectRevert(SelenFeeRouter.BuybacksOn.selector);
        r2.bindToken(address(tok));
        _record(address(r2), false, address(0x5fc5), 0);
        vm.expectRevert(SelenFeeRouter.NotEthPair.selector);
        r2.bindToken(address(tok));
        _record(address(r2), false, address(0), 0);
        vm.prank(address(0xBAD));
        vm.expectRevert(SelenFeeRouter.NotAdmin.selector);
        r2.bindToken(address(tok));
        r2.bindToken(address(tok));
        vm.expectRevert(SelenFeeRouter.AlreadyBound.selector);
        r2.bindToken(address(tok));
        assertEq(r2.hook(), address(0x4004));
    }

    /* ---------- the split ---------- */

    function test_harvest_splits_7_3_20_7() public {
        _fees(2.6 ether, 1.1 ether);
        uint256 fresh = r.harvest();
        assertEq(fresh, 3.7 ether);
        assertEq(r.holderPool(), 0.7 ether);
        assertEq(r.burnPool(), 0.3 ether);
        assertEq(MKT.balance, 2 ether);
        assertEq(DEVW.balance, 0.7 ether);
        assertEq(address(r).balance, 1 ether);
        assertEq(curve.pending(), 0);
        assertEq(MockEscrow(ESCROW).balanceOf(address(r)), 0);
        assertEq(r.totalIn(), 3.7 ether);
        assertEq(r.harvest(), 0, "nothing new the second time");
    }

    function testFuzz_split_is_exact_and_complete(uint96 a, uint96 b) public {
        a = uint96(bound(a, 0, 400 ether));
        b = uint96(bound(b, 0, 400 ether));
        vm.assume(uint256(a) + b > 0);
        _fees(a, b);
        uint256 fresh = r.harvest();
        uint256 total = uint256(a) + b;
        assertEq(fresh, total);
        assertEq(r.holderPool(), (total * 7) / 37);
        assertEq(r.burnPool(), (total * 3) / 37);
        assertEq(DEVW.balance, (total * 7) / 37);
        assertEq(MKT.balance + DEVW.balance + r.holderPool() + r.burnPool(), total, "every wei accounted");
        assertEq(address(r).balance, r.holderPool() + r.burnPool());
    }

    function test_eth_sent_directly_is_split_too() public {
        (bool ok,) = address(r).call{value: 37 ether}("");
        assertTrue(ok);
        r.harvest();
        assertEq(r.holderPool(), 7 ether);
        assertEq(r.burnPool(), 3 ether);
    }

    function test_failed_team_payout_waits_as_owed() public {
        Refuser bad = new Refuser();
        r.setMarketing(address(bad));
        _fees(0, 3.7 ether);
        r.harvest();
        assertEq(r.owed(address(bad)), 2 ether);
        assertEq(r.owedTotal(), 2 ether);
        assertEq(r.harvest(), 0, "owed money is not split again");
        assertEq(r.holderPool(), 0.7 ether);
        vm.prank(address(0xBEEF));
        vm.expectRevert(SelenFeeRouter.NothingOwed.selector);
        r.claimOwed();
    }

    function test_anyone_can_harvest() public {
        _fees(0, 1 ether);
        vm.prank(address(0x1234));
        assertEq(r.harvest(), 1 ether);
    }

    /* ---------- buyback and burn ---------- */

    function test_buyback_on_curve_burns() public {
        _fees(0, 37 ether);
        r.harvest();
        vm.prank(KEEPER);
        uint256 burned = r.buyback(1 ether, 1);
        assertEq(burned, 1 ether * 1000);
        assertEq(tok.balanceOf(DEAD), burned);
        assertEq(r.burnPool(), 2 ether);
        assertEq(r.totalBurned(), burned);
        assertEq(r.totalBurnSpent(), 1 ether);
        assertEq(r.burns(), 1);
    }

    function test_buyback_after_graduation_uses_v4() public {
        _fees(0, 37 ether);
        r.harvest();
        MockFactory(FACTORY).setPhase(address(tok), 1);
        vm.prank(KEEPER);
        uint256 burned = r.buyback(0.5 ether, 1);
        assertEq(burned, 0.5 ether * 500);
        assertEq(tok.balanceOf(DEAD), burned);
        assertEq(MockPoolManager(PM).settled(), 0.5 ether);
    }

    function test_buyback_limits() public {
        _fees(0, 74 ether);   // burn pool 6 ETH
        r.harvest();
        vm.startPrank(KEEPER);
        vm.expectRevert(SelenFeeRouter.BadAmount.selector);
        r.buyback(1.5 ether, 1);   // above MAX_BUYBACK
        vm.expectRevert(SelenFeeRouter.BadAmount.selector);
        r.buyback(0, 0);
        vm.expectRevert(bytes("slippage"));   // the curve itself refuses, as the real one does (SlippageExceeded)
        r.buyback(1 ether, 1 ether * 1001);
        vm.stopPrank();
        vm.expectRevert(SelenFeeRouter.NotKeeper.selector);
        r.buyback(1 ether, 1);
    }

    function test_burn_pool_cannot_exceed() public {
        _fees(0, 3.7 ether);   // burn pool 0.3
        r.harvest();
        vm.prank(KEEPER);
        vm.expectRevert(SelenFeeRouter.BadAmount.selector);
        r.buyback(0.31 ether, 1);
    }

    function test_unlock_callback_only_from_pool_manager() public {
        vm.expectRevert(SelenFeeRouter.NotPoolManager.selector);
        r.unlockCallback(abi.encode(uint256(1), uint24(0), int24(200)));
    }

    /* ---------- holders ---------- */

    function _holders() internal returns (address[] memory h) {
        h = new address[](4);
        h[0] = address(0x1001); h[1] = address(0x1002); h[2] = address(0x1003); h[3] = address(0x1004);
        tok.mint(h[0], 100e18);
        tok.mint(h[1], 300e18);
        tok.mint(h[2], 5e18);     // below the minimum
        tok.mint(h[3], 600e18);
    }

    function test_distribute_pro_rata_with_minimum() public {
        _fees(0, 37 ether);   // holder pool 7
        r.harvest();
        address[] memory h = _holders();
        vm.prank(KEEPER);
        (uint256 paid, uint256 n) = r.distribute(h, 10e18, 1 ether);
        assertEq(n, 3);
        assertEq(h[0].balance, 0.1 ether);
        assertEq(h[1].balance, 0.3 ether);
        assertEq(h[2].balance, 0, "below the minimum gets nothing");
        assertEq(h[3].balance, 0.6 ether);
        assertEq(paid, 1 ether);
        assertEq(r.holderPool(), 6 ether);
        assertEq(r.totalToHolders(), 1 ether);
        assertEq(r.rounds(), 1);
    }

    function test_sold_everything_gets_nothing() public {
        _fees(0, 37 ether);
        r.harvest();
        address[] memory h = _holders();
        vm.prank(h[3]);
        tok.transfer(address(0x9999), 600e18);   // sold out before the round
        vm.prank(KEEPER);
        r.distribute(h, 10e18, 1 ether);
        assertEq(h[3].balance, 0);
        assertEq(h[0].balance, 0.25 ether);
        assertEq(h[1].balance, 0.75 ether);
    }

    function test_distribute_rejects_unsorted_or_duplicates() public {
        _fees(0, 37 ether);
        r.harvest();
        address[] memory h = _holders();
        (h[0], h[1]) = (h[1], h[0]);
        vm.prank(KEEPER);
        vm.expectRevert(SelenFeeRouter.NotSorted.selector);
        r.distribute(h, 1, 1 ether);
        address[] memory d = new address[](2);
        d[0] = address(0x1001); d[1] = address(0x1001);
        tok.mint(d[0], 1e18);
        vm.prank(KEEPER);
        vm.expectRevert(SelenFeeRouter.NotSorted.selector);
        r.distribute(d, 1, 1 ether);
    }

    function test_excluded_and_built_in_wallets_get_nothing() public {
        _fees(0, 37 ether);
        r.harvest();
        address[] memory h = new address[](3);
        h[0] = address(0x1001); h[1] = DEAD; h[2] = MKT;   // ascending: 0x1001 < 0xdEaD < 0xA11CE
        tok.mint(address(0x1001), 1e18); tok.mint(MKT, 1e18); tok.mint(DEAD, 1e18);
        vm.prank(KEEPER);
        (, uint256 n) = r.distribute(h, 1, 1 ether);
        assertEq(n, 1);
        assertEq(address(0x1001).balance, 1 ether);
        r.setExcluded(address(0x1001), true);
        vm.prank(KEEPER);
        vm.expectRevert(SelenFeeRouter.NobodyEligible.selector);
        r.distribute(h, 1, 1 ether);
    }

    function test_refusing_holder_share_stays_in_pool() public {
        _fees(0, 37 ether);
        r.harvest();
        Refuser bad = new Refuser();
        address[] memory h = new address[](2);
        (h[0], h[1]) = address(0x1001) < address(bad) ? (address(0x1001), address(bad)) : (address(bad), address(0x1001));
        tok.mint(address(0x1001), 1e18);
        tok.mint(address(bad), 1e18);
        vm.prank(KEEPER);
        (uint256 paid, uint256 n) = r.distribute(h, 1, 1 ether);
        assertEq(n, 1);
        assertEq(paid, 0.5 ether);
        assertEq(r.holderPool(), 6.5 ether, "the refused half stays for holders");
    }

    function test_distribute_guards() public {
        _fees(0, 3.7 ether);   // holder pool 0.7
        r.harvest();
        address[] memory h = _holders();
        vm.startPrank(KEEPER);
        vm.expectRevert(SelenFeeRouter.BadAmount.selector);
        r.distribute(h, 1, 0.71 ether);
        vm.expectRevert(SelenFeeRouter.BadAmount.selector);
        r.distribute(h, 0, 0.1 ether);
        vm.expectRevert(SelenFeeRouter.NobodyEligible.selector);
        r.distribute(h, 1e30, 0.1 ether);
        vm.stopPrank();
        vm.expectRevert(SelenFeeRouter.NotKeeper.selector);
        r.distribute(h, 1, 0.1 ether);
    }

    function testFuzz_payouts_never_exceed_budget(uint64 b1, uint64 b2, uint64 b3, uint96 budget) public {
        _fees(0, 370 ether);
        r.harvest();
        budget = uint96(bound(budget, 1, 70 ether));
        address[] memory h = new address[](3);
        h[0] = address(0x1001); h[1] = address(0x1002); h[2] = address(0x1003);
        tok.mint(h[0], uint256(b1) + 1); tok.mint(h[1], uint256(b2) + 1); tok.mint(h[2], uint256(b3) + 1);
        uint256 before = r.holderPool();
        vm.prank(KEEPER);
        (uint256 paid,) = r.distribute(h, 1, budget);
        assertLe(paid, budget);
        assertEq(r.holderPool(), before - paid);
        assertEq(h[0].balance + h[1].balance + h[2].balance, paid);
        assertEq(address(r).balance, r.holderPool() + r.burnPool());
    }

    /* ---------- nobody can take the pools ---------- */

    function test_admin_cannot_take_pools_or_selen() public {
        _fees(0, 37 ether);
        r.harvest();
        vm.expectRevert(SelenFeeRouter.NotRecoverable.selector);
        r.recover(address(0), address(this));
        vm.expectRevert(SelenFeeRouter.NotRecoverable.selector);
        r.recover(address(tok), address(this));
        assertEq(address(r).balance, 10 ether);
    }

    function test_stray_selen_is_burned_by_anyone() public {
        tok.mint(address(r), 5e18);
        vm.prank(address(0x777));
        r.burnStray();
        assertEq(tok.balanceOf(DEAD), 5e18);
        assertEq(r.totalBurned(), 5e18);
    }

    /* ---------- the fee role ---------- */

    function test_fee_role_moves_only_after_seven_days() public {
        r.proposeFeeRole(address(0xD0D0));
        vm.expectRevert(SelenFeeRouter.TooEarly.selector);
        r.executeFeeRole();
        vm.warp(block.timestamp + 7 days - 1);
        vm.expectRevert(SelenFeeRouter.TooEarly.selector);
        r.executeFeeRole();
        vm.warp(block.timestamp + 1);
        r.executeFeeRole();
        assertEq(MockFactory(FACTORY).recipientOf(address(tok)), address(0xD0D0));
        vm.expectRevert(SelenFeeRouter.NoProposal.selector);
        r.executeFeeRole();
    }

    function test_fee_role_can_be_cancelled_and_is_admin_only() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(SelenFeeRouter.NotAdmin.selector);
        r.proposeFeeRole(address(0xD0D0));
        r.proposeFeeRole(address(0xD0D0));
        r.cancelFeeRole();
        vm.warp(block.timestamp + 8 days);
        vm.expectRevert(SelenFeeRouter.NoProposal.selector);
        r.executeFeeRole();
    }

    function test_two_step_admin() public {
        r.proposeAdmin(address(0xAD));
        vm.prank(address(0xBAD));
        vm.expectRevert(SelenFeeRouter.NotAdmin.selector);
        r.acceptAdmin();
        vm.prank(address(0xAD));
        r.acceptAdmin();
        assertEq(r.admin(), address(0xAD));
        vm.expectRevert(SelenFeeRouter.NotAdmin.selector);
        r.setKeeper(address(1));
    }

    receive() external payable {}
}
