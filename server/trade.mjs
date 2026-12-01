// SELEN Private Swap relayer (Robinhood Chain).
//
// An order is placed on chain by the user's own wallet as ETH plus a seal; the chain sees nothing else. The app then
// hands the sealed details to this relayer over HTTPS, which checks them against the on-chain seal and fills the order
// in one transaction (reveal + swap + payout). The relayer cannot redirect the tokens or lower the minimum: the
// contract enforces the seal. It keeps no order details after the fill.
//
// On when TRADE_CONTRACT is set and the relayer key file (TRADE_RELAYER_KEY_FILE, default
// ~/.config/selen/bridge-operator.key) holds the key the contract names as relayer.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { JsonRpcProvider, Wallet, Contract, Interface, AbiCoder, keccak256, getAddress, isAddress, parseEther, formatEther, formatUnits } from "ethers";

const RPC = process.env.TRADE_RPC || "https://rpc.mainnet.chain.robinhood.com";
const CHAIN_ID = 4663;
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const QUOTER = "0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7";
export const TRADE_TOKENS = [
  { symbol: "USDG", name: "Global Dollar", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6, fee: 100 },
  { symbol: "ORBIO", name: "Orbio", address: "0xAa07A0e9209e16aC99708C3EC70159c6eF3128A3", decimals: 18, fee: 3000 },
];
const ABI = [
  "function orders(uint256) view returns (address owner, uint96 amount, uint64 expiry, bool done, bytes32 seal)",
  "function relayer() view returns (address)",
  "function cap() view returns (uint256)",
  "function paused() view returns (bool)",
  "function fill(uint256 id, address tokenOut, uint24 fee, uint256 minOut, address payout, bytes32 salt) returns (uint256)",
  "event Filled(uint256 indexed id, address indexed tokenOut, uint256 amountOut)",
];
const QABI = ["function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)"];

export function createTrade({ log = console.log }) {
  const addr = process.env.TRADE_CONTRACT || "";
  const provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
  let wallet = null;
  try {
    const raw = readFileSync(process.env.TRADE_RELAYER_KEY_FILE || join(homedir(), ".config", "selen", "bridge-operator.key"), "utf8");
    const k = raw.match(/(0x)?[0-9a-fA-F]{64}/)?.[0];
    if (k) wallet = new Wallet(k.startsWith("0x") ? k : "0x" + k, provider);
  } catch {}
  const swap = addr && wallet ? new Contract(addr, ABI, wallet) : null;
  const quoter = new Contract(QUOTER, QABI, provider);
  const iface = new Interface(ABI);
  const coder = AbiCoder.defaultAbiCoder();
  const busy = new Set();
  const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(obj, (k, v) => (typeof v === "bigint" ? v.toString() : v))); };
  const fail = (res, code, message) => send(res, code, { error: message });
  async function body(req) { let n = 0; const parts = []; for await (const c of req) { n += c.length; if (n > 10_000) throw Object.assign(new Error("too large"), { status: 413 }); parts.push(c); } return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); }
  const token = (a) => TRADE_TOKENS.find((t) => t.address.toLowerCase() === String(a || "").toLowerCase() || t.symbol === a);
  async function quote(t, wei) {
    const r = await quoter.quoteExactInputSingle.staticCall({ tokenIn: WETH, tokenOut: t.address, amountIn: wei, fee: t.fee, sqrtPriceLimitX96: 0 });
    return r[0];
  }

  let cfg = null, cfgAt = 0, cfgP = null;
  async function readConfig() {
    let cap = null, paused = null, relayerOk = false, gas = null;
    if (swap) {
      const [c, pz, rl, bal] = await Promise.all([swap.cap(), swap.paused(), swap.relayer(), provider.getBalance(wallet.address)]);
      cap = c; paused = pz; relayerOk = getAddress(rl) === wallet.address; gas = formatEther(bal);
    }
    return { on: !!swap && relayerOk && !paused, contract: addr || null, chainId: CHAIN_ID, weth: WETH, tokens: TRADE_TOKENS, cap: cap?.toString() ?? null, paused, relayer: wallet?.address || null, relayerGas: gas, explorer: "https://robinhoodchain.blockscout.com" };
  }
  async function config() {
    if (cfg && Date.now() - cfgAt < 15000) return cfg;
    cfgP ||= readConfig().then((c) => { cfg = c; cfgAt = Date.now(); return c; }).finally(() => { cfgP = null; });
    try { return await cfgP; }
    catch (e) { if (cfg && Date.now() - cfgAt < 300000) return cfg; throw e; }
  }

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/trade/")) return false;
    try {
      if (p === "/api/trade/config" && req.method === "GET") {
        send(res, 200, await config());
        return true;
      }
      if (p === "/api/trade/quote" && req.method === "GET") {
        const t = token(url.searchParams.get("token"));
        if (!t) return fail(res, 400, "Unknown token."), true;
        let wei;
        try { wei = parseEther(String(url.searchParams.get("amount") || "0")); } catch { return fail(res, 400, "Bad amount."), true; }
        if (wei <= 0n || wei > parseEther("10")) return fail(res, 400, "Amount out of range."), true;
        const out = await quote(t, wei);
        send(res, 200, { token: t.symbol, amountIn: wei.toString(), amountOut: out.toString(), display: formatUnits(out, t.decimals), fee: t.fee });
        return true;
      }
      if (p === "/api/trade/fill" && req.method === "POST") {
        if (!swap) return fail(res, 503, "Private swap is not switched on on this node."), true;
        const b = await body(req);
        const id = BigInt(b.id || 0);
        const t = token(b.tokenOut);
        if (!id || !t) return fail(res, 400, "Missing order id or unknown token."), true;
        if (!isAddress(b.payout)) return fail(res, 400, "Bad payout address."), true;
        if (!/^0x[0-9a-fA-F]{64}$/.test(String(b.salt))) return fail(res, 400, "Bad salt."), true;
        const minOut = BigInt(b.minOut || 0), fee = Number(b.fee);
        if (fee !== t.fee) return fail(res, 400, "Wrong pool fee for that token."), true;
        const key = id.toString();
        if (busy.has(key)) return fail(res, 409, "That order is already being filled."), true;
        busy.add(key);
        try {
          const o = await swap.orders(id);
          if (o.owner === "0x0000000000000000000000000000000000000000") return fail(res, 404, "No such order on chain yet. Wait for the place transaction to confirm."), true;
          if (o.done) return fail(res, 409, "That order is already filled or refunded."), true;
          if (Number(o.expiry) * 1000 < Date.now()) return fail(res, 410, "That order expired. Refund it from the app."), true;
          const seal = keccak256(coder.encode(["address", "address", "uint24", "uint256", "address", "bytes32"], [o.owner, t.address, fee, minOut, getAddress(b.payout), b.salt]));
          if (seal !== o.seal) return fail(res, 400, "The details do not match the order's seal."), true;
          // fill only if the market still clears the sealed minimum, so a failed swap costs no gas
          const now = await quote(t, o.amount);
          if (now < minOut) return fail(res, 409, `The price moved: ${formatUnits(now, t.decimals)} ${t.symbol} now, below your minimum. Refund or place again.`), true;
          const tx = await swap.fill(id, t.address, fee, minOut, getAddress(b.payout), b.salt);
          const rc = await tx.wait();
          let amountOut = null;
          for (const l of rc.logs) { try { const ev = iface.parseLog(l); if (ev?.name === "Filled") amountOut = ev.args.amountOut; } catch {} }
          send(res, 200, { filled: true, tx: tx.hash, amountOut: amountOut?.toString() ?? null, display: amountOut != null ? formatUnits(amountOut, t.decimals) : null, token: t.symbol });
          return true;
        } finally { busy.delete(key); }
      }
      return fail(res, 404, "Not found"), true;
    } catch (e) {
      const msg = e.status ? e.message : String(e.shortMessage || e.reason || e.message || e).slice(0, 240);
      if (!res.headersSent) fail(res, e.status || 502, msg);
      if (!e.status) log("[trade]", msg);
      return true;
    }
  };
}
