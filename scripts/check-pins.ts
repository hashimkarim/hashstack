#!/usr/bin/env node
/**
 * Verify every offered skill exists at its source's pinned commit, as the
 * pinned skills CLI sees it (`add <url> -l`, matched by frontmatter name),
 * that each source ships a licence, and report drift: how far each pin is
 * behind the default branch. The skills CLI silently skips unknown -s names,
 * so this check is the only thing standing between a rename and a quietly
 * smaller install. It also checks stack/summaries.json: every key is a
 * current pin and every name is in the listing at that pin. And every
 * requirement's install recipe pins a version its registry has (live only;
 * specs/requirement-installs.md "Pins"). Fails only on broken pins, stale
 * summaries and missing recipe versions; drift is informational.
 *
 *   node scripts/check-pins.ts                    network; run in CI (uses GITHUB_TOKEN when set)
 *   node scripts/check-pins.ts --recorded <dir>   names only, against recorded listings
 *   --summaries <file>                            check this summaries file instead of stack/summaries.json
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { allSources, isInstallable, parseSummaries, summaryKey } from "../src/manifest.ts";
import { loadConnectors, loadManifest } from "../src/stack-files.ts";
import { listing } from "./listing.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const at = process.argv.indexOf("--recorded");
const recorded = at > 0 ? resolve(process.argv[at + 1]) : undefined;
const sat = process.argv.indexOf("--summaries");
const summariesFile = sat > 0 ? resolve(process.argv[sat + 1]) : join(ROOT, "stack", "summaries.json");
const headers: Record<string, string> = { "User-Agent": "hashstack-check-pins", Accept: "application/vnd.github+json" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

type Pinned = { id: string; repo: string; ref: string; names: string[] };
// The manifest's sources and the connectors' share one type, so one check covers both.
const manifest = loadManifest(ROOT);
const sources = Object.entries(allSources(manifest, loadConnectors(ROOT, manifest)));
const pinned: Pinned[] = sources.flatMap(([id, s]) => (s.kind === "skills-cli" ? [{ id, repo: s.repo, ref: s.ref, names: s.offer.map((o) => o.name) }] : []));

const LICENCE = /(^|\/)(LICEN[CS]E|COPYING)(\.[\w]+)?$/i;
let failed = 0;
// The listing names at each current pin, null where the listing failed (already a FAIL).
const listed = new Map<string, Set<string> | null>();
for (const p of pinned) {
  const label = `${p.id}: ${p.repo}@${p.ref.slice(0, 12)}`;
  let available: Set<string>;
  try {
    available = new Set(listing(p.repo, p.ref, recorded).map((s) => s.name));
  } catch (err) {
    console.log(`FAIL ${label}: ${(err as Error).message}`);
    listed.set(summaryKey(p.repo, p.ref), null);
    failed++;
    continue;
  }
  listed.set(summaryKey(p.repo, p.ref), available);
  const missing = p.names.filter((n) => !available.has(n));
  if (missing.length) {
    console.log(`FAIL ${label}: not installable at the pin: ${missing.join(", ")}`);
    failed++;
    continue;
  }
  if (recorded) {
    console.log(`ok   ${label}: ${p.names.length} skills (recorded)`);
    continue;
  }
  // A licence at the root, or beside the skills themselves (anthropics/skills ships one per skill).
  const tree = await fetch(`https://api.github.com/repos/${p.repo}/git/trees/${p.ref}?recursive=1`, { headers });
  if (!tree.ok) {
    console.log(`FAIL ${label}: tree HTTP ${tree.status}`);
    failed++;
    continue;
  }
  const paths: string[] = (await tree.json()).tree.map((t: { path: string }) => t.path);
  const skillDirs = new Set(paths.filter((x) => x.endsWith("/SKILL.md")).map((x) => x.slice(0, -"/SKILL.md".length)));
  const licensed = paths.some((x) => LICENCE.test(x) && (!x.includes("/") || skillDirs.has(x.slice(0, x.lastIndexOf("/")))));
  if (!licensed) {
    console.log(`FAIL ${label}: no licence file at the root or beside its skills`);
    failed++;
    continue;
  }
  console.log(`ok   ${label}: ${p.names.length} skills`);
  try {
    const cmp = await (await fetch(`https://api.github.com/repos/${p.repo}/compare/${p.ref}...HEAD`, { headers })).json();
    if (cmp.ahead_by > 0) {
      console.log(`     drift: pin is ${cmp.ahead_by} commit(s) behind HEAD — review ${cmp.html_url}`);
      const head = (await (await fetch(`https://api.github.com/repos/${p.repo}/commits/HEAD`, { headers })).json()).sha;
      const atHead = new Set(listing(p.repo, head).map((s) => s.name));
      const gone = p.names.filter((n) => !atHead.has(n));
      if (gone.length) console.log(`     warn: gone at HEAD (handle before bumping): ${gone.join(", ")}`);
    }
  } catch (err) {
    console.log(`     drift: could not compare (${(err as Error).message})`);
  }
}

const summaries = parseSummaries(JSON.parse(readFileSync(summariesFile, "utf8")));
if (Array.isArray(summaries)) {
  console.log(`FAIL summaries: ${summariesFile} is invalid:\n  ${summaries.join("\n  ")}`);
  failed++;
} else for (const [key, names] of Object.entries(summaries)) {
  const available = listed.get(key);
  const missing = available ? Object.keys(names).filter((n) => !available.has(n)) : [];
  if (available === undefined) console.log(`FAIL summaries ${key}: not a current pin`);
  else if (missing.length) console.log(`FAIL summaries ${key}: not in the listing at the pin: ${missing.join(", ")}`);
  else continue;
  failed++;
}
// Each recipe's exact version, on its registry. The CLI itself never asks a registry (src/fetch.ts's allowlist is unchanged).
const recipes = sources.flatMap(([id, s]) => (s.requires ?? []).filter(isInstallable).map((r) => ({ id, install: r.install })));
if (recorded) console.log(`skip recipes: ${recipes.length} install recipe(s) are checked live only`);
else for (const { id, install } of recipes) {
  if ("npm" in install) {
    const label = `${id}: npm ${install.npm}@${install.version}`;
    const r = spawnSync("npm", ["view", `${install.npm}@${install.version}`, "version"], { encoding: "utf8", shell: process.platform === "win32" });
    // npm view prints nothing (and may still exit 0) for a version that doesn't exist.
    if (r.status === 0 && r.stdout.trim() === install.version) console.log(`ok   ${label}`);
    else { console.log(`FAIL ${label}: not on npm (${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`})`); failed++; }
  } else {
    const name = install.uv.replace(/\[.*\]$/, "");
    const label = `${id}: PyPI ${name}==${install.version}`;
    const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/${encodeURIComponent(install.version)}/json`, { headers: { "User-Agent": "hashstack-check-pins" } });
    if (res.ok) console.log(`ok   ${label}`);
    else { console.log(`FAIL ${label}: HTTP ${res.status}`); failed++; }
  }
}
process.exitCode = failed ? 1 : 0;
