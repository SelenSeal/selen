// SELEN Connect: a private gateway in front of any HTTPS API.
//
// What it does, as built:
//   - a route maps https://selen.network/g/<id>/<path> to <base>/<path>; calls carry the route's gateway key;
//   - the upstream sees SELEN's server: the caller's IP, cookies, user agent and other headers are not passed on;
//     only content-type / accept / content-length go through, plus the route's own secret header;
//   - that secret (for example an API key) is stored encrypted (AES-256-GCM, key in data/gateway.key) and only added
//     on the way out, so apps using the route never hold it;
//   - nothing that passes through is logged; only per-route daily call counts are kept.
// Guard rails: HTTPS on port 443 only, public addresses only (private, loopback, link-local and metadata ranges are
// refused after DNS lookup), no redirects followed, 2 MB request / 10 MB response, 30 s timeout, GATEWAY_PER_ROUTE
// calls a day per route (default 2000), 10 new routes a day per address.
import { readFile, writeFile } from "node:fs/promises";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { join } from "node:path";

const PASS = ["content-type", "accept", "accept-encoding"];
const DROP_BACK = new Set(["set-cookie", "server", "via", "x-powered-by", "alt-svc", "report-to", "nel", "strict-transport-security", "content-security-policy", "connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length"]);
function privateIp(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return privateIp(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
}

export function createGateway({ dataDir, log = console.log, selfHosts = ["selen.network", "www.selen.network", "localhost", "127.0.0.1"] }) {
  const file = join(dataDir, "gateway.json"), keyFile = join(dataDir, "gateway.key"), usageFile = join(dataDir, "gateway-usage.json");
  const PER_ROUTE = Number(process.env.GATEWAY_PER_ROUTE || 2000);
  const today = () => new Date().toISOString().slice(0, 10);
  let routes = {}, master = null, usage = { day: today(), route: {}, made: {} };
  const ready = (async () => {
    routes = JSON.parse(await readFile(file, "utf8").catch(() => "{}"));
    try { master = Buffer.from((await readFile(keyFile, "utf8")).trim(), "hex"); } catch {}
    if (!master || master.length !== 32) { master = randomBytes(32); await writeFile(keyFile, master.toString("hex"), { mode: 0o600 }); }
    const u = JSON.parse(await readFile(usageFile, "utf8").catch(() => "{}"));
    if (u.day === today()) usage = { route: {}, made: {}, ...u };
  })();
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  const roll = () => { if (usage.day !== today()) usage = { day: today(), route: {}, made: {} }; };
  let saveT = 0;
  const saveUsage = () => { clearTimeout(saveT); saveT = setTimeout(() => writeFile(usageFile, JSON.stringify(usage), { mode: 0o600 }).catch(() => {}), 1500); };
  const saveRoutes = () => writeFile(file, JSON.stringify(routes), { mode: 0o600 });
  const seal = (txt) => { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", master, iv); const ct = Buffer.concat([c.update(txt, "utf8"), c.final()]); return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64")).join("."); };
  const open = (s) => { const [iv, tag, ct] = s.split(".").map((x) => Buffer.from(x, "base64")); const d = createDecipheriv("aes-256-gcm", master, iv); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]).toString("utf8"); };
  const who = (req) => sha(`${usage.day}|${String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]?.split(",")[0] || req.socket.remoteAddress || "?").trim()}`).slice(0, 24);
  const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" }); res.end(JSON.stringify(obj)); };
  const fail = (res, code, message) => send(res, code, { error: message });
  async function body(req, max) {
    let n = 0; const parts = [];
    for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error("request body over 2 MB"), { status: 413 }); parts.push(c); }
    return Buffer.concat(parts);
  }
  async function checkBase(raw) {
    let u;
    try { u = new URL(String(raw).trim()); } catch { throw Object.assign(new Error("That is not a valid URL."), { status: 400 }); }
    if (u.protocol !== "https:") throw Object.assign(new Error("Only https:// addresses can sit behind the gateway."), { status: 400 });
    if (u.port && u.port !== "443") throw Object.assign(new Error("Only the standard HTTPS port (443) is allowed."), { status: 400 });
    if (u.username || u.password) throw Object.assign(new Error("Put credentials in the secret header, not in the URL."), { status: 400 });
    if (selfHosts.includes(u.hostname) || u.hostname.endsWith(".selen.network")) throw Object.assign(new Error("A route cannot point back at SELEN."), { status: 400 });
    await safeHost(u.hostname);
    u.hash = ""; u.search = "";
    return u.toString().replace(/\/$/, "");
  }
  async function safeHost(host) {
    const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
    if (!addrs.length) throw Object.assign(new Error("That host does not resolve."), { status: 400 });
    if (addrs.some((a) => privateIp(a.address))) throw Object.assign(new Error("Private and internal addresses are not allowed."), { status: 400 });
  }
  const keyOf = (req) => String(req.headers["x-selen-key"] || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "")).trim();

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/gateway/") && !p.startsWith("/g/")) return false;
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, x-selen-key, accept", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE" }).end();
      return true;
    }
    await ready;
    roll();
    try {
      // ----- manage routes -----
      if (p === "/api/gateway/routes" && req.method === "POST") {
        const me = who(req);
        if ((usage.made[me] || 0) >= 10) return fail(res, 429, "Ten new routes a day from one address is the limit."), true;
        const b = JSON.parse((await body(req, 20_000)).toString("utf8") || "{}");
        const base = await checkBase(b.base);
        const name = String(b.name || new URL(base).hostname).trim().slice(0, 40);
        const hName = String(b.headerName || "").trim(), hValue = String(b.headerValue || "");
        if (hName && !/^[A-Za-z0-9-]{1,64}$/.test(hName)) return fail(res, 400, "The header name can only use letters, digits and dashes."), true;
        if (hName && /^(host|cookie|content-length|transfer-encoding|connection)$/i.test(hName)) return fail(res, 400, "That header cannot be set."), true;
        const id = randomBytes(6).toString("base64url"), key = "gk_" + randomBytes(24).toString("base64url");
        routes[id] = { name, base, header: hName ? { name: hName, value: seal(hValue.slice(0, 4096)) } : null, keyHash: sha(key), at: Date.now(), calls: 0 };
        usage.made[me] = (usage.made[me] || 0) + 1; saveUsage();
        await saveRoutes();
        send(res, 200, { id, key, name, base, url: `/g/${id}`, perDay: PER_ROUTE, hasSecret: !!hName });
        return true;
      }
      const m = p.match(/^\/api\/gateway\/routes\/([A-Za-z0-9_-]{6,16})$/);
      if (m) {
        const r = routes[m[1]];
        if (!r || r.keyHash !== sha(keyOf(req))) return fail(res, 404, "No route with that id and key."), true;
        if (req.method === "DELETE") { delete routes[m[1]]; await saveRoutes(); send(res, 200, { deleted: m[1] }); return true; }
        if (req.method === "GET") { send(res, 200, { id: m[1], name: r.name, base: r.base, hasSecret: !!r.header, today: usage.route[m[1]] || 0, perDay: PER_ROUTE, total: r.calls || 0 }); return true; }
        return fail(res, 405, "Use GET or DELETE."), true;
      }
      // ----- the gateway itself -----
      const g = p.match(/^\/g\/([A-Za-z0-9_-]{6,16})(\/.*)?$/);
      if (g) {
        const r = routes[g[1]];
        if (!r || r.keyHash !== sha(keyOf(req))) return fail(res, 401, "Unknown route or wrong gateway key (send it as x-selen-key or Authorization: Bearer)."), true;
        if ((usage.route[g[1]] || 0) >= PER_ROUTE) return fail(res, 429, `This route has used today's ${PER_ROUTE} calls. They reset at 00:00 UTC.`), true;
        const target = new URL(r.base + (g[2] || "") + url.search);
        await safeHost(target.hostname);
        const headers = { "user-agent": "SELEN-Gateway/1" };
        for (const h of PASS) if (req.headers[h]) headers[h] = req.headers[h];
        if (r.header) headers[r.header.name.toLowerCase()] = open(r.header.value);
        const method = req.method.toUpperCase();
        const payload = ["GET", "HEAD"].includes(method) ? undefined : await body(req, 2_000_000);
        usage.route[g[1]] = (usage.route[g[1]] || 0) + 1; r.calls = (r.calls || 0) + 1; saveUsage();
        if (r.calls % 25 === 1) saveRoutes().catch(() => {});
        const up = await fetch(target, { method, headers, body: payload, redirect: "manual", signal: AbortSignal.timeout(30_000) });
        const out = { "cache-control": "no-store", "access-control-allow-origin": "*", "x-selen-gateway": "1" };
        up.headers.forEach((v, k) => { if (!DROP_BACK.has(k.toLowerCase()) && !k.toLowerCase().startsWith("cf-")) out[k] = v; });
        res.writeHead(up.status, out);
        if (!up.body || method === "HEAD") { res.end(); return true; }
        let n = 0;
        const reader = up.body.getReader();
        res.on("close", () => reader.cancel().catch(() => {}));
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          n += value.length;
          if (n > 10_000_000) { reader.cancel().catch(() => {}); break; }
          res.write(value);
        }
        res.end();
        return true;
      }
      return fail(res, 404, "Not found"), true;
    } catch (e) {
      const msg = e.name === "TimeoutError" ? "The upstream took longer than 30 seconds." : e.status ? e.message : "The gateway could not reach the upstream.";
      if (!res.headersSent) fail(res, e.status || 502, msg); else res.end();
      if (!e.status && e.name !== "TimeoutError") log("[gateway]", e.message);
      return true;
    }
  };
}
