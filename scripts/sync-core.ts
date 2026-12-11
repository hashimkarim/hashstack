#!/usr/bin/env node
/**
 * Refresh core/AGENTS.md from its owning repo, hashimkarim/hstack-core,
 * and record the exact commit in core/CORE_LOCK.json. The committed copy
 * keeps `git clone && init` self-contained and lets the CLI be tested
 * against the exact core it embeds; this script is how it moves.
 *
 *   node scripts/sync-core.ts
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = "hashimkarim/hstack-core";
const LOCK = join(ROOT, "core", "CORE_LOCK.json");
const DEST = join(ROOT, "core", "AGENTS.md");
const UA = { "User-Agent": "hashstack-sync-core" };

// Last commit that touched AGENTS.md, not repo HEAD: a docs-only commit
// upstream should not produce a zero-diff lock bump here.
const api = await fetch(
  `https://api.github.com/repos/${REPO}/commits?path=AGENTS.md&sha=main&per_page=1`,
  { headers: { ...UA, Accept: "application/vnd.github+json" } },
);
if (!api.ok) throw new Error(`list commits: HTTP ${api.status}`);
const commits = await api.json();
const sha: string = commits[0]?.sha;
if (!sha) throw new Error("no commit found for AGENTS.md on main");

let lock: { sha?: string; sha256?: string } = {};
try { lock = JSON.parse(readFileSync(LOCK, "utf8")); } catch {}
let local = "";
try { local = readFileSync(DEST, "utf8"); } catch {}
const localHash = createHash("sha256").update(local).digest("hex");
if (lock.sha === sha && lock.sha256 === localHash) {
  console.log(`core is current (${REPO}@${sha.slice(0, 12)})`);
  process.exit(0);
}

const res = await fetch(`https://raw.githubusercontent.com/${REPO}/${sha}/AGENTS.md`, { headers: UA });
if (!res.ok) throw new Error(`fetch AGENTS.md: HTTP ${res.status}`);
const text = await res.text();
if (!text.includes("## Proof of done")) throw new Error("fetched core failed sanity check");

writeFileSync(DEST, text);
const sha256 = createHash("sha256").update(text).digest("hex");
writeFileSync(LOCK, JSON.stringify({ repo: REPO, sha, sha256, synced_on: new Date().toISOString().slice(0, 10) }, null, 2) + "\n");
console.log(`synced core/AGENTS.md from ${REPO}@${sha.slice(0, 12)} (was ${lock.sha?.slice(0, 12) ?? "untracked"})`);
console.log("review the diff, run tests, then commit.");
