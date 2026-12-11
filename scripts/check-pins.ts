#!/usr/bin/env node
/**
 * Verify every curated skill name exists at its pinned commit upstream, and
 * report drift: how far each pin is behind the default branch, and which
 * curated names are gone at HEAD (a rename to handle at the next bump).
 * The skills CLI silently skips unknown -s names, so this check is the only
 * thing standing between a rename and a quietly smaller bundle.
 * Fails only on broken pins; drift is informational. Network; run in CI.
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
      const names = async (ref: string) => {
        const r = await fetch(`https://api.github.com/repos/${e.source}/git/trees/${ref}?recursive=1`, { headers });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return new Set<string>(
          (await r.json()).tree.filter((t: any) => t.path.endsWith("/SKILL.md")).map((t: any) => t.path.split("/").at(-2)),
        );
      };
      const atPin = await names(e.ref);
      const missing = (e.skills as string[]).filter((s) => !atPin.has(s));
      if (missing.length) {
        console.log(`FAIL ${name}: not at ${e.source}@${e.ref.slice(0, 12)}: ${missing.join(", ")}`);
        failed++;
        continue;
      }
      console.log(`ok   ${name}: ${e.skills.length} skills at ${e.source}@${e.ref.slice(0, 12)}`);
      try {
        const cmp = await (await fetch(`https://api.github.com/repos/${e.source}/compare/${e.ref}...HEAD`, { headers })).json();
        if (cmp.ahead_by > 0) {
          const head = await names("HEAD");
          const renamed = (e.skills as string[]).filter((s) => !head.has(s));
          console.log(`     drift: pin is ${cmp.ahead_by} commit(s) behind HEAD — review ${cmp.html_url}`);
          if (renamed.length) console.log(`     warn: gone at HEAD (handle before bumping): ${renamed.join(", ")}`);
        }
      } catch (err) {
        console.log(`     drift: could not compare (${(err as Error).message})`);
      }
    }
  }
}
process.exitCode = failed ? 1 : 0;
