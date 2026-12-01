// SELEN transparency page: the shared nav, then /fees.json (written by the fee keeper from the router's balances and
// events on Robinhood Chain) every 15 seconds, with countdowns to the next burn and the next holder payout.
import { $, $$, esc, num } from "/js/common.js";

const S = window.SITE || {};
const EXPLORER = "https://robinhoodchain.blockscout.com";
const BURN_EVERY = 10 * 60_000, SHARE_EVERY = 30 * 60_000;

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

// ---------- formatting ----------
// plain decimals, never 1e-7: tiny amounts read as <0.000001
const trimZeros = (s) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
const eth = (v) => {
  const n = Number(v) || 0;
  if (!n) return "0 ETH";
  if (n < 0.000001) return "<0.000001 ETH";
  return `${n >= 1 ? n.toFixed(3) : n >= 0.01 ? n.toFixed(4) : trimZeros(Number(n.toPrecision(3)).toFixed(9))} ETH`;
};
const usd = (v) => {
  const n = Number(v);
  if (v == null || !Number.isFinite(n)) return "";
  if (n > 0 && n < 0.01) return "<$0.01";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n >= 100 ? 0 : 2, maximumFractionDigits: n >= 100 ? 0 : 2 })}`;
};
// ETH with its dollar value; an amount under a cent reads <$0.01, never $0.00
const pair = (e, u) => `${eth(e)} · ${Number(u) > 0 ? usd(u) : Number(e) > 0 ? "<$0.01" : "$0.00"}`;
const big = (n) => { n = Number(n) || 0; return n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(0); };
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const when = (t) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const set = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// ---------- data ----------
let data = null, lastOk = 0, filter = "all";
function paint(d) {
  const sp = d.split;
  set("#t-in", eth(d.totals.inEth)); set("#t-in-usd", usd(d.totals.inUsd));
  const atPons = Number(d.totals.atPonsEth) || 0, tp = $("#t-pons");
  if (tp) { tp.hidden = !(atPons > 0); tp.textContent = atPons > 0 ? `+ ${pair(atPons, d.totals.atPonsUsd)} earned and still at Pons, collected with the next harvest` : ""; }
  if (d.keeper) set("#tp-keeper-gas", `gas ${eth(d.keeper.gasEth)}, paid by the team`);
  set("#h-paid", eth(sp.holders.paidEth)); set("#h-paid-usd", `${usd(sp.holders.paidUsd)} paid to holders`);
  set("#h-pending", pair(sp.holders.pendingEth, sp.holders.pendingUsd));
  set("#h-rounds", num(d.totals.rounds));
  set("#b-tokens", big(sp.burn.burnedTokens));
  set("#b-pct", `$SELEN burned${sp.burn.burnedPct != null ? ` · ${sp.burn.burnedPct < 0.01 && sp.burn.burnedPct > 0 ? "<0.01" : sp.burn.burnedPct.toFixed(2)}% of supply` : ""}`);
  set("#b-spent", pair(sp.burn.spentEth, sp.burn.spentUsd));
  set("#b-pending", pair(sp.burn.pendingEth, sp.burn.pendingUsd));
  set("#m-in", eth(sp.marketing.receivedEth)); set("#m-in-usd", `${usd(sp.marketing.receivedUsd)} received`);
  set("#d-in", eth(sp.dev.receivedEth)); set("#d-in-usd", `${usd(sp.dev.receivedUsd)} received`);
  for (const [k, id] of [["marketing", "#m-wallet"], ["dev", "#d-wallet"]]) {
    const a = $(id); a.textContent = short(sp[k].wallet); a.href = `${EXPLORER}/address/${sp[k].wallet}`;
  }
  const same = !!sp.marketing.wallet && sp.marketing.wallet === sp.dev.wallet;   // said plainly when one wallet takes both parts
  $("#m-same").hidden = $("#d-same").hidden = !same;
  $("#tp-router").innerHTML = `<a href="${EXPLORER}/address/${esc(d.router)}?tab=contract" target="_blank" rel="noopener">${esc(d.router)}</a>`;
  $("#tp-open").href = `${EXPLORER}/address/${d.router}`;
  $("#tp-open").textContent = "Open the router";
  $("#tp-open").target = "_blank";
  paintLog();
}
function paintLog() {
  const rows = (data?.log || []).filter((x) => filter === "all" || x.type === filter);
  if (!rows.length) { $("#tp-log").innerHTML = `<p class="tp-empty">${data ? "Nothing of this kind yet." : "The log starts with the first $SELEN trade."}</p>`; return; }
  const label = { in: "Fees in", burn: "Burned", share: "Shared with holders" };
  const detail = (x) => x.type === "burn" ? `${big(x.tokens)} $SELEN sent to the dead address`
    : x.type === "share" ? `${num(x.holders)} holder${x.holders === 1 ? "" : "s"} paid, round ${num(x.round)}`
    : `holders ${eth(x.holders)} · burn ${eth(x.burn)} · marketing ${eth(x.marketing)} · dev ${eth(x.dev)}`;
  $("#tp-log").innerHTML = `<div class="tp-row th"><span>When</span><span>What</span><span>Detail</span><span class="tp-amt">Amount</span><span class="tp-tx">Transaction</span></div>` +
    rows.slice(0, 80).map((x) => `<div class="tp-row ${esc(x.type)}"><span class="tp-when">${esc(when(x.at))}</span><span class="tp-what">${label[x.type] || esc(x.type)}</span>
      <span class="tp-detail">${esc(detail(x))}</span><span class="tp-amt">${esc(eth(x.eth))}<small>${esc(usd(x.usd))}</small></span>
      <span class="tp-tx"><a href="${EXPLORER}/tx/${esc(x.tx)}" target="_blank" rel="noopener">${esc(short(x.tx))}</a></span></div>`).join("");
}
async function read() {
  try {
    const r = await fetch("/fees.json", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    data = await r.json();
    lastOk = Date.now();
    paint(data);
  } catch { /* before launch there is no fees.json yet */ }
  tick();
}
function tick() {
  const dot = $("#tp-dot");
  const now = Date.now();
  if (!data) { set("#tp-age", "Starts at launch, with the first trade"); dot.className = "vf-dot"; }
  else {
    const age = Math.round((now - (data.updated || lastOk)) / 1000);
    set("#tp-age", `Live · updated ${age < 2 ? "just now" : age < 120 ? `${age} s ago` : `${Math.round(age / 60)} min ago`}`);
    dot.className = age < 300 ? "vf-dot on" : "vf-dot off";
  }
  const sc = data?.schedule || {};
  set("#b-next", data ? `in ${mmss(BURN_EVERY - (now % BURN_EVERY))}${sc.burnWaiting ? " · pool growing until gas is under 5%" : ""}` : "at launch");
  set("#h-next", data ? `in ${mmss(SHARE_EVERY - (now % SHARE_EVERY))}${sc.shareWaiting ? " · pool growing until gas is under 5%" : ""}` : "at launch");
}
$$(".tp-tabs button").forEach((b) => b.onclick = () => {
  filter = b.dataset.f;
  $$(".tp-tabs button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", String(x === b)); });
  paintLog();
});
read();
setInterval(read, 15_000);
setInterval(tick, 1000);
