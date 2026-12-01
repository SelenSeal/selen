// SELEN Pay end to end on an anvil fork of Robinhood Chain, with real USDG and EIP-3009 (no real money: the relayer is
// an anvil development key and the payer's USDG is written into the fork).
//   node tools/pay-fork-test.mjs            (needs OPENROUTER_API_KEY in .env for the paid Think calls, a few hundredths of a cent)
// Checks: 402 terms → signed payment → prepaid key; replay and wrong amounts refused; a key pays its calls from its
// balance; a call without a key pays for itself; top-up; closing a key sends the rest back to its owner.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonRpcProvider, Wallet, Contract, AbiCoder, keccak256, zeroPadValue, toBeHex, hexlify, randomBytes, formatUnits } from "ethers";

const ROOT = new URL("..", import.meta.url).pathname;
const PORT = 8551, RPC = `http://127.0.0.1:${PORT}`, WEB = 9341, BASE = `http://127.0.0.1:${WEB}`;
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const DEV = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // anvil's first development key
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : fail++; console.log(`${c ? "✓" : "✗"} ${n}`); return c; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "pay-fork-"));
const procs = [];
const cleanup = () => { for (const p of procs) try { p.kill("SIGTERM"); } catch {} };
process.on("exit", cleanup);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s) => JSON.parse(Buffer.from(s, "base64").toString("utf8"));

try {
  const anvil = spawn("anvil", ["--fork-url", "https://rpc.mainnet.chain.robinhood.com", "--port", String(PORT), "--no-storage-caching", "--retries", "12", "--silent", "--base-fee", "20128000", "--no-priority-fee", "--gas-price", "20128000"], { stdio: "ignore" });
  procs.push(anvil);
  const p = new JsonRpcProvider(RPC, 4663, { staticNetwork: true, cacheTimeout: -1 });
  for (let i = 0; i < 120; i++) { try { await p.getBlockNumber(); break; } catch { await sleep(500); } }
  const relayer = new Wallet(DEV, p), user = Wallet.createRandom().connect(p);
  await p.send("anvil_setBalance", [relayer.address, "0x" + (10n ** 18n).toString(16)]);
  const usdg = new Contract(USDG, ["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"], p);
  // give the payer 50 USDG on the fork: find the balance slot (the transfer must work, not just the balance)
  const ac = AbiCoder.defaultAbiCoder(), want = 50_000_000n;
  await p.send("anvil_setBalance", [user.address, "0x" + (10n ** 17n).toString(16)]);
  let slotOk = false;
  for (const slot of [...[...Array(30).keys()].map((i) => keccak256(ac.encode(["address", "uint256"], [user.address, i]))), keccak256(ac.encode(["address", "bytes32"], [user.address, "0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00"]))]) {
    await p.send("anvil_setStorageAt", [USDG, slot, zeroPadValue(toBeHex(want), 32)]);
    if ((await usdg.balanceOf(user.address)) === want && (await usdg.connect(user).transfer.staticCall(relayer.address, 1n).catch(() => false))) { slotOk = true; break; }
    await p.send("anvil_setStorageAt", [USDG, slot, zeroPadValue("0x00", 32)]);
  }
  ok(slotOk, "the payer holds 50 real USDG on the fork, and has no reason to hold ETH for gas");

  // the site with Pay on, pointed at the fork
  writeFileSync(join(dir, "relayer.key"), DEV);
  const web = spawn(process.execPath, ["--env-file-if-exists=.env", "server.mjs"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PORT: String(WEB), DATA_DIR: dir, TRADE_RPC: RPC, TRADE_RELAYER_KEY_FILE: join(dir, "relayer.key"), THINK_PER_KEY: "0", THINK_PER_IP: "0" } });
  procs.push(web);
  web.stderr.on("data", (d) => console.log("    web!: " + String(d).trim()));
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + "/api/pay"); break; } catch { await sleep(300); } }
  const cfg = await (await fetch(BASE + "/api/pay")).json();
  ok(cfg.on && cfg.payTo === relayer.address && cfg.network === "eip155:4663", `Pay on: USDG to ${cfg.payTo.slice(0, 10)}…, markup ${cfg.markup}, minimum call $${cfg.minCallUsd}`);

  const sign = async (req) => {
    const a = req.accepts[0], now = Math.floor(Date.now() / 1000);
    const auth = { from: user.address, to: a.payTo, value: a.amount, validAfter: "0", validBefore: String(now + 600), nonce: hexlify(randomBytes(32)) };
    const signature = await user.signTypedData({ name: a.extra.name, version: a.extra.version, chainId: 4663, verifyingContract: a.asset },
      { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] }, auth);
    return b64({ x402Version: 2, accepted: a, payload: { signature, authorization: auth } });
  };
  const post = (path, body, headers = {}) => fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  // 1) a prepaid key
  const r402 = await post("/v1/keys", { amount_usd: 2 });
  const req = unb64(r402.headers.get("payment-required") || "");
  ok(r402.status === 402 && req.accepts?.[0]?.amount === "2000000" && req.accepts[0].asset === USDG, "POST /v1/keys without payment: 402 with the exact terms (2 USDG)");
  const u0 = await usdg.balanceOf(user.address), r0 = await usdg.balanceOf(relayer.address);
  const hdr = await sign(req);
  const made = await post("/v1/keys", { amount_usd: 2 }, { "payment-signature": hdr });
  const mk = await made.json();
  const pr = made.headers.get("payment-response") ? unb64(made.headers.get("payment-response")) : {};
  ok(made.status === 200 && /^sk-selen-/.test(mk.key) && mk.balance_usd === "2.00" && pr.transaction, `paid → key ${mk.key?.slice(0, 14)}…, balance $${mk.balance_usd}, tx ${pr.transaction?.slice(0, 12)}…`);
  ok(u0 - (await usdg.balanceOf(user.address)) === 2_000_000n && (await usdg.balanceOf(relayer.address)) - r0 === 2_000_000n, "2 USDG moved from the payer to the pay wallet; the payer paid no gas");
  ok(mk.owner === user.address, "the paying wallet owns the key");
  const replay = await post("/v1/keys", { amount_usd: 2 }, { "payment-signature": hdr });
  ok(replay.status === 402 && /already used/.test((await replay.json()).error?.message || ""), "the same payment again: refused");
  const wrong = await post("/v1/keys", { amount_usd: 3 }, { "payment-signature": await sign(req) });
  ok(wrong.status === 402 && /exactly/.test((await wrong.json()).error?.message || ""), "a payment for another amount: refused");

  // 2) the key pays for a call from its balance
  const K = { authorization: `Bearer ${mk.key}` };
  if (process.env.OPENROUTER_API_KEY) {
    const c1 = await post("/v1/chat/completions", { model: "deepseek/deepseek-v4.1-flash", messages: [{ role: "user", content: "Say OK" }], max_tokens: 16 }, K);
    const j1 = await c1.json();
    const me1 = await (await fetch(BASE + "/v1/keys/me", { headers: K })).json();
    ok(c1.status === 200 && j1.choices?.[0]?.message && Number(me1.balance_usd) < 2 && Number(me1.spent_usd) > 0, `a call with the key: answered, charged $${me1.spent_usd} (header $${c1.headers.get("x-selen-charge-usd")}), balance $${me1.balance_usd}`);
    // 3) a call without a key pays for itself
    const body = { model: "deepseek/deepseek-v4.1-flash", messages: [{ role: "user", content: "Say OK" }], max_tokens: 16 };
    const q = await post("/v1/chat/completions", body);
    const qreq = unb64(q.headers.get("payment-required") || "e30=");
    ok(q.status === 402 && Number(qreq.accepts?.[0]?.amount) >= 10_000, `a call without a key: 402, at most $${Number(qreq.accepts?.[0]?.amount) / 1e6}`);
    const nk = await post("/v1/chat/completions", { ...body, max_tokens: undefined }, {});
    ok(nk.status === 400 && /max_tokens/.test((await nk.json()).error?.message || ""), "without max_tokens: refused, the ceiling needs it");
    const u1 = await usdg.balanceOf(user.address);
    const paid = await post("/v1/chat/completions", body, { "payment-signature": await sign(qreq) });
    const pj = await paid.json();
    ok(paid.status === 200 && pj.choices?.[0]?.message && paid.headers.get("payment-response") && u1 - (await usdg.balanceOf(user.address)) === BigInt(qreq.accepts[0].amount), "signed and resent: answered after the payment settled");
  } else console.log("· no OPENROUTER_API_KEY: paid calls skipped");

  // 4) top up, then close: the rest goes back to the owner
  const t402 = await post("/v1/keys/topup", { amount_usd: 1 }, K);
  const topped = await post("/v1/keys/topup", { amount_usd: 1 }, { ...K, "payment-signature": await sign(unb64(t402.headers.get("payment-required"))) });
  const tj = await topped.json();
  ok(topped.status === 200 && Number(tj.deposited_usd) === 3, `top-up: deposited $${tj.deposited_usd} in total, balance $${tj.balance_usd}`);
  const before = await usdg.balanceOf(user.address);
  const closed = await (await fetch(BASE + "/v1/keys/me", { method: "DELETE", headers: K })).json();
  if (!closed.closed) console.log("    close answered:", JSON.stringify(closed));
  await sleep(1500);
  const back = (await usdg.balanceOf(user.address)) - before;
  ok(closed.closed && back === BigInt(Math.round(Number(closed.refunded_usd) * 1e6)) && back > 2_900_000n - 50_000n, `closed: $${closed.refunded_usd} sent back to the owner (${formatUnits(back, 6)} USDG arrived)`);
  const after = await post("/v1/chat/completions", { model: "deepseek/deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }], max_tokens: 8 }, K);
  ok(after.status === 401, "the closed key no longer works");
} catch (e) {
  fail++;
  console.log("✗", e.shortMessage || e.message);
} finally {
  cleanup();
  rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
