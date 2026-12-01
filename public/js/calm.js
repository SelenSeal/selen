// SELEN landing (calm edition): nav menus, film shots that play once and hold their last frame, live chain numbers,
// the latest blocks and the $SELEN contract pill.
import { $, $$, api, esc, num, ago, hashrate, copy, onChain } from "/js/common.js";

const S = window.SITE || {};

// ---------- nav ----------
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

// ---------- film shots: every clip loops for good ----------
// Two copies of each clip take turns: the next one fades in from its first frame while the current one finishes, so
// mist, light and water never stop and there is no visible cut. Only the shot on screen plays (a chapter covered by
// the next one pauses). Stills stand in on small screens, on a connection saving data, and when motion is reduced.
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || navigator.connection?.saveData;
const navH = () => $("#nav").offsetHeight || 69;
const films = [];
if (calm || !matchMedia("(min-width: 900px)").matches) {
  $$("video[data-film]").forEach((v) => v.remove());
} else {
  $$(".film-shot").forEach((shot) => { const v = $("video[data-film]", shot); if (v) films.push(makeFilm(shot, v)); });
  let queued = false;
  const check = () => {
    queued = false;
    const top = navH(), H = innerHeight;
    for (const f of films) {
      const r = f.shot.getBoundingClientRect();
      let on = r.bottom > top + 40 && r.top < H - 40;
      const next = f.shot.nextElementSibling;
      if (on && f.shot.classList.contains("chapter") && next?.classList.contains("chapter") && next.getBoundingClientRect().top <= top + 1) on = false;
      f.set(on);
    }
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(check); } };
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", queue);
  document.addEventListener("visibilitychange", () => (document.hidden ? films.forEach((f) => f.set(false)) : queue()));
  setInterval(() => { if (!document.hidden) queue(); }, 1500);
  queue();
}
function makeFilm(shot, a) {
  const src = `/img/calm/${a.dataset.film}.mp4`;
  const b = a.cloneNode();
  a.after(b);
  const vids = [a, b], XF = 1.4;
  let cur = 0, on = false, handing = false;
  for (const v of vids) {
    v.addEventListener("error", () => { vids.forEach((x) => x.remove()); on = false; }, { once: true });
    v.addEventListener("timeupdate", () => {
      if (v !== vids[cur] || handing || !on || !v.duration || v.currentTime < v.duration - XF) return;
      handing = true;
      const nxt = vids[1 - cur];
      if (!nxt.src) nxt.src = src;
      nxt.currentTime = 0;
      nxt.play().then(() => {
        nxt.classList.add("on");
        v.classList.remove("on");
        cur = 1 - cur;
        setTimeout(() => { v.pause(); handing = false; }, XF * 1000);
      }).catch(() => { handing = false; });
    });
    // a clip that still reaches its end (a busy tab) starts over instead of freezing
    v.addEventListener("ended", () => { if (on && v === vids[cur]) { v.currentTime = 0; v.play().catch(() => {}); } });
  }
  return {
    shot,
    set(next) {
      // a clip the browser paused on its own (tab switch, power saving) picks up again
      if (next === on) { if (on && !handing && vids[cur].paused && vids[cur].src) vids[cur].play().catch(() => {}); return; }
      on = next;
      if (!on) { vids.forEach((x) => x.pause()); return; }
      const v = vids[cur];
      if (!v.src) v.src = src;
      v.play().then(() => v.classList.add("on")).catch(() => {});
    },
  };
}

// ---------- galaxies turn slowly in their own plane ----------
// Drawn, not cut: a spiral of a few thousand stars around a bright core, seen at the tilt measured from the still and
// laid over the painted galaxy (dimmed underneath). It turns as a disc, so the arms sweep round smoothly at any speed.
const GX = {
  hero: { cx: 0.470, cy: 0.2405, a: 0.097, k: 0.47, tilt: -13.4, dur: 90, n: 2400, seed: 7 },
  pay: { cx: 0.3758, cy: 0.1623, a: 0.072, k: 0.41, tilt: -15.4, dur: 80, n: 1600, seed: 11 },
  close: { cx: 0.7073, cy: 0.1617, a: 0.17, k: 0.43, tilt: 8.7, dur: 120, n: 4400, seed: 3 },
};
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
for (const [name, g] of Object.entries(GX)) {
  const frame = $(`img[src^="/img/calm/${name}"]`)?.closest(".frame");
  if (frame) galaxy(frame, g);
}
function galaxy(frame, g) {
  const PAD = 1.25; // the canvas reaches a little past the disc for the glow
  const cv = document.createElement("canvas");
  cv.className = "gx";
  cv.setAttribute("aria-hidden", "true");
  cv.style.cssText = `left:${g.cx * 100}%;top:${g.cy * 100}%;width:${g.a * 2 * PAD * 100}%`;
  frame.append(cv);
  const ctx = cv.getContext("2d");
  // seeded stars on a face-on unit disc: a bulge and two logarithmic arms
  let s = g.seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const N = g.n, R = new Float32Array(N), T = new Float32Array(N), Z = new Float32Array(N), B = new Float32Array(N), C = new Uint8Array(N);
  const pitch = Math.tan((24 * Math.PI) / 180);
  for (let i = 0; i < N; i++) {
    let r, th;
    if (i < N * 0.16) { r = Math.abs(gauss()) * 0.09; th = rnd() * Math.PI * 2; }
    else {
      r = 0.06 + Math.pow(rnd(), 0.9) * 0.9;
      th = (i % 2) * Math.PI + Math.log(r / 0.06) / pitch + gauss() * (0.3 - r * 0.1);
      r = Math.max(0.02, r + gauss() * 0.03);
    }
    R[i] = Math.min(r, 1); T[i] = th;
    // most are fine stars; some are faint wide puffs that make the arms read as glowing dust
    const puff = i >= N * 0.16 && rnd() < 0.2;
    Z[i] = puff ? 2.2 + rnd() * 2.5 : 0.22 + rnd() * 0.7;
    B[i] = Math.pow(1 - R[i], 1.1) * (0.2 + rnd() * 0.6) * (puff ? 0.12 : 1);
    C[i] = R[i] < 0.1 ? 0 : !puff && rnd() < 0.05 ? 2 : 1;
  }
  // one soft dot per colour: core mint-white, arms teal-green, a few bright stars
  const sprite = (rgb) => { const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d"); const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(0.35, `rgba(${rgb},.45)`); gr.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = gr; x.fillRect(0, 0, 32, 32); return c; };
  const SP = [sprite("205,255,222"), sprite("120,232,180"), sprite("200,255,225")];
  const tilt = (g.tilt * Math.PI) / 180, ct = Math.cos(tilt), st = Math.sin(tilt);
  let W = 0, raf = 0, vis = false, t0 = performance.now();
  const fit = () => { const w = cv.getBoundingClientRect().width; const d = Math.min(1.75, devicePixelRatio || 1); W = Math.max(16, Math.round(w * d)); cv.width = cv.height = W; };
  let last = 0;
  const draw = (now) => {
    // a slow turn needs no more than ~30 frames a second
    if (now - last < 32 && W) { if (vis && !still) raf = requestAnimationFrame(draw); return; }
    last = now;
    if (!W) fit();
    const ang = still ? 0 : (-(now - t0) / 1000) * ((Math.PI * 2) / g.dur);
    const c = W / 2, rad = W / 2 / PAD;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, W, W);
    // dim the painted galaxy underneath so the drawn one reads as the galaxy
    ctx.save(); ctx.translate(c, c); ctx.rotate(tilt); ctx.scale(1, g.k);
    let gr = ctx.createRadialGradient(0, 0, 0, 0, 0, rad * 1.05);
    gr.addColorStop(0, "rgba(2,7,5,.9)"); gr.addColorStop(0.6, "rgba(2,7,5,.7)"); gr.addColorStop(1, "rgba(2,7,5,0)");
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, rad * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.globalCompositeOperation = "lighter";
    // diffuse disc glow and core
    ctx.save(); ctx.translate(c, c); ctx.rotate(tilt); ctx.scale(1, g.k);
    gr = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
    gr.addColorStop(0, "rgba(185,255,212,.62)"); gr.addColorStop(0.06, "rgba(115,230,170,.32)"); gr.addColorStop(0.3, "rgba(50,140,100,.09)"); gr.addColorStop(1, "rgba(20,60,45,0)");
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, rad, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const unit = W / 300;
    for (let i = 0; i < N; i++) {
      const th = T[i] + ang * (1.15 - R[i] * 0.3); // inner stars a touch faster
      const x = R[i] * Math.cos(th), y = R[i] * Math.sin(th) * g.k;
      const px = c + (x * ct - y * st) * rad, py = c + (x * st + y * ct) * rad;
      const sz = Z[i] * unit * 4.2;
      ctx.globalAlpha = Math.min(1, B[i] * (C[i] === 2 ? 1.5 : C[i] === 0 ? 0.9 : 1.1));
      ctx.drawImage(SP[C[i]], px - sz / 2, py - sz / 2, sz, sz);
    }
    ctx.globalAlpha = 1;
    if (vis && !still) raf = requestAnimationFrame(draw);
  };
  new IntersectionObserver(([e]) => {
    vis = e.isIntersecting;
    cancelAnimationFrame(raf);
    if (vis) raf = requestAnimationFrame(draw);
  }).observe(cv);
  addEventListener("resize", () => { W = 0; if (!vis) requestAnimationFrame(draw); });
  requestAnimationFrame(draw);
}

// ---------- reveal ----------
const rv = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); rv.unobserve(e.target); } }), { threshold: 0.12 });
$$(".sec-head, .watch-copy, .watch-table, .start-card, .holders-copy, .holders-list, .closing-copy").forEach((el) => { el.classList.add("rv"); rv.observe(el); });

// ---------- live numbers ----------
function paintStats(st) {
  if (!st || !document.getElementById("lv-h")) return;
  $("#lv-h").textContent = `block ${num(st.height)}`;
  $("#lv-r").textContent = hashrate(st.hashrate);
  $("#lv-t").textContent = `${(Number(st.avgBlockTime) || 30).toFixed(1)} s on average, target 30 s`;
  if (st.reward) $("#lv-w").textContent = `${(Number(BigInt(st.reward)) / 1e8).toLocaleString("en-US")} tSELEN per block`;
}
const BLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l7.6 4.4v8.8L12 20.8l-7.6-4.4V7.6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M4.6 7.7L12 12l7.4-4.3M12 12v8.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
let lastTip = 0;
async function paintBlocks() {
  try {
    const r = await api("/api/blocks?limit=6");
    const fresh = lastTip && r.tip > lastTip;
    $("#bk-count").textContent = `The latest of ${num(r.tip + 1)} blocks`;
    $("#bk-grid").innerHTML = r.blocks.map((b, i) => {
      const xfer = Math.max(0, b.ntx - 1);
      return `<a class="bk${fresh && i === 0 ? " new" : ""}" href="/block/${b.height}"><span class="bk-ic">${BLOCK}</span>
        <span class="bk-id"><b>block-${b.height}</b><span>${xfer ? `${xfer} sealed transfer${xfer > 1 ? "s" : ""}` : "coinbase only"}, ${num(b.size)} bytes</span></span>
        <span class="bk-v">${esc(ago(b.time))}<small>difficulty ${num(b.diff)}</small></span></a>`;
    }).join("");
    lastTip = r.tip;
  } catch { if (!$("#bk-grid").children.length) $("#bk-grid").innerHTML = `<p class="bk-empty">The node is not answering right now.</p>`; }
}
onChain((ev) => {
  if (ev.stats) paintStats(ev.stats);
  if (ev.type === "block") paintBlocks();
});
api("/api/status").then(paintStats).catch(() => {});
paintBlocks();

// ---------- $SELEN contract ----------
if (S.ca) {
  const ca = $("#ca");
  ca.classList.add("has");
  ca.title = "Copy the $SELEN contract address";
  ca.querySelector("code").textContent = `${S.ca.slice(0, 10)}…${S.ca.slice(-8)}`;
  ca.onclick = () => copy(S.ca, "Contract address copied");
}
