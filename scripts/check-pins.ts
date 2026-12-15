#!/usr/bin/env node
/**
 * Verify every offered skill exists at its source's pinned commit, as the
 * pinned skills CLI sees it (`add <url> -l`, matched by frontmatter name),
 * that each source ships a licence, and report drift: how far each pin is
 * behind the default branch. The skills CLI silently skips unknown -s names,
 * so this check is the only thing standing between a rename and a quietly
 * smaller install. Fails only on broken pins; drift is informational.
 *
 *   node scripts/check-pins.ts                    network; run in CI (uses GITHUB_TOKEN when set)
 *   node scripts/check-pins.ts --recorded <dir>   offer names only, against recorded listings
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest } from "../src/manifest.ts";
import { listing } from "./listing.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const at = process.argv.indexOf("--recorded");
const recorded = at > 0 ? resolve(process.argv[at + 1]) : undefined;
const headers: Record<string, string> = { "User-Agent": "hashstack-check-pins", Accept: "application/vnd.github+json" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

type Pinned = { id: string; repo: string; ref: string; names: string[] };
const pinned: Pinned[] = Object.entries(loadManifest(ROOT).sources).flatMap(([id, s]) =>
  s.kind === "skills-cli" ? [{ id, repo: s.repo, ref: s.ref, names: s.offer.map((o) => o.name) }] : [],
);
// Connectors keep the bundle format until slice 08 moves them into stack/.
for (const [id, c] of Object.entries<any>(JSON.parse(readFileSync(join(ROOT, "bundles", "connectors.json"), "utf8")))) {
  for (const e of c.installs ?? []) if (e.kind === "skills-cli") pinned.push({ id, repo: e.source, ref: e.ref, names: e.skills });
}

const LICENCE = /(^|\/)(LICEN[CS]E|COPYING)(\.[\w]+)?$/i;
let failed = 0;
for (const p of pinned) {
  const label = `${p.id}: ${p.repo}@${p.ref.slice(0, 12)}`;
  let available: Set<string>;
  try {
    available = new Set(listing(p.repo, p.ref, recorded).map((s) => s.name));
  } catch (err) {
    console.log(`FAIL ${label}: ${(err as Error).message}`);
    failed++;
    continue;
  }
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
process.exitCode = failed ? 1 : 0;
