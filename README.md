<p align="center"><img src=".github/banner.jpg" alt="SELEN, the sealed layer for Robinhood Chain" width="100%"></p>

# SELEN

The sealed layer for Robinhood Chain: think, pay, connect and trade without being watched. Live at [selen.network](https://selen.network).

| Product | What it does | Code |
|---|---|---|
| Think | Private AI chat, and an OpenAI-compatible API at `/v1`. Requests only go to zero-data-retention hosts; no chat text is kept. | `server/think.mjs` |
| Pay | Pay in USDG on Robinhood Chain without an account or gas: prepaid API keys, or pay per call with x402 (EIP-3009 authorizations, settled by SELEN's relayer). | `server/pay.mjs`, `server/relayer.mjs` |
| Connect | A private gateway: call any HTTPS API without sending your IP, cookies or browser. Secrets are stored encrypted. | `server/gateway.mjs` |
| Trade | Sealed swap orders on Robinhood Chain. ETH goes into the swap you sealed or back to you. | `contracts/src/SealedSwap.sol`, `server/trade.mjs` |

Contracts on Robinhood Chain (chain id 4663):

- `SealedSwap` [`0xb21D1E91f6dF12757241DA3a4f2C698879E77172`](https://robinhoodchain.blockscout.com/address/0xb21D1E91f6dF12757241DA3a4f2C698879E77172?tab=contract): source verified on Blockscout and Sourcify. Capped at 0.05 ETH per order until an outside audit. Internal review: [`contracts/audit/`](contracts/audit/SealedSwap-internal-review-2026-12-01.md).
- `SelenFeeRouter` [`0x4b448D0560DFb4Ef12eBCeC7195aad9c13Cb1349`](https://robinhoodchain.blockscout.com/address/0x4b448D0560DFb4Ef12eBCeC7195aad9c13Cb1349?tab=contract): the $SELEN creator fee recipient (holders, buyback and burn, marketing, dev team). Source verified on Blockscout and Sourcify. Internal review: [`contracts/audit/`](contracts/audit/SelenFeeRouter-internal-review-2026-12-01.md).

Every claim, with a way to check it yourself: [selen.network/verify](https://selen.network/verify). Who sees what, plainly: [selen.network/docs#security](https://selen.network/docs#security).

$SELEN fees: every trade pays 4%; Pons keeps 0.3% and the 3.7% creator fee goes to `SelenFeeRouter` (`contracts/src/SelenFeeRouter.sol`), which splits it in fixed parts of 37: holders 7 (paid in ETH, checked every 30 minutes), burn 3 (buyback and burn, checked every 10 minutes), marketing 20, dev team 7. A burn or payout goes out once its gas is at most 5% of it; the keeper's gas is paid by the team, never from the pools. Live at [selen.network/transparency](https://selen.network/transparency).

Roadmap, no dates: more chains for Private Swap and the app (Base, Arbitrum, Elysium, Arc, Solana and more), sealed orders for the stock tokens on Robinhood Chain, sealed limit orders, holder perks, an outside audit of Private Swap and a bug bounty, then an SDK for agents that pay privately and more ways to pay. See [selen.network/#roadmap](https://selen.network/#roadmap).

## Run it

One Node.js program serves the site, the app and the four services.

```
npm install
npm start          # http://127.0.0.1:9310
```

| Variable | What |
|---|---|
| `OPENROUTER_API_KEY` | turns Think on |
| `THINK_PER_IP`, `THINK_PER_KEY`, `THINK_DAILY_USD` | free messages per visitor, free calls per key, the daily free pool |
| `TRADE_CONTRACT`, `TRADE_RELAYER_KEY_FILE`, `TRADE_RPC` | the SealedSwap address, the relayer key (also used by Pay), the Robinhood Chain RPC |
| `PAY=0`, `PAY_MARKUP` | switch Pay off; the price over the model host's (default 1.25) |
| `DATA_DIR` | where keys, routes and counts are kept (never prompts) |

| Path | What |
|---|---|
| `server/` | Think, Pay, Connect, the Trade relayer and the shared relayer queue |
| `contracts/` | `SealedSwap.sol` (Private Swap) and `SelenFeeRouter.sol` ($SELEN fees), Foundry tests, the internal reviews |
| `public/` | the site: landing, the app (`/dashboard`), docs, whitepaper, verify, transparency |
| `tools/` | tests and deploy scripts below |

## Tests

```
node --env-file-if-exists=.env tools/pay-fork-test.mjs   # Pay with real USDG on a fork of Robinhood Chain (needs anvil): 15 checks
cd contracts && forge install --no-git foundry-rs/forge-std
forge test --match-contract SealedSwapFuzzTest
forge test --match-contract SealedSwapInvariantTest
forge test --match-contract SealedSwapForkTest --fork-url robinhood
forge test --match-contract SelenFeeRouterTest
forge test --match-contract SelenFeeRouterForkTest --fork-url robinhood
```

License: BSD-3-Clause.
