// Bundle the one browser library the app needs (keccak-256, for Robinhood Chain calls built by hand in the app).
import { build } from "esbuild";
const common = { bundle: true, format: "esm", minify: true, target: "es2022", platform: "browser", legalComments: "none" };
await build({ ...common, entryPoints: ["lib/keccak-entry.mjs"], outfile: "public/vendor/keccak.js" });
console.log("built public/vendor/keccak.js");
