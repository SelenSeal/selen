// The team's relayer on Robinhood Chain: one hot wallet that fills Private Swap orders and settles Pay authorizations
// (it pays the gas, users never do). Every transaction it sends goes through one queue, so two services can never
// pick the same nonce. The key file is TRADE_RELAYER_KEY_FILE (default ~/.config/selen/bridge-operator.key).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { JsonRpcProvider, Wallet, NonceManager } from "ethers";

export const CHAIN_ID = 4663;
export const RPC = process.env.TRADE_RPC || "https://rpc.mainnet.chain.robinhood.com";

let cached = null;
export function relayer() {
  if (cached) return cached;
  // no response cache: two relayer transactions in a row must each see the latest nonce
  const provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true, cacheTimeout: -1 });
  let wallet = null;
  try {
    const raw = readFileSync(process.env.TRADE_RELAYER_KEY_FILE || join(homedir(), ".config", "selen", "bridge-operator.key"), "utf8");
    const k = raw.match(/(0x)?[0-9a-fA-F]{64}/)?.[0];
    if (k) wallet = new Wallet(k.startsWith("0x") ? k : "0x" + k, provider);
  } catch {}
  // nonces counted here (the RPC can lag a block behind); after any failure they are read from the chain again
  const signer = wallet ? new NonceManager(wallet) : null;
  let queue = Promise.resolve();
  /** Run fn(signer) alone: the next relayer transaction starts only after this one is broadcast (not mined). */
  const exclusive = (fn) => {
    const run = queue.then(() => fn(signer)).catch((e) => { signer?.reset(); throw e; });
    queue = run.then(() => {}, () => {});
    return run;
  };
  cached = { provider, wallet, address: wallet?.address || null, exclusive };
  return cached;
}
