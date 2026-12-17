#!/usr/bin/env node
/**
 * Maintainer tool: what a source offers at a commit, as the pinned skills CLI
 * sees it, with each description's size (it is loaded into every session).
 *
 *   node scripts/curate.ts <owner/repo> <sha> [--record]
 *   node scripts/curate.ts <owner/repo> <sha> --paths <skills-lock.json>
 *
 * --record saves the raw listing as a test fixture, which check-pins and the
 * fake skills CLI read.
 *
 * --paths prints each skill's `path` for the manifest offer, read from the
 * lockfile of a throwaway project the pinned CLI installed into (the CLI
 * decides which copy of a skill wins, so the path is never guessed):
 *
 *   cd "$(mktemp -d)" && npx -y skills@1.11.0 add https://github.com/<owner/repo>/tree/<sha> -p -s <name>… --no-gitignore -y
 *
 * It fails when the lockfile is from another source or commit, a path isn't
 * a safe SKILL.md path, or a skill the stack offers from this repo is missing.
 */
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { allSources, COMMIT, REPO, SKILL_PATH } from "../src/manifest.ts";
import { loadConnectors, loadManifest } from "../src/stack-files.ts";
import { parseListing, skillPaths } from "../src/skills-cli.ts";
import { listingText, recordingName } from "./listing.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [repo, ref] = process.argv.slice(2);
const at = process.argv.indexOf("--paths");
const lockfile = at > 0 ? process.argv[at + 1] : undefined;
if (!REPO.test(repo ?? "") || !COMMIT.test(ref ?? "") || (at > 0 && !lockfile)) {
  console.error("usage: node scripts/curate.ts <owner/repo> <40-hex sha> [--record | --paths <skills-lock.json>]");
  process.exit(1);
}

if (lockfile) {
  const paths = skillPaths(resolve(lockfile), repo, ref);
  const manifest = loadManifest(ROOT);
  const offered = Object.values(allSources(manifest, loadConnectors(ROOT, manifest))).flatMap((s) => (s.kind === "skills-cli" && s.repo === repo ? s.offer.map((o) => o.name) : []));
  const unsafe = Object.entries(paths).filter(([, p]) => !SKILL_PATH.test(p)).map(([n, p]) => `${n} (${p})`);
  const missing = offered.filter((n) => !Object.hasOwn(paths, n));
  console.log(`${Object.keys(paths).length} skills in ${lockfile} for ${repo}@${ref.slice(0, 12)}`);
  for (const [name, path] of Object.entries(paths)) console.log(`{ "name": ${JSON.stringify(name)}, "path": ${JSON.stringify(path)} },`);
  if (unsafe.length) console.error(`not a safe SKILL.md path: ${unsafe.join(", ")}`);
  if (missing.length) console.error(`offered but not in the lockfile: ${missing.join(", ")}`);
  process.exit(unsafe.length || missing.length ? 1 : 0);
}

const raw = listingText(repo, ref);
const skills = parseListing(raw);
if (process.argv.includes("--record")) {
  const file = join(ROOT, "tests", "fixtures", "stack", "upstream", recordingName(repo, ref));
  writeFileSync(file, raw);
  console.log(`recorded ${file}`);
}
console.log(`${skills.length} skills in ${repo}@${ref.slice(0, 12)}`);
for (const s of skills) console.log(`${String(Buffer.byteLength(s.description)).padStart(5)} B  ${s.name}`);
