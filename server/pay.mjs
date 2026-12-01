// SELEN Pay: pay for Think (and later Connect) with USDG on Robinhood Chain, without an account and without gas.
//
// Two ways, both on x402 (HTTP 402 + an EIP-3009 transferWithAuthorization the user signs; SELEN's relayer submits it
// and pays the gas):
//   - prepaid keys: POST /v1/keys {amount_usd} deposits USDG and returns an API key once; the paying wallet owns it.
//     Each call takes its real cost from the balance. POST /v1/keys/topup adds to it, DELETE /v1/keys/me closes it and
//     sends what is left back to the owner.
//   - pay per call: a /v1/chat/completions call without a key answers 402 with a price ceiling; resend it with the
//     signed payment and it is served after the payment settles. Unused money of a cent or more comes back.
// Prices: the model host's own price for the tokens used (OpenRouter's reported cost), plus PAY_MARKUP (default 25%).
// Kept here: per key a hash of the key, the owner wallet, balance and totals; a ledger of deposits, charges and refunds
// (amounts, times, transaction hashes). Never a prompt or an answer.
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { Contract, Signature, TypedDataEncoder, verifyTypedData, getAddress, isAddress, hexlify } from "ethers";
import { relayer, CHAIN_ID } from "./relayer.mjs";

export const USDG = { address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6, symbol: "USDG", name: "Global Dollar", version: "1" };
export const NETWORK = `eip155:${CHAIN_ID}`;
const DOMAIN = { name: USDG.name, version: USDG.version, chainId: CHAIN_ID, verifyingContract: USDG.address };
const TYPES = { TransferWithAuthorization: [
  { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
] };
const ERC20 = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function authorizationState(address,bytes32) view returns (bool)",
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
];
export const MIN_CALL = 10_000n; //       $0.01: one settlement costs the relayer gas, so no call is priced lower
export const MIN_DEPOSIT = 1_000_000n; // $1
export const MAX_DEPOSIT = 500_000_000n; // $500 per deposit in this beta
const REFUND_MIN = 10_000n; //           unused per-call money is sent back from one cent up

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s) => JSON.parse(Buffer.from(String(s), "base64").toString("utf8"));
export const usd = (micro) => (Number(micro) / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, ".00");

export function createPay({ dataDir, log = console.log, rpcRelayer = relayer() }) {
  const R = rpcRelayer;
  const MARKUP = Number(process.env.PAY_MARKUP || 1.25);
  const ON = !!R.wallet && process.env.PAY !== "0";
  const payTo = R.address;
  const token = new Contract(USDG.address, ERC20, R.provider);
  const keysFile = join(dataDir, "pay-keys.json"), ledgerFile = join(dataDir, "pay-ledger.jsonl");
  let keys = {}; // sha256(key) -> { at, owner, bal, paid, spent, refunded, closed }
  const loaded = readFile(keysFile, "utf8").then((t) => { keys = JSON.parse(t); }).catch(() => {});
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => writeFile(keysFile, JSON.stringify(keys), { mode: 0o600 }).catch((e) => log("[pay] save", e.message)), 300); };
  const ledger = (row) => appendFile(ledgerFile, JSON.stringify({ t: Math.floor(Date.now() / 1000), ...row }) + "\n", { mode: 0o600 }).catch(() => {});
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  const usedNonces = new Set(); // this process; the token keeps its own record on chain as well

  // ---------- prices (USD per token, from OpenRouter's public model list), refreshed hourly ----------
  let prices = new Map(), pricesAt = 0;
  async function price(model) {
    if (Date.now() - pricesAt > 3600_000 || !prices.has(model)) {
      try {
        const j = await (await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(15_000) })).json();
        prices = new Map(j.data.map((m) => [m.id, { in: Number(m.pricing?.prompt || 0), out: Number(m.pricing?.completion || 0) }]));
        pricesAt = Date.now();
      } catch (e) { log("[pay] prices", e.message); }
    }
    const p = prices.get(model);
    if (!p) throw Object.assign(new Error("no price for this model right now"), { status: 503 });
    return p;
  }
  /** Worst case for one call, in USDG units: every input character counted as a token, plus max_tokens out. */
  async function ceiling(model, inputChars, maxTokens) {
    const p = await price(model);
    const usdMax = (inputChars * p.in + maxTokens * p.out) * MARKUP;
    const micro = BigInt(Math.ceil(usdMax * 1e6));
    return micro < MIN_CALL ? MIN_CALL : micro;
  }
  /** USD per million tokens, SELEN's price (the host's plus the markup), for the models given. */
  async function priceTable(models) {
    const out = {};
    for (const m of models) { try { const p = await price(m); out[m] = { inPerM: +(p.in * 1e6 * MARKUP).toFixed(4), outPerM: +(p.out * 1e6 * MARKUP).toFixed(4) }; } catch {} }
    return out;
  }
  /** What a finished call costs, in USDG units, from the host's reported cost. */
  const costOf = (hostUsd) => BigInt(Math.ceil((Number(hostUsd) || 0) * MARKUP * 1e6));

  // ---------- x402 ----------
  const requirement = (amount, resource, description) => ({
    x402Version: 2,
    resource: { url: resource, description, mimeType: "application/json" },
    accepts: [{ scheme: "exact", network: NETWORK, amount: amount.toString(), asset: USDG.address, payTo, maxTimeoutSeconds: 300, extra: { name: USDG.name, version: USDG.version } }],
  });
  function ask402(res, amount, resource, description, error = "payment required") {
    const r = { ...requirement(amount, resource, description), error };
    res.writeHead(402, {
      "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*",
      "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE", "payment-required": b64(r),
    });
    res.end(JSON.stringify({ error: { message: `${description}: ${usd(amount)} USDG on Robinhood Chain. Sign the PAYMENT-REQUIRED terms and send them back in a PAYMENT-SIGNATURE header.`, type: "payment_required", code: "payment_required" }, ...r }));
    return true;
  }
  const paymentHeader = (req) => req.headers["payment-signature"] || req.headers["x-payment"] || "";

  /** Check a signed payment against the exact amount, then settle it on chain. Returns { from, tx } or throws. */
  async function settle(header, amount) {
    if (!ON) throw Object.assign(new Error("Pay is not switched on on this node"), { status: 503 });
    let p;
    try { p = unb64(header); } catch { throw Object.assign(new Error("PAYMENT-SIGNATURE is not base64 JSON"), { status: 400, code: "invalid_payment" }); }
    const acc = p.accepted || p.paymentRequirements || {};
    const a = p.payload?.authorization, sig = p.payload?.signature;
    if ((p.scheme || acc.scheme || "exact") !== "exact" || (acc.network && acc.network !== NETWORK)) throw Object.assign(new Error("only the exact scheme on Robinhood Chain (eip155:4663) is accepted"), { status: 402, code: "terms_mismatch" });
    if (!a || !sig) throw Object.assign(new Error("payload.authorization and payload.signature are required"), { status: 400, code: "invalid_payment" });
    if (!isAddress(a.from) || !isAddress(a.to) || getAddress(a.to) !== payTo) throw Object.assign(new Error(`pay to ${payTo}`), { status: 402, code: "terms_mismatch" });
    const value = BigInt(a.value), now = Math.floor(Date.now() / 1000);
    if (value !== amount) throw Object.assign(new Error(`the amount must be exactly ${amount} (${usd(amount)} USDG)`), { status: 402, code: "terms_mismatch" });
    if (Number(a.validAfter) > now || Number(a.validBefore) < now + 30) throw Object.assign(new Error("the authorization is not valid right now (validAfter / validBefore)"), { status: 402, code: "terms_mismatch" });
    if (!/^0x[0-9a-fA-F]{64}$/.test(a.nonce)) throw Object.assign(new Error("nonce must be 32 bytes hex"), { status: 400, code: "invalid_payment" });
    const msg = { from: getAddress(a.from), to: payTo, value, validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore), nonce: a.nonce };
    if (verifyTypedData(DOMAIN, TYPES, msg, sig).toLowerCase() !== msg.from.toLowerCase()) throw Object.assign(new Error("the signature does not match the payer"), { status: 402, code: "invalid_signature" });
    const nk = `${msg.from}:${a.nonce}`.toLowerCase();
    if (usedNonces.has(nk) || (await token.authorizationState(msg.from, a.nonce))) throw Object.assign(new Error("this payment was already used"), { status: 402, code: "payment_replayed" });
    if ((await token.balanceOf(msg.from)) < value) throw Object.assign(new Error("the payer does not hold enough USDG"), { status: 402, code: "insufficient_funds" });
    usedNonces.add(nk);
    const s = Signature.from(sig);
    try {
      const tx = await R.exclusive((w) => token.connect(w).transferWithAuthorization(msg.from, payTo, value, msg.validAfter, msg.validBefore, a.nonce, s.v, s.r, s.s));
      const rc = await tx.wait(1, 60_000);
      if (rc.status !== 1) throw new Error("the transfer reverted");
      return { from: msg.from, tx: tx.hash };
    } catch (e) {
      usedNonces.delete(nk);
      throw Object.assign(new Error(`settlement failed: ${e.shortMessage || e.message}`), { status: 402, code: "settlement_failed" });
    }
  }
  const paidHeader = (res, s) => res.setHeader("payment-response", b64({ success: true, transaction: s.tx, network: NETWORK, payer: s.from }));

  async function refund(to, amount, why) {
    const tx = await R.exclusive((w) => token.connect(w).transfer(to, amount));
    ledger({ kind: "refund", to, usd: usd(amount), why, tx: tx.hash });
    return tx.hash;
  }

  // ---------- keys ----------
  const keyOf = (req) => String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const account = (kh) => { const k = keys[kh]; return k && !k.closed ? k : null; };
  /** Hold the worst case on a funded key before a call. Returns a release function taking the real cost. */
  function hold(kh, max) {
    const k = account(kh);
    if (!k || BigInt(k.bal) - BigInt(k.held || 0) < max) return null;
    k.held = (BigInt(k.held || 0) + max).toString();
    let done = false;
    return (cost) => {
      if (done) return; done = true;
      const c = cost > max ? max : cost;
      k.held = (BigInt(k.held) - max).toString();
      k.bal = (BigInt(k.bal) - c).toString();
      k.spent = (BigInt(k.spent || 0) + c).toString();
      k.calls = (k.calls || 0) + 1;
      save();
      if (c > 0n) ledger({ kind: "charge", key: kh.slice(0, 8), usd: usd(c) });
    };
  }

  const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE" }); res.end(JSON.stringify(obj)); return true; };
  const fail = (res, code, message, c = "invalid_request_error") => send(res, code, { error: { message, type: c, code: c } });
  async function body(req) { let n = 0; const parts = []; for await (const c of req) { n += c.length; if (n > 20_000) throw Object.assign(new Error("too large"), { status: 413 }); parts.push(c); } try { return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); } catch { throw Object.assign(new Error("body must be JSON"), { status: 400 }); } }
  const amountOf = (b) => {
    const n = Number(b.amount_usd);
    if (!Number.isFinite(n)) throw Object.assign(new Error("amount_usd is required (USD, for example 5)"), { status: 400 });
    const micro = BigInt(Math.round(n * 1e6));
    if (micro < MIN_DEPOSIT || micro > MAX_DEPOSIT) throw Object.assign(new Error(`amount_usd between ${usd(MIN_DEPOSIT)} and ${usd(MAX_DEPOSIT)}`), { status: 400 });
    return micro;
  };
  const view = (kh) => { const k = keys[kh]; return { balance_usd: usd(BigInt(k.bal) - BigInt(k.held || 0)), spent_usd: usd(k.spent || 0), deposited_usd: usd(k.paid || 0), calls: k.calls || 0, owner: k.owner, created: new Date(k.at).toISOString(), closed: !!k.closed }; };

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!(p === "/.well-known/x402" || p === "/api/pay" || p.startsWith("/v1/keys"))) return false;
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, payment-signature, x-payment", "access-control-allow-methods": "GET,POST,DELETE", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE" }).end();
      return true;
    }
    await loaded;
    try {
      if (p === "/api/pay" && req.method === "GET") {
        return send(res, 200, { on: ON, network: NETWORK, chainId: CHAIN_ID, asset: USDG, payTo, markup: MARKUP, minCallUsd: usd(MIN_CALL), minDepositUsd: usd(MIN_DEPOSIT), maxDepositUsd: usd(MAX_DEPOSIT), refundFromUsd: usd(REFUND_MIN), explorer: "https://robinhoodchain.blockscout.com" });
      }
      if (p === "/.well-known/x402" && req.method === "GET") {
        return send(res, 200, { x402Version: 2, network: NETWORK, asset: USDG.address, payTo, resources: [
          { method: "POST", path: "/v1/chat/completions", price: "model price × tokens, ceiling quoted in the 402", note: "send without an API key" },
          { method: "POST", path: "/v1/keys", price: "amount_usd you choose", note: "returns a prepaid API key" },
          { method: "POST", path: "/v1/keys/topup", price: "amount_usd you choose", note: "with Authorization: Bearer <key>" },
        ] });
      }
      if (p === "/v1/keys" && req.method === "POST") {
        const b = await body(req), amount = amountOf(b);
        const hdr = paymentHeader(req);
        if (!hdr) return ask402(res, amount, `${url.origin}/v1/keys`, "Prepaid SELEN key");
        const s = await settle(hdr, amount);
        const key = "sk-selen-" + randomBytes(24).toString("base64url"), kh = sha(key);
        keys[kh] = { at: Date.now(), owner: s.from, bal: amount.toString(), paid: amount.toString(), spent: "0", calls: 0 };
        save(); ledger({ kind: "deposit", key: kh.slice(0, 8), from: s.from, usd: usd(amount), tx: s.tx });
        paidHeader(res, s);
        return send(res, 200, { key, ...view(kh), transaction: s.tx, baseUrl: "https://selen.network/v1" });
      }
      if (p === "/v1/keys/topup" && req.method === "POST") {
        const kh = sha(keyOf(req));
        if (!account(kh)) return fail(res, 401, "Unknown or closed key.", "invalid_api_key");
        const b = await body(req), amount = amountOf(b);
        const hdr = paymentHeader(req);
        if (!hdr) return ask402(res, amount, `${url.origin}/v1/keys/topup`, "Top up a SELEN key");
        const s = await settle(hdr, amount);
        const k = keys[kh];
        k.bal = (BigInt(k.bal) + amount).toString(); k.paid = (BigInt(k.paid || 0) + amount).toString(); k.owner ||= s.from;
        save(); ledger({ kind: "deposit", key: kh.slice(0, 8), from: s.from, usd: usd(amount), tx: s.tx });
        paidHeader(res, s);
        return send(res, 200, { ...view(kh), transaction: s.tx });
      }
      if (p === "/v1/keys/me") {
        const kh = sha(keyOf(req));
        if (!keys[kh]) return fail(res, 401, "Unknown key.", "invalid_api_key");
        if (req.method === "GET") return send(res, 200, view(kh));
        if (req.method === "DELETE") {
          const k = account(kh);
          if (!k) return fail(res, 409, "This key is already closed.");
          if (BigInt(k.held || 0) > 0n) return fail(res, 409, "A call on this key is still running. Try again in a minute.");
          const left = BigInt(k.bal);
          k.closed = Date.now(); k.bal = "0"; save();
          let tx = null;
          if (left > 0n && k.owner) {
            try { tx = await refund(k.owner, left, "key closed"); k.refunded = left.toString(); save(); }
            catch (e) { k.closed = 0; k.bal = left.toString(); save(); throw Object.assign(new Error(`could not send the refund: ${e.shortMessage || e.message}`), { status: 502 }); }
          }
          return send(res, 200, { closed: true, refunded_usd: usd(tx ? left : 0n), to: k.owner, transaction: tx });
        }
      }
      return fail(res, 404, "Not found");
    } catch (e) {
      if (!res.headersSent) fail(res, e.status || 500, e.status ? e.message : "Pay hit an error.", e.code || (e.status === 402 ? "payment_required" : "api_error"));
      if (!e.status) log("[pay]", e.message);
      return true;
    }
  }

  return {
    handle, ON, payTo, ceiling, costOf, hold, priceTable, account: (key) => account(sha(key)), sha,
    /** Pay-per-call: answer 402 with the ceiling, or settle the signed payment. Returns { settled, ceiling } or null (402 sent). */
    async perCall(req, res, url, { model, inputChars, maxTokens }) {
      await loaded;
      const max = await ceiling(model, inputChars, maxTokens);
      const hdr = paymentHeader(req);
      if (!hdr) { ask402(res, max, `${url.origin}${url.pathname}`, `One call to ${model}, at most`); return null; }
      const s = await settle(hdr, max);
      ledger({ kind: "percall", from: s.from, usd: usd(max), tx: s.tx });
      paidHeader(res, s);
      return { settled: s, ceiling: max };
    },
    /** After a pay-per-call: send back what was not used, from a cent up. */
    async settleUnused(s, max, cost) {
      const back = max - (cost > max ? max : cost);
      if (back < REFUND_MIN) return null;
      try { return await refund(s.from, back, "unused part of a call"); } catch (e) { log("[pay] refund failed", e.shortMessage || e.message); ledger({ kind: "refund-failed", to: s.from, usd: usd(back) }); return null; }
    },
    TYPES, DOMAIN, MIN_CALL,
  };
}
