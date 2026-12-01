// Drawn assets for the SELEN dashboard: the glyph set (chrome + lime, cut from the S mark's palette), the generated
// avatars and covers (a lattice seeded by the wallet, so every wallet has its own look before any photo is added).

// gradients the glyphs paint with; injected once per page
export const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <linearGradient id="dzc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7fbf1"/><stop offset=".55" stop-color="#b5c0a6"/><stop offset="1" stop-color="#6f7c60"/></linearGradient>
  <linearGradient id="dzl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e3ff7a"/><stop offset=".6" stop-color="#9be23a"/><stop offset="1" stop-color="#5f9c00"/></linearGradient>
</defs></svg>`;

const C = "url(#dzc)", G = "url(#dzl)";
const svg = (body, vb = 24) => `<svg class="gl" viewBox="0 0 ${vb} ${vb}" aria-hidden="true">${body}</svg>`;
const ringGap = `<path d="M19.88 10.61A8 8 0 1 1 13.39 4.12" fill="none" stroke="${C}" stroke-width="2.4" stroke-linecap="round"/>`;

// navigation glyphs (duotone)
export const GL = {
  overview: svg(`<rect x="3" y="3" width="8" height="8" rx="2.4" fill="${C}"/><rect x="13" y="3" width="8" height="8" rx="2.4" fill="${C}" opacity=".5"/><rect x="3" y="13" width="8" height="8" rx="2.4" fill="${C}" opacity=".5"/><rect x="13" y="13" width="8" height="8" rx="2.4" fill="${G}"/>`),
  send: svg(`${ringGap}<path d="M10.5 13.5L19.5 4.5M13.6 4.5h5.9v5.9" fill="none" stroke="${G}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`),
  receive: svg(`${ringGap}<path d="M19.5 4.5L11 13M11 7.2V13h5.8" fill="none" stroke="${G}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`),
  activity: svg(`<rect x="3" y="15" width="3.4" height="6" rx="1.3" fill="${C}" opacity=".55"/><rect x="8.5" y="12" width="3.4" height="9" rx="1.3" fill="${C}" opacity=".75"/><rect x="14" y="14" width="3.4" height="7" rx="1.3" fill="${C}" opacity=".55"/><rect x="19.4" y="10" width="2.6" height="11" rx="1.2" fill="${C}"/><path d="M3 10.5l5-4 4.8 2.6L21 3" fill="none" stroke="${G}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`),
  mine: svg(`<path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" fill="none" stroke="${C}" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 7.3l1.3 3.4 3.4 1.3-3.4 1.3L12 16.7l-1.3-3.4L7.3 12l3.4-1.3z" fill="${G}"/>`),
  faucet: svg(`<path d="M12 2.8S5.6 10 5.6 14.5a6.4 6.4 0 0 0 12.8 0C18.4 10 12 2.8 12 2.8z" fill="${G}"/><path d="M8.9 14.8a3.2 3.2 0 0 0 3.1 3.1" fill="none" stroke="#f7fbf1" stroke-width="1.8" stroke-linecap="round" opacity=".85"/>`),
  contacts: svg(`<circle cx="16" cy="7.8" r="3" fill="${C}" opacity=".8"/><path d="M11 19.6c.3-3 2.4-5 5-5s4.7 2 5 5z" fill="${C}" opacity=".8"/><circle cx="8.6" cy="9" r="3.3" fill="${G}"/><path d="M2.6 21c.3-3.4 2.8-5.8 6-5.8s5.7 2.4 6 5.8z" fill="${G}"/>`),
  profile: svg(`<rect x="3" y="3" width="18" height="18" rx="5.5" fill="none" stroke="${C}" stroke-width="2.2"/><circle cx="12" cy="10" r="3.1" fill="${G}"/><path d="M7 18.2c.9-2.4 2.8-3.7 5-3.7s4.1 1.3 5 3.7" fill="none" stroke="${G}" stroke-width="2.2" stroke-linecap="round"/>`),
  security: svg(`<path d="M12 2.8l7.4 2.9v5.9c0 4.7-3.1 8.3-7.4 9.7-4.3-1.4-7.4-5-7.4-9.7V5.7z" fill="none" stroke="${C}" stroke-width="2.2" stroke-linejoin="round"/><circle cx="12" cy="10.4" r="2.2" fill="${G}"/><rect x="11" y="11.4" width="2" height="4.6" rx="1" fill="${G}"/>`),
  lock: svg(`<path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="${G}" stroke-width="2.2"/><rect x="4.8" y="10.5" width="14.4" height="10.5" rx="3" fill="${C}"/><circle cx="12" cy="15.6" r="1.7" fill="#0b0e08"/>`),
  network: svg(`<circle cx="12" cy="12" r="8.6" fill="none" stroke="${C}" stroke-width="1.8" opacity=".8"/><path d="M3.6 12h16.8M12 3.4c2.6 2.4 3.9 5.2 3.9 8.6s-1.3 6.2-3.9 8.6c-2.6-2.4-3.9-5.2-3.9-8.6S9.4 5.8 12 3.4z" fill="none" stroke="${C}" stroke-width="1.4" opacity=".6"/><circle cx="12" cy="3.6" r="1.9" fill="${G}"/><circle cx="19.6" cy="15.6" r="1.9" fill="${G}"/><circle cx="5" cy="16.8" r="1.9" fill="${G}"/>`),
  seal: svg(`<circle cx="12" cy="12" r="9" fill="none" stroke="${C}" stroke-width="1.6" stroke-dasharray="2 2.2"/><circle cx="12" cy="12" r="5.4" fill="${G}"/><path d="M9.6 12l1.7 1.7 3.2-3.4" fill="none" stroke="#0b0e08" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`),
  reward: svg(`<path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" fill="${G}"/><path d="M12 7.3l1.3 3.4 3.4 1.3-3.4 1.3L12 16.7l-1.3-3.4L7.3 12l3.4-1.3z" fill="#0b0e08" opacity=".75"/>`),
  inbox: svg(`<circle cx="12" cy="12" r="9" fill="${G}"/><path d="M16 8l-7.5 7.5M8.5 10.2v5.3h5.3" fill="none" stroke="#0b0e08" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`),
  think: svg(`<path d="M4 7a3.6 3.6 0 0 1 3.6-3.6h8.8A3.6 3.6 0 0 1 20 7v5.6a3.6 3.6 0 0 1-3.6 3.6H11l-4.4 3.8v-3.8A3.6 3.6 0 0 1 4 12.6z" fill="none" stroke="${C}" stroke-width="2" stroke-linejoin="round"/><path d="M12 6.2l1.1 2.6 2.6 1.1-2.6 1.1L12 13.6l-1.1-2.6-2.6-1.1 2.6-1.1z" fill="${G}"/>`),
  connect: svg(`<path d="M8 11l8-4.2M8 13l8 4.2" stroke="${G}" stroke-width="2" stroke-linecap="round"/><circle cx="5.6" cy="12" r="2.8" fill="${C}"/><circle cx="18.4" cy="5.8" r="2.6" fill="${C}"/><circle cx="18.4" cy="18.2" r="2.6" fill="${C}"/>`),
  trade: svg(`<path d="M4 8.2h13.5L14 4.7" fill="none" stroke="${C}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 15.8H6.5l3.5 3.5" fill="none" stroke="${G}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`),
  wallet: svg(`<rect x="3" y="6.5" width="18" height="13" rx="3.6" fill="none" stroke="${C}" stroke-width="2.2"/><path d="M5.5 6.5l9.4-3a1.6 1.6 0 0 1 2.1 1.5v1.5" fill="none" stroke="${C}" stroke-width="2" stroke-linejoin="round"/><rect x="13.6" y="10.6" width="7.4" height="4.8" rx="2.2" fill="${G}"/><circle cx="16.4" cy="13" r="1" fill="#0b0e08"/>`),
  key: svg(`<circle cx="8" cy="12" r="4.6" fill="none" stroke="${C}" stroke-width="2.2"/><circle cx="8" cy="12" r="1.5" fill="${G}"/><path d="M12.6 12H21M18.2 12v3.4M15.6 12v2.4" fill="none" stroke="${G}" stroke-width="2.2" stroke-linecap="round"/>`),
  restore: svg(`<path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.2" fill="none" stroke="${C}" stroke-width="2.2" stroke-linecap="round"/><path d="M4.4 3.8v3.7h3.7" fill="none" stroke="${G}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.4" fill="${G}"/>`),
  outbox: svg(`<circle cx="12" cy="12" r="9" fill="${C}"/><path d="M8 16l7.5-7.5M10.2 8.5h5.3v5.3" fill="none" stroke="#0b0e08" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`),
};

// small line icons for controls (current colour)
const ln = (d, vb = 16) => `<svg class="ic" viewBox="0 0 ${vb} ${vb}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const IC = {
  copy: ln('<rect x="5" y="5" width="8" height="8" rx="2"/><path d="M3 11V4a1 1 0 0 1 1-1h7"/>'),
  check: ln('<path d="M3.5 8.5l3 3 6-7"/>'),
  qr: ln('<rect x="2.5" y="2.5" width="4" height="4" rx="1"/><rect x="9.5" y="2.5" width="4" height="4" rx="1"/><rect x="2.5" y="9.5" width="4" height="4" rx="1"/><path d="M9.5 9.5h1.5v1.5M13.5 9.5v4h-4"/>'),
  down: ln('<path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10"/>'),
  up: ln('<path d="M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13.5h10"/>'),
  plus: ln('<path d="M8 3v10M3 8h10"/>'),
  trash: ln('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>'),
  edit: ln('<path d="M10.5 2.8l2.7 2.7-7.4 7.4-3.3.6.6-3.3z"/>'),
  search: ln('<circle cx="7" cy="7" r="4.3"/><path d="M10.2 10.2L13.5 13.5"/>'),
  ext: ln('<path d="M6 3H3.5v9.5H13V10M9 3h4v4M13 3L7.5 8.5"/>'),
  close: ln('<path d="M4 4l8 8M12 4l-8 8"/>'),
  menu: ln('<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>'),
  camera: ln('<path d="M2.5 5.5h2.4l1.2-1.8h3.8l1.2 1.8h2.4v7h-11z"/><circle cx="8" cy="9" r="2.2"/>'),
  back: ln('<path d="M7 3.5L2.5 8 7 12.5M3 8h10.5"/>'),
  play: ln('<path d="M5 3.2v9.6L12.5 8z" fill="currentColor"/>'),
  stop: ln('<rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor"/>'),
  eye: ln('<path d="M1.8 8S4.2 3.5 8 3.5 14.2 8 14.2 8 11.8 12.5 8 12.5 1.8 8 1.8 8z"/><circle cx="8" cy="8" r="2"/>'),
  user: ln('<circle cx="8" cy="5.5" r="2.7"/><path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"/>'),
  arrow: ln('<path d="M3 8h10M9 4l4 4-4 4"/>'),
  x: '<svg class="ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.9 1.2h3.7l-8 9.2 9.4 12.4h-7.4l-5.8-7.6-6.6 7.6H.5l8.6-9.8L.1 1.2h7.6l5.2 6.9 6-6.9Zm-1.3 19.4h2L6.5 3.3H4.3l13.3 17.3Z"/></svg>',
  tg: '<svg class="ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 3.6 18.6 19.4c-.2 1.1-.9 1.4-1.8.9l-5-3.7-2.4 2.3c-.3.3-.5.5-1 .5l.4-5.1 9.2-8.3c.4-.4-.1-.6-.6-.2L6 13 1.1 11.5c-1.1-.3-1.1-1.1.2-1.6l19.1-7.4c.9-.3 1.7.2 1.5 1.1Z"/></svg>',
};

// ---------- seeded randomness ----------
export function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = typeof seed === "number" ? seed : hash32(String(seed));
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
let uid = 0;

// ---------- generated avatar: a mirrored lattice of sealed dots on a chrome-rimmed disc ----------
export function avatarSvg(seed) {
  const r = rng("av" + seed), id = `av${++uid}`;
  const dots = [];
  const step = 11.5;
  for (let row = -3; row <= 3; row++) {
    const y = 50 + row * step * 0.87;
    const off = row & 1 ? step / 2 : 0;
    for (let col = 0; col <= 3; col++) {
      const x = col * step + off;
      if (Math.hypot(x, y - 50) > 37) continue;
      const v = r();
      const [rad, fill, op] = v > 0.64 ? [3.6, "#d6ff5a", 0.95] : v > 0.36 ? [2.8, "#76b900", 0.85] : [1.7, "#5c6a4f", 0.7];
      dots.push(`<circle cx="${50 + x}" cy="${y.toFixed(2)}" r="${rad}" fill="${fill}" opacity="${op}"/>`);
      if (x > 0.1) dots.push(`<circle cx="${50 - x}" cy="${y.toFixed(2)}" r="${rad}" fill="${fill}" opacity="${op}"/>`);
    }
  }
  return `<svg viewBox="0 0 100 100" class="gen" aria-hidden="true"><defs>
    <radialGradient id="${id}b" cx=".34" cy=".28" r=".9"><stop offset="0" stop-color="#22301a"/><stop offset=".6" stop-color="#0c1109"/><stop offset="1" stop-color="#050704"/></radialGradient>
    <linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f8ee"/><stop offset=".5" stop-color="#5c6a4f"/><stop offset="1" stop-color="#c5f03c"/></linearGradient></defs>
    <circle cx="50" cy="50" r="50" fill="url(#${id}b)"/>${dots.join("")}
    <circle cx="50" cy="50" r="48.6" fill="none" stroke="url(#${id}r)" stroke-width="1.6" opacity=".55"/>
    <ellipse cx="34" cy="22" rx="26" ry="11" fill="#fff" opacity=".05" transform="rotate(-24 34 22)"/></svg>`;
}

// ---------- generated covers ----------
export const COVERS = [["lattice", "Lattice"], ["rings", "Rings"], ["aurora", "Aurora"], ["mesh", "Mesh"]];
export function coverSvg(style, seed) {
  const r = rng(style + seed), id = `cv${++uid}`;
  const W = 1200, H = 400;
  const head = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" class="gen" aria-hidden="true"><defs>
    <linearGradient id="${id}s" x1="0" y1="0" x2="1" y2=".35"><stop offset=".38" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".07"/><stop offset=".62" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <radialGradient id="${id}g" cx=".72" cy=".55" r=".7"><stop offset="0" stop-color="#76b900" stop-opacity=".34"/><stop offset="1" stop-color="#76b900" stop-opacity="0"/></radialGradient></defs>
    <rect width="${W}" height="${H}" fill="#070906"/>`;
  const tail = `<rect width="${W}" height="${H}" fill="url(#${id}s)"/></svg>`;
  let body = "";
  if (style === "rings") {
    const cx = 760 + r() * 260, cy = 250 + r() * 80;
    body += `<rect width="${W}" height="${H}" fill="url(#${id}g)"/>`;
    for (let i = 1; i <= 16; i++) {
      const rx = 40 + i * 52, op = Math.max(0.05, 0.62 - i * 0.034);
      body += `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${(rx * 0.4).toFixed(1)}" fill="none" stroke="${i % 4 === 0 ? "#c5f03c" : "#76b900"}" stroke-width="${i % 4 === 0 ? 1.6 : 1}" opacity="${op.toFixed(2)}"/>`;
    }
  } else if (style === "aurora") {
    body += `<defs><filter id="${id}f" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="70"/></filter></defs><g filter="url(#${id}f)">`;
    const cols = ["#76b900", "#c5f03c", "#2f6b2a", "#9be23a", "#1c4d3c"];
    for (let i = 0; i < 6; i++) body += `<ellipse cx="${(r() * W).toFixed(0)}" cy="${(80 + r() * 260).toFixed(0)}" rx="${(160 + r() * 260).toFixed(0)}" ry="${(50 + r() * 90).toFixed(0)}" fill="${cols[i % cols.length]}" opacity="${(0.28 + r() * 0.3).toFixed(2)}"/>`;
    body += `</g>`;
  } else if (style === "mesh") {
    const cols = 16, rows = 7, pts = [];
    for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) pts.push([x * (W / cols) + (r() - 0.5) * 50, y * (H / rows) + (r() - 0.5) * 40]);
    const at = (x, y) => pts[y * (cols + 1) + x];
    body += `<rect width="${W}" height="${H}" fill="url(#${id}g)"/><g stroke="#76b900" stroke-width="1" fill="none">`;
    for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) {
      const p = at(x, y), lit = Math.hypot(p[0] - W * 0.72, (p[1] - H * 0.55) * 2) < 420;
      const op = lit ? 0.42 : 0.14;
      if (x < cols) { const q = at(x + 1, y); body += `<path d="M${p[0].toFixed(0)} ${p[1].toFixed(0)}L${q[0].toFixed(0)} ${q[1].toFixed(0)}" opacity="${op}"/>`; }
      if (y < rows) { const q = at(x, y + 1); body += `<path d="M${p[0].toFixed(0)} ${p[1].toFixed(0)}L${q[0].toFixed(0)} ${q[1].toFixed(0)}" opacity="${op}"/>`; }
      if (x < cols && y < rows) { const q = at(x + 1, y + 1); body += `<path d="M${p[0].toFixed(0)} ${p[1].toFixed(0)}L${q[0].toFixed(0)} ${q[1].toFixed(0)}" opacity="${op * 0.7}"/>`; }
    }
    body += `</g>`;
    for (const p of pts) if (r() > 0.82) body += `<circle cx="${p[0].toFixed(0)}" cy="${p[1].toFixed(0)}" r="2.6" fill="#c5f03c" opacity=".8"/>`;
  } else {
    // lattice: a dot field, brighter toward a seeded centre, a few sealed points lit
    const cx = 700 + r() * 300, cy = 160 + r() * 140, step = 24;
    body += `<rect width="${W}" height="${H}" fill="url(#${id}g)"/>`;
    for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) {
      const d = Math.hypot(x - cx, (y - cy) * 1.6) / 520;
      const fall = Math.max(0, 1 - d);
      const v = r();
      if (fall <= 0.02 && v < 0.7) continue;
      const lit = v > 0.965 - fall * 0.05;
      body += `<circle cx="${x}" cy="${y}" r="${lit ? 2.7 : (1 + fall * 1.3).toFixed(2)}" fill="${lit ? "#d6ff5a" : "#9aa58c"}" opacity="${lit ? 0.9 : (0.08 + fall * 0.42).toFixed(2)}"/>`;
    }
  }
  return head + body + tail;
}
