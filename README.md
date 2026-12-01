<p align="center"><img src=".github/banner.jpg" alt="SELEN, the sealed layer for Robinhood Chain" width="100%"></p>

# SELEN

Private proof-of-work chain. Every transfer hides sender (ring of 16, MLSAG), receiver (one-time keys; ML-KEM-768 capsules on `selenq1` addresses) and amount (Pedersen commitments + 48-bit range proofs). Argon2id proof of work, no trusted setup, no block signers.

SELEN is the sealed layer for Robinhood Chain. Live at [selen.network](https://selen.network):

| Product | What it does | Code |
|---|---|---|
| Think | Private AI chat, and an OpenAI-compatible API at `/v1`. Requests only go to zero-data-retention hosts; no chat text is kept. | `server/think.mjs` |
| Pay | Sealed transfers on the SELEN testnet, checkable in the browser from the explorer. | `lib/`, `server/` |
| Connect | A private gateway: call any HTTPS API without sending your IP, cookies or browser. Secrets are stored encrypted. | `server/gateway.mjs` |
| Trade | Sealed swap orders on Robinhood Chain. ETH goes into the swap you sealed or back to you. | `contracts/src/SealedSwap.sol`, `server/trade.mjs` |

Contracts on Robinhood Chain (chain id 4663):

- `SealedSwap` [`0xb21D1E91f6dF12757241DA3a4f2C698879E77172`](https://robinhoodchain.blockscout.com/address/0xb21D1E91f6dF12757241DA3a4f2C698879E77172?tab=contract): source verified on Blockscout and Sourcify. Capped at 0.05 ETH per order until an outside audit. Internal review: [`contracts/audit/`](contracts/audit/SealedSwap-internal-review-2026-12-01.md).
- `SelenFeeRouter` [`0x4b448D0560DFb4Ef12eBCeC7195aad9c13Cb1349`](https://robinhoodchain.blockscout.com/address/0x4b448D0560DFb4Ef12eBCeC7195aad9c13Cb1349?tab=contract): the $SELEN creator fee recipient (holders, buyback and burn, marketing, dev team). Source verified on Blockscout and Sourcify. Internal review: [`contracts/audit/`](contracts/audit/SelenFeeRouter-internal-review-2026-12-01.md).
- `SelenBridge` [`0x7Fb1acBF8E9D023C346f207aed8BfeFd70e10515`](https://repo.sourcify.dev/4663/0x7Fb1acBF8E9D023C346f207aed8BfeFd70e10515): exact match on Sourcify, paused until Mainnet Beta.

Every claim, with a way to check it yourself: [selen.network/verify](https://selen.network/verify).

$SELEN fees: every trade pays 4%; Pons keeps 0.3% and the 3.7% creator fee goes to `SelenFeeRouter` (`contracts/src/SelenFeeRouter.sol`), which splits it in fixed parts of 37: holders 7 (paid in ETH, checked every 30 minutes), burn 3 (buyback and burn, checked every 10 minutes), marketing 20, dev team 7. A burn or payout goes out once its gas is at most 5% of it; the keeper's gas is paid by the team, never from the pools. Live at [selen.network/transparency](https://selen.network/transparency).

Roadmap, no dates: more chains for Private Swap and the app (Base, Arbitrum, Elysium, Arc, Solana and more), sealed orders for the stock tokens on Robinhood Chain, sealed limit orders, holder perks, an outside audit of Private Swap and a bug bounty, then view keys, an SDK for agents that pay privately, Mainnet Beta (the bridge opens), Perigee (hash-based spend proofs) and mainnet. See [selen.network/#roadmap](https://selen.network/#roadmap).

One Node.js program is the node, explorer, browser wallet, faucet, miner and the products above.

```
npm install
npm start                                  # http://127.0.0.1:9310 — own chain + built-in miner + faucet
PEER=https://selen.network npm start      # follow a public node, verify every block locally
node tools/miner.mjs --node <url> --address <selen address> --threads 4
```

| Path | What |
|---|---|
| `lib/crypto.mjs` | ristretto255, keys/addresses, one-time outputs, ML-KEM-768, MLSAG, range proofs |
| `lib/tx.mjs` | wire format, canonical encoding, build + verify transfers, block headers |
| `lib/chain.mjs` | SQLite chain state, consensus rules, LWMA difficulty, mempool, rollback |
| `lib/params.mjs` | network profiles (testnet, beta), assets, emission, amount formatting |
| `server/` | HTTP API, built-in miner, node wallets (faucet, bridge), bridge service, peer sync, Think, Connect, the Trade relayer |
| `contracts/` | `SealedSwap.sol` (Private Swap), `SelenFeeRouter.sol` ($SELEN fees) and `SelenBridge.sol` (Robinhood Chain side of the bridge), Foundry tests, the internal review |
| `public/` | site: landing, the app (`/dashboard`), explorer, wallet, mine, docs, whitepaper, verify |
| `tools/` | `build.mjs` (browser bundle), `genesis.mjs` (multi-asset reserve), `miner.mjs`, tests below |

## Networks

`NETWORK=testnet` (default) is the public testnet: one asset, tSELEN, v1 transactions.

`NETWORK=beta` adds bridged assets next to SELEN (today: USDG). Every output names its asset in the clear while its
amount and receiver stay sealed. A transfer moves one asset: its ring members, outputs and fee are all of that asset,
and decoys are drawn from that asset's own outputs. The coinbase pays one output per asset it collected fees in. The
reserves a bridge releases from sit in the genesis block with public amounts.

```
node tools/genesis.mjs beta --to faucet --selen 1000000 --usdg 1000000 --split 64   # writes config/genesis-beta.json
NETWORK=beta PORT=9311 npm start                                                     # keeps its chain in data-beta/
```

## Bridge (Robinhood Chain ⇄ SELEN)

`contracts/src/SelenBridge.sol` holds what is locked on Robinhood Chain. `lock(token, amount, dest)` takes the
tokens (`dest` = sha256 of the receiving SELEN address); the node's bridge service (`server/bridge.mjs`, run with
`NETWORK=beta BRIDGE=1`) pays the same amount out of the reserve as a sealed output on SELEN. Coins come back by
sending them to the bridge's SELEN address with a sealed memo naming the Robinhood address; after the SELEN
confirmations the service calls `release`, which the contract allows once per SELEN reference, never above what is
locked, and within a per-token daily limit. The contract owner has no way to move locked funds. `/bridge` is the page.

```
(cd contracts && forge install foundry-rs/forge-std --no-git)                  # once
(cd contracts && forge test)                                                   # unit + fuzz
(cd contracts && forge test --match-contract Fork --fork-url https://robinhood-rpc.publicnode.com)   # real USDG
node tools/bridge-e2e.mjs                                                      # anvil + node, both directions, restart
node tools/bridge-ui-test.mjs                                                  # the /bridge page with an injected wallet
```

Bridge environment: `BRIDGE_RPC`, `BRIDGE_CONTRACT`, `BRIDGE_START_BLOCK`, `BRIDGE_TOKENS` (comma list),
`BRIDGE_OPERATOR_KEY_FILE`, `BRIDGE_SEED_FILE`, `BRIDGE_RH_CONFIRMATIONS`, `BRIDGE_POLL_MS`, `GENESIS_FILE`.

## Tests

Private Swap, 27 tests (`foundry.toml` sets 5,000 fuzz runs and 512 invariant runs of depth 80):

```
(cd contracts && forge install foundry-rs/forge-std --no-git)                                    # once
(cd contracts && forge test --match-contract SealedSwapFuzzTest)                                 # 17 property tests
(cd contracts && forge test --match-contract SealedSwapInvariantTest)                            # 2 invariants
(cd contracts && forge test --match-contract SealedSwapForkTest --fork-url robinhood)            # 8 on a fork, real Uniswap router
(cd contracts && forge test --match-contract SelenFeeRouterTest)                                 # 23 unit and fuzz tests
(cd contracts && forge test --match-contract SelenFeeRouterForkTest --fork-url robinhood)        # 2 on a fork, real Pons and Uniswap v4
```

`npm test` (crypto, transfers, multi-asset rules) · `node tools/faucet-test.mjs` (end-to-end on a
running node) · `node tools/ui-test.mjs` and `node tools/send-ui-test.mjs` (real browser) ·
`node tools/beta-ui-test.mjs` (beta: faucet USDG, private USDG transfer, explorer verify) · `WORK=1 node tools/crawl.mjs`.

Environment: `NETWORK`, `PORT`, `DATA_DIR`, `PUBLIC=1` (hide `/_*` work pages), `TRUST_PROXY=1` (behind a proxy), `MINER=0`,
`MINER_THREADS`, `MINER_DUTY`, `MINER_ADDRESS`, `FAUCET=0`, `FAUCET_SEED_FILE` (default `~/.config/selen/faucet.seed`),
`PEER`.

Testnet. tSELEN has no value. No outside audit yet: see [selen.network/verify](https://selen.network/verify) for what has and has not been reviewed. BSD-3-Clause, see `LICENSE`.
