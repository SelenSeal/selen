// SELEN verify page: the shared nav, then live numbers from the node (status, Private Swap contract state read on
// Robinhood Chain by the node, Think) every 20 seconds, the $SELEN contract once it is set, and copy buttons.
import { $, $$, api, esc, num, copy } from "/js/common.js";

const S = window.SITE || {};
const EXPLORER = "https://robinhoodchain.blockscout.com";

// ---------- nav (same behaviour as the landing) ----------
$$(".dd").forEach((dd) => {
  const btn = $(".dd-btn", dd);
  btn.onclick = (e) => {
    e.stopPropagation();
    const open = !dd.classList.contains("open");
    $$(".dd").forEach((x) => { x.classList.remove("open"); $(".dd-btn", x).setAttribute("aria-expanded", "false"); });
    dd.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", String(open));
  };
});
document.addEventListener("click", (e) => { if (!e.target.closest(".dd")) $$(".dd").forEach((x) => x.classList.remove("open")); });
addEventListener("keydown", (e) => { if (e.key === "Escape") { $$(".dd").forEach((x) => x.classList.remove("open")); document.body.classList.remove("menu"); } });
$("#burger").onclick = () => { const on = document.body.classList.toggle("menu"); $("#burger").setAttribute("aria-expanded", String(on)); };
$$(".links a").forEach((a) => a.addEventListener("click", () => document.body.classList.remove("menu")));
if (S.github) $("#gh").href = S.github;
if (S.x) $("#xl").href = S.x;

// ---------- reveal ----------
const rv = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); rv.unobserve(e.target); } }), { threshold: 0.1 });
$$(".sec-head, .vf-tile, .vf-proof, .vf-card, .vf-term").forEach((el) => { el.classList.add("rv"); rv.observe(el); });

// ---------- live numbers ----------
const set = (sel, text, cls) => { const el = $(sel); if (!el) return; el.textContent = text; if (cls !== undefined) el.className = cls; };
let lastRead = 0, failing = false;

function paintStatus(st) {
  const p = st.params || {};
  set("#lv-height", `block ${num(st.height)}`);
  set("#lv-chain", `${(Number(st.avgBlockTime) || p.targetBlockTime || 30).toFixed(0)} s blocks on average · ${num(st.transfers)} private transfers so far`);
  const kv = $("#pv-params");
  if (kv) kv.innerHTML = [
    ["Receivers", `${p.kem || "ML-KEM-768"} capsules`],
    ["Senders", `ring of ${p.ringSize || 16} (MLSAG)`],
    ["Amounts", "Pedersen commitments + range proofs"],
    ["Proof of work", `${p.pow || "Argon2id"}, ${Math.round((p.argonMemoryKiB || 2048) / 1024)} MiB`],
    ["Trusted setup", String(p.trustedSetup ?? "none")],
    ["Block time", `target ${p.targetBlockTime || 30} s · now ${(Number(st.avgBlockTime) || 0).toFixed(1)} s`],
  ].map(([k, v]) => `<span>${esc(k)}</span><code>${esc(v)}</code>`).join("");
}

function paintSwap(c) {
  const cap = c.cap ? Number(BigInt(c.cap)) / 1e18 : null;
  const live = c.on && !c.paused;
  set("#lv-swap", c.paused ? "Paused" : live ? "Live" : "Resting", c.paused ? "warn" : live ? "ok" : "");
  set("#lv-swap-sub", `${cap != null ? `Up to ${cap} ETH an order` : "Cap unread"} · ${(c.tokens || []).map((t) => t.symbol).join(" and ") || "USDG and ORBIO"} through Uniswap`);
  const el = $("#pv-cap");
  if (el && cap != null) el.innerHTML = `Read from the contract just now: <b class="vf-live-v">${esc(String(cap))} ETH</b> per order, and new orders are <b class="vf-live-v">${c.paused ? "paused" : "open"}</b>. Only the owner can change it, and the cap stays until an independent audit is done.`;
}

function paintThink(t) {
  const n = (t.models || []).length;
  set("#lv-think", t.on ? `${n} open models` : "Resting", t.on ? "ok" : "warn");
  set("#lv-think-sub", `${t.perDay || 60} free messages a day, no account · ${t.privacy || "zero data retention hosts only"}`);
}

async function read() {
  const [st, sw, th] = await Promise.allSettled([api("/api/status"), api("/api/trade/config"), api("/api/think/models")]);
  if (st.status === "fulfilled") paintStatus(st.value);
  if (sw.status === "fulfilled") paintSwap(sw.value);
  if (th.status === "fulfilled") paintThink(th.value);
  const ok = st.status === "fulfilled";
  failing = !ok;
  if (ok) lastRead = Date.now();
  tick();
}
function tick() {
  const dot = $("#lv-dot");
  if (failing && !lastRead) { set("#lv-age", "The node is not answering right now"); dot.className = "vf-dot off"; return; }
  const s = Math.max(0, Math.round((Date.now() - lastRead) / 1000));
  set("#lv-age", `Live · read ${s < 2 ? "just now" : `${s} s ago`}`);
  dot.className = failing ? "vf-dot off" : "vf-dot on";
}
read();
setInterval(read, 20000);
setInterval(tick, 1000);

// ---------- the $SELEN contract, once it is set ----------
if (S.ca && /^0x[0-9a-fA-F]{40}$/.test(S.ca)) {
  const short = `${S.ca.slice(0, 6)}…${S.ca.slice(-4)}`;
  set("#lv-token", short, "ok");
  set("#lv-token-sub", "The official $SELEN contract on Robinhood Chain. Tap to open it on Blockscout.");
  set("#lv-token-go", "Open on Blockscout");
  const a = $("#lv-token-link"); a.href = `${EXPLORER}/token/${S.ca}`;
  $("#pv-ca").innerHTML = `The official contract is <button class="vf-addr" data-copy="${esc(S.ca)}" title="Copy the address">${esc(S.ca)}</button>. It is the same one in the Telegram group pin, on X and from <code>/ca</code> in the bot. Any other address is fake.`;
  $("#pv-ca-go").innerHTML = `<a class="link" href="${EXPLORER}/token/${esc(S.ca)}" target="_blank" rel="noopener">Blockscout</a><a class="link" href="https://x.com/Selenseal" target="_blank" rel="noopener">x.com/Selenseal</a>`;
}

// ---------- copy ----------
// addresses: common.js copies every [data-copy] element
$("#copy-run").onclick = () => copy($("#run-cmds").innerText.replace(/^#.*\n/gm, "").trim(), "Commands copied");
