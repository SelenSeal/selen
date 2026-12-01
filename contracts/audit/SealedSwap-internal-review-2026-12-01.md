# SealedSwap: internal security review

**Date:** 1 December 2026
**Reviewed by:** the SELEN team. This is an internal review, not an audit by an independent firm.
**Contract:** `SealedSwap` on Robinhood Chain (chain id 4663), `0xb21D1E91f6dF12757241DA3a4f2C698879E77172`
**Source:** `contracts/src/SealedSwap.sol`, 155 lines, sha256 `6205090a0fe90e026557e64b7b91f009ec32716c80b73b5ea08e0c4dd9fe5dd0`
**Compiler:** solc 0.8.28, optimizer on (2000 runs), EVM cancun
**Runtime code keccak:** `0x4a1dfb5401c34d403dc461d95d4827c8922256efbad101129dbb3cc60b41c4fc`

## Verified source

- Robinhood Chain explorer (Blockscout): full match. https://robinhoodchain.blockscout.com/address/0xb21D1E91f6dF12757241DA3a4f2C698879E77172?tab=contract
- Sourcify: exact match. https://repo.sourcify.dev/4663/0xb21D1E91f6dF12757241DA3a4f2C698879E77172

## What the contract does

1. A user places an order: ETH plus a seal, which is `keccak256(abi.encode(owner, tokenOut, fee, minOut, payout, salt))` with a random 32-byte salt. While the order waits, the chain shows only the amount and the hash.
2. The SELEN relayer fills the order. It reveals the details, and the contract swaps the ETH on Uniswap v3 (SwapRouter02) with `amountOutMinimum = minOut` and `recipient = payout`.
3. The owner can take the ETH back at any time. Once the order has expired, anyone can trigger the refund, but the ETH always goes to the owner.
4. Limits:
   - At most 0.05 ETH per order.
   - Orders expire between 1 minute and 7 days after they are placed.
   - The owner can pause new orders. Pausing never blocks fills or refunds.

## How it was reviewed

- **Manual review**, line by line. It covered:
  - access control, reentrancy, and checks-effects-interactions order;
  - how the seal is built and what it binds;
  - the expiry windows and every path out for held ETH;
  - the router integration, ownership, and the `receive` guard.
- **Static analysis:** `forge lint` (Foundry 1.7.1). The only warnings were four `block-timestamp` notes; see I-3.
- **Tests:** 27 in total, all passing.
  - 8 tests on a fork of Robinhood Chain mainnet, against the real SwapRouter02 and the WETH/USDG pool.
  - 17 property tests, 9 of them fuzz tests with 5,000 random runs each. They check that:
    - every field of the seal is bound;
    - the payout always receives at least the minimum;
    - only the relayer can fill;
    - a refund always reaches the owner, and only the owner can trigger it before expiry;
    - no order can be filled after it expires, or closed twice;
    - an owner trying reentrancy is paid exactly once;
    - the cap and the expiry window are enforced;
    - pausing blocks new orders but not fills or refunds;
    - only the owner can change settings, and ownership moves in two steps;
    - plain ETH transfers are refused.
  - 2 invariants, each over 512 runs of 80 random place, fill, refund and time-skip calls by several users (40,960 calls each):
    - the contract always holds exactly the ETH of its open orders;
    - every order closes at most once.

Test files: `contracts/test/SealedSwap.t.sol` (fork tests) and `contracts/test/SealedSwapFuzz.t.sol` (fuzz and invariant tests).

To run them yourself (Foundry 1.7; `foundry.toml` already sets 5,000 fuzz runs and 512 invariant runs of depth 80):

```
cd contracts
forge install --no-git foundry-rs/forge-std
forge test --match-contract SealedSwapFuzzTest                         # 17 property tests
forge test --match-contract SealedSwapInvariantTest                    # 2 invariants
forge test --match-contract SealedSwapForkTest --fork-url robinhood    # 8 fork tests
```

## Findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| — | Critical / High / Medium | None found | — |
| L-1 | Low | An owner wallet that refuses ETH cannot be refunded (`SendFailed`). Before expiry the relayer can still fill the order. After expiry the ETH stays in the contract. This only affects contract wallets that reject plain ETH. | Accepted. Covered by `test_owner_that_refuses_eth_cannot_be_refunded`. A future version can let the owner name a refund address. |
| L-2 | Low | The relayer is trusted on timing. It decides when to fill, inside the price limit the user sealed. A dishonest relayer could fill at the worst price the user allowed, or not fill at all. It can never change the token, the minimum or the payout address, and it can never keep the ETH. | By design. The app defaults to 1% slippage, and the user can refund at any time. |
| I-1 | Info | `transferOwnership` emits no event. Only `acceptOwnership` does. | Accepted. |
| I-2 | Info | The constructor and `setSettings` do not reject the zero address for the relayer. A zero relayer stops fills, but refunds keep working. | Accepted. Owner-only. |
| I-3 | Info | `block.timestamp` is used for expiry. Sequencer timestamps can drift by seconds, which does not matter for windows of 1 minute to 7 days. | Accepted. |
| I-4 | Info | The relayer sees an order's details when it fills it, and the fill transaction makes them public. The seal hides the order only while it waits. | By design. This is stated on the site. |

## Conclusion

No critical, high or medium issues were found.
- ETH held by the contract can only go into the swap the user sealed, or back to the user.
- The 0.05 ETH cap per order stays in place until an independent audit is done.
