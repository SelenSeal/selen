// Wallet core shared by the dashboard: the password vault, the key worker, chain sync, coin selection, send and faucet.
// Same vault and cache keys as /wallet, so a wallet made on one page opens on the other.
import { api } from "/js/common.js";
import * as L from "/vendor/selen.js";

export { L };
export const VAULT = "selen.vault.v1";
export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

// ---------- worker ----------
const worker = new Worker("/js/wallet-worker.js", { type: "module" });
let seq = 0;
const pending = new Map();
worker.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); e.data.ok ? p.res(e.data) : p.rej(new Error(e.data.error)); } };
worker.onerror = (e) => { e.preventDefault?.(); for (const [id, p] of pending) { pending.delete(id); p.rej(new Error(e.message || "wallet worker failed")); } };
const call = (msg) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); worker.postMessage({ ...msg, id }); });

// ---------- password vault (PBKDF2 + AES-GCM, WebCrypto) ----------
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function deriveKey(pw, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function seal(seed, pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await deriveKey(pw, salt), seed));
  return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
export async function unseal(vault, pw) {
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(vault.iv) }, await deriveKey(pw, unb64(vault.salt)), unb64(vault.ct));
    return new Uint8Array(pt);
  } catch { throw new Error("Wrong password."); }
}
export const hasVault = () => !!store.get(VAULT);

// ---------- state ----------
export const W = { open: false, classic: "", quantum: "", tag: "", ckey: "", cache: null };
export const chain = { tip: 0, spent: new Map(), pend: new Set(), eligible: 0, stats: null };
export const multi = () => !!L.PARAMS.multiAsset;
export const tk = (a = 0) => L.asset(a).ticker;
export const amt = (v, a = 0, d = 4) => L.fmtAsset(v, a, Math.min(d, L.asset(a).decimals));
const subs = new Set();
export const onWallet = (fn) => (subs.add(fn), () => subs.delete(fn));
const emit = (ev) => subs.forEach((f) => { try { f(ev); } catch (e) { console.error(e); } });

export async function openSeed(seed) {
  let network = "testnet";
  try { network = (await api("/api/status")).network; L.useNetwork(network); } catch {}
  const r = await call({ type: "init", seed: L.bytesToHex(seed), network });
  seed.fill(0);
  Object.assign(W, { open: true, classic: r.classic, quantum: r.quantum, tag: r.tag });
  try { localStorage.setItem("selen.mine.addr", r.quantum); } catch {}
  W.ckey = L.PARAMS.profile === "testnet" ? `selen.cache.${W.tag}` : `selen.cache.${L.PARAMS.profile}.${W.tag}`;
  W.cache = store.get(W.ckey) || { scanned: 0, outs: [], sent: [] };
  W.cache.sent ||= [];
  return W;
}
const saveCache = () => store.set(W.ckey, W.cache);

// ---------- sync ----------
let syncing = false, again = false;
export async function sync() {
  if (!W.open) return;
  if (syncing) { again = true; return; }
  syncing = true;
  try {
    const st = await api("/api/status");
    chain.tip = st.height; chain.eligible = st.eligibleOutputs; chain.stats = st;
    const before = W.cache.outs.length;
    const total = st.outputs;
    let from = W.cache.scanned;
    emit({ type: "progress", from, total });
    while (from < total) {
      const r = await api(`/api/outputs?from=${from}&limit=800`);
      if (!r.outputs.length) break;
      const { found } = await call({ type: "scan", rows: r.outputs });
      for (const f of found) if (!W.cache.outs.some((o) => o.g === f.g)) W.cache.outs.push(f);
      from = r.outputs.at(-1).g + 1;
      W.cache.scanned = from;
      emit({ type: "progress", from, total });
    }
    saveCache();
    const ki = await api("/api/keyimages?from=0");
    chain.spent = new Map(ki.keyImages);
    chain.pend = new Set(ki.pending);
    emit({ type: "synced", fresh: W.cache.outs.slice(before), firstSync: before === 0 && W.cache.outs.length > 0 && from === total });
  } catch (e) { emit({ type: "error", error: e.message }); }
  finally {
    syncing = false;
    if (again) { again = false; sync(); }
  }
}

export function spendable(a = 0) {
  const cutoff = chain.tip + 1 - L.PARAMS.maturity;
  const list = [], locked = [], pend = [];
  for (const o of W.cache?.outs || []) {
    if ((o.a ?? 0) !== a) continue;
    if (chain.spent.has(o.ki)) continue;
    if (chain.pend.has(o.ki)) { pend.push(o); continue; }
    (o.h <= cutoff ? list : locked).push(o);
  }
  list.sort((x, y) => Number(BigInt(y.v) - BigInt(x.v)));
  return { list, locked, pend };
}
export const sum = (arr) => arr.reduce((s, o) => s + BigInt(o.v), 0n);

// every movement of this wallet, newest first: received outputs (with block height) and sent transfers (with time)
export function history() {
  const rows = [
    ...W.cache.outs.map((o) => ({ kind: o.cb ? (o.h === 0 ? "reserve" : "reward") : "received", h: o.h, v: BigInt(o.v), a: o.a ?? 0, q: !!o.q, spentAt: chain.spent.get(o.ki) ?? null, confirming: o.h > chain.tip + 1 - L.PARAMS.maturity, sort: o.h })),
    ...W.cache.sent.map((s) => ({ kind: "sent", id: s.id, to: s.to, v: BigInt(s.v), a: s.a ?? 0, t: s.t, sort: 1e12 + s.t })),
  ];
  return rows.sort((x, y) => y.sort - x.sort);
}

export function maxSendable(a = 0) {
  const sp = spendable(a);
  if (!sp.list.length) return 0n;
  const n = Math.min(sp.list.length, 16);
  const est = L.minFee(n * 1250 + 2 * 7450 + 300, a);
  const total = sum(sp.list.slice(0, 16));
  return total > est ? total - est : 0n;
}

export async function send(to, amountText, a = 0, onStep = () => {}) {
  to = String(to).trim().replace(/\s+/g, "");
  if (!L.isAddress(to)) throw new Error("That is not a SELEN address.");
  const amount = L.parseAsset(amountText || "0", a);
  if (amount <= 0n) throw new Error("Enter an amount.");
  const { list } = spendable(a);
  const picked = [];
  let s = 0n;
  const feeRoom = L.minFee(40_000, a);
  for (const o of list) { picked.push(o); s += BigInt(o.v); if (s >= amount + feeRoom || picked.length >= 16) break; }
  if (s < amount) throw new Error(`Not enough spendable ${tk(a)}. New coins need ${L.PARAMS.maturity} confirmations.`);
  onStep(`Building rings and signing ${picked.length} input${picked.length > 1 ? "s" : ""}`);
  const b = await call({ type: "build", to, amount: amount.toString(), asset: a, inputs: picked.map((o) => ({ g: o.g, ai: o.ai ?? o.g })) });
  onStep(`Signed, ${b.size.toLocaleString("en-US")} bytes, fee ${amt(b.fee, a, 6)} ${tk(a)}. Broadcasting`);
  const r = await api("/api/tx", { method: "POST", body: JSON.stringify({ tx: b.tx }) });
  W.cache.sent.push({ id: r.id, to, v: amount.toString(), a, t: Math.floor(Date.now() / 1000) });
  saveCache();
  sync();
  return { id: r.id, fee: b.fee, size: b.size, amount };
}

export async function drip(a = 0) {
  return api("/api/faucet", { method: "POST", body: JSON.stringify({ address: W.quantum, asset: a }) });
}

export async function changePassword(oldPw, newPw) {
  const seed = await unseal(store.get(VAULT), oldPw);
  store.set(VAULT, await seal(seed, newPw));
  seed.fill(0);
}
export async function revealWords(pw) {
  const seed = await unseal(store.get(VAULT), pw);
  const w = L.seedToWords(seed).split(" ");
  seed.fill(0);
  return w;
}
