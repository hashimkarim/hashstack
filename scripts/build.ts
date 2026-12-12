/**
 * Package build: Node won't strip types inside node_modules, so a published
 * package ships plain JavaScript. Node's own stripper does it, so the build
 * stays dependency-free. Type annotations become whitespace; line numbers
 * and behaviour are unchanged. Relative `./x.ts` specifiers become `./x.js`.
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const DIST = join(ROOT, "dist");

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST);
for (const f of readdirSync(SRC).filter((f) => f.endsWith(".ts"))) {
  let js = stripTypeScriptTypes(readFileSync(join(SRC, f), "utf8"), { mode: "strip" });
  js = js.replace(/(["'])(\.\/[\w-]+)\.ts\1/g, "$1$2.js$1");
  if (/["']\.\/[\w-]+\.ts["']/.test(js)) throw new Error(`${f}: unrewritten .ts import`);
  writeFileSync(join(DIST, f.replace(/\.ts$/, ".js")), js, { mode: f === "cli.ts" ? 0o755 : 0o644 });
}
cpSync(join(SRC, "ui"), join(DIST, "ui"), { recursive: true });
console.log(`built ${DIST}`);
