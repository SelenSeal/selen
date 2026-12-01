// Deploy SelenFeeRouter to Robinhood Chain, then bind it to $SELEN at launch. Plan only by default.
//   node tools/deploy-feerouter.mjs --keeper 0x… [--marketing 0x…] [--dev 0x…]          plan: balances and cost
//   node tools/deploy-feerouter.mjs --keeper 0x… [--marketing 0x…] [--dev 0x…] --go     deploy
//   node tools/deploy-feerouter.mjs --bind 0xCA… [--team 0x…]                            at launch: bindToken, and
//                                                                                      optionally move marketing + dev
// The admin is the deployer (~/.config/selen/deployer.key, chmod 600, never printed). marketing and dev default to the
// deployer until --team (or setMarketing / setDev) moves them. Writes config/feerouter-<chainId>.json (or --config <file>).
// --rpc <url> points it at another node, such as a local fork for a rehearsal.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ethers } from "ethers";

const args = process.argv.slice(2);
const flag = (k) => args.includes(`--${k}`);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const addr = (v, what) => { if (!ethers.isAddress(v || "")) throw new Error(`${what}: not an address`); return ethers.getAddress(v); };
const RPC = opt("rpc", "https://rpc.mainnet.chain.robinhood.com");

const provider = new ethers.JsonRpcProvider(RPC, 4663, { staticNetwork: true, cacheTimeout: -1 });
const deployer = new ethers.Wallet(readFileSync(join(homedir(), ".config", "selen", "deployer.key"), "utf8").trim(), provider);
const art = JSON.parse(readFileSync(new URL("../contracts/out/SelenFeeRouter.sol/SelenFeeRouter.json", import.meta.url), "utf8"));
const out = opt("config") ? pathToFileURL(resolve(opt("config"))) : new URL("../config/feerouter-4663.json", import.meta.url); // --config: tests on a fork
const saved = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
const gasPrice = (await provider.getFeeData()).gasPrice;
const eth = (v) => `${ethers.formatEther(v)} ETH`;

if (opt("bind")) {
  if (!saved?.contract) throw new Error("no config/feerouter-4663.json: deploy first");
  const ca = addr(opt("bind"), "--bind");
  const router = new ethers.Contract(saved.contract, art.abi, deployer);
  const team = opt("team") ? addr(opt("team"), "--team") : null;
  console.log(`router ${saved.contract} · token ${ca}${team ? ` · team wallet ${team}` : ""}`);
  if (!flag("go")) { await router.bindToken.staticCall(ca); console.log("bindToken simulates fine. Run again with --go."); process.exit(0); }
  const r = await (await router.bindToken(ca)).wait();
  console.log(`✓ bound · tx ${r.hash}`);
  if (team) {
    if ((await router.marketing()) !== team) console.log(`✓ marketing → ${team} · tx ${(await (await router.setMarketing(team)).wait()).hash}`);
    if ((await router.dev()) !== team) console.log(`✓ dev → ${team} · tx ${(await (await router.setDev(team)).wait()).hash}`);
  }
  const [curve, hook, marketing, dev] = await Promise.all([router.curve(), router.hook(), router.marketing(), router.dev()]);
  writeFileSync(out, JSON.stringify({ ...saved, token: ca, curve, hook, marketing, dev, boundTx: r.hash, boundBlock: r.blockNumber }, null, 2) + "\n");
  console.log(`curve ${curve} · hook ${hook}\nwrote ${out.pathname}`);
  process.exit(0);
}

const keeper = addr(opt("keeper"), "--keeper");
const marketing = addr(opt("marketing", deployer.address), "--marketing");
const dev = addr(opt("dev", deployer.address), "--dev");
const factory = new ethers.ContractFactory(art.abi, art.bytecode.object, deployer);
const tx = await factory.getDeployTransaction(marketing, dev, keeper);
const est = await provider.estimateGas({ ...tx, from: deployer.address });
const [bal, kBal] = await Promise.all([provider.getBalance(deployer.address), provider.getBalance(keeper)]);
const need = (est * 12n / 10n + 3n * 90_000n) * gasPrice; // deploy + bind + two setters, with a margin
console.log(`gas price ${ethers.formatUnits(gasPrice, "gwei")} gwei · deploy gas ${est}`);
console.log(`admin/deployer ${deployer.address}  balance ${eth(bal)} · needs ≈ ${eth(need)}`);
console.log(`marketing      ${marketing}\ndev            ${dev}\nkeeper         ${keeper}  balance ${eth(kBal)}`);
if (!flag("go")) { console.log(`\nplan only.${bal < need ? " Fund the deployer first." : ""} Run again with --go to deploy.`); process.exit(0); }
if (saved?.contract) throw new Error(`already deployed at ${saved.contract}`);
if (bal < need) throw new Error("deployer balance too low");

const c = await factory.deploy(marketing, dev, keeper, { gasLimit: est * 12n / 10n });
const r = await c.deploymentTransaction().wait();
const address = await c.getAddress();
if ((await provider.getCode(address)).length < 100) throw new Error("no code at the new address");
writeFileSync(out, JSON.stringify({ contract: address, chainId: 4663, block: r.blockNumber, tx: r.hash, admin: deployer.address, marketing, dev, keeper, at: new Date().toISOString() }, null, 2) + "\n");
console.log(`✓ SelenFeeRouter ${address} · block ${r.blockNumber} · tx ${r.hash}\nwrote ${out.pathname}`);
