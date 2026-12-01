// SELEN App: the sealed layer in one page. Think (private AI chat and keys), Pay (prepaid keys in USDG on Robinhood
// Chain), Connect (private gateway routes), Trade (sealed swaps) and a profile. Chats, keys, routes, orders and the
// profile live in this browser only; nothing here asks for an email or an account.
import { $, $$, api, esc, num, short, toast, copy } from "/js/common.js";
import { DEFS, GL, IC, avatarSvg, coverSvg, COVERS } from "/js/dash-art.js?v=7";
import { keccak_256 } from "/vendor/keccak.js";

const root = $("#root");
document.body.insertAdjacentHTML("afterbegin", DEFS);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const LOGO = `<img class="mk-img" src="/img/mark.webp" width="28" height="28" alt="" draggable="false"><span>selen</span>`;
const SMARK = (cls = "") => `<div class="smark ${cls}"><img src="/img/mark-512.webp" alt="" draggable="false"></div>`;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

// ---------- this browser's data ----------
// Everything is kept under one tag. Data an earlier version of the app kept per SELEN wallet (chats, keys, routes,
// orders, profile) is carried over once, from the most recently used wallet.
const TAG = "app";
(function migrate() {
  try {
    if (localStorage.getItem("selen.migrated.app")) return;
    const kinds = ["think", "thinkkeys", "gateway", "trade", "profile", "prefs"];
    for (const kind of kinds) {
      if (localStorage.getItem(`selen.${kind}.${TAG}`)) continue;
      let best = null;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(`selen.${kind}.`) && k !== `selen.${kind}.${TAG}` && !/^selen\.[a-z]+\.(beta|testnet)\./.test(k)) {
          const v = localStorage.getItem(k);
          if (!best || v.length > best.length) best = v;
        }
      }
      if (best) localStorage.setItem(`selen.${kind}.${TAG}`, best);
    }
    localStorage.setItem("selen.migrated.app", "1");
  } catch {}
})();
let P = null;
const kP = () => `selen.profile.${TAG}`;
const PROFILE0 = { name: "", user: "", bio: "", x: "", tg: "", avatar: null, cover: null, coverStyle: "lattice" };
const loadLocal = () => { P = { ...PROFILE0, ...(store.get(kP()) || {}) }; };
const saveP = () => store.set(kP(), P) || toast("Browser storage is full. Try a smaller photo.");
const avatarHtml = (p = P, seed = TAG) => (p.avatar ? `<img src="${esc(p.avatar)}" alt="">` : avatarSvg(seed));
const coverHtml = (p = P, seed = TAG) => (p.cover ? `<img src="${esc(p.cover)}" alt="">` : coverSvg(p.coverStyle || "lattice", seed));
const displayName = (p = P) => p.name.trim() || "Your SELEN";

// ---------- connected browser wallets (EIP-6963, with window.ethereum as fallback) ----------
const providers = new Map();
const LINKED = null; // the App opens without a wallet; Pay and Trade ask for one when needed
addEventListener("eip6963:announceProvider", (e) => {
  const d = e.detail;
  if (d?.info?.uuid && d.provider && !providers.has(d.info.uuid)) { providers.set(d.info.uuid, d); paintWallets(); }
});
const askWallets = () => { try { dispatchEvent(new Event("eip6963:requestProvider")); } catch {} };
askWallets();
const safeIcon = (u) => (typeof u === "string" && /^data:image\/(png|svg\+xml|webp|jpeg|gif);/.test(u) ? u : "");
const walletList = () => {
  const list = [...providers.values()].map((d) => ({ eth: d.provider, info: d.info }));
  if (!list.length && window.ethereum) list.push({ eth: window.ethereum, info: { name: window.ethereum.isRabby ? "Rabby" : window.ethereum.isMetaMask ? "MetaMask" : "Browser wallet", rdns: "" } });
  return list;
};
const wIcon = (info) => (safeIcon(info?.icon) ? `<img src="${esc(safeIcon(info.icon))}" alt="">` : GL.wallet);
// same message and derivation as the Bridge page: one account opens the same SELEN wallet in both places
const walletErr = (e) => (e?.code === 4001 ? "Request declined in the wallet." : e?.code === -32002 ? "The wallet already has a request open. Check its window." : e?.message || String(e));
// a wallet announcing itself late: refresh a page that lists wallets
function paintWallets() { if (view === "pay" || view === "trade") RENDER[view]($("#view")); }

// ================= the app =================
const VIEWS = [
  ["overview", "Overview", "App"],
  ["think", "Think", "Products"], ["pay", "Pay", "Products"], ["connect", "Connect", "Products"], ["trade", "Trade", "Products"],
  ["profile", "Profile", "You"],
];
const SOON_IDS = new Set();
const TITLES = {
  overview: () => { const h = new Date().getHours(); const g = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; return P.name.trim() ? `${g}, <em>${esc(P.name.trim().split(/\s+/)[0])}</em>` : `${g}, <em>welcome</em>`; },
  think: () => "Think <em>in private</em>", pay: () => "Pay <em>without an account</em>", connect: () => "Connect <em>unseen</em>", trade: () => "Trade <em>unseen</em>",
  profile: () => "Your <em>profile</em>",
};
let view = "overview";

function boot() {
  loadLocal();
  shell();
  const tradeLive = (n = 0) => api("/api/trade/config").then((c) => {
    if (c.on) return;
    SOON_IDS.add("trade");
    const pr = PRODUCTS.find((x) => x[0] === "trade"); if (pr) pr[3] = false;
    $$('.r-nav [data-v="trade"], .tabbar [data-v="trade"]').forEach((a) => { if (!a.querySelector("em")) a.insertAdjacentHTML("beforeend", "<em>Soon</em>"); });
    if (view === "overview") RENDER.overview($("#view"));
  }).catch(() => { if (n < 4) setTimeout(() => tradeLive(n + 1), 3000 * (n + 1)); });
  tradeLive();
  route();
  addEventListener("hashchange", route);
}

function shell() {
  const sec = (name) => VIEWS.filter((v) => v[2] === name).map(([id, label]) => `<a href="#/${id}" data-v="${id}">${GL[id] || GL.seal}<span>${label}</span>${SOON_IDS.has(id) ? "<em>Soon</em>" : ""}</a>`).join("");
  root.innerHTML = `<div class="app">
    <aside class="rail" id="rail">
      <a class="r-logo logo" href="/" title="Back to selen.network">${LOGO}</a>
      <nav class="r-nav">
        <span class="r-sec">App</span>${sec("App")}
        <span class="r-sec">Products</span>${sec("Products")}
        <span class="r-sec">You</span>${sec("You")}
      </nav>
      <div class="r-foot">
        <div class="r-net"><span class="live"></span><div><b class="no-label">Robinhood Chain</b><small>the sealed layer</small></div></div>
      </div>
    </aside>
    <div class="scrim" id="scrim"></div>
    <div class="main">
      <header class="bar">
        <button class="b-menu" id="menubtn" aria-label="Menu">${IC.menu}</button>
        <div class="b-title"><span class="cap" id="vnum"></span><h1 id="vtitle"></h1></div>
        <a class="b-chip" href="#/profile" id="bchip"></a>
      </header>
      <main class="view" id="view"></main>
    </div>
    <nav class="tabbar">${["overview", "think", "pay", "trade", "profile"].map((v) => `<a href="#/${v}" data-v="${v}">${GL[v] || GL.seal}<span>${VIEWS.find((x) => x[0] === v)[1]}</span></a>`).join("")}</nav>
  </div>`;
  $("#menubtn").onclick = () => document.body.classList.toggle("menu-open");
  $("#scrim").onclick = () => document.body.classList.remove("menu-open");
  paintChip();
}
function paintChip() {
  const c = $("#bchip");
  if (!c) return;
  const named = !!P.name.trim();
  c.title = named ? "Edit your profile" : "Give yourself a name";
  c.innerHTML = `<span class="avatar s">${avatarHtml()}</span><span class="c-id">${named ? `<b>${esc(displayName())}</b>` : `<b class="unnamed">Add your name${IC.edit}</b>`}<small>${esc(P.user ? "@" + P.user : trAcct ? shortA(trAcct) : "this browser")}</small></span>`;
}

function route() {
  const id = (location.hash.match(/^#\/([a-z]+)/) || [])[1];
  view = VIEWS.some((v) => v[0] === id) ? id : "overview";
  document.body.classList.remove("menu-open");
  $$("[data-v]").forEach((a) => a.classList.toggle("on", a.dataset.v === view));
  const i = VIEWS.findIndex((v) => v[0] === view);
  $("#vnum").textContent = `${String(i + 1).padStart(2, "0")} / ${VIEWS[i][1]}`;
  $("#vtitle").innerHTML = TITLES[view]();
  // a fresh #view per visit: a page still loading (Trade, Think, Pay) keeps writing into the old, detached one
  const old = $("#view"), v = old.cloneNode(false);
  old.replaceWith(v);
  v.classList.remove("in");
  RENDER[view](v);
  void v.offsetWidth;
  v.classList.add("in");
  document.querySelector(".main")?.scrollTo?.(0, 0);
  scrollTo(0, 0);
}

// ---------- shared bits ----------
function countTo(el, text) {
  if (!el) return;
  const target = parseFloat(String(text).replace(/,/g, ""));
  const prev = parseFloat(el.dataset.v ?? "NaN");
  el.dataset.v = String(target);
  if (reduce || !isFinite(target) || prev === target) { el.textContent = text; return; }
  const dec = (String(text).split(".")[1] || "").length;
  const from = isFinite(prev) ? prev : 0, t0 = performance.now(), dur = 800;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = k < 1 ? (from + (target - from) * e).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) : text;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function ring(frac, inner, cls = "") {
  const r = 44, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac || 0));
  return `<div class="ring ${cls}"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="${r}" class="r0"/><circle cx="50" cy="50" r="${r}" class="r1" style="stroke-dasharray:${c};stroke-dashoffset:${c * (1 - f)}"/></svg><div class="ring-in">${inner}</div></div>`;
}
function card(head, body, cls = "", right = "") {
  return `<section class="card ${cls}"><header class="c-head"><h3>${head}</h3>${right}</header>${body}</section>`;
}
function download(blob, name) {
  const u = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 2000);
}

// ================= views =================
const RENDER = {};
// ---------- Think: private AI chat + API keys ----------
// Chats live in this browser only (localStorage). The node stores no prompts or answers; it streams them
// through to zero-data-retention model hosts and keeps only a daily count.
let thTab = "chat", thModels = null, thBusy = false;
const kT = () => `selen.think.${TAG}`, kK = () => `selen.thinkkeys.${TAG}`;
const thLoad = () => store.get(kT()) || { chats: [], cur: null, model: null };
const thSave = (t) => { t.chats = t.chats.slice(0, 40); if (!store.set(kT(), t)) { t.chats = t.chats.slice(0, 10); store.set(kT(), t); } };
const inl = (x) => x.replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
function md(text) {
  return String(text).split("```").map((seg, i) => {
    if (i % 2) {
      const nl = seg.indexOf("\n"), lang = nl > -1 ? seg.slice(0, nl).trim() : "", code = nl > -1 ? seg.slice(nl + 1) : seg;
      return `<pre class="th-code"><span class="th-lang">${esc(lang || "code")}</span><button class="th-cp" type="button">Copy</button><code>${esc(code.replace(/\n$/, ""))}</code></pre>`;
    }
    return esc(seg).split(/\n{2,}/).filter((b) => b.trim()).map((b) => {
      const lines = b.trim().split("\n");
      if (lines.every((l) => /^\s*[-*•] /.test(l))) return `<ul>${lines.map((l) => `<li>${inl(l.replace(/^\s*[-*•] /, ""))}</li>`).join("")}</ul>`;
      if (lines.every((l) => /^\s*\d+[.)] /.test(l))) return `<ol>${lines.map((l) => `<li>${inl(l.replace(/^\s*\d+[.)] /, ""))}</li>`).join("")}</ol>`;
      if (/^#{1,4} /.test(b)) return `<h4>${inl(b.replace(/^#{1,4} /, ""))}</h4>`;
      return `<p>${inl(b.trim()).replace(/\n/g, "<br>")}</p>`;
    }).join("");
  }).join("");
}
RENDER.think = async (v) => {
  v.innerHTML = `<div class="seg th-tabs" role="tablist"><button data-tt="chat" class="${thTab === "chat" ? "on" : ""}">Chat</button><button data-tt="api" class="${thTab === "api" ? "on" : ""}">API</button></div><div id="thbody"></div>`;
  $$("[data-tt]").forEach((b) => (b.onclick = () => { thTab = b.dataset.tt; RENDER.think(v); }));
  if (!thModels) { try { thModels = await api("/api/think/models"); } catch { thModels = { on: false, models: [], left: 0, perDay: 0 }; } }
  if (!v.isConnected) return;
  (thTab === "api" ? thinkApi : thinkChat)(v.querySelector("#thbody"));
};
function thinkChat(box) {
  const T = thLoad();
  const models = thModels.models || [];
  if (!T.model || !models.some((m) => m.id === T.model)) T.model = models[0]?.id || "";
  const chat = () => T.chats.find((c) => c.id === T.cur) || null;
  box.innerHTML = `<div class="think">
    <aside class="card th-side"><button class="btn solid sm th-new" id="thnew">${IC.plus}New chat</button><div class="th-list" id="thlist"></div>
      <p class="th-priv">${GL.seal}<span>Chats stay in this browser. SELEN keeps no prompts or answers.</span></p></aside>
    <section class="card th-main">
      <header class="th-head"><label class="th-model"><span class="cap">Model</span><select id="thmodel">${models.map((m) => `<option value="${esc(m.id)}" ${m.id === T.model ? "selected" : ""}>${esc(m.name)} · ${esc(m.note)}</option>`).join("")}</select></label>
        <span class="pill ok">zero-retention hosts</span><span class="th-left" id="thleft">${thModels.on ? `${num(thModels.left)} of ${num(thModels.perDay)} free today` : "paused"}</span></header>
      <div class="th-msgs" id="thmsgs"></div>
      <form class="th-comp" id="thform"><textarea id="thin" rows="1" placeholder="${thModels.on ? "Ask SELEN Think anything" : "SELEN Think is resting until 00:00 UTC"}" ${thModels.on ? "" : "disabled"}></textarea><button class="btn solid th-send" id="thsend" type="submit" aria-label="Send" ${thModels.on ? "" : "disabled"}>${IC.up}</button></form>
      <p class="th-foot">Answers come from open models and can be wrong. ${store.get(ACTIVE) ? "After the free messages, your Pay key pays for each one." : `Free every day; past that, <a class="ac" href="#/pay">add a Pay balance</a>.`}</p>
    </section></div>`;
  const list = () => { $("#thlist").innerHTML = T.chats.length ? T.chats.map((c) => `<div class="th-item ${c.id === T.cur ? "on" : ""}" data-c="${c.id}"><span>${esc(c.title || "New chat")}</span><button class="ib th-del" data-del="${c.id}" title="Delete chat">${IC.trash}</button></div>`).join("") : `<p class="th-none">No chats yet.</p>`; };
  const paint = (live) => {
    const c = chat(), m = $("#thmsgs");
    if (!c || !c.msgs.length) {
      m.innerHTML = `<div class="th-empty">${GL.think}<h3>Ask anything, privately.</h3><p>Nothing you type is stored on SELEN, and model hosts that keep data are never used.</p>
        <div class="th-sugg">${["Explain what a private AI request means, simply", "Write a polite reply to a late invoice", "Summarise the risks of signing a token approval"].map((x) => `<button type="button" data-s="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>`;
      $$("[data-s]").forEach((b) => (b.onclick = () => { $("#thin").value = b.dataset.s; ask(); }));
      return;
    }
    m.innerHTML = c.msgs.map((x, i) => `<div class="th-msg ${x.role}${x.err ? " err" : ""}">${x.role === "user" ? `<div class="th-bub">${esc(x.content).replace(/\n/g, "<br>")}</div>` : `<span class="th-av">${GL.think}</span><div class="th-ans">${x.content ? md(x.content) : '<span class="th-dots"><i></i><i></i><i></i></span>'}${live && i === c.msgs.length - 1 ? "" : `<button class="th-copy" data-copyi="${i}" type="button">${IC.copy}Copy</button>`}</div>`}</div>`).join("");
    m.scrollTop = m.scrollHeight;
  };
  const grow = () => { const t = $("#thin"); t.style.height = "auto"; t.style.height = Math.min(220, t.scrollHeight) + "px"; };
  async function ask() {
    const text = $("#thin").value.trim();
    if (!text || thBusy || !thModels.on) return;
    let c = chat();
    if (!c) { c = { id: Date.now().toString(36), title: text.slice(0, 48), model: T.model, msgs: [], at: Date.now() }; T.chats.unshift(c); T.cur = c.id; }
    c.msgs.push({ role: "user", content: text.slice(0, 16000) });
    const ans = { role: "assistant", content: "" };
    c.msgs.push(ans);
    $("#thin").value = ""; grow();
    thBusy = true; $("#thsend").disabled = true;
    list(); paint(true);
    try {
      const pk = store.get(ACTIVE);
      const r = await fetch("/api/think/chat", { method: "POST", headers: { "content-type": "application/json", ...(pk ? { authorization: `Bearer ${pk}` } : {}) }, body: JSON.stringify({ model: T.model, messages: c.msgs.slice(0, -1).filter((x) => !x.err).map(({ role, content }) => ({ role, content })) }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error?.message || `HTTP ${r.status}`); }
      const rd = r.body.getReader(), dec = new TextDecoder();
      let buf = "", queued = false;
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:") || line === "data: [DONE]") continue;
          try { const j = JSON.parse(line.slice(5)); const d = j.choices?.[0]?.delta?.content; if (d) ans.content += d; if (j.error) throw new Error(j.error.message); } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
        }
        if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; paint(true); }); }
      }
      if (!ans.content.trim()) ans.content = "(no answer came back; try again or pick another model)";
      thModels.left = Math.max(0, (thModels.left || 1) - 1);
    } catch (e) { ans.content = e.message; ans.err = true; }
    finally {
      thBusy = false; $("#thsend") && ($("#thsend").disabled = false);
      c.at = Date.now(); thSave(T);
      if ($("#thmsgs")) { paint(false); $("#thleft").textContent = `${num(thModels.left)} of ${num(thModels.perDay)} free today`; $("#thin").focus(); }
    }
  }
  $("#thform").onsubmit = (e) => { e.preventDefault(); ask(); };
  $("#thin").oninput = grow;
  $("#thin").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } };
  $("#thmodel").onchange = (e) => { T.model = e.target.value; const c = chat(); if (c) c.model = T.model; thSave(T); };
  $("#thnew").onclick = () => { T.cur = null; thSave(T); list(); paint(); $("#thin").focus(); };
  $("#thlist").onclick = (e) => {
    const del = e.target.closest("[data-del]");
    if (del) { const i = T.chats.findIndex((c) => c.id === del.dataset.del); if (i >= 0) T.chats.splice(i, 1); if (T.cur === del.dataset.del) T.cur = null; thSave(T); list(); paint(); return; }
    const it = e.target.closest("[data-c]");
    if (it) { T.cur = it.dataset.c; const c = chat(); if (c?.model && models.some((m) => m.id === c.model)) { T.model = c.model; $("#thmodel").value = c.model; } thSave(T); list(); paint(); }
  };
  $("#thmsgs").onclick = (e) => {
    const cp = e.target.closest(".th-cp");
    if (cp) return copy(cp.parentElement.querySelector("code").textContent, "Code copied");
    const ci = e.target.closest("[data-copyi]");
    if (ci) copy(chat()?.msgs[+ci.dataset.copyi]?.content || "", "Answer copied");
  };
  list(); paint();
}
function thinkApi(box) {
  const keys = store.get(kK()) || [];
  const base = `${location.origin}/v1`;
  const model = (thModels.models || [])[0]?.id || "deepseek/deepseek-v4.1-flash";
  box.innerHTML = `<div class="grid two">
    ${card("API keys", `<p class="body">SELEN Think speaks the OpenAI API. Point any OpenAI SDK at SELEN and keep your code as it is. Each key gets ${num(300)} free calls a day while the free pool lasts. For more, make a <a class="ac" href="#/pay">Pay key</a> with a USDG balance, or let agents pay per call (x402).</p>
      <div class="btn-row"><button class="btn solid sm" id="mkkey">${IC.plus}Create API key</button></div>
      <div class="keys" id="keys">${keys.length ? keys.map((k, i) => `<div class="key"><code>${esc(k.key.slice(0, 14))}…${esc(k.key.slice(-4))}</code><small>${new Date(k.at).toLocaleDateString()}</small><button class="ib" data-kc="${i}" title="Copy key">${IC.copy}</button><button class="ib" data-kd="${i}" title="Forget this key here">${IC.trash}</button></div>`).join("") : `<p class="note">No keys yet. Keys you make are kept in this browser.</p>`}</div>
      <p class="note">The node stores only a hash of each key, never the key itself.</p>`)}
    ${card("One line changes", `<div class="diff2"><span class="minus">- base_url="https://api.openai.com/v1"</span><span class="plus">+ base_url="${esc(base)}"</span></div>
      <pre class="th-code"><span class="th-lang">curl</span><button class="th-cp" type="button">Copy</button><code>${esc(`curl ${base}/chat/completions \\\n  -H "Authorization: Bearer $SELEN_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","messages":[{"role":"user","content":"Hello"}]}'`)}</code></pre>
      <pre class="th-code"><span class="th-lang">python</span><button class="th-cp" type="button">Copy</button><code>${esc(`from openai import OpenAI\nclient = OpenAI(base_url="${base}", api_key=SELEN_KEY)\nr = client.chat.completions.create(model="${model}",\n    messages=[{"role": "user", "content": "Hello"}])\nprint(r.choices[0].message.content)`)}</code></pre>`)}
  </div>
  ${card("Models", `<div class="mdl">${(thModels.models || []).map((m) => `<div class="mdl-r"><span class="mdl-ic">${GL.think}</span><span><code>${esc(m.id)}</code><small>${esc(m.by)} · ${num(Math.round(m.ctx / 1000))}K context · ${esc(m.note)}</small></span><span class="pill ok">zero retention</span></div>`).join("")}</div>`, "mdlc")}`;
  $("#mkkey").onclick = async () => {
    try {
      const r = await api("/api/think/keys", { method: "POST", body: "{}" });
      keys.unshift({ key: r.key, at: Date.now() }); store.set(kK(), keys);
      copy(r.key, "Key made and copied");
      thinkApi(box);
    } catch (e) { toast(e.message); }
  };
  $$("[data-kc]").forEach((b) => (b.onclick = () => copy(keys[+b.dataset.kc].key, "Key copied")));
  $$("[data-kd]").forEach((b) => (b.onclick = () => { if (!confirm("Forget this key in this browser? It keeps working for anyone who has it.")) return; keys.splice(+b.dataset.kd, 1); store.set(kK(), keys); thinkApi(box); }));
  $$(".th-cp").forEach((b) => (b.onclick = () => copy(b.parentElement.querySelector("code").textContent, "Copied")));
}

// ---------- Connect: private gateway routes ----------
// Routes (id + gateway key) are kept in this browser; the node keeps the target and the sealed secret header.
const kG = () => `selen.gateway.${TAG}`;
RENDER.connect = (v) => {
  const routes = store.get(kG()) || [];
  const origin = location.origin;
  v.innerHTML = `<div class="grid two">
    ${card("New route", `<p class="body">Put any HTTPS API behind SELEN. Apps call your SELEN address; the service on the other end sees SELEN's server, never you, and your secret key is added on the way out.</p>
      <div class="field"><label>Name</label><input class="input" id="gwname" maxlength="40" placeholder="for example OpenAI"></div>
      <div class="field"><label>Target base URL</label><input class="input" id="gwbase" placeholder="https://api.example.com" autocomplete="off" spellcheck="false"></div>
      <div class="f2"><div class="field"><label>Secret header · optional</label><input class="input" id="gwhn" placeholder="Authorization" value="Authorization" autocomplete="off" spellcheck="false"></div>
        <div class="field"><label>Header value</label><input class="input" type="password" id="gwhv" placeholder="Bearer sk-..." autocomplete="off"></div></div>
      <p class="note" id="gwmsg">The value is stored encrypted on the node and never shown again.</p>
      <div class="btn-row"><button class="btn solid sm" id="gwmk">${IC.plus}Create route</button></div>`)}
    ${card("What the other side sees", `<div class="gw-cmp">
        <div><span class="cap">You send</span><ul><li>your IP address</li><li>your browser and cookies</li><li>your request</li></ul></div>
        <div class="gw-arrow">${IC.arrow}</div>
        <div><span class="cap ac">It sees</span><ul class="g"><li>SELEN's server</li><li>"SELEN-Gateway/1", no cookies</li><li>your request + your sealed key</li></ul></div>
      </div>
      <ul class="tips"><li>Only HTTPS to public addresses; internal networks are refused.</li><li>Nothing that passes through is logged; only a daily call count per route.</li><li>${num(2000)} free calls a day per route during the beta.</li></ul>`)}
  </div>
  ${card(`Your routes <i class="cnt">${routes.length}</i>`, routes.length ? `<div class="gws">${routes.map((r, i) => `<div class="gw">
      <div class="gw-top"><span class="gw-ic">${GL.connect}</span><span class="gw-id"><b>${esc(r.name)}</b><small>${esc(r.base)}</small></span><span class="pill" id="gwc-${i}">…</span><button class="ib" data-gd="${i}" title="Delete route">${IC.trash}</button></div>
      <div class="gw-rows"><div><span>SELEN address</span><code>${esc(origin)}/g/${esc(r.id)}</code><button class="ib" data-gu="${i}" title="Copy address">${IC.copy}</button></div>
        <div><span>Gateway key</span><code>${esc(r.key.slice(0, 10))}…${esc(r.key.slice(-4))}</code><button class="ib" data-gk="${i}" title="Copy key">${IC.copy}</button></div></div>
      <pre class="th-code"><span class="th-lang">curl</span><button class="th-cp" type="button">Copy</button><code>${esc(`curl ${origin}/g/${r.id}/<path> \\\n  -H "x-selen-key: ${r.key}"`)}</code></pre>
    </div>`).join("")}</div>` : `<div class="empty2">${GL.connect}<p>No routes yet. Create one above; its address and key stay in this browser.</p></div>`, "gwc")}`;
  $("#gwmk").onclick = async () => {
    const m = $("#gwmsg"); m.className = "note";
    const b = { name: $("#gwname").value.trim(), base: $("#gwbase").value.trim(), headerName: $("#gwhv").value ? $("#gwhn").value.trim() : "", headerValue: $("#gwhv").value };
    if (!b.base) { m.textContent = "Enter the target base URL."; m.className = "note err"; return; }
    $("#gwmk").disabled = true;
    try {
      const r = await api("/api/gateway/routes", { method: "POST", body: JSON.stringify(b) });
      routes.unshift({ id: r.id, key: r.key, name: r.name, base: r.base, at: Date.now() }); store.set(kG(), routes);
      toast("Route created"); RENDER.connect(v);
    } catch (e) { m.textContent = e.message; m.className = "note err"; $("#gwmk").disabled = false; }
  };
  routes.forEach(async (r, i) => {
    try { const st = await api(`/api/gateway/routes/${r.id}`, { headers: { "x-selen-key": r.key } }); const el = $(`#gwc-${i}`); if (el) { el.textContent = `${num(st.today)} calls today`; el.classList.add("ok"); } }
    catch { const el = $(`#gwc-${i}`); if (el) el.textContent = "not on this node"; }
  });
  $$("[data-gu]").forEach((b) => (b.onclick = () => copy(`${origin}/g/${routes[+b.dataset.gu].id}`, "Address copied")));
  $$("[data-gk]").forEach((b) => (b.onclick = () => copy(routes[+b.dataset.gk].key, "Gateway key copied")));
  $$(".gwc .th-cp").forEach((b) => (b.onclick = () => copy(b.parentElement.querySelector("code").textContent, "Copied")));
  $$("[data-gd]").forEach((b) => (b.onclick = async () => {
    const r = routes[+b.dataset.gd];
    if (!confirm(`Delete the route "${r.name}"? Apps using its address stop working.`)) return;
    try { await api(`/api/gateway/routes/${r.id}`, { method: "DELETE", headers: { "x-selen-key": r.key } }); } catch {}
    routes.splice(+b.dataset.gd, 1); store.set(kG(), routes); RENDER.connect(v);
  }));
};

// ---------- Trade: private swap on Robinhood Chain ----------
// The user's own wallet places ETH + a seal; the app then hands the sealed details to the SELEN relayer, which fills
// the order (reveal + swap + payout) in one transaction. Orders and their secrets stay in this browser.
let trCfg = null, trEth = null, trAcct = "", trInfo = null, trQuoteT = 0;
const TRW = "selen.trade.wallet", trHooked = new WeakSet();
const kTr = () => `selen.trade.${TAG}`;
const hexOf = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
const kc = (str) => hexOf(keccak_256(typeof str === "string" ? new TextEncoder().encode(str) : str));
const word = (h) => String(h).replace(/^0x/, "").toLowerCase().padStart(64, "0");
const wei = (txt) => { const [a, b = ""] = String(txt).trim().split("."); if (!/^\d*$/.test(a) || !/^\d*$/.test(b)) throw new Error("Enter an amount like 0.01"); return BigInt(a || "0") * 10n ** 18n + BigInt((b + "0".repeat(18)).slice(0, 18) || "0"); };
const units = (v, d, show = 6) => { const x = BigInt(v), one = 10n ** BigInt(d), fr = (x % one).toString().padStart(d, "0").slice(0, show).replace(/0+$/, ""); return (x / one).toLocaleString("en-US") + (fr ? "." + fr : ""); };
const shortA = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const trWant = () => "0x" + (trCfg?.chainId || 4663).toString(16);
// the wallet Trade talks to: the one that opened the App, else the one last used for Trade, else the only one installed.
// With several wallets and no choice yet it returns null and the page asks which one, so it never guesses.
function trPick() {
  if (LINKED) return { eth: LINKED.eth, info: { name: LINKED.name, rdns: LINKED.rdns, icon: LINKED.icon } };
  const list = walletList(), last = store.get(TRW);
  return (last && list.find((x) => (last.rdns && x.info.rdns === last.rdns) || (!last.rdns && x.info.name === last.name))) || (list.length === 1 ? list[0] : null);
}
function trUse(w, acct) {
  trEth = w.eth; trAcct = String(acct).toLowerCase(); trInfo = w.info || {};
  store.set(TRW, { rdns: trInfo.rdns || "", name: trInfo.name || "" });
  if (!trHooked.has(trEth)) {
    trHooked.add(trEth);
    trEth.on?.("accountsChanged", (a) => {
      if (trEth !== w.eth) return;
      trAcct = String(a?.[0] || "").toLowerCase();
      if (view === "trade" && !$("#trgo")?.disabled) RENDER.trade($("#view"));
    });
  }
}
// already allowed on this site? pick it up without a popup
async function trSilent() {
  if (trEth && trAcct) return;
  const w = trPick();
  if (!w) return;
  try { const [a] = await w.eth.request({ method: "eth_accounts" }); if (a) trUse(w, a); } catch {}
}
async function trChain() {
  const want = trWant();
  if (String(await trEth.request({ method: "eth_chainId" })).toLowerCase() === want) return;
  try { await trEth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] }); }
  catch (e) {
    if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
    await trEth.request({ method: "wallet_addEthereumChain", params: [{ chainId: want, chainName: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"], blockExplorerUrls: [trCfg?.explorer || "https://robinhoodchain.blockscout.com"] }] });
  }
}
// connects (if needed) and makes sure the wallet is on Robinhood Chain before every transaction
async function trWallet(w) {
  if (!trEth || !trAcct || w) {
    w = w || trPick();
    if (!w) throw new Error(walletList().length ? "Pick the wallet to trade with above." : "No browser wallet found. Install MetaMask, Rabby or OKX Wallet to trade.");
    const [a] = await w.eth.request({ method: "eth_requestAccounts" });
    if (!a) throw new Error("The wallet shared no account.");
    trUse(w, a);
  }
  await trChain();
  return true;
}
async function trReceipt(hash) {
  for (let i = 0; i < 240; i++) {
    const r = await trEth.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (r) { if (r.status !== "0x1") throw new Error("The transaction reverted on Robinhood Chain."); return r; }
    await new Promise((x) => setTimeout(x, 1500));
  }
  throw new Error("No receipt yet; check the explorer.");
}
RENDER.trade = async (v) => {
  v.innerHTML = `<div class="empty2">${GL.trade}<p>Loading the private swap…</p></div>`;
  try { trCfg = await api("/api/trade/config"); } catch { trCfg = { on: false, tokens: [] }; }
  if (!v.isConnected) return;
  if (trCfg.on) await trSilent();
  let onChain = false;
  if (trEth && trAcct) { try { onChain = String(await trEth.request({ method: "eth_chainId" })).toLowerCase() === trWant(); } catch {} }
  if (!v.isConnected) return;
  const wl = walletList(), pick = trPick();
  const trw = trAcct
    ? `${safeIcon(trInfo?.icon) ? `<img src="${esc(safeIcon(trInfo.icon))}" alt="">` : GL.wallet}<span>${esc(trInfo?.name ? trInfo.name + " · " : "")}${esc(shortA(trAcct))}</span>${onChain ? `<span class="pill ok">Robinhood Chain</span>` : `<span class="pill">Switches to Robinhood Chain when you place</span>`}${!LINKED && wl.length > 1 ? `<button class="tr-chg" id="trchg">Change</button>` : ""}`
    : pick || wl.length < 2
      ? `<button class="btn sm" id="trconnect">${pick ? wIcon(pick.info) : GL.wallet}Connect ${esc(pick?.info?.name || "a wallet")} to trade</button>`
      : `<span class="tr-pick">Trade with</span>${wl.map((w, i) => `<button class="btn sm" data-trw="${i}">${wIcon(w.info)}${esc(w.info.name || "Browser wallet")}</button>`).join("")}`;
  const orders = store.get(kTr()) || [];
  const capEth = trCfg.cap ? units(trCfg.cap, 18, 4) : "0.05";
  const exp = trCfg.explorer || "https://robinhoodchain.blockscout.com";
  v.innerHTML = `<div class="grid two">
    ${card("New sealed order", trCfg.on ? `
      <div class="tr-wallet" id="trw">${trw}</div>
      <div class="field"><label>You pay</label><div class="amt-in"><input class="input" id="tramt" inputmode="decimal" placeholder="0.01" autocomplete="off"><span class="unit">ETH</span></div><span class="note">Up to ${esc(capEth)} ETH per order until an outside audit.</span></div>
      <div class="field"><label>You get</label><div class="tr-get"><select class="input" id="trtok">${trCfg.tokens.map((t) => `<option value="${esc(t.symbol)}">${esc(t.symbol)} · ${esc(t.name)}</option>`).join("")}</select><b id="trout">—</b></div></div>
      <div class="field"><label>Slippage</label><div class="seg wide" id="trslip"><button data-sl="50">0.5%</button><button data-sl="100" class="on">1%</button><button data-sl="300">3%</button></div></div>
      <div class="field"><label>Send the tokens to</label><div class="seg wide" id="trpay"><button data-py="me" class="on">My wallet</button><button data-py="other">Another address</button></div>
        <input class="input" id="trpayto" placeholder="0x… payout address" autocomplete="off" spellcheck="false" hidden></div>
      <div class="send-go"><button class="btn solid" id="trgo">${GL.seal}Place sealed order</button></div>
      <div class="steps" id="trsteps"></div>` : `<div class="empty2">${GL.trade}<p>The private swap opens as soon as its contract is live on Robinhood Chain.</p></div>`, "tradec")}
    <div class="col">
      ${card("What the chain sees", `<div class="gw-cmp">
          <div><span class="cap">While it waits</span><ul><li>an amount of ETH</li><li>a hash (the seal)</li></ul></div>
          <div class="gw-arrow">${IC.arrow}</div>
          <div><span class="cap ac">When it fills</span><ul class="g"><li>the swap and the payout</li><li>in one transaction</li></ul></div>
        </div>
        <ul class="tips"><li>Your ETH goes two ways only: into the swap you sealed, or back to you. The relayer cannot change the token, the minimum or the payout.</li><li>Not filled? Take it back any time with Refund.</li><li>The SELEN relayer sees the sealed details only to fill them, and keeps nothing afterwards.</li></ul>`)}
      ${trCfg.contract ? card("Contract", `<div class="n-grid one"><div><span>SealedSwap</span><b><a class="ac" href="${esc(exp)}/address/${esc(trCfg.contract)}" target="_blank" rel="noopener">${esc(shortA(trCfg.contract))}</a></b></div><div><span>Source</span><b><a class="ac" href="${esc(exp)}/address/${esc(trCfg.contract)}?tab=contract" target="_blank" rel="noopener">Verified on the explorer</a></b></div><div><span>Pools</span><b>Uniswap v3 on Robinhood Chain</b></div></div>`) : ""}
    </div>
  </div>
  ${card(`Your orders <i class="cnt">${orders.length}</i>`, orders.length ? `<div class="txs big">${orders.map((o, i) => `<div class="tx tr-o"><span class="tx-ic">${GL.trade}</span><span class="tx-main"><b>#${esc(o.id || "…")} · ${esc(units(o.amount, 18, 5))} ETH → ${esc(o.symbol)}</b><small>${o.fillTx ? `filled · <a class="ac" href="${esc(exp)}/tx/${esc(o.fillTx)}" target="_blank" rel="noopener">${esc(o.fillTx.slice(0, 10))}…</a> · ${esc(o.got || "")} ${esc(o.symbol)}` : o.refundTx ? `refunded · <a class="ac" href="${esc(exp)}/tx/${esc(o.refundTx)}" target="_blank" rel="noopener">${esc(o.refundTx.slice(0, 10))}…</a>` : `placed · <a class="ac" href="${esc(exp)}/tx/${esc(o.placeTx)}" target="_blank" rel="noopener">${esc(o.placeTx.slice(0, 10))}…</a>${o.err ? ` · <span class="bad">${esc(o.err)}</span>` : ""}`}</small></span>
      <span class="st ${o.fillTx ? "ok" : o.refundTx ? "dim" : "warn"}">${o.fillTx ? "filled" : o.refundTx ? "refunded" : "open"}</span>
      ${!o.fillTx && !o.refundTx && o.id ? `<span class="tr-act"><button class="btn sm" data-trf="${i}">Fill now</button><button class="btn sm" data-trr="${i}">Refund</button></span>` : `<span></span>`}</div>`).join("")}</div>` : `<div class="empty2">${GL.trade}<p>No orders yet.</p></div>`, "trordc")}`;
  if (!trCfg.on) return;
  let slip = 100n, pay = "me";
  const tokOf = () => trCfg.tokens.find((t) => t.symbol === $("#trtok").value);
  const doQuote = () => {
    clearTimeout(trQuoteT);
    trQuoteT = setTimeout(async () => {
      const a = $("#tramt").value.trim(), out = $("#trout");
      if (!a || !Number(a)) { out.textContent = "—"; return; }
      try { const q = await api(`/api/trade/quote?token=${encodeURIComponent(tokOf().symbol)}&amount=${encodeURIComponent(a)}`); out.dataset.raw = q.amountOut; out.textContent = `≈ ${Number(q.display).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${tokOf().symbol}`; }
      catch (e) { out.textContent = e.message; delete out.dataset.raw; }
    }, 350);
  };
  $("#tramt").oninput = doQuote; $("#trtok").onchange = doQuote;
  $$("#trslip button").forEach((b) => (b.onclick = () => { slip = BigInt(b.dataset.sl); $$("#trslip button").forEach((x) => x.classList.toggle("on", x === b)); }));
  $$("#trpay button").forEach((b) => (b.onclick = () => { pay = b.dataset.py; $$("#trpay button").forEach((x) => x.classList.toggle("on", x === b)); $("#trpayto").hidden = pay !== "other"; }));
  $("#trconnect") && ($("#trconnect").onclick = async () => { try { await trWallet(); RENDER.trade(v); } catch (e) { toast(walletErr(e)); } });
  $$("[data-trw]").forEach((b) => (b.onclick = async () => { try { await trWallet(wl[+b.dataset.trw]); RENDER.trade(v); } catch (e) { toast(walletErr(e)); } }));
  $("#trchg") && ($("#trchg").onclick = () => { trEth = null; trAcct = ""; trInfo = null; store.set(TRW, null); RENDER.trade(v); });
  const step = (t, cls = "") => $("#trsteps").insertAdjacentHTML("beforeend", `<div class="sp ${cls}"><i></i>${t}</div>`);
  async function fillOrder(o) {
    const r = await api("/api/trade/fill", { method: "POST", body: JSON.stringify({ id: o.id, tokenOut: o.token, fee: o.fee, minOut: o.minOut, payout: o.payout, salt: o.salt }) });
    o.fillTx = r.tx; o.got = r.display; delete o.err;
    return r;
  }
  $("#trgo").onclick = async () => {
    $("#trsteps").innerHTML = "";
    const btn = $("#trgo"); btn.disabled = true;
    const list = store.get(kTr()) || [];
    let o = null;
    try {
      await trWallet();
      const t = tokOf(), amount = wei($("#tramt").value);
      if (amount <= 0n) throw new Error("Enter an amount.");
      if (trCfg.cap && amount > BigInt(trCfg.cap)) throw new Error(`At most ${capEth} ETH per order for now.`);
      const q = await api(`/api/trade/quote?token=${encodeURIComponent(t.symbol)}&amount=${encodeURIComponent($("#tramt").value.trim())}`);
      const minOut = (BigInt(q.amountOut) * (10000n - slip)) / 10000n;
      const payout = (pay === "other" ? $("#trpayto").value.trim() : trAcct).toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(payout)) throw new Error("Enter a valid payout address (0x…).");
      const salt = "0x" + hexOf(crypto.getRandomValues(new Uint8Array(32)));
      const enc = word(trAcct) + word(t.address) + word(t.fee.toString(16)) + word(minOut.toString(16)) + word(payout) + word(salt);
      const seal = "0x" + kc(new Uint8Array(enc.match(/../g).map((h) => parseInt(h, 16))));
      const expiry = Math.floor(Date.now() / 1000) + 3600;
      const data = "0x" + kc("place(bytes32,uint64)").slice(0, 8) + word(seal) + word(expiry.toString(16));
      step(`Sealed: ${esc(units(amount, 18, 6))} ETH for at least ${esc(units(minOut, t.decimals, 6))} ${esc(t.symbol)}. Confirm in your wallet.`);
      const hash = await trEth.request({ method: "eth_sendTransaction", params: [{ from: trAcct, to: trCfg.contract, value: "0x" + amount.toString(16), data }] });
      o = { placeTx: hash, amount: amount.toString(), token: t.address, symbol: t.symbol, fee: t.fee, minOut: minOut.toString(), payout, salt, at: Date.now() };
      list.unshift(o); store.set(kTr(), list);
      step(`Placed: <a class="ac" href="${esc(trCfg.explorer)}/tx/${esc(hash)}" target="_blank" rel="noopener">${esc(hash.slice(0, 12))}…</a>. Waiting for the block.`);
      const rc = await trReceipt(hash);
      const topic = "0x" + kc("Placed(uint256,address,uint256,bytes32,uint64)");
      const log = rc.logs.find((l) => l.address.toLowerCase() === trCfg.contract.toLowerCase() && l.topics[0] === topic);
      if (!log) throw new Error("Could not find the order in the receipt.");
      o.id = BigInt(log.topics[1]).toString(); store.set(kTr(), list);
      step(`Order #${esc(o.id)} is on chain as ETH + a seal. Handing the sealed details to the relayer.`);
      const r = await fillOrder(o); store.set(kTr(), list);
      step(`Filled: ${esc(r.display)} ${esc(r.token)} paid to ${esc(shortA(payout))} in <a class="ac" href="${esc(trCfg.explorer)}/tx/${esc(r.tx)}" target="_blank" rel="noopener">${esc(r.tx.slice(0, 12))}…</a>.`, "ok");
      setTimeout(() => RENDER.trade(v), 2500);
    } catch (e) {
      if (o) { o.err = e.message; store.set(kTr(), list); }
      step(esc(walletErr(e)), "err");
    } finally { btn.disabled = false; }
  };
  $$("[data-trf]").forEach((b) => (b.onclick = async () => {
    const list = store.get(kTr()) || [], o = list[+b.dataset.trf];
    b.disabled = true;
    try { await fillOrder(o); toast("Order filled"); } catch (e) { o.err = e.message; toast(e.message); }
    store.set(kTr(), list); RENDER.trade(v);
  }));
  $$("[data-trr]").forEach((b) => (b.onclick = async () => {
    const list = store.get(kTr()) || [], o = list[+b.dataset.trr];
    b.disabled = true;
    try {
      await trWallet();
      const data = "0x" + kc("refund(uint256)").slice(0, 8) + word(BigInt(o.id).toString(16));
      const hash = await trEth.request({ method: "eth_sendTransaction", params: [{ from: trAcct, to: trCfg.contract, data }] });
      await trReceipt(hash);
      o.refundTx = hash; delete o.err; toast("ETH sent back to your wallet");
    } catch (e) { toast(walletErr(e)); }
    store.set(kTr(), list); RENDER.trade(v);
  }));
};


// ---------- the four utilities ----------
const PRODUCTS = [["think", "Think", "Private AI", true], ["pay", "Pay", "Private payments", true], ["connect", "Connect", "Private gateway", true], ["trade", "Trade", "Private swap", true]];
const PIMG = { think: "think2", pay: "pay", connect: "connect", trade: "trade" };

RENDER.overview = async (v) => {
  const keys = store.get(kPK()) || [];
  const routes = store.get(kG()) || [];
  v.innerHTML = `<div class="grid ov">
    <section class="card hero">
      <div class="cover">${coverHtml()}<span class="cover-sweep"></span><a class="cv-edit" href="#/profile">${IC.edit}<span>Edit profile</span></a></div>
      <div class="h-body">
        <span class="avatar xl">${avatarHtml()}</span>
        <div class="h-id">
          ${P.name.trim() ? `<h2>${esc(displayName())}</h2>` : `<h2><a class="h-name" href="#/profile">Add your name${IC.edit}</a></h2>`}
          <span class="h-user">${P.user ? "@" + esc(P.user) : "No account, no email"}</span>
          <p class="h-bio">${P.bio.trim() ? esc(P.bio) : `<span class="dim2">Add a name, a photo and a line about you. It stays in this browser.</span>`}</p>
          <div class="h-chips"><span class="chip2">${GL.seal}Nothing kept on SELEN</span><span class="chip2">${GL.wallet}${trAcct ? esc(shortA(trAcct)) : "No wallet needed to start"}</span></div>
        </div>
        ${SMARK("h-mark")}
      </div>
    </section>
    <section class="card bal">
      <header class="c-head"><h3>Today</h3><span class="pill" id="ovstate">reading</span></header>
      <div class="b-num"><b id="ovfree">—</b><small>free Think messages left</small></div>
      <div class="b-sub" id="ovsub"></div>
      <div class="b-act"><a class="btn solid sm" href="#/think">${GL.think}Ask privately</a><a class="btn sm" href="#/pay">${IC.plus}Add balance</a></div>
    </section>
    <section class="tiles">
      ${[["think", "Think", "Private AI chat and API"], ["pay", "Pay", "USDG keys, no account"], ["connect", "Connect", "Any API, unseen"], ["trade", "Trade", "Sealed swap on Robinhood"]]
        .map(([id, t, s], i) => `<a class="tile" href="#/${id}"><span class="t-ic">${GL[id] || GL.seal}</span><span class="t-tx"><b>${t}</b><small>${s}</small></span><span class="t-n">0${i + 1}</span></a>`).join("")}
    </section>
    ${card("The sealed layer", `<div class="prods">${PRODUCTS.map(([id, name, sub, live]) => `<a class="prod" href="#/${id}"><span class="prod-img"><img src="/img/calm/${PIMG[id]}.jpg" alt="" loading="lazy"></span><span class="prod-tx"><b>${name}</b><small>${sub}</small></span>${live ? "" : "<em>Soon</em>"}</a>`).join("")}</div>`, "prodc")}
    ${card("What stays with you", `<div class="checks">${[
      [true, "Chats stay in this browser", "SELEN keeps no prompts or answers"],
      [true, "Keys stay in this browser", "SELEN keeps only a hash of each"],
      [true, "No account, no email", "a wallet only signs payments and trades"],
      [true, "Profile stays local", "never sent anywhere"],
    ].map(([ok, t, s]) => `<div class="ck ${ok ? "ok" : "warn"}"><span class="ck-i">${ok ? IC.check : "!"}</span><span><b>${t}</b><small>${s}</small></span></div>`).join("")}</div>`, "sec")}
  </div>`;
  const [m, bals] = await Promise.all([api("/api/think/models").catch(() => null), Promise.all(keys.map((k) => keyInfo(k.key)))]);
  if (!v.isConnected) return;
  const total = bals.reduce((s, b) => s + (b && !b.closed ? Number(b.balance_usd) : 0), 0);
  countTo($("#ovfree"), m ? num(m.left) : "0");
  $("#ovstate").textContent = m?.on ? "live" : "resting"; $("#ovstate").classList.toggle("ok", !!m?.on);
  $("#ovsub").innerHTML = `<span><i class="d ok"></i>${m ? `${num(m.perDay)} a day, reset 00:00 UTC` : "Think unreachable"}</span><span><i class="d"></i>$${total.toFixed(2)} on ${num(keys.length)} Pay key${keys.length === 1 ? "" : "s"}</span><span><i class="d"></i>${num(routes.length)} Connect route${routes.length === 1 ? "" : "s"}</span>`;
};

// ---------- Pay: prepaid keys funded with USDG on Robinhood Chain (x402, no gas) ----------
// The wallet signs one USDG transfer authorization (EIP-3009); SELEN's relayer submits it and pays the gas. The key is
// shown once and kept in this browser; the node keeps a hash of it, its balance and the paying wallet.
const kPK = () => `selen.paykeys.${TAG}`, ACTIVE = `selen.paykey.active.${TAG}`;
const keyInfo = (key) => fetch("/v1/keys/me", { headers: { authorization: `Bearer ${key}` } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const b64json = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o))));
const unb64json = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));
let payCfg = null;
async function x402(path, body, extraHeaders = {}) {
  const post = (h = {}) => fetch(path, { method: "POST", headers: { "content-type": "application/json", ...extraHeaders, ...h }, body: JSON.stringify(body) });
  const first = await post();
  if (first.status !== 402) { const j = await first.json().catch(() => ({})); if (!first.ok) throw new Error(j.error?.message || `HTTP ${first.status}`); return j; }
  const req = unb64json(first.headers.get("payment-required") || "");
  const a = req.accepts?.[0];
  if (!a || a.network !== "eip155:4663") throw new Error("Unexpected payment terms.");
  await trWallet();
  const bal = BigInt(await trEth.request({ method: "eth_call", params: [{ to: a.asset, data: "0x70a08231" + word(trAcct) }, "latest"] }));
  if (bal < BigInt(a.amount)) throw new Error(`This wallet holds ${units(bal, 6, 2)} USDG on Robinhood Chain; ${units(a.amount, 6, 2)} is needed.`);
  const nonce = "0x" + hexOf(crypto.getRandomValues(new Uint8Array(32)));
  const auth = { from: trAcct, to: a.payTo, value: a.amount, validAfter: "0", validBefore: String(Math.floor(Date.now() / 1000) + 900), nonce };
  const typed = {
    types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
      TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] },
    primaryType: "TransferWithAuthorization",
    domain: { name: a.extra.name, version: a.extra.version, chainId: 4663, verifyingContract: a.asset },
    message: auth,
  };
  const signature = await trEth.request({ method: "eth_signTypedData_v4", params: [trAcct, JSON.stringify(typed)] });
  const paid = await post({ "payment-signature": b64json({ x402Version: 2, accepted: a, payload: { signature, authorization: auth } }) });
  const j = await paid.json().catch(() => ({}));
  if (!paid.ok) throw new Error(j.error?.message || `HTTP ${paid.status}`);
  return j;
}

RENDER.pay = async (v) => {
  v.innerHTML = `<div class="empty2">${GL.pay || GL.seal}<p>Loading Pay…</p></div>`;
  try { payCfg = await api("/api/pay"); } catch { payCfg = { on: false }; }
  if (!v.isConnected) return;
  if (payCfg.on) await trSilent();
  const keys = store.get(kPK()) || [];
  const active = store.get(ACTIVE);
  const exp = payCfg.explorer || "https://robinhoodchain.blockscout.com";
  v.innerHTML = `<div class="grid two">
    ${card("New prepaid key", payCfg.on ? `
      <p class="body">Pay once in USDG on Robinhood Chain and get an API key that works in Think and in your own code. Your wallet signs one authorization; SELEN's relayer sends it and pays the gas.</p>
      <div class="tr-wallet" id="pyw">${trAcct ? `${safeIcon(trInfo?.icon) ? `<img src="${esc(safeIcon(trInfo.icon))}" alt="">` : GL.wallet}<span>${esc(trInfo?.name ? trInfo.name + " · " : "")}${esc(shortA(trAcct))}</span>` : `<button class="btn sm" id="pyconnect">${GL.wallet}Connect a wallet</button>`}</div>
      <div class="field"><label>Amount</label><div class="seg wide" id="pyamt">${[2, 5, 20, 50].map((n, i) => `<button data-am="${n}" class="${i === 1 ? "on" : ""}">$${n}</button>`).join("")}</div></div>
      <div class="btn-row"><button class="btn solid" id="pygo">${IC.plus}Pay and create key</button></div>
      <p class="note" id="pymsg">From $${esc(payCfg.minDepositUsd)} to $${esc(payCfg.maxDepositUsd)}. USDG goes to SELEN's pay wallet <a class="ac" href="${esc(exp)}/address/${esc(payCfg.payTo)}" target="_blank" rel="noopener">${esc(shortA(payCfg.payTo))}</a>.</p>` : `<p class="body">Pay is resting on this node right now.</p>`, "pyc")}
    <div class="col">
      ${card(`Your keys <i class="cnt">${keys.length}</i>`, keys.length ? `<div class="keys pykeys" id="pykeys">${keys.map((k, i) => `<div class="key py" data-i="${i}"><code>${esc(k.key.slice(0, 14))}…${esc(k.key.slice(-4))}</code><b class="pybal" id="pyb${i}">…</b>
        <span class="py-act"><button class="ib" data-kc="${i}" title="Copy key">${IC.copy}</button><button class="btn sm ${active === k.key ? "solid" : ""}" data-use="${i}">${active === k.key ? "Used in chat" : "Use in chat"}</button><button class="btn sm" data-top="${i}">Top up</button><button class="btn sm" data-close="${i}">Close</button></span></div>`).join("")}</div>
        <p class="note">A key keeps its free daily calls; past them, each call takes its real cost from the balance. Close a key and what is left goes back to the wallet that paid.</p>` : `<div class="empty2">${GL.key || GL.seal}<p>No paid keys in this browser yet.</p></div>`)}
      ${card("How it is priced", `<ul class="tips"><li>Each call costs the model host's price for the tokens it used, plus ${Math.round(((payCfg.markup || 1.25) - 1) * 100)}%. You see the charge on every API answer.</li><li>Think still gives free messages every day; a key's balance is only used after them.</li><li>Agents can skip keys: call the API without one and it answers 402 with a price; sign it and resend. The smallest charge per call is $${esc(payCfg.minCallUsd || "0.01")}, because each one is settled on chain.</li></ul>`)}
      ${card("What is public", `<ul class="tips"><li>On Robinhood Chain: that your wallet paid SELEN's pay wallet, how much and when.</li><li>On SELEN: a hash of your key, its balance, the paying wallet and a count of tokens per call. Never what you asked or what came back.</li></ul>`)}
    </div>
  </div>`;
  $$("#pyamt button").forEach((b) => (b.onclick = () => $$("#pyamt button").forEach((x) => x.classList.toggle("on", x === b))));
  $("#pyconnect") && ($("#pyconnect").onclick = async () => { try { await trWallet(); RENDER.pay(v); } catch (e) { toast(walletErr(e)); } });
  const msg = (t, cls = "note") => { const m = $("#pymsg"); if (m) { m.className = cls; m.textContent = t; } };
  $("#pygo") && ($("#pygo").onclick = async () => {
    const amount = Number($("#pyamt .on")?.dataset.am || 5);
    const b = $("#pygo"); b.disabled = true;
    try {
      msg("Sign the USDG authorization in your wallet…");
      const r = await x402("/v1/keys", { amount_usd: amount });
      const list = store.get(kPK()) || [];
      list.unshift({ key: r.key, at: Date.now(), owner: r.owner, tx: r.transaction });
      store.set(kPK(), list);
      if (!store.get(ACTIVE)) store.set(ACTIVE, r.key);
      copy(r.key, "Key made and copied");
      RENDER.pay(v);
    } catch (e) { msg(walletErr(e), "note err"); }
    finally { if (b.isConnected) b.disabled = false; }
  });
  keys.forEach(async (k, i) => {
    const info = await keyInfo(k.key);
    const el = $("#pyb" + i);
    if (!el) return;
    el.textContent = !info ? "unknown" : info.closed ? "closed" : `$${Number(info.balance_usd).toFixed(4)}`;
    el.title = info ? `deposited $${info.deposited_usd} · spent $${info.spent_usd} · ${info.calls} paid calls` : "";
  });
  $$("[data-kc]").forEach((b) => (b.onclick = () => copy(keys[+b.dataset.kc].key, "Key copied")));
  $$("[data-use]").forEach((b) => (b.onclick = () => { store.set(ACTIVE, keys[+b.dataset.use].key); toast("Think will use this key after the free messages"); RENDER.pay(v); }));
  $$("[data-top]").forEach((b) => (b.onclick = async () => {
    const amt = Number(prompt("Top up how many USD (USDG)?", "5"));
    if (!amt) return;
    b.disabled = true;
    try { await x402("/v1/keys/topup", { amount_usd: amt }, { authorization: `Bearer ${keys[+b.dataset.top].key}` }); toast("Topped up"); RENDER.pay(v); }
    catch (e) { toast(walletErr(e)); b.disabled = false; }
  }));
  $$("[data-close]").forEach((b) => (b.onclick = async () => {
    const k = keys[+b.dataset.close];
    if (!confirm("Close this key? What is left goes back to the wallet that paid, and the key stops working.")) return;
    b.disabled = true;
    try {
      const r = await fetch("/v1/keys/me", { method: "DELETE", headers: { authorization: `Bearer ${k.key}` } }).then((x) => x.json());
      if (r.error) throw new Error(r.error.message);
      keys.splice(+b.dataset.close, 1); store.set(kPK(), keys);
      if (store.get(ACTIVE) === k.key) store.set(ACTIVE, null);
      toast(`Closed. $${r.refunded_usd} sent back`);
      RENDER.pay(v);
    } catch (e) { toast(e.message); b.disabled = false; }
  }));
};

let draft = null;
RENDER.profile = (v) => {
  draft = { ...P };
  v.innerHTML = `<div class="grid two pf">
    ${card("Edit profile", `
      <div class="pf-media">
        <label class="pf-av drop" id="avdrop" title="Upload a photo"><span class="avatar xl" id="avprev"></span><span class="pf-cam">${IC.camera}</span><input type="file" id="avfile" accept="image/*" hidden></label>
        <div class="pf-mt"><b>Profile photo</b><small>Square crop, 320 px. Drop an image here or pick one.</small>
          <div class="btn-row"><button class="btn sm" id="avpick">${IC.up}Upload photo</button><button class="btn sm" id="avrm">${IC.trash}Remove</button></div></div>
      </div>
      <div class="field"><label>Cover</label>
        <div class="covers">${COVERS.map(([id, t]) => `<button class="cv" data-cv="${id}" title="${t}">${coverSvg(id, TAG)}<span>${t}</span></button>`).join("")}<label class="cv up" title="Upload a cover">${IC.camera}<span>Photo</span><input type="file" id="cvfile" accept="image/*" hidden></label></div></div>
      <div class="f2">
        <div class="field"><label>Display name</label><input class="input" id="pn" maxlength="32" placeholder="Your name"></div>
        <div class="field"><label>Username</label><div class="pre"><span>@</span><input class="input" id="pu" maxlength="20" placeholder="handle"></div></div>
      </div>
      <div class="field"><label>Bio <i class="cnt" id="pbn">0/160</i></label><textarea class="input" id="pb" rows="3" maxlength="160" placeholder="A line about you"></textarea></div>
      <div class="f2">
        <div class="field"><label>X</label><div class="pre"><span>${IC.x}</span><input class="input" id="px" maxlength="15" placeholder="handle"></div></div>
        <div class="field"><label>Telegram</label><div class="pre"><span>${IC.tg}</span><input class="input" id="pt" maxlength="32" placeholder="handle"></div></div>
      </div>
      <p class="note err" id="pmsg"></p>
      <div class="btn-row pf-save"><button class="btn solid" id="psave">${IC.check}Save profile</button><span class="note" id="pdirty">Saved in this browser only.</span></div>`, "pfc")}
    <div class="col">
      <section class="card hero mini" id="pfprev"></section>
      ${card("Private by design", `<ul class="tips"><li>Your name and photo live in this browser's storage.</li><li>Nothing here is sent to SELEN, so no one can tie this profile to you.</li><li>Moving to another browser? Export the profile and import it there.</li></ul>
        <div class="btn-row"><button class="btn sm" id="pexp">${IC.down}Export profile</button><label class="btn sm">${IC.up}Import profile<input type="file" id="pimp" accept="application/json,.json" hidden></label></div>`)}
    </div>
  </div>`;
  const F = { pn: "name", pu: "user", pb: "bio", px: "x", pt: "tg" };
  for (const [id, k] of Object.entries(F)) {
    const el = $("#" + id);
    el.value = draft[k] || "";
    el.oninput = () => {
      let val = el.value;
      if (k === "user" || k === "x" || k === "tg") { val = val.replace(/^@+/, "").replace(/[^A-Za-z0-9_]/g, ""); if (val !== el.value) el.value = val; }
      draft[k] = val; dirty();
    };
  }
  const pick = (input, w, h, key) => async (file) => {
    if (!file) return;
    try { draft[key] = await toDataUrl(file, w, h); if (key === "cover") draft.coverStyle = "photo"; dirty(); }
    catch (e) { toast(e.message); }
    input.value = "";
  };
  const setAv = pick($("#avfile"), 320, 320, "avatar"), setCv = pick($("#cvfile"), 1500, 500, "cover");
  $("#avfile").onchange = (e) => setAv(e.target.files[0]);
  $("#cvfile").onchange = (e) => setCv(e.target.files[0]);
  $("#avpick").onclick = () => $("#avfile").click();
  $("#avrm").onclick = () => { draft.avatar = null; dirty(); };
  $$("[data-cv]").forEach((b) => (b.onclick = () => { draft.cover = null; draft.coverStyle = b.dataset.cv; dirty(); }));
  for (const [el, fn] of [[$("#avdrop"), setAv]]) {
    el.ondragover = (e) => { e.preventDefault(); el.classList.add("over"); };
    el.ondragleave = () => el.classList.remove("over");
    el.ondrop = (e) => { e.preventDefault(); el.classList.remove("over"); fn(e.dataTransfer.files[0]); };
  }
  $("#psave").onclick = () => {
    draft.name = draft.name.trim(); draft.bio = draft.bio.trim();
    P = { ...draft };
    if (!store.set(kP(), P)) return ($("#pmsg").textContent = "Browser storage is full. Try a smaller photo.");
    paintChip(); toast("Profile saved"); dirty(false);
  };
  $("#pexp").onclick = () => download(new Blob([JSON.stringify({ app: "selen-dashboard", type: "profile", v: 1, profile: P }, null, 1)], { type: "application/json" }), "selen-profile.json");
  $("#pimp").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (j.type !== "profile" || !j.profile) throw new Error("This is not a SELEN profile file.");
      P = { ...PROFILE0, ...j.profile };
      saveP(); paintChip(); toast("Profile imported"); RENDER.profile(v);
    } catch (err) { toast(err.message); }
  };
  dirty(false);
};
function dirty(on = true) {
  if (!draft) return;
  $("#avprev").innerHTML = avatarHtml(draft);
  $$("[data-cv]").forEach((b) => b.classList.toggle("on", !draft.cover && draft.coverStyle === b.dataset.cv));
  $(".cv.up")?.classList.toggle("on", !!draft.cover);
  $("#pbn").textContent = `${(draft.bio || "").length}/160`;
  $("#pfprev").innerHTML = `<div class="cover">${coverHtml(draft)}<span class="cover-sweep"></span></div>
    <div class="h-body"><span class="avatar xl">${avatarHtml(draft)}</span><div class="h-id"><h2>${esc(displayName(draft))}</h2>
    <span class="h-user">${draft.user ? "@" + esc(draft.user) + " · " : ""}<span class="dim2">this browser</span></span>
    <p class="h-bio">${draft.bio?.trim() ? esc(draft.bio) : `<span class="dim2">Your bio shows here.</span>`}</p>
    <div class="h-chips"><span class="chip2">${GL.seal}Stays in this browser</span>${draft.x ? `<span class="chip2">${IC.x}@${esc(draft.x)}</span>` : ""}${draft.tg ? `<span class="chip2">${IC.tg}@${esc(draft.tg)}</span>` : ""}</div></div></div>`;
  const d = $("#pdirty");
  if (d) { d.textContent = on ? "Unsaved changes" : "Saved in this browser only."; d.className = on ? "note warn" : "note"; }
}
async function toDataUrl(file, w, h) {
  if (!/^image\//.test(file.type)) throw new Error("Pick an image file.");
  if (file.size > 20e6) throw new Error("That image is over 20 MB.");
  const bmp = await createImageBitmap(file);
  const s = Math.max(w / bmp.width, h / bmp.height), sw = w / s, sh = h / s;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, w, h);
  bmp.close?.();
  let url = c.toDataURL("image/webp", 0.86);
  if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", 0.86);
  return url;
}


boot();
