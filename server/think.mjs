// SELEN Think: private AI chat and an OpenAI-compatible API on open models.
//
// Privacy, as built (and as the site says, no more):
//   - nothing anyone asks or receives is stored or logged here; only counts (per hashed IP / hashed key, per UTC day)
//     and the day's spend are kept, for the free limits;
//   - every request asks OpenRouter to use zero-data-retention endpoints only and providers that do not collect data
//     (provider.zdr + data_collection: deny); a model without such an endpoint fails instead of falling back;
//   - chat history lives in the user's browser (the app keeps it in localStorage), never on this server.
// Limits: THINK_PER_IP chat messages per IP per day (default 60), THINK_PER_KEY API calls per key per day (default 300),
// THINK_DAILY_USD total spend per UTC day across chat and API (default 3). Off when OPENROUTER_API_KEY is missing.
import { readFile, writeFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";

export const THINK_MODELS = [
  { id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", by: "DeepSeek", ctx: 1048576, note: "fast all-rounder" },
  { id: "moonshotai/kimi-k2.6", name: "Kimi K2.6", by: "Moonshot AI", ctx: 262144, note: "strong reasoning" },
  { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B", by: "OpenAI (open weights)", ctx: 131072, note: "open-weight GPT" },
  { id: "google/gemma-4-31b-it", name: "Gemma 4 31B", by: "Google", ctx: 262144, note: "balanced" },
  { id: "meta-llama/llama-4-scout", name: "Llama 4 Scout", by: "Meta", ctx: 1310720, note: "long context" },
  { id: "z-ai/glm-5.3-flash", name: "GLM 5.3 Flash", by: "Z.ai", ctx: 1048576, note: "quick and light" },
  { id: "mistralai/mistral-small-3.2-24b-instruct", name: "Mistral Small 3.2", by: "Mistral", ctx: 256000, note: "concise" },
];
const BY_ID = new Map(THINK_MODELS.map((m) => [m.id, m]));
const SYSTEM = "You are SELEN Think, a private assistant inside the SELEN app. Answer clearly and helpfully in the user's language. Use Markdown for code and lists. You do not have internet access or memory between chats.";
const OR = "https://openrouter.ai/api/v1/chat/completions";

export function createThink({ dataDir, log = console.log }) {
  const KEY = process.env.OPENROUTER_API_KEY || "";
  const CAP = Number(process.env.THINK_DAILY_USD || 3);
  const PER_IP = Number(process.env.THINK_PER_IP || 60);
  const PER_KEY = Number(process.env.THINK_PER_KEY || 300);
  const usageFile = join(dataDir, "think-usage.json"), keysFile = join(dataDir, "think-keys.json");
  const today = () => new Date().toISOString().slice(0, 10);
  let usage = { day: today(), usd: 0, calls: 0, ip: {}, key: {}, made: {} };
  let keys = {}; // sha256(key) -> { at }
  readFile(usageFile, "utf8").then((t) => { const u = JSON.parse(t); if (u.day === today()) usage = { made: {}, ...u }; }).catch(() => {});
  readFile(keysFile, "utf8").then((t) => { keys = JSON.parse(t); }).catch(() => {});
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => writeFile(usageFile, JSON.stringify(usage), { mode: 0o600 }).catch(() => {}), 1500); };
  const roll = () => { if (usage.day !== today()) usage = { day: today(), usd: 0, calls: 0, ip: {}, key: {}, made: {} }; };
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  // the client address is only ever kept as a salted hash that changes every day
  const who = (req) => sha(`${usage.day}|${String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]?.split(",")[0] || req.socket.remoteAddress || "?").trim()}`).slice(0, 24);
  const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" }); res.end(JSON.stringify(obj)); };
  const fail = (res, code, message, type = "invalid_request_error") => send(res, code, { error: { message, type, code } });
  async function body(req, max = 400_000) {
    let n = 0; const parts = [];
    for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error("request too large"), { status: 413 }); parts.push(c); }
    try { return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); } catch { throw Object.assign(new Error("body must be JSON"), { status: 400 }); }
  }
  function cleanMessages(list, { system = null, maxChars = 60_000 } = {}) {
    if (!Array.isArray(list) || !list.length) throw Object.assign(new Error("messages must be a non-empty array"), { status: 400 });
    let msgs = list.slice(-40).map((m) => {
      const role = ["system", "user", "assistant"].includes(m?.role) ? m.role : null;
      const content = typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.filter((p) => p?.type === "text").map((p) => p.text).join("\n") : null;
      if (!role || content == null) throw Object.assign(new Error("each message needs a role (system, user, assistant) and text content"), { status: 400 });
      return { role, content: content.slice(0, 32_000) };
    });
    let total = msgs.reduce((s, m) => s + m.content.length, 0);
    while (total > maxChars && msgs.length > 1) total -= msgs.shift().content.length; // drop the oldest turns first
    if (system) msgs = [{ role: "system", content: system }, ...msgs.filter((m) => m.role !== "system")];
    return msgs;
  }
  const capLeft = () => { roll(); return Math.max(0, CAP - usage.usd); };
  const charge = (cost) => { roll(); usage.usd = +(usage.usd + (Number(cost) || 0)).toFixed(6); usage.calls++; save(); };

  async function upstream({ model, messages, stream, max_tokens, temperature, top_p }) {
    return fetch(OR, {
      method: "POST",
      signal: AbortSignal.timeout(120_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY}`, "HTTP-Referer": "https://selen.network", "X-Title": "SELEN Think" },
      body: JSON.stringify({
        model, messages, stream: !!stream, max_tokens, temperature, top_p,
        provider: { zdr: true, data_collection: "deny" },
        usage: { include: true },
      }),
    });
  }
  // pass an OpenRouter SSE stream straight through, reading the final usage chunk to count the spend
  async function pipe(up, res) {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no", "access-control-allow-origin": "*" });
    const dec = new TextDecoder();
    let buf = "", cost = 0;
    const reader = up.body.getReader();
    res.on("close", () => reader.cancel().catch(() => {}));
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      res.write(value);
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:") || line === "data: [DONE]") continue;
        try { const j = JSON.parse(line.slice(5)); if (j.usage?.cost != null) cost = Number(j.usage.cost) || 0; } catch {}
      }
    }
    res.end();
    charge(cost);
  }
  async function run(res, { model, messages, stream, max_tokens, temperature, top_p }) {
    const up = await upstream({ model, messages, stream, max_tokens, temperature, top_p });
    if (!up.ok) {
      const j = await up.json().catch(() => ({}));
      const msg = String(j.error?.message || `model host answered ${up.status}`);
      return fail(res, up.status === 404 ? 503 : up.status >= 500 ? 502 : up.status, /data policy|zero data retention/i.test(msg) ? "This model has no zero-data-retention host right now. Pick another model." : msg.slice(0, 300), "upstream_error");
    }
    if (stream) return pipe(up, res);
    const j = await up.json();
    charge(j.usage?.cost);
    const { usage: u = {} } = j;
    return send(res, 200, { ...j, usage: { prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens, total_tokens: u.total_tokens } });
  }

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/think/") && !p.startsWith("/v1/")) return false;
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET,POST" }).end();
      return true;
    }
    try {
      roll();
      // ----- app endpoints -----
      if (p === "/api/think/models" && req.method === "GET") {
        const me = who(req);
        send(res, 200, { on: !!KEY && capLeft() > 0, models: THINK_MODELS, left: Math.max(0, PER_IP - (usage.ip[me] || 0)), perDay: PER_IP, resetsAt: `${usage.day}T24:00:00Z`, privacy: "zero-data-retention hosts only; nothing stored here" });
        return true;
      }
      if (p === "/api/think/chat" && req.method === "POST") {
        if (!KEY) return fail(res, 503, "SELEN Think is not switched on on this node."), true;
        if (capLeft() <= 0) return fail(res, 429, "SELEN Think has used today's free allowance. It resets at 00:00 UTC.", "rate_limit_error"), true;
        const me = who(req);
        if ((usage.ip[me] || 0) >= PER_IP) return fail(res, 429, `You have used today's ${PER_IP} free messages. They reset at 00:00 UTC.`, "rate_limit_error"), true;
        const b = await body(req);
        const model = BY_ID.has(b.model) ? b.model : THINK_MODELS[0].id;
        const messages = cleanMessages(b.messages, { system: SYSTEM, maxChars: 48_000 });
        usage.ip[me] = (usage.ip[me] || 0) + 1; save();
        await run(res, { model, messages, stream: true, max_tokens: 1500, temperature: 0.5 });
        return true;
      }
      if (p === "/api/think/keys" && req.method === "POST") {
        const me = who(req);
        if ((usage.made[me] || 0) >= 5) return fail(res, 429, "Five keys a day from one address is the limit.", "rate_limit_error"), true;
        const key = "sk-selen-" + randomBytes(24).toString("base64url");
        keys[sha(key)] = { at: Date.now() };
        usage.made[me] = (usage.made[me] || 0) + 1; save();
        await writeFile(keysFile, JSON.stringify(keys), { mode: 0o600 });
        send(res, 200, { key, perDay: PER_KEY, baseUrl: "https://selen.network/v1" });
        return true;
      }
      // ----- OpenAI-compatible API -----
      if (p === "/v1/models" && req.method === "GET") {
        send(res, 200, { object: "list", data: THINK_MODELS.map((m) => ({ id: m.id, object: "model", owned_by: m.by, context_length: m.ctx })) });
        return true;
      }
      if (p === "/v1/chat/completions" && req.method === "POST") {
        const auth = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
        const kh = auth ? sha(auth) : "";
        if (!kh || !keys[kh]) return fail(res, 401, "Missing or unknown API key. Make one in the SELEN app under Think → API.", "authentication_error"), true;
        if (!KEY) return fail(res, 503, "SELEN Think is not switched on on this node.", "api_error"), true;
        if (capLeft() <= 0) return fail(res, 429, "SELEN Think has used today's free allowance. It resets at 00:00 UTC.", "rate_limit_error"), true;
        if ((usage.key[kh.slice(0, 24)] || 0) >= PER_KEY) return fail(res, 429, `This key has used today's ${PER_KEY} calls. They reset at 00:00 UTC.`, "rate_limit_error"), true;
        const b = await body(req);
        if (!BY_ID.has(b.model)) return fail(res, 400, `Unknown model. Use one of: ${THINK_MODELS.map((m) => m.id).join(", ")}`), true;
        const messages = cleanMessages(b.messages, { maxChars: 120_000 });
        usage.key[kh.slice(0, 24)] = (usage.key[kh.slice(0, 24)] || 0) + 1; save();
        const max_tokens = Math.max(1, Math.min(4096, Number(b.max_tokens || b.max_completion_tokens) || 1500));
        await run(res, { model: b.model, messages, stream: !!b.stream, max_tokens, temperature: b.temperature, top_p: b.top_p });
        return true;
      }
      return fail(res, 404, "Not found"), true;
    } catch (e) {
      if (!res.headersSent) fail(res, e.status || 500, e.status ? e.message : "SELEN Think hit an error.", e.status ? "invalid_request_error" : "api_error");
      else res.end();
      if (!e.status) log("[think]", e.message);
      return true;
    }
  };
}
