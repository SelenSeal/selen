# SelenFeeRouter: internal security review

**Date:** 1 December 2026
**Reviewed by:** the SELEN team. This is an internal review, not an audit by an independent firm.
**Contract:** `SelenFeeRouter`, the Pons creator fee recipient of $SELEN on Robinhood Chain (chain id 4663). The deployed address is published on selen.network/transparency.
**Source:** `contracts/src/SelenFeeRouter.sol`, 466 lines, sha256 `7c73348f57e9ce6d277c2bd2a744a40cdc3f497f02ee8a83c7fa95b771ee44da`
**Compiler:** solc 0.8.28, optimizer on (2000 runs), EVM cancun

## What the contract does

Every $SELEN trade on Pons pays 4%. Pons keeps 0.3% and credits the creator 3.7% (its 70% of the 1% trade fee plus the 3% creator tax) in ETH, before and after graduation. $SELEN is launched with this contract as its `creatorFeeRecipient` and with Pons' own buyback off.

1. `harvest()`, callable by anyone, sweeps the curve's fees into the Pons escrow (before graduation), claims the escrow, and splits everything new in fixed parts of 37:
   - holders 7: kept in the holder pool;
   - burn 3: kept in the burn pool;
   - marketing 20 and dev team 7: sent to those two wallets at once. A payout that a wallet refuses waits in `owed` for that wallet to claim.
2. `buyback(amount, minTokensOut)`, keeper only, spends up to 1 ETH of the burn pool on $SELEN: on the Pons curve before graduation, through the Uniswap v4 PoolManager (with the Pons hook) after it. Every token bought goes straight to `0x…dEaD`.
3. `distribute(holders, minBalance, budget)`, keeper only, pays `budget` from the holder pool to a sorted list of holders, pro rata to the $SELEN each holds at that moment. A holder below `minBalance`, an excluded wallet or a wallet that refuses ETH gets nothing, and its share stays in the pool.

The off-chain keeper (part of the SELEN bot service, which is not published) runs both on the clock: buyback checks every 10 minutes, holder payout checks every 30 minutes to wallets worth $25 or more at that check and the previous one. A buyback or payout goes out only when its gas is at most 5% of the amount; the keeper's gas is paid by the team, never from the pools. Until then the pool waits and grows.

## How it was reviewed

- **Manual review**, line by line:
  - every path ETH can leave the contract;
  - access control and the two-step admin;
  - reentrancy, using a guard on every state-changing entry point;
  - the escrow claim and the accounting of "new" ETH (`balance - holderPool - burnPool - owedTotal`);
  - the v4 unlock callback and its `BalanceDelta` decoding;
  - payout gas limits and the duplicate check (sorted list);
  - the fee role timelock.
- **Static analysis:** `forge lint` (Foundry 1.7.1). One `block-timestamp` note (the 7-day timelock; seconds of drift do not matter) and seven `unsafe-typecast` notes, all in the v4 callback, where a `BalanceDelta` is two packed int128 values by design and the amounts are bounded by the 1 ETH buyback cap. See I-6.
- **Tests:**
  - 23 unit tests, 2 of them fuzz tests with 5,000 random runs each, against stand-ins for Pons, its escrow and the v4 PoolManager etched at the real addresses. They check that:
    - the split is exact and every wei is accounted;
    - ETH sent directly is split too;
    - a refused team payout waits as owed and is never split twice;
    - buybacks before and after graduation burn what they buy, within the pool and the 1 ETH cap, and slippage reverts;
    - payouts are pro rata and never exceed the budget;
    - holders below the minimum, excluded or built-in wallets, and holders who sold out get nothing;
    - a refused share stays in the pool;
    - unsorted lists and duplicates are rejected;
    - nobody can take the pools or $SELEN;
    - the fee role moves only after 7 days and can be cancelled;
    - the admin hands over in two steps.
  - 2 tests on a fork of Robinhood Chain mainnet against the real Pons factory, curve and escrow and the real Uniswap v4 PoolManager and Pons hook:
    - **A live curve launch:** three wallets buy, harvest receives exactly the creator's income (to 1 wei) and splits it, a buyback on the real curve burns, and the three holders are paid pro rata.
    - **A graduated launch:** a buyback through the real v4 pool burns, and no ETH is left over from the swap.
  - 1 end-to-end run of the real keeper on an anvil fork (10 checks):
    - the router takes over a real launch's fee role;
    - the first tick burns and only notes holders;
    - the second tick burns again and pays the three holders who qualified at two checks in a row, by size;
    - `fees.json` fills all four columns and the log;
    - the burn and holder-reward posts are produced.

Test files: `contracts/test/SelenFeeRouter.t.sol` (unit and fuzz) and `contracts/test/SelenFeeRouter.fork.t.sol` (fork).

## Findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| — | Critical / High / Medium | None found | — |
| L-1 | Low | The keeper is trusted to choose who is in each payout list and the `minBalance`. It can only pay addresses that hold at least `minBalance` $SELEN at that moment, by their live balances, so it can never send the holder pool anywhere else. A stolen keeper key could still leave some holders out, or favour wallets it controls that hold $SELEN. | Accepted. The admin can replace the keeper at any time. Every payout is an on-chain event shown on /transparency, and the selection rules are public. |
| L-2 | Low | The keeper sets `minTokensOut` for each buyback. It uses 97% of a simulation made just before the trade. A stolen key could set it to 1 and let the buyback be sandwiched. | Accepted. Each buyback is capped at 1 ETH, and the buys are small and frequent. |
| L-3 | Low | The admin can change the keeper and the marketing and dev wallets, exclude wallets from payouts, and move the Pons fee role (future fees) after a 7-day public notice. It cannot change the parts, withdraw either pool, or take $SELEN. | Accepted. Every change is an event. |
| I-1 | Info | Payout amounts use live balances inside each batch. The keeper sizes batch budgets from its snapshot, so a holder who sells between snapshot and payout only changes how that batch is shared. | By design. |
| I-2 | Info | Rounding dust (at most a few wei per payout) stays in the pools for the next round. | By design. |
| I-3 | Info | Payouts and team pushes forward 30,000 gas. A wallet that needs more, or refuses ETH, is skipped. For holders the share stays in the pool; for the team wallets it waits in `owed`. | By design. |
| I-4 | Info | After graduation, Pons keeps the creator's swap fees in its hook until Pons' operator sweeps them into the escrow. On the fork, a v4 swap credited nothing at once. Each harvest claims whatever the escrow holds. | Noted. |
| I-5 | Info | Pons charges a snipe tax in the first 3 seconds after launch. The keeper's first buyback comes at least minutes later. | Noted. |
| I-6 | Info | The v4 callback casts the packed `BalanceDelta` to two int128 values and the amounts back to uint256. This is the documented v4 layout. Amounts are bounded by the 1 ETH cap and checked for sign before use. | Reviewed. |

## Conclusion

No critical, high or medium issues were found.
- ETH in the holder pool can only go to $SELEN holders.
- ETH in the burn pool can only go into a buy whose tokens are sent to the dead address.
- The marketing and dev parts can only go to those two wallets.
- The admin cannot change the parts or withdraw the pools.

To run the tests yourself (Foundry 1.7):

```
cd contracts
forge install --no-git foundry-rs/forge-std
forge test --match-contract SelenFeeRouterTest                                    # 23 unit and fuzz tests
forge test --match-contract SelenFeeRouterForkTest --fork-url robinhood           # 2 on a fork, real Pons and Uniswap v4
```
