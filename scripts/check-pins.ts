#!/usr/bin/env node
/**
 * Verify every curated skill name exists at its pinned commit upstream.
 * The skills CLI silently skips unknown -s names, so a rename upstream
 * would otherwise ship as a quietly smaller bundle. Network; run in CI.
 *
 *   node scripts/check-pins.ts      (uses GITHUB_TOKEN when set)
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const headers: Record<string, string> = { "User-Agent": "hashstack-check-pins", Accept: "application/vnd.github+json" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

let failed = 0;
for (const file of ["bundles.json", "connectors.json"]) {
  const manifest = JSON.parse(readFileSync(join(ROOT, "bundles", file), "utf8"));
  for (const [name, b] of Object.entries<any>(manifest)) {
    for (const e of b.installs ?? []) {
      if (e.kind !== "skills-cli") continue;
      const res = await fetch(`https://api.github.com/repos/${e.source}/git/trees/${e.ref}?recursive=1`, { headers });
      if (!res.ok) {
        console.log(`FAIL ${name}: ${e.source}@${e.ref.slice(0, 12)} — HTTP ${res.status}`);
        failed++;
        continue;
      }
      const skillDirs = new Set(
        (await res.json()).tree
          .filter((t: any) => t.path.endsWith("/SKILL.md"))
          .map((t: any) => t.path.split("/").at(-2)),
      );
      const missing = (e.skills as string[]).filter((s) => !skillDirs.has(s));
      if (missing.length) {
        console.log(`FAIL ${name}: not at ${e.source}@${e.ref.slice(0, 12)}: ${missing.join(", ")}`);
        failed++;
      } else console.log(`ok   ${name}: ${e.skills.length} skills at ${e.source}@${e.ref.slice(0, 12)}`);
    }
  }
}
process.exitCode = failed ? 1 : 0;
