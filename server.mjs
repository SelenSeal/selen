// SELEN — the sealed layer for Robinhood Chain: the site, the app and its four services in one program.
//   npm start                → http://127.0.0.1:9310
//   PUBLIC=1                 → hides local work pages (/_ref, /_fonts, /_concepts, /_pilihan …)
// Think (server/think.mjs), Pay (server/pay.mjs), Connect (server/gateway.mjs), Trade (server/trade.mjs).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createThink } from "./server/think.mjs";
import { createGateway } from "./server/gateway.mjs";
import { createTrade } from "./server/trade.mjs";
import { createPay } from "./server/pay.mjs";
import { siteConfig } from "./server/config.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "public");
const REF = join(HERE, "_ref");
const PORT = +(process.env.PORT || 9310);
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC = process.env.PUBLIC === "1";
const DATA = process.env.DATA_DIR || join(HERE, "data");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const pay = createPay({ dataDir: DATA, log });
const think = createThink({ dataDir: DATA, log, pay });
const gateway = createGateway({ dataDir: DATA, log });
const trade = createTrade({ log });

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
  ".mp4": "video/mp4", ".glb": "model/gltf-binary", ".ico": "image/x-icon", ".md": "text/plain; charset=utf-8", ".wasm": "application/wasm",
};
const ROUTES = {
  "/": "/index.html", "/docs": "/docs.html", "/verify": "/verify.html", "/transparency": "/transparency.html",
  "/whitepaper": "/whitepaper.html", "/dashboard": "/dashboard.html",
};
// pages of the old SELEN chain: links to them (posts, bookmarks) land on the home page
const GONE = /^\/(explorer|wallet|mine|faucet|bridge)\/?$|^\/(block|tx)\/[0-9a-zA-Z]+$/;

function csp(path, data) {
  if (!path.endsWith(".html")) return "frame-ancestors 'self'";
  const hashes = [...data.toString("utf8").matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
  return [
    "default-src 'self'", `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(" ")}`.trim(), "worker-src 'self' blob:",
    "connect-src 'self' blob:", "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", PUBLIC ? "frame-ancestors 'none'" : "frame-ancestors 'self'",
  ].join("; ");
}
const headers = (type, path, data) => ({
  "content-type": type,
  "cache-control": /\.html$/.test(path) ? "no-cache, no-transform" : /\.(js|mjs|css|json)$/.test(path) ? "no-cache" : "public, max-age=3600",
  "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
  ...(PUBLIC ? { "x-frame-options": "DENY" } : {}),
  "content-security-policy": csp(path, data),
});

async function notFound(req, res) {
  const page = await readFile(join(ROOT, "404.html")).catch(() => null);
  if (page) { res.writeHead(404, headers(TYPES[".html"], "/404.html", page)); res.end(req.method === "HEAD" ? undefined : page); }
  else res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
}
async function sendFile(req, res, file, path) {
  try {
    if (!(await stat(file)).isFile()) throw 0;
    const data = await readFile(file);
    res.writeHead(200, headers(TYPES[extname(file)] || "application/octet-stream", path, data));
    res.end(req.method === "HEAD" ? undefined : data);
  } catch { await notFound(req, res); }
}

async function serve(req, res) {
  const url = new URL(req.url, "http://x");
  if (await pay.handle(req, res, url)) return;
  if (await think(req, res, url)) return;
  if (await gateway(req, res, url)) return;
  if (await trade(req, res, url)) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/v1/")) {
    res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    return res.end(JSON.stringify({ error: "unknown endpoint" }));
  }
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end("Bad request"); return; }
  if (path === "/config.js") {
    const body = `window.SITE=${JSON.stringify(siteConfig(!PUBLIC))};`;
    res.writeHead(200, { "content-type": TYPES[".js"], "cache-control": "no-cache", "x-content-type-options": "nosniff" });
    return res.end(req.method === "HEAD" ? undefined : body);
  }
  const isWork = path.split("/").some((seg) => seg.startsWith("_"));
  if (PUBLIC && isWork) return notFound(req, res);
  if (path === "/_ref" || path.startsWith("/_ref/")) {
    const rel = path.slice(5) || "/";
    if (rel === "/") return sendFile(req, res, join(REF, "index.html"), "/_ref/index.html");
    const file = normalize(join(REF, rel));
    if (!file.startsWith(REF + sep)) { res.writeHead(403).end(); return; }
    return sendFile(req, res, file, rel);
  }
  if (GONE.test(path)) { res.writeHead(301, { location: "/", "cache-control": "public, max-age=3600" }); return res.end(); }
  if (path.length > 1 && path.endsWith("/") && ROUTES[path.slice(0, -1)]) path = path.slice(0, -1);
  path = ROUTES[path] || path;
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }
  return sendFile(req, res, file, path);
}

createServer((req, res) => {
  serve(req, res).catch((e) => {
    log("[serve]", e);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "internal" }));
  });
}).listen(PORT, HOST, () => log(`SELEN → http://${HOST}:${PORT}${PUBLIC ? " (public)" : ""} · Pay ${pay.ON ? `on, paid to ${pay.payTo}` : "off"}`));
