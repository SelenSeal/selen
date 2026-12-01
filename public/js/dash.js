// SELEN dashboard: one page for the whole wallet. Overview, send, receive, activity, mining, faucet, contacts,
// a profile (name, photo, cover, bio) and security. Keys, profile and contacts never leave this browser.
import { $, $$, api, esc, num, short, ago, hashrate, toast, copy, onChain } from "/js/common.js";
import { L, W, chain, store, VAULT, seal, unseal, hasVault, openSeed, sync, spendable, sum, maxSendable, send, drip, changePassword, revealWords, onWallet, tk, amt } from "/js/wallet-core.js";
import { DEFS, GL, IC, avatarSvg, coverSvg, COVERS } from "/js/dash-art.js?v=7";
import { qrcode } from "/vendor/qr.js";
import { keccak_256 } from "/vendor/keccak.js";

const root = $("#root");
document.body.insertAdjacentHTML("afterbegin", DEFS);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const LOGO = `<img class="mk-img" src="/img/mark.webp" width="28" height="28" alt="" draggable="false"><span>selen</span>`;
const SMARK = (cls = "") => `<div class="smark ${cls}"><img src="/img/mark-512.webp" alt="" draggable="false"></div>`;
let net = null; // last /api/status
let A = 0; // asset on screen

// ---------- per-wallet local data ----------
let P = null, CT = [], PF = {};
const kP = () => `selen.profile.${W.tag}`, kC = () => `selen.contacts.${W.tag}`, kF = () => `selen.prefs.${W.tag}`;
const PROFILE0 = { name: "", user: "", bio: "", x: "", tg: "", avatar: null, cover: null, coverStyle: "lattice" };
function loadLocal() {
  P = { ...PROFILE0, ...(store.get(kP()) || {}) };
  CT = store.get(kC()) || [];
  PF = { autolock: 15, backedUp: false, drips: {}, ...(store.get(kF()) || {}) };
}
const saveP = () => store.set(kP(), P) || toast("Browser storage is full. Try a smaller photo.");
const saveC = () => store.set(kC(), CT);
const saveF = () => store.set(kF(), PF);

const avatarHtml = (p = P, seed = W.tag) => (p.avatar ? `<img src="${esc(p.avatar)}" alt="">` : avatarSvg(seed));
const coverHtml = (p = P, seed = W.tag) => (p.cover ? `<img src="${esc(p.cover)}" alt="">` : coverSvg(p.coverStyle || "lattice", seed));
const displayName = (p = P) => p.name.trim() || "Unnamed wallet";

// ================= gate: create, restore, unlock =================
function gateShell(inner) {
  root.innerHTML = `<div class="gate2">
    <section class="g-art">
      <a class="g-logo logo" href="/">${LOGO}</a>
      <div class="g-bg" aria-hidden="true"></div>
      <div class="g-copy">
        <span class="cap">SELEN App</span>
        <h1>The sealed layer,<br><em>in your hands.</em></h1>
        <p>Pay privately today. Private AI, a private gateway and a private swap are on the way. Keys and profile stay in this browser; the network only ever sees sealed transfers.</p>
      </div>
      <div class="g-net" id="gnet"><span class="live"></span><span>connecting to the testnet</span></div>
    </section>
    <section class="g-side"><div class="g-card">${inner}</div></section>
  </div>`;
  if (net) paintGateNet();
}
function paintGateNet() {
  const g = $("#gnet");
  if (g && net) g.innerHTML = `<span class="live"></span><span>Block <b>${num(net.height)}</b></span><span class="sep"></span><span>${hashrate(net.hashrate)}</span><span class="sep"></span><span>ring ${L.PARAMS.ringSize || 16} · ${esc(L.PARAMS.kem || "ML-KEM-768")}</span>`;
}

// ---------- connected browser wallets (EIP-6963, with window.ethereum as fallback) ----------
const LINK = "selen.dash.link", LAST = "selen.dash.last";
const providers = new Map();
let LINKED = null; // { account, name, icon, rdns, eth } while a connected wallet is open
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
const MESSAGE = (a) => `SELEN wallet\n\nSign to open the SELEN wallet that belongs to this Robinhood Chain account. Signing sends nothing and costs nothing.\n\nAccount: ${a.toLowerCase()}`;
async function signSeed(eth, acct) {
  const hexMsg = "0x" + L.bytesToHex(L.utf8(MESSAGE(acct)));
  const sig = await eth.request({ method: "personal_sign", params: [hexMsg, acct] });
  return L.sha256(L.concat(L.utf8("selen/evm-wallet/v1"), L.hexToBytes(String(sig).replace(/^0x/, ""))));
}
const walletErr = (e) => (e?.code === 4001 ? "Request declined in the wallet." : e?.code === -32002 ? "The wallet already has a request open. Check its window." : e?.message || String(e));

function gate() {
  const link = store.get(LINK);
  if (link && (store.get(LAST) === "evm" || !hasVault())) return continueScreen(link);
  if (hasVault()) return unlockScreen();
  chooser();
}

function chooser() {
  askWallets();
  const found = walletList();
  gateShell(`<span class="cap">Open your SELEN wallet</span>
    <h2>Choose how to get in.</h2>
    <div class="ways">
      <button class="way primary" id="cw"><span class="w-ic">${GL.wallet}</span><span class="w-tx"><b>Connect wallet</b><small>MetaMask, Rabby, OKX and others. Sign once; no 24 words to write down.</small></span><span class="w-icons" id="wicons">${found.slice(0, 3).map((w) => safeIcon(w.info.icon) ? `<img src="${esc(safeIcon(w.info.icon))}" alt="">` : "").join("")}</span>${IC.arrow}</button>
      ${hasVault() ? `<button class="way" id="ul"><span class="w-ic">${GL.lock}</span><span class="w-tx"><b>Unlock the wallet saved here</b><small>Made or restored in this browser, opened with its password.</small></span><span></span>${IC.arrow}</button>` : ""}
      <button class="way" id="mk"><span class="w-ic">${GL.key}</span><span class="w-tx"><b>Create a SELEN wallet</b><small>24 words made in this browser. The most private way in.</small></span><span></span>${IC.arrow}</button>
      <button class="way" id="rs"><span class="w-ic">${GL.restore}</span><span class="w-tx"><b>Restore</b><small>Bring a wallet back with its 24 words or a backup file.</small></span><span></span>${IC.arrow}</button>
    </div>`);
  $("#cw").onclick = connectScreen;
  $("#mk").onclick = createScreen;
  $("#rs").onclick = restoreScreen;
  $("#ul") && ($("#ul").onclick = () => unlockScreen());
}

let connectOpen = false;
function connectScreen() {
  askWallets();
  gateShell(`<span class="cap">Connect wallet</span>
    <h2>Pick your wallet.</h2>
    <p class="g-p">Your SELEN wallet is made from one signature of this account: no password, no 24 words. Signing sends nothing and costs nothing. The same account opens the same SELEN wallet here and on the Bridge.</p>
    <div class="ways" id="wlist"></div>
    <p class="note" id="msg"></p>
    <div class="g-btns"><button class="btn" id="back">Back</button></div>`);
  connectOpen = true;
  $("#back").onclick = () => { connectOpen = false; chooser(); };
  paintWallets();
}
function paintWallets() {
  const icons = $("#wicons");
  if (icons) icons.innerHTML = walletList().slice(0, 3).map((w) => safeIcon(w.info.icon) ? `<img src="${esc(safeIcon(w.info.icon))}" alt="">` : "").join("");
  const box = $("#wlist");
  if (!box || !connectOpen) return;
  const list = walletList();
  if (!list.length) {
    const mobile = matchMedia("(pointer: coarse)").matches;
    box.innerHTML = `<div class="nowallet"><b>No wallet found in this browser.</b><span>Install MetaMask, Rabby or OKX Wallet and reload this page.${mobile ? " On a phone, open this page inside your wallet app's browser." : ""}</span>
      ${mobile ? `<a class="btn sm solid" href="https://metamask.app.link/dapp/${esc(location.host + location.pathname)}">Open in MetaMask</a>` : ""}<button class="btn sm" id="nw-create">Create a SELEN wallet instead</button></div>`;
    $("#nw-create").onclick = () => { connectOpen = false; createScreen(); };
    return;
  }
  box.innerHTML = list.map((w, i) => `<button class="way" data-w="${i}"><span class="w-ic">${wIcon(w.info)}</span><span class="w-tx"><b>${esc(w.info.name || "Browser wallet")}</b><small>Detected in this browser</small></span><span></span>${IC.arrow}</button>`).join("");
  $$("[data-w]").forEach((b) => (b.onclick = () => { const w = list[+b.dataset.w]; connectWith(w.eth, w.info); }));
}

function continueScreen(link) {
  askWallets();
  gateShell(`<span class="cap">Welcome back</span>
    <h2>Continue with your wallet.</h2>
    <p class="g-p">Sign once more to open the SELEN wallet of this account. Nothing was kept in this browser.</p>
    <div class="ways"><button class="way primary" id="cont"><span class="w-ic">${link.icon ? `<img src="${esc(link.icon)}" alt="">` : GL.wallet}</span><span class="w-tx"><b>${esc(link.name || "Browser wallet")}</b><small>${esc(short(link.account, 8, 6))}</small></span><span></span>${IC.arrow}</button></div>
    <p class="note" id="msg"></p>
    <div class="g-btns"><button class="btn" id="other">Other ways in</button></div>`);
  $("#other").onclick = chooser;
  $("#cont").onclick = () => {
    const list = walletList();
    const w = list.find((x) => link.rdns && x.info.rdns === link.rdns) || list.find((x) => x.info.name === link.name) || list[0];
    if (!w) { $("#msg").className = "note err"; $("#msg").textContent = "That wallet is not in this browser right now. Open it, or pick another way in."; return; }
    connectWith(w.eth, w.info);
  };
}

async function connectWith(eth, info) {
  const msg = $("#msg");
  const say = (t, cls = "note") => { if (msg) { msg.className = cls; msg.textContent = t; } };
  $$(".way").forEach((b) => (b.disabled = true));
  try {
    say("Waiting for the wallet…");
    const [acct] = await eth.request({ method: "eth_requestAccounts" });
    if (!acct) throw new Error("The wallet shared no account.");
    say("Sign once to open your SELEN wallet. It sends nothing and costs nothing.");
    const seed = await signSeed(eth, acct);
    // smart and passkey accounts sign differently every time; a wallet made from such a signature could never be opened
    // again, so the first time on this browser the signature is asked twice and compared (same check as the Bridge)
    const okKey = `selen.evm.ok.${acct.toLowerCase()}`;
    if (!store.get(okKey)) {
      say("Sign once more: this checks that the wallet signs the same way every time.");
      const again = await signSeed(eth, acct);
      const same = L.bytesToHex(again) === L.bytesToHex(seed);
      again.fill(0);
      if (!same) { seed.fill(0); throw new Error("This wallet signs differently each time (smart and passkey accounts do), so it cannot open a SELEN wallet. Use MetaMask, Rabby or OKX, or create a SELEN wallet."); }
      store.set(okKey, true);
    }
    const name = info?.name || "Browser wallet", icon = safeIcon(info?.icon), rdns = info?.rdns || "";
    LINKED = { account: acct.toLowerCase(), name, icon, rdns, eth };
    store.set(LINK, { account: LINKED.account, name, icon, rdns });
    store.set(LAST, "evm");
    eth.on?.("accountsChanged", (a) => { if (W.open && String(a?.[0] || "").toLowerCase() !== LINKED.account) lock(); });
    connectOpen = false;
    await enter(seed);
  } catch (e) {
    say(walletErr(e), "note err");
    $$(".way").forEach((b) => (b.disabled = false));
  }
}

function createScreen() {
  const seed = L.newSeed();
  const words = L.seedToWords(seed).split(" ");
  gateShell(`<span class="cap">Step 1 of 2 · your 24 words</span>
    <h2>Write these down.</h2>
    <p class="g-p">They are the wallet. Anyone holding them can spend; losing them loses the funds. SELEN never sees or stores them.</p>
    <div class="words24">${words.map((w, i) => `<span><i>${i + 1}</i>${esc(w)}</span>`).join("")}</div>
    <label class="check"><input type="checkbox" id="ok1"> I wrote the 24 words down somewhere safe, off this computer.</label>
    <div class="field"><label>Password for this browser</label><input class="input" type="password" id="pw1" placeholder="at least 8 characters" autocomplete="new-password"></div>
    <div class="field"><label>Repeat password</label><input class="input" type="password" id="pw2" autocomplete="new-password"></div>
    <p class="note err" id="msg"></p>
    <div class="g-btns"><button class="btn solid" id="go">Create wallet</button><button class="btn" id="back">Back</button></div>`);
  $("#back").onclick = chooser;
  $("#go").onclick = async () => {
    const pw = $("#pw1").value, m = $("#msg");
    if (!$("#ok1").checked) return (m.textContent = "Confirm you wrote the words down first.");
    if (pw.length < 8) return (m.textContent = "The password needs at least 8 characters.");
    if (pw !== $("#pw2").value) return (m.textContent = "The passwords do not match.");
    $("#go").disabled = true;
    store.set(VAULT, await seal(seed, pw));
    await enter(seed, { backedUp: true });
  };
}

function restoreScreen() {
  gateShell(`<span class="cap">Restore</span>
    <h2>Bring a wallet back.</h2>
    <div class="seg" role="tablist"><button class="on" data-m="words">24 words</button><button data-m="file">Backup file</button></div>
    <div data-p="words">
      <div class="field"><label>24 words</label><textarea class="input" id="words" rows="4" spellcheck="false" autocomplete="off" placeholder="word1 word2 … word24"></textarea></div>
      <div class="field"><label>New password for this browser</label><input class="input" type="password" id="pw1" autocomplete="new-password"></div>
    </div>
    <div data-p="file" hidden>
      <div class="field"><label>Encrypted backup from a SELEN dashboard</label><label class="drop" id="bkdrop"><input type="file" id="bk" accept="application/json,.json" hidden>${IC.up}<span id="bkname">Choose selen-wallet-backup.json</span></label></div>
      <p class="g-p">The file is still locked with the password it was made with. You unlock it on the next screen.</p>
    </div>
    <p class="note err" id="msg"></p>
    <div class="g-btns"><button class="btn solid" id="go">Restore wallet</button><button class="btn" id="back">Back</button></div>`);
  let mode = "words", file = null;
  $$(".seg button").forEach((b) => (b.onclick = () => {
    mode = b.dataset.m;
    $$(".seg button").forEach((x) => x.classList.toggle("on", x === b));
    $$("[data-p]").forEach((p) => (p.hidden = p.dataset.p !== mode));
  }));
  $("#bk").onchange = (e) => { file = e.target.files[0] || null; $("#bkname").textContent = file ? file.name : "Choose selen-wallet-backup.json"; };
  $("#back").onclick = chooser;
  $("#go").onclick = async () => {
    const m = $("#msg");
    try {
      if (mode === "file") {
        if (!file) throw new Error("Choose the backup file first.");
        const j = JSON.parse(await file.text());
        const v = j.vault || j;
        if (!(v && v.salt && v.iv && v.ct)) throw new Error("This is not a SELEN wallet backup.");
        store.set(VAULT, { v: 1, salt: v.salt, iv: v.iv, ct: v.ct });
        return unlockScreen("Backup loaded. Unlock it with the password it was made with.");
      }
      const seed = L.wordsToSeed($("#words").value);
      const pw = $("#pw1").value;
      if (pw.length < 8) throw new Error("The password needs at least 8 characters.");
      store.set(VAULT, await seal(seed, pw));
      await enter(seed, { backedUp: true });
    } catch (e) { m.textContent = e.message; }
  };
}

function unlockScreen(hint = "") {
  gateShell(`<span class="cap">Locked</span>
    <h2>Unlock your wallet.</h2>
    ${hint ? `<p class="g-p ok">${esc(hint)}</p>` : `<p class="g-p">The wallet saved in this browser opens here, the same one as on the wallet page.</p>`}
    <form id="uf" class="field"><label>Password</label><input class="input" type="password" id="pw" autocomplete="current-password" autofocus></form>
    <p class="note err" id="msg"></p>
    <div class="g-btns"><button class="btn solid" id="go">Unlock</button><button class="btn" id="other">Other ways in</button></div>
    <button class="linkbtn" id="forget">Forgot the password? Remove it from this browser</button>`);
  const go = async (e) => {
    e?.preventDefault();
    $("#go").disabled = true;
    try { await enter(await unseal(store.get(VAULT), $("#pw").value)); }
    catch (err) { $("#msg").textContent = err.message; $("#go").disabled = false; }
  };
  $("#uf").onsubmit = go;
  $("#go").onclick = go;
  $("#pw").focus();
  $("#other").onclick = chooser;
  $("#forget").onclick = () => {
    if (!confirm("Remove the encrypted wallet from this browser? Without its 24 words or a backup file the funds cannot be recovered.")) return;
    store.del(VAULT);
    chooser();
  };
}

// ================= the app =================
const VIEWS = [
  ["overview", "Overview", "Pay"], ["send", "Send", "Pay"], ["receive", "Receive", "Pay"], ["activity", "Activity", "Pay"], ["faucet", "Test coins", "Pay"],
  ["think", "Think", "Products"], ["connect", "Connect", "Products"], ["trade", "Trade", "Products"],
  ["contacts", "Contacts", "You"], ["profile", "Profile", "You"], ["security", "Security", "You"],
];
const SOON_IDS = new Set();
const TITLES = {
  overview: () => { const h = new Date().getHours(); const g = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; return P.name.trim() ? `${g}, <em>${esc(P.name.trim().split(/\s+/)[0])}</em>` : `${g}, <em>welcome back</em>`; },
  send: () => "Send <em>privately</em>", receive: () => "Receive <em>sealed</em>", activity: () => "Every <em>movement</em>",
  faucet: () => "Free <em>test coins</em>", contacts: () => "People you <em>pay</em>",
  think: () => "Think <em>in private</em>", connect: () => "Connect <em>unseen</em>", trade: () => "Trade <em>unseen</em>",
  profile: () => "Your <em>profile</em>", security: () => "Keys and <em>locks</em>",
};
let view = "overview", sendTo = "";

async function enter(seed, opts = {}) {
  if (!LINKED) store.set(LAST, "vault");
  await openSeed(seed);
  loadLocal();
  if (opts.backedUp && !PF.backedUp) { PF.backedUp = true; saveF(); }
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
  startIdle();
  sync();
}

function shell() {
  const sec = (name) => VIEWS.filter((v) => v[2] === name).map(([id, label]) => `<a href="#/${id}" data-v="${id}">${GL[id]}<span>${label}</span>${SOON_IDS.has(id) ? "<em>Soon</em>" : ""}</a>`).join("");
  root.innerHTML = `<div class="app">
    <aside class="rail" id="rail">
      <a class="r-logo logo" href="/" title="Back to selen.network">${LOGO}</a>
      <nav class="r-nav">
        <span class="r-sec">Pay</span>${sec("Pay")}
        <span class="r-sec">Products</span>${sec("Products")}
        <span class="r-sec">You</span>${sec("You")}
      </nav>
      <div class="r-foot">
        <div class="r-net"><span class="live"></span><div><b id="rblock">—</b><small id="rhash">connecting</small></div></div>
        <button class="r-lock" id="lockbtn">${GL.lock}<span>Lock</span></button>
      </div>
    </aside>
    <div class="scrim" id="scrim"></div>
    <div class="main">
      <header class="bar">
        <button class="b-menu" id="menubtn" aria-label="Menu">${IC.menu}</button>
        <div class="b-title"><span class="cap" id="vnum"></span><h1 id="vtitle"></h1></div>
        <form class="b-search" id="search" role="search">${IC.search}<input id="q" placeholder="Block height or transfer id" autocomplete="off" spellcheck="false"></form>
        <a class="b-chip" href="#/profile" id="bchip"></a>
      </header>
      <div class="syncline" id="syncline"><i></i></div>
      <main class="view" id="view"></main>
    </div>
    <nav class="tabbar">${["overview", "send", "receive", "activity", "think"].map((v) => `<a href="#/${v}" data-v="${v}">${GL[v]}<span>${VIEWS.find((x) => x[0] === v)[1]}</span></a>`).join("")}</nav>
  </div>`;
  $("#lockbtn").onclick = lock;
  $("#menubtn").onclick = () => document.body.classList.toggle("menu-open");
  $("#scrim").onclick = () => document.body.classList.remove("menu-open");
  $("#search").onsubmit = (e) => {
    e.preventDefault();
    const q = $("#q").value.trim().toLowerCase();
    if (/^\d+$/.test(q)) open(`/block/${q}`, "_blank", "noopener");
    else if (/^[0-9a-f]{64}$/.test(q)) open(`/tx/${q}`, "_blank", "noopener");
    else return toast("Type a block height or a 64-character transfer id");
    $("#q").value = "";
  };
  paintChip();
  paintNet();
}
function paintChip() {
  const c = $("#bchip");
  if (!c) return;
  const named = !!P.name.trim();
  c.title = named ? "Edit your profile" : "Give this wallet a name";
  c.innerHTML = `<span class="avatar s">${avatarHtml()}</span><span class="c-id">${named ? `<b>${esc(displayName())}</b>` : `<b class="unnamed">Name your wallet${IC.edit}</b>`}<small>${esc(P.user ? "@" + P.user : short(W.quantum, 10, 6))}</small></span>`;
}
function lock() { location.hash = ""; location.reload(); }

function route() {
  const id = (location.hash.match(/^#\/([a-z]+)/) || [])[1];
  view = VIEWS.some((v) => v[0] === id) ? id : "overview";
  document.body.classList.remove("menu-open");
  $$("[data-v]").forEach((a) => a.classList.toggle("on", a.dataset.v === view));
  const i = VIEWS.findIndex((v) => v[0] === view);
  $("#vnum").textContent = `${String(i + 1).padStart(2, "0")} / ${VIEWS[i][1]}`;
  $("#vtitle").innerHTML = TITLES[view]();
  // a fresh #view per visit: a page still loading (Trade, Think) keeps writing into the old, detached one
  const old = $("#view"), v = old.cloneNode(false);
  old.replaceWith(v);
  v.classList.remove("in");
  RENDER[view](v);
  void v.offsetWidth;
  v.classList.add("in");
  document.querySelector(".main")?.scrollTo?.(0, 0);
  scrollTo(0, 0);
}
const rerender = () => { if (RENDER[view] && W.open) { RENDER[view]($("#view"), true); } };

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
const blockLink = (h) => `<a class="ac" href="/block/${h}" target="_blank" rel="noopener">${num(h)}</a>`;
const txLink = (id) => `<a class="ac" href="/tx/${id}" target="_blank" rel="noopener">${short(id, 8, 6)}</a>`;

// balance by block height: + when an output lands, − when it is spent (exact: key images give the spend height)
function balanceLine(a = A) {
  const ev = [];
  for (const o of W.cache.outs) {
    if ((o.a ?? 0) !== a) continue;
    ev.push([o.h, BigInt(o.v)]);
    const s = chain.spent.get(o.ki);
    if (s != null) ev.push([s, -BigInt(o.v)]);
  }
  ev.sort((x, y) => x[0] - y[0]);
  const pts = [];
  let b = 0n;
  for (const [h, d] of ev) { b += d; if (pts.length && pts.at(-1)[0] === h) pts.at(-1)[1] = b; else pts.push([h, b]); }
  if (pts.length) pts.push([Math.max(chain.tip, pts.at(-1)[0]), b]);
  return pts.map(([h, v]) => [h, Number(v) / 1e8]);
}
function sparkSvg(pts) {
  if (new Set(pts.map((p) => p[0])).size < 2) return `<div class="spark-empty">${pts.length ? "Balance history draws as new blocks arrive." : "Your balance line starts with the first coin."}</div>`;
  const W0 = 320, H0 = 84, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs) || 1, y1 = Math.max(...ys) || 1;
  const X = (x) => ((x - x0) / (x1 - x0 || 1)) * W0, Y = (y) => H0 - 6 - (y / y1) * (H0 - 14);
  let d = `M${X(pts[0][0]).toFixed(1)} ${Y(pts[0][1]).toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) d += `H${X(pts[i][0]).toFixed(1)}V${Y(pts[i][1]).toFixed(1)}`;
  return `<svg viewBox="0 0 ${W0} ${H0}" preserveAspectRatio="none" class="spark-svg"><defs><linearGradient id="spk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9be23a" stop-opacity=".32"/><stop offset="1" stop-color="#9be23a" stop-opacity="0"/></linearGradient></defs><path d="${d}V${H0}H0Z" fill="url(#spk)"/><path d="${d}" fill="none" stroke="#c5f03c" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}

// change outputs: landed in a block where this wallet spent one of its own outputs (our transfer paying itself back)
function rowsFor(filter = "all") {
  const spentAt = new Set(W.cache.outs.map((o) => chain.spent.get(o.ki)).filter((h) => h != null));
  const changes = new Set(W.cache.outs.filter((o) => !o.cb && spentAt.has(o.h)).map((o) => o.g));
  const out = [];
  for (const o of W.cache.outs) {
    const kind = o.cb ? (o.h === 0 ? "reserve" : "reward") : changes.has(o.g) ? "change" : "received";
    out.push({ kind, h: o.h, v: BigInt(o.v), a: o.a ?? 0, q: !!o.q, spentAt: chain.spent.get(o.ki) ?? null, confirming: o.h > chain.tip + 1 - L.PARAMS.maturity, sort: o.h });
  }
  // sent transfers carry a time, not a height: place them by the block that was the tip when they were sent
  const tipT = net?.tipTime || Math.floor(Date.now() / 1000), bt = net?.avgBlockTime || L.PARAMS.targetBlockTime || 30;
  for (const s of W.cache.sent) out.push({ kind: "sent", id: s.id, to: s.to, v: BigInt(s.v), a: s.a ?? 0, t: s.t, sort: chain.tip - (tipT - s.t) / bt + 0.5 });
  out.sort((x, y) => y.sort - x.sort);
  return filter === "all" ? out : out.filter((r) => (filter === "rewards" ? r.kind === "reward" || r.kind === "reserve" : r.kind === filter));
}
const KIND = {
  received: ["Received", GL.inbox, "+"], reward: ["Mining reward", GL.reward, "+"], reserve: ["Genesis reserve", GL.reward, "+"],
  change: ["Change", GL.seal, "+"], sent: ["Sent", GL.outbox, "−"],
};
function rowHtml(r) {
  const [label, icon, sign] = KIND[r.kind];
  const meta = r.kind === "sent"
    ? `to ${esc(short(r.to, 12, 6))} · ${txLink(r.id)} · ${ago(r.t)}`
    : `block ${blockLink(r.h)} · ${r.q ? "ML-KEM capsule" : "classic"}`;
  const status = r.kind === "sent" ? `<span class="st">broadcast</span>`
    : r.spentAt != null ? `<span class="st dim">spent at ${num(r.spentAt)}</span>`
    : r.confirming ? `<span class="st warn">confirming</span>` : `<span class="st ok">spendable</span>`;
  return `<div class="tx ${r.kind}"><span class="tx-ic">${icon}</span><span class="tx-main"><b>${label}</b><small>${meta}</small></span>${status}<span class="tx-amt ${sign === "−" ? "out" : ""}">${sign}${amt(r.v, r.a)}<small>${esc(tk(r.a))}</small></span></div>`;
}

// ================= views =================
const RENDER = {};

RENDER.overview = (v, refresh) => {
  const sp = spendable(A);
  const first = W.cache.outs.length ? Math.min(...W.cache.outs.map((o) => o.h)) : null;
  if (!refresh) {
    v.innerHTML = `<div class="grid ov">
      <section class="card hero">
        <div class="cover">${coverHtml()}<span class="cover-sweep"></span><a class="cv-edit" href="#/profile">${IC.edit}<span>Edit profile</span></a></div>
        <div class="h-body">
          <span class="avatar xl">${avatarHtml()}</span>
          <div class="h-id">
            ${P.name.trim() ? `<h2>${esc(displayName())}</h2>` : `<h2><a class="h-name" href="#/profile">Name this wallet${IC.edit}</a></h2>`}
            <span class="h-user">${P.user ? "@" + esc(P.user) + " · " : ""}<code>${esc(short(W.quantum, 12, 8))}</code><button class="ib" data-cp="q" title="Copy quantum address">${IC.copy}</button></span>
            <p class="h-bio">${P.bio.trim() ? esc(P.bio) : `<span class="dim2">Add a name, a photo and a line about you. It stays in this browser.</span>`}</p>
            <div class="h-chips"><span class="chip2">${GL.seal}Quantum sealed</span><span class="chip2" id="ovsince">${first != null ? `Since block ${num(first)}` : "No coins yet"}</span>${LINKED ? `<span class="chip2 lk" title="Opened with ${esc(LINKED.name)}">${LINKED.icon ? `<img src="${esc(LINKED.icon)}" alt="">` : GL.wallet}${esc(short(LINKED.account, 6, 4))}</span>` : ""}${P.x ? `<a class="chip2" href="https://x.com/${esc(P.x)}" target="_blank" rel="noopener">${IC.x}@${esc(P.x)}</a>` : ""}${P.tg ? `<a class="chip2" href="https://t.me/${esc(P.tg)}" target="_blank" rel="noopener">${IC.tg}@${esc(P.tg)}</a>` : ""}</div>
          </div>
          ${SMARK("h-mark")}
        </div>
      </section>
      <section class="card bal">
        <header class="c-head"><h3>Spendable</h3><span class="pill" id="ovstate">syncing</span></header>
        <div class="b-num"><b id="ovbal">0</b><small>${esc(tk(A))}</small></div>
        <div class="b-sub" id="ovsub"></div>
        <div class="spark" id="spark"></div>
        <div class="b-act"><a class="btn solid sm" href="#/send">${IC.up}Send</a><a class="btn sm" href="#/receive">${IC.down}Receive</a></div>
      </section>
      <section class="tiles">
        ${[["send", "Send", "Sign inside a ring of 16"], ["receive", "Receive", "Sealed with ML-KEM-768"], ["think", "Think", "Private AI chat"], ["trade", "Trade", "Sealed swap on Robinhood"]]
          .map(([id, t, s], i) => `<a class="tile" href="#/${id}"><span class="t-ic">${GL[id]}</span><span class="t-tx"><b>${t}</b><small>${s}</small></span><span class="t-n">0${i + 1}</span></a>`).join("")}
      </section>
      ${card("Recent activity", `<div class="txs" id="ovtx"></div>`, "act", `<a class="more" href="#/activity">See all ${IC.arrow}</a>`)}
      ${card("Network", `<div id="ovnet"></div>`, "net", `<span class="pill live-p"><span class="live"></span>live</span>`)}
      ${card("The sealed layer", `<div class="prods">${PRODUCTS.map(([id, name, sub, live]) => `<a class="prod" href="#/${id === "pay" ? "send" : id}"><span class="prod-img"><img src="/img/calm/${id === "think" ? "think2" : id}.jpg" alt="" loading="lazy"></span><span class="prod-tx"><b>${name}</b><small>${sub}</small></span><span class="pill ${live ? "ok" : ""}">${live ? (id === "pay" ? "Live · testnet" : "Live") : "Soon"}</span></a>`).join("")}</div>`, "minec")}
      ${card("Security", `<div id="ovsec"></div>`, "sec", `<a class="more" href="#/security">Manage ${IC.arrow}</a>`)}
    </div>`;
    v.querySelector("[data-cp=q]").onclick = () => copy(W.quantum, "Quantum address copied");
  }
  countTo($("#ovbal"), amt(sum(sp.list), A));
  $("#ovsub").innerHTML = `<span><i class="d ok"></i>${amt(sum(sp.locked), A)} confirming</span><span><i class="d"></i>${amt(sum(sp.pend), A)} leaving</span>`;
  $("#spark").innerHTML = sparkSvg(balanceLine(A));
  if (first != null && $("#ovsince")) $("#ovsince").textContent = `Since block ${num(first)}`;
  const rows = rowsFor().slice(0, 6);
  $("#ovtx").innerHTML = rows.length ? rows.map(rowHtml).join("") : `<div class="empty2">${GL.faucet}<p>Nothing yet. Take free test coins from the <a class="ac" href="#/faucet">faucet</a> and send your first sealed payment.</p></div>`;
  paintOvNet();
  const checks = LINKED ? [
    [true, `Opens with ${LINKED.name}`, short(LINKED.account, 6, 4)],
    [true, "Nothing stored in this browser", "no password, no seed"],
  ] : [
    [PF.backedUp, "24 words written down", PF.backedUp ? "confirmed" : "not confirmed yet"],
    [true, "Password locks this browser", "PBKDF2 + AES-GCM"],
  ];
  checks.push(
    [!!PF.autolock, "Auto-lock", PF.autolock ? `after ${PF.autolock} min idle` : "off"],
    [true, "Profile stays local", "never sent to the node"]);
  $("#ovsec").innerHTML = `<div class="checks">${checks.map(([ok, t, s]) => `<div class="ck ${ok ? "ok" : "warn"}"><span class="ck-i">${ok ? IC.check : "!"}</span><span><b>${t}</b><small>${s}</small></span></div>`).join("")}</div>`;
};
function paintOvNet() {
  const el = $("#ovnet");
  if (!el || !net) return;
  const target = L.PARAMS.targetBlockTime || 30, bt = Number(net.avgBlockTime) || target;
  const qShare = net.outputs ? net.quantumOutputs / net.outputs : 0;
  el.innerHTML = `<div class="n-top">${ring(Math.min(1, target / Math.max(1, bt)), `<b>${bt.toFixed(1)}s</b><small>block time</small>`)}<div class="n-h"><span class="cap">Height</span><b id="ovh">${num(net.height)}</b><small>target ${target}s · difficulty ${num(net.difficulty)}</small></div></div>
    <div class="n-grid">
      <div><span>Hashrate</span><b>${hashrate(net.hashrate)}</b></div><div><span>Mempool</span><b>${num(net.mempool)}</b></div>
      <div><span>Ring size</span><b>${L.PARAMS.ringSize || 16}</b></div><div><span>Quantum outputs</span><b>${(qShare * 100).toFixed(1)}%</b></div>
      <div><span>Private transfers</span><b>${num(net.transfers)}</b></div><div><span>Faucet reserve</span><b>${amt(net.faucet?.unlocked || 0, 0, 0)}</b></div>
    </div>`;
}

RENDER.send = (v) => {
  const sp = spendable(A);
  const recent = [...new Map([...W.cache.sent].reverse().map((s) => [s.to, s])).values()].slice(0, 4);
  v.innerHTML = `<div class="grid two">
    ${card("New transfer", `
      ${CT.length ? `<div class="picks"><span class="cap">Contacts</span><div class="pick-row">${CT.slice(0, 8).map((c, i) => `<button class="pk" data-ct="${i}"><span class="avatar xs">${avatarSvg(c.address)}</span>${esc(c.name)}</button>`).join("")}</div></div>` : ""}
      <div class="field"><label>To address</label><textarea class="input" id="to" rows="3" spellcheck="false" placeholder="selenq1… or selen1…">${esc(sendTo)}</textarea><span class="note" id="tonote"></span></div>
      <div class="field"><label>Amount</label><div class="amt-in"><input class="input" id="amt" inputmode="decimal" placeholder="0.00" autocomplete="off"><span class="unit">${esc(tk(A))}</span><button class="btn sm" id="max" type="button">Max</button></div>
        <span class="note">Spendable ${amt(sum(sp.list), A)} ${esc(tk(A))} · fee ${amt(L.minFee(1, A), A, 6)} ${esc(tk(A))} per started kilobyte</span></div>
      <div class="send-go"><button class="btn solid" id="send">${IC.up}Sign and send</button></div>
      <div class="steps" id="steps"></div>`, "sendc")}
    <div class="col">
      ${card("How this transfer is sealed", `<div class="seal3">
        <div><span class="s-ic">${GL.receive}</span><b>Receiver sealed</b><small>A selenq1 address gets an ML-KEM-768 capsule: who was paid stays hidden even from a quantum computer.</small></div>
        <div><span class="s-ic">${GL.seal}</span><b>Amount hidden</b><small>A Pedersen commitment and a ${L.PARAMS.rangeBits || 48}-bit range proof. Only you and the receiver see the number.</small></div>
        <div><span class="s-ic">${GL.contacts}</span><b>Sender in a ring of ${L.PARAMS.ringSize || 16}</b><small>Your input is signed together with ${(L.PARAMS.ringSize || 16) - 1} other outputs from the chain.</small></div>
      </div>`)}
      ${recent.length ? card("Sent recently", `<div class="rec">${recent.map((s) => `<button class="rc" data-to="${esc(s.to)}"><span class="avatar xs">${avatarSvg(s.to)}</span><span><b>${esc(contactName(s.to) || short(s.to, 10, 6))}</b><small>${amt(s.v, s.a ?? 0)} ${esc(tk(s.a ?? 0))} · ${ago(s.t)}</small></span>${IC.arrow}</button>`).join("")}</div>`) : ""}
    </div>
  </div>`;
  sendTo = "";
  const toEl = $("#to");
  const check = () => {
    const a = toEl.value.trim().replace(/\s+/g, ""), n = $("#tonote");
    if (!a) { n.textContent = ""; n.className = "note"; return; }
    const ok = L.isAddress(a), name = contactName(a);
    n.textContent = ok ? `${a.startsWith("selenq1") ? "Quantum address: receiver sealed with ML-KEM-768." : "Classic address: receiver found with elliptic curves."}${name ? ` Contact: ${name}.` : ""}` : "Not a SELEN address yet.";
    n.className = ok ? "note ok" : "note err";
  };
  toEl.oninput = check; check();
  $$("[data-ct]").forEach((b) => (b.onclick = () => { toEl.value = CT[+b.dataset.ct].address; check(); }));
  $$("[data-to]").forEach((b) => (b.onclick = () => { toEl.value = b.dataset.to; check(); }));
  $("#max").onclick = () => { const m = maxSendable(A); if (!m) return toast("Nothing spendable yet"); $("#amt").value = L.fmtAsset(m, A).replace(/,/g, ""); };
  $("#send").onclick = async () => {
    const st = $("#steps"), btn = $("#send");
    btn.disabled = true;
    st.innerHTML = "";
    const step = (t, cls = "") => st.insertAdjacentHTML("beforeend", `<div class="sp ${cls}"><i></i>${t}</div>`);
    try {
      const r = await send(toEl.value, $("#amt").value, A, (t) => step(esc(t)));
      step(`Sent ${amt(r.amount, A)} ${esc(tk(A))}. Transfer ${txLink(r.id)} is in the mempool and confirms with the next block.`, "ok");
      toEl.value = ""; $("#amt").value = ""; check();
    } catch (e) { step(esc(e.message), "err"); }
    finally { btn.disabled = false; }
  };
};
const contactName = (addr) => CT.find((c) => c.address === addr)?.name || "";

let rxMode = "q";
RENDER.receive = (v) => {
  const addr = rxMode === "q" ? W.quantum : W.classic;
  const got = rowsFor("received").slice(0, 5);
  v.innerHTML = `<div class="grid two rx">
    ${card("Your address", `
      <div class="seg" role="tablist"><button data-m="q" class="${rxMode === "q" ? "on" : ""}">Quantum · selenq1</button><button data-m="c" class="${rxMode === "c" ? "on" : ""}">Classic · selen1</button></div>
      <div class="qr-wrap"><div class="qr-frame"><canvas id="qr"></canvas></div>
        <div class="qr-side">
          <span class="tag ${rxMode === "q" ? "q" : ""}">${rxMode === "q" ? "recommended" : "shorter"}</span>
          <p class="body">${rxMode === "q" ? "Payments here carry an ML-KEM-768 capsule, so who received them stays sealed even against a future quantum computer. The address is long because it holds a 1,184-byte lattice public key." : "Found with elliptic-curve key exchange. Fine today and easy to read out, but not sealed against Q-day."}</p>
          <div class="btn-row"><button class="btn solid sm" id="cpaddr">${IC.copy}Copy address</button><button class="btn sm" id="dlqr">${IC.down}Save QR</button></div>
        </div></div>
      <div class="addrbox2" id="addrtxt">${esc(addr)}</div>`, "rxc")}
    <div class="col">
      ${card("Received lately", got.length ? `<div class="txs">${got.map(rowHtml).join("")}</div>` : `<div class="empty2">${GL.receive}<p>No payments yet. Share the address, or take tSELEN from the <a class="ac" href="#/faucet">faucet</a>.</p></div>`)}
      ${card("Good to know", `<ul class="tips"><li>Each payment lands on a fresh one-time key. Nobody can list what this address received.</li><li>New coins spend after ${L.PARAMS.maturity} confirmations, about ${Math.round((L.PARAMS.maturity * (L.PARAMS.targetBlockTime || 30)) / 60)} minutes.</li><li>Both addresses belong to the same 24 words.</li></ul>`)}
    </div>
  </div>`;
  drawQr($("#qr"), addr);
  $$(".rx .seg button").forEach((b) => (b.onclick = () => { rxMode = b.dataset.m; RENDER.receive(v); }));
  $("#cpaddr").onclick = () => copy(addr, "Address copied");
  $("#dlqr").onclick = () => $("#qr").toBlob((b) => download(b, `selen-${rxMode === "q" ? "quantum" : "classic"}-address.png`));
};
function drawQr(cv, text) {
  const q = qrcode(0, "L");
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), margin = 3, cell = Math.max(3, Math.floor(620 / (n + margin * 2)));
  const size = (n + margin * 2) * cell;
  cv.width = cv.height = size;
  const g = cv.getContext("2d");
  g.fillStyle = "#eef5e4"; g.fillRect(0, 0, size, size);
  g.fillStyle = "#0b0e08";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
}
function download(blob, name) {
  const u = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 2000);
}

let actFilter = "all";
RENDER.activity = (v) => {
  const all = rowsFor();
  const counts = { all: all.length, received: 0, rewards: 0, sent: 0, change: 0 };
  for (const r of all) { if (r.kind === "reward" || r.kind === "reserve") counts.rewards++; else counts[r.kind]++; }
  const rows = rowsFor(actFilter);
  v.innerHTML = card("Activity", `
    <div class="filters">${[["all", "All"], ["received", "Received"], ["rewards", "Rewards"], ["sent", "Sent"], ["change", "Change"]].map(([k, t]) => `<button data-f="${k}" class="${actFilter === k ? "on" : ""}">${t}<i>${counts[k]}</i></button>`).join("")}</div>
    <div class="txs big">${rows.length ? rows.map(rowHtml).join("") : `<div class="empty2">${GL.activity}<p>Nothing here yet.</p></div>`}</div>`, "actc", `<button class="btn sm" id="csv" ${all.length ? "" : "disabled"}>${IC.down}Export CSV</button>`);
  $$("[data-f]").forEach((b) => (b.onclick = () => { actFilter = b.dataset.f; RENDER.activity(v); }));
  $("#csv").onclick = () => {
    const lines = [["type", "amount", "asset", "block", "time_utc", "transfer", "to"].join(",")];
    for (const r of all) lines.push([r.kind, L.fmtAsset(r.v, r.a).replace(/,/g, ""), tk(r.a), r.h ?? "", r.t ? new Date(r.t * 1000).toISOString() : "", r.id || "", r.to || ""].join(","));
    download(new Blob([lines.join("\n")], { type: "text/csv" }), "selen-activity.csv");
  };
};

// ---------- Think: private AI chat + API keys ----------
// Chats live in this browser only (localStorage, per wallet). The node stores no prompts or answers; it streams them
// through to zero-data-retention model hosts and keeps only a daily count.
let thTab = "chat", thModels = null, thBusy = false;
const kT = () => `selen.think.${W.tag}`, kK = () => `selen.thinkkeys.${W.tag}`;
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
      <p class="th-foot">Answers come from open models and can be wrong. Free while SELEN is on testnet.</p>
    </section></div>`;
  const list = () => { $("#thlist").innerHTML = T.chats.length ? T.chats.map((c) => `<div class="th-item ${c.id === T.cur ? "on" : ""}" data-c="${c.id}"><span>${esc(c.title || "New chat")}</span><button class="ib th-del" data-del="${c.id}" title="Delete chat">${IC.trash}</button></div>`).join("") : `<p class="th-none">No chats yet.</p>`; };
  const paint = (live) => {
    const c = chat(), m = $("#thmsgs");
    if (!c || !c.msgs.length) {
      m.innerHTML = `<div class="th-empty">${GL.think}<h3>Ask anything, privately.</h3><p>Nothing you type is stored on SELEN, and model hosts that keep data are never used.</p>
        <div class="th-sugg">${["Explain how SELEN seals a payment, simply", "Write a polite reply to a late invoice", "Summarise the pros and cons of proof of work"].map((x) => `<button type="button" data-s="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>`;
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
      const r = await fetch("/api/think/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: T.model, messages: c.msgs.slice(0, -1).filter((x) => !x.err).map(({ role, content }) => ({ role, content })) }) });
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
    ${card("API keys", `<p class="body">SELEN Think speaks the OpenAI API. Point any OpenAI SDK at SELEN and keep your code as it is. Each key gets ${num(300)} free calls a day while SELEN is on testnet.</p>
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
const kG = () => `selen.gateway.${W.tag}`;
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
      <ul class="tips"><li>Only HTTPS to public addresses; internal networks are refused.</li><li>Nothing that passes through is logged; only a daily call count per route.</li><li>${num(2000)} free calls a day per route while SELEN is on testnet.</li></ul>`)}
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
const kTr = () => `selen.trade.${W.tag}`;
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
const SOON = {
};
for (const [id, d] of Object.entries(SOON)) {
  RENDER[id] = (v) => {
    v.innerHTML = `<section class="card soon-card">
      <div class="soon-copy"><span class="soon-tag">${esc(d.tag)} <em>Soon</em></span><h2>${esc(d.h)}</h2><p>${esc(d.p)}</p>
        <div class="soon-code"><span>What it is being built to do</span>${d.rows.map(([k, x]) => `<div><i>${esc(k)}</i><code>${esc(x)}</code></div>`).join("")}</div>
        <div class="btn-row"><a class="btn solid sm" href="${esc((window.SITE || {}).x || "https://x.com/Selenseal")}" target="_blank" rel="noopener">${IC.x}Follow for the launch</a><a class="btn sm" href="#/send">${IC.up}Send a private payment</a></div></div>
      <div class="soon-media"><img src="/img/calm/${id}.jpg" alt=""></div>
    </section>`;
  };
}

RENDER.faucet = (v) => {
  const a = 0, last = PF.drips?.[a] || 0, wait = last + 12 * 3600e3 - Date.now();
  const amount = net?.faucet?.amount || "500000000";
  v.innerHTML = `<div class="grid two">
    ${card("Faucet", `<div class="fz">
      <div class="fz-art">${GL.faucet}<span class="fz-glow"></span></div>
      <div class="fz-amt"><b>${amt(amount, a, 2)}</b><small>${esc(tk(a))} per request</small></div>
      <button class="btn solid big" id="drip" ${wait > 0 ? "disabled" : ""}>${wait > 0 ? `Next request in ${fmtWait(wait)}` : `Request ${amt(amount, a, 2)} ${esc(tk(a))}`}</button>
      <p class="note" id="dripmsg">${wait > 0 ? "This browser asked recently. The faucet allows one request per address every 12 hours." : "Paid to your quantum address from coins the node mined itself."}</p>
    </div>`, "fzc")}
    <div class="col">
      ${card("Reserve", `<div class="n-grid one"><div><span>Faucet balance</span><b>${amt(net?.faucet?.unlocked || 0, 0, 0)} ${esc(tk(0))}</b></div><div><span>Still maturing</span><b>${amt(net?.faucet?.locked || 0, 0, 0)} ${esc(tk(0))}</b></div><div><span>Limit</span><b>1 per address / 12 h</b></div></div>`)}
      ${card("What tSELEN is", `<ul class="tips"><li>Test coins on the SELEN testnet. They have no value and never become $SELEN.</li><li>Use them to try sealed transfers, contacts and the explorer's in-browser verification.</li><li>Coins from the faucet spend after ${L.PARAMS.maturity} confirmations.</li></ul>`)}
    </div>
  </div>`;
  $("#drip").onclick = async () => {
    const b = $("#drip"), m = $("#dripmsg");
    b.disabled = true;
    try {
      const r = await drip(a);
      PF.drips = { ...(PF.drips || {}), [a]: Date.now() }; saveF();
      m.innerHTML = `On its way: ${amt(r.amount, a, 2)} ${esc(tk(a))} in ${txLink(r.id)}. It shows up after the next block.`;
      m.className = "note ok";
      b.textContent = "Requested";
    } catch (e) {
      m.textContent = e.message; m.className = "note err";
      if (/12 h|hour|wait|recent/i.test(e.message)) { PF.drips = { ...(PF.drips || {}), [a]: Date.now() }; saveF(); } else b.disabled = false;
    }
  };
};
const fmtWait = (ms) => { const m = Math.ceil(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

let ctEdit = -1, ctQuery = "";
RENDER.contacts = (v) => {
  const list = CT.map((c, i) => ({ ...c, i })).filter((c) => !ctQuery || (c.name + " " + c.address + " " + (c.note || "")).toLowerCase().includes(ctQuery));
  const editing = ctEdit >= 0 ? CT[ctEdit] : ctEdit === -2 ? { name: "", address: "", note: "" } : null;
  v.innerHTML = `<div class="grid ${editing ? "two" : ""}">
    ${card(`Contacts <i class="cnt">${CT.length}</i>`, `
      <div class="ct-tools"><label class="sbox">${IC.search}<input id="ctq" placeholder="Search names or addresses" value="${esc(ctQuery)}"></label></div>
      <div class="cts">${list.length ? list.map((c) => `<div class="ct"><span class="avatar m">${avatarSvg(c.address)}</span><span class="ct-id"><b>${esc(c.name)}</b><code>${esc(short(c.address, 12, 6))}</code>${c.note ? `<small>${esc(c.note)}</small>` : ""}</span>
        <span class="ct-act"><button class="btn sm solid" data-pay="${c.i}">${IC.up}Pay</button><button class="ib" data-cpy="${c.i}" title="Copy address">${IC.copy}</button><button class="ib" data-ed="${c.i}" title="Edit">${IC.edit}</button><button class="ib" data-del="${c.i}" title="Delete">${IC.trash}</button></span></div>`).join("")
        : `<div class="empty2">${GL.contacts}<p>${CT.length ? "No match." : "Save the people you pay. Names stay in this browser and are never attached to a transfer."}</p></div>`}</div>`, "ctc", `<button class="btn sm solid" id="ctadd">${IC.plus}Add contact</button>`)}
    ${editing ? card(ctEdit >= 0 ? "Edit contact" : "New contact", `
      <div class="field"><label>Name</label><input class="input" id="cn" maxlength="40" value="${esc(editing.name)}" placeholder="Who is this"></div>
      <div class="field"><label>Address</label><textarea class="input" id="ca" rows="4" spellcheck="false" placeholder="selenq1… or selen1…">${esc(editing.address)}</textarea></div>
      <div class="field"><label>Note · optional</label><input class="input" id="cno" maxlength="80" value="${esc(editing.note || "")}" placeholder="what you pay them for"></div>
      <p class="note err" id="cmsg"></p>
      <div class="btn-row"><button class="btn solid sm" id="csave">${IC.check}Save contact</button><button class="btn sm" id="ccancel">Cancel</button></div>`, "cform") : ""}
  </div>`;
  $("#ctq").oninput = (e) => { ctQuery = e.target.value.trim().toLowerCase(); const pos = e.target.selectionStart; RENDER.contacts(v); const q = $("#ctq"); q.focus(); q.setSelectionRange(pos, pos); };
  $("#ctadd").onclick = () => { ctEdit = -2; RENDER.contacts(v); $("#cn").focus(); };
  $$("[data-pay]").forEach((b) => (b.onclick = () => { sendTo = CT[+b.dataset.pay].address; location.hash = "#/send"; }));
  $$("[data-cpy]").forEach((b) => (b.onclick = () => copy(CT[+b.dataset.cpy].address, "Address copied")));
  $$("[data-ed]").forEach((b) => (b.onclick = () => { ctEdit = +b.dataset.ed; RENDER.contacts(v); }));
  $$("[data-del]").forEach((b) => (b.onclick = () => { const c = CT[+b.dataset.del]; if (!confirm(`Delete ${c.name}?`)) return; CT.splice(+b.dataset.del, 1); saveC(); ctEdit = -1; RENDER.contacts(v); }));
  if (editing) {
    $("#ccancel").onclick = () => { ctEdit = -1; RENDER.contacts(v); };
    $("#csave").onclick = () => {
      const name = $("#cn").value.trim(), address = $("#ca").value.trim().replace(/\s+/g, ""), note = $("#cno").value.trim();
      if (!name) return ($("#cmsg").textContent = "Give the contact a name.");
      if (!L.isAddress(address)) return ($("#cmsg").textContent = "That is not a SELEN address.");
      if (address === W.quantum || address === W.classic) return ($("#cmsg").textContent = "That is this wallet's own address.");
      const dup = CT.findIndex((c) => c.address === address);
      if (dup >= 0 && dup !== ctEdit) return ($("#cmsg").textContent = `Already saved as ${CT[dup].name}.`);
      const row = { name, address, note, at: Date.now() };
      if (ctEdit >= 0) CT[ctEdit] = row; else CT.unshift(row);
      saveC(); ctEdit = -1; toast("Contact saved"); RENDER.contacts(v);
    };
  }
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
        <div class="covers">${COVERS.map(([id, t]) => `<button class="cv" data-cv="${id}" title="${t}">${coverSvg(id, W.tag)}<span>${t}</span></button>`).join("")}<label class="cv up" title="Upload a cover">${IC.camera}<span>Photo</span><input type="file" id="cvfile" accept="image/*" hidden></label></div></div>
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
      ${card("Private by design", `<ul class="tips"><li>Your name, photo and contacts live in this browser's storage, next to the encrypted wallet.</li><li>Nothing here is sent to the node, so no one can tie this profile to your address.</li><li>Moving to another browser? Export the profile and import it there.</li></ul>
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
  $("#pexp").onclick = () => download(new Blob([JSON.stringify({ app: "selen-dashboard", type: "profile", v: 1, profile: P, contacts: CT }, null, 1)], { type: "application/json" }), "selen-profile.json");
  $("#pimp").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (j.type !== "profile" || !j.profile) throw new Error("This is not a SELEN profile file.");
      P = { ...PROFILE0, ...j.profile };
      if (Array.isArray(j.contacts)) { const seen = new Set(CT.map((c) => c.address)); for (const c of j.contacts) if (c && L.isAddress(c.address) && !seen.has(c.address)) { CT.push({ name: String(c.name || "").slice(0, 40), address: c.address, note: String(c.note || "").slice(0, 80), at: Date.now() }); seen.add(c.address); } saveC(); }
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
    <span class="h-user">${draft.user ? "@" + esc(draft.user) + " · " : ""}<code>${esc(short(W.quantum, 10, 6))}</code></span>
    <p class="h-bio">${draft.bio?.trim() ? esc(draft.bio) : `<span class="dim2">Your bio shows here.</span>`}</p>
    <div class="h-chips"><span class="chip2">${GL.seal}Quantum sealed</span>${draft.x ? `<span class="chip2">${IC.x}@${esc(draft.x)}</span>` : ""}${draft.tg ? `<span class="chip2">${IC.tg}@${esc(draft.tg)}</span>` : ""}</div></div></div>`;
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

RENDER.security = (v) => {
  if (LINKED) return securityLinked(v);
  v.innerHTML = `<div class="grid two sc">
    <div class="col">
      ${card("Recovery words", `<p class="body">The 24 words are the wallet. They are stored here encrypted with your password; type it to see them.</p>
        <form class="pw-row" id="wf"><input class="input" type="password" id="wpw" placeholder="Password" autocomplete="current-password"><button class="btn sm solid" id="wshow">${IC.eye}Show words</button></form>
        <div id="wout"></div>
        <div class="ck ${PF.backedUp ? "ok" : "warn"} solo"><span class="ck-i">${PF.backedUp ? IC.check : "!"}</span><span><b>${PF.backedUp ? "Written down" : "Not confirmed yet"}</b><small>${PF.backedUp ? "You confirmed the 24 words are stored off this computer." : "Show the words, write them on paper, then confirm."}</small></span></div>`)}
      ${card("Change password", `<div class="field"><label>Current password</label><input class="input" type="password" id="op" autocomplete="current-password"></div>
        <div class="f2"><div class="field"><label>New password</label><input class="input" type="password" id="np" autocomplete="new-password" placeholder="at least 8 characters"></div><div class="field"><label>Repeat</label><input class="input" type="password" id="np2" autocomplete="new-password"></div></div>
        <p class="note" id="cpmsg"></p><div><button class="btn sm solid" id="cpgo">${IC.check}Change password</button></div>`)}
    </div>
    <div class="col">
      ${card("Auto-lock", `<p class="body">Lock the app after a quiet spell.</p>
        <div class="seg wide">${[0, 5, 15, 30, 60].map((m) => `<button data-al="${m}" class="${(PF.autolock || 0) === m ? "on" : ""}">${m ? m + " min" : "Off"}</button>`).join("")}</div>`)}
      ${card("Backup file", `<p class="body">A JSON file with the wallet still encrypted by your password. Handy for a second browser; the 24 words remain the real backup.</p>
        <div class="btn-row"><button class="btn sm" id="bkdl">${IC.down}Download encrypted backup</button></div>`)}
      ${card("This browser", `<p class="body">Remove the encrypted wallet from this browser. The coins stay on chain; only the 24 words or a backup bring them back.</p>
        <label class="check"><input type="checkbox" id="rmall"> Also remove the profile, contacts and settings</label>
        <div class="btn-row"><button class="btn sm danger" id="rmw">${IC.trash}Remove wallet from this browser</button><button class="btn sm" id="lk2">${GL.lock}Lock now</button></div>`, "danger-c")}
    </div>
  </div>`;
  $("#wf").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const w = await revealWords($("#wpw").value);
      $("#wpw").value = "";
      $("#wout").innerHTML = `<div class="words24 sc-words">${w.map((x, i) => `<span><i>${i + 1}</i>${esc(x)}</span>`).join("")}</div>
        <div class="btn-row">${PF.backedUp ? "" : `<button class="btn sm solid" id="wok">${IC.check}I wrote them down</button>`}<button class="btn sm" id="whide">Hide</button></div>`;
      $("#whide").onclick = () => ($("#wout").innerHTML = "");
      $("#wok") && ($("#wok").onclick = () => { PF.backedUp = true; saveF(); toast("Marked as written down"); RENDER.security(v); });
    } catch (err) { toast(err.message); }
  };
  $("#cpgo").onclick = async () => {
    const m = $("#cpmsg"), np = $("#np").value;
    m.className = "note err";
    if (np.length < 8) return (m.textContent = "The new password needs at least 8 characters.");
    if (np !== $("#np2").value) return (m.textContent = "The new passwords do not match.");
    try { await changePassword($("#op").value, np); m.textContent = "Password changed."; m.className = "note ok"; $("#op").value = $("#np").value = $("#np2").value = ""; }
    catch (e) { m.textContent = e.message; }
  };
  $$("[data-al]").forEach((b) => (b.onclick = () => { PF.autolock = +b.dataset.al; saveF(); $$("[data-al]").forEach((x) => x.classList.toggle("on", x === b)); toast(PF.autolock ? `Auto-lock after ${PF.autolock} min` : "Auto-lock off"); }));
  $("#bkdl").onclick = () => download(new Blob([JSON.stringify({ app: "selen-dashboard", type: "encrypted-vault", v: 1, network: net?.network || "", created: new Date().toISOString(), vault: store.get(VAULT) }, null, 1)], { type: "application/json" }), "selen-wallet-backup.json");
  $("#lk2").onclick = lock;
  $("#rmw").onclick = () => {
    if (!confirm("Remove this wallet from the browser? Without the 24 words or a backup file the coins cannot be recovered.")) return;
    store.del(VAULT);
    if ($("#rmall").checked) { store.del(kP()); store.del(kC()); store.del(kF()); store.del(W.ckey); }
    location.hash = ""; location.reload();
  };
};

function securityLinked(v) {
  v.innerHTML = `<div class="grid two sc">
    <div class="col">
      ${card("Connected wallet", `<div class="lk-card"><span class="w-ic">${LINKED.icon ? `<img src="${esc(LINKED.icon)}" alt="">` : GL.wallet}</span><span><b>${esc(LINKED.name)}</b><code>${esc(LINKED.account)}</code></span></div>
        <ul class="tips"><li>This SELEN wallet is made from one signature of that account. Nothing is kept in this browser: no password, no seed.</li><li>The same account opens the same SELEN wallet on any device, here and on the Bridge.</li><li>Only sign the SELEN wallet message on selen.network. Anyone holding that signature can open this wallet.</li></ul>`)}
      ${card("Recovery words", `<p class="body">You can also write this wallet down as 24 words, for example to open it without ${esc(LINKED.name)}. Your wallet asks for the same signature again to show them.</p>
        <div class="btn-row"><button class="btn sm solid" id="lkw">${IC.eye}Sign to show 24 words</button></div><div id="wout"></div>`)}
    </div>
    <div class="col">
      ${card("Auto-lock", `<p class="body">Lock the app after a quiet spell.</p>
        <div class="seg wide">${[0, 5, 15, 30, 60].map((m) => `<button data-al="${m}" class="${(PF.autolock || 0) === m ? "on" : ""}">${m ? m + " min" : "Off"}</button>`).join("")}</div>`)}
      ${card("This browser", `<p class="body">Disconnect forgets which wallet you used here. The coins stay on chain and the same account opens them again.</p>
        <label class="check"><input type="checkbox" id="rmall"> Also remove the profile, contacts and settings</label>
        <div class="btn-row"><button class="btn sm danger" id="dc">${IC.close}Disconnect</button><button class="btn sm" id="lk2">${GL.lock}Lock now</button></div>`, "danger-c")}
    </div>
  </div>`;
  $("#lkw").onclick = async () => {
    try {
      const seed = await signSeed(LINKED.eth, LINKED.account);
      const w = L.seedToWords(seed).split(" ");
      seed.fill(0);
      $("#wout").innerHTML = `<div class="words24 sc-words">${w.map((x, i) => `<span><i>${i + 1}</i>${esc(x)}</span>`).join("")}</div><div class="btn-row"><button class="btn sm" id="whide">Hide</button></div>`;
      $("#whide").onclick = () => ($("#wout").innerHTML = "");
    } catch (e) { toast(walletErr(e)); }
  };
  $$("[data-al]").forEach((b) => (b.onclick = () => { PF.autolock = +b.dataset.al; saveF(); $$("[data-al]").forEach((x) => x.classList.toggle("on", x === b)); toast(PF.autolock ? `Auto-lock after ${PF.autolock} min` : "Auto-lock off"); }));
  $("#lk2").onclick = lock;
  $("#dc").onclick = () => {
    store.del(LINK); store.del(LAST);
    if ($("#rmall").checked) { store.del(kP()); store.del(kC()); store.del(kF()); store.del(W.ckey); }
    location.hash = ""; location.reload();
  };
}

// ---------- idle auto-lock ----------
let lastAct = Date.now();
function startIdle() {
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"]) addEventListener(ev, () => (lastAct = Date.now()), { passive: true });
  setInterval(() => {
    if (!PF.autolock) return;
    if (Date.now() - lastAct > PF.autolock * 60e3) lock();
  }, 10000);
}

// ---------- live data ----------
function paintNet() {
  if (!net) return;
  const rb = $("#rblock");
  if (rb) { countTo(rb, num(net.height)); $("#rhash").textContent = `${hashrate(net.hashrate)} · ${(Number(net.avgBlockTime) || 30).toFixed(0)}s blocks`; }
}
onChain((ev) => {
  if (ev.stats) { net = ev.stats; if (!W.open) paintGateNet(); else { paintNet(); if (view === "overview") paintOvNet(); } }
  if ((ev.type === "block" || ev.type === "rollback") && W.open) sync();
});
onWallet((ev) => {
  const line = $("#syncline");
  if (ev.type === "progress" && line) {
    const k = ev.total ? ev.from / ev.total : 1;
    line.classList.toggle("on", k < 1);
    line.firstElementChild.style.width = `${Math.round(k * 100)}%`;
    const s = $("#ovstate"); if (s && k < 1) s.textContent = `scanning ${Math.round(k * 100)}%`;
  }
  if (ev.type === "synced") {
    line?.classList.remove("on");
    if (chain.stats) { net = chain.stats; paintNet(); }
    const s = $("#ovstate"); if (s) { s.textContent = `in sync · ${num(chain.tip)}`; s.classList.add("ok"); }
    if (!ev.firstSync) for (const o of ev.fresh.slice(-3)) toast(`${o.cb ? "Mining reward" : "Received"} +${amt(o.v, o.a ?? 0)} ${tk(o.a ?? 0)}`);
    if (["overview", "activity", "receive"].includes(view)) rerender();
  }
  if (ev.type === "error") { const s = $("#ovstate"); if (s) s.textContent = "sync paused"; }
});

gate();
