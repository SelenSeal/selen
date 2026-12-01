// SPDX-License-Identifier: BSD-3-Clause
pragma solidity 0.8.28;

import "forge-std/Test.sol";
import "../src/SelenFeeRouter.sol";

/**
 * Against the real Pons contracts and the real Uniswap v4 PoolManager on a fork of Robinhood Chain (nothing is
 * sent anywhere):  cd contracts && forge test --match-contract SelenFeeRouterForkTest --fork-url robinhood -vv
 * Each test takes an existing ETH-pair launch, hands its creator fee role to a fresh router (pranking the
 * current recipient, as launching with the router as recipient would do), and runs the router for real.
 */
interface ICurveFull {
    function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) external payable returns (uint256);
    function quoteFeeBalance() external view returns (uint256);
    function creatorTaxBalance() external view returns (uint256);
}

contract SelenFeeRouterForkTest is Test {
    IPonsFactory constant FACTORY = IPonsFactory(0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e);
    address constant ESCROW = 0xd3AFEB2a57f70eF218Aa82451c51B2fb0416Ac9e;
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant LOC = 0x0cb3520e2549c79D709dF08A502BF83D13a7fb5b; // on its curve, ETH pair, 2% creator tax
    address constant MINT = 0xF5d2A116cD90DC11DA8807461daC6611193A6136; // graduated to Uniswap v4, ETH pair
    address constant MKT = address(0x4D4B7);
    address constant DEVW = address(0xDE7);
    address constant KEEPER = address(0x4EE9E5);

    function takeOver(address token) internal returns (SelenFeeRouter r, IPonsFactory.LaunchedToken memory rec) {
        rec = FACTORY.getLaunchedToken(token);
        require(rec.exists && rec.pairToken == address(0) && !rec.buybackEnabled, "pick another launch");
        r = new SelenFeeRouter(MKT, DEVW, KEEPER);
        vm.prank(rec.creatorFeeRecipient);
        FACTORY.transferCreatorFeeRecipient(token, address(r));
        r.bindToken(token);
    }

    function test_fork_curve_harvest_buyback_and_holders() public {
        (SelenFeeRouter r, IPonsFactory.LaunchedToken memory rec) = takeOver(LOC);
        require(rec.phase == 0, "LOC graduated: pick another launch");

        // three people buy on the real curve
        address[3] memory buyers = [address(0x1111), address(0x2222), address(0x3333)];
        uint256[3] memory spend = [uint256(0.05 ether), 0.03 ether, 0.02 ether];
        for (uint256 i; i < 3; ++i) {
            vm.deal(buyers[i], 1 ether);
            vm.prank(buyers[i]);
            ICurveFull(rec.curve).buy{value: spend[i]}(spend[i], 0, buyers[i]);
        }
        uint256 feeBucket = ICurveFull(rec.curve).quoteFeeBalance();
        uint256 taxBucket = ICurveFull(rec.curve).creatorTaxBalance();
        uint256 creator = (feeBucket * 7000) / 10000 + taxBucket;
        emit log_named_uint("creator income on the curve (wei)", creator);

        uint256 fresh = r.harvest();
        emit log_named_uint("harvested", fresh);
        assertApproxEqAbs(fresh, creator, 2, "the router receives the creator's whole income");
        assertEq(r.holderPool(), (fresh * 7) / 37);
        assertEq(r.burnPool(), (fresh * 3) / 37);
        assertEq(DEVW.balance, (fresh * 7) / 37);
        assertEq(MKT.balance + DEVW.balance + r.holderPool() + r.burnPool(), fresh);
        assertEq(ICurveFull(rec.curve).quoteFeeBalance() + ICurveFull(rec.curve).creatorTaxBalance(), 0, "curve swept");

        // buyback on the real curve, tokens straight to the dead address
        vm.warp(block.timestamp + 10);
        uint256 deadBefore = IERC20Min(LOC).balanceOf(DEAD);
        uint256 spendBurn = r.burnPool();
        vm.prank(KEEPER);
        uint256 burned = r.buyback(spendBurn, 1);
        emit log_named_uint("burn: ETH spent", spendBurn);
        emit log_named_uint("burn: tokens burned", burned);
        assertGt(burned, 0);
        assertEq(IERC20Min(LOC).balanceOf(DEAD) - deadBefore, burned);
        assertEq(r.burnPool(), 0);

        _payBuyers(r, buyers);

        // the buyback itself paid the 4% fee, so new fees wait on the curve for the next harvest
        assertGt(ICurveFull(rec.curve).quoteFeeBalance() + ICurveFull(rec.curve).creatorTaxBalance(), 0);
        assertGt(r.harvest(), 0, "the next harvest picks them up");
    }

    function _payBuyers(SelenFeeRouter r, address[3] memory buyers) internal {
        address[] memory h = new address[](3);
        h[0] = buyers[0]; h[1] = buyers[1]; h[2] = buyers[2];   // 0x1111 < 0x2222 < 0x3333
        uint256 budget = r.holderPool();
        uint256 e0 = buyers[0].balance;
        uint256 e2 = buyers[2].balance;
        vm.prank(KEEPER);
        (uint256 paid, uint256 n) = r.distribute(h, 1, budget);
        assertEq(n, 3);
        assertLe(paid, budget);
        assertApproxEqAbs(paid, budget, 3, "only rounding stays behind");
        uint256 got0 = buyers[0].balance - e0;
        uint256 got2 = buyers[2].balance - e2;
        emit log_named_uint("holder 1 got (wei)", got0);
        emit log_named_uint("holder 3 got (wei)", got2);
        assertGt(got0, got2, "the bigger holder gets more");
        assertApproxEqRel(got0 * IERC20Min(LOC).balanceOf(buyers[2]), got2 * IERC20Min(LOC).balanceOf(buyers[0]), 1e12, "pro rata");
    }

    function test_fork_graduated_buyback_through_uniswap_v4() public {
        (SelenFeeRouter r, IPonsFactory.LaunchedToken memory rec) = takeOver(MINT);
        require(rec.phase > 0, "MINT should be graduated");

        // fund the router directly; harvest splits it like any creator income
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(r).call{value: 0.37 ether}("");
        assertTrue(ok);
        r.harvest();
        assertEq(r.burnPool(), 0.03 ether);

        uint256 escrowBefore = IPonsEscrow(ESCROW).balanceOf(address(r));
        uint256 deadBefore = IERC20Min(MINT).balanceOf(DEAD);
        vm.prank(KEEPER);
        uint256 burned = r.buyback(0.03 ether, 1);
        emit log_named_uint("v4 burn: tokens burned for 0.03 ETH", burned);
        assertGt(burned, 0);
        assertEq(IERC20Min(MINT).balanceOf(DEAD) - deadBefore, burned);
        assertEq(address(r).balance, r.holderPool() + r.burnPool(), "no ETH left over from the swap");
        emit log_named_uint("escrow credit from the v4 swap fees (wei)", IPonsEscrow(ESCROW).balanceOf(address(r)) - escrowBefore);
        // whatever Pons credits for that swap is claimed by the next harvest
        r.harvest();
        assertEq(IPonsEscrow(ESCROW).balanceOf(address(r)), 0);
    }
}
