#!/usr/bin/env node
/**
 * Maintainer tool: what a source offers at a commit, as the pinned skills CLI
 * sees it, with each description's size (it is loaded into every session).
 *
 *   node scripts/curate.ts <owner/repo> <sha> [--record]
 *   node scripts/curate.ts <owner/repo> <sha> --paths <skills-lock.json>
 *   node scripts/curate.ts --summaries [--recorded <dir>]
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
 *
 * --summaries lists, for every current pin, the skills whose own listing
 * description is unclear: empty, under 40 characters, or not an English
 * sentence (it must start with a capital letter or digit and end in . ! or
 * ?). Skills that already have a summary are skipped. It prints the
 * candidates as a stack/summaries.json object with empty strings (stdout)
 * and one line per candidate (stderr); it never writes the file. --recorded
 * reads the recorded listings instead of running the skills CLI.
 *
 * The prompt for the agent that fills the candidates:
 *
 *   For each empty entry, read the skill's SKILL.md at that exact commit
 *   (raw.githubusercontent.com/<owner/repo>/<sha>/<path>) and write what the
 *   skill does for the user in one plain sentence of at most 140
 *   characters: no marketing words, no "This skill", no "Use when", no
 *   abbreviation a newcomer wouldn't know. If the own description is clear
 *   and only lacks a full stop, leave the entry empty and tell the reviewer.
 *   The human reviews every line before it is committed (specs/panel H3).
 */
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { allSources, COMMIT, isSentence, REPO, SKILL_PATH, summaryKey } from "../src/manifest.ts";
import { loadConnectors, loadManifest, loadSummaries } from "../src/stack-files.ts";
import { parseListing, skillPaths } from "../src/skills-cli.ts";
import { listing, listingText, recordingName } from "./listing.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const UNCLEAR_BELOW = 40;

if (process.argv.includes("--summaries")) {
  const at = process.argv.indexOf("--recorded");
  const recorded = at > 0 ? resolve(process.argv[at + 1]) : undefined;
  const manifest = loadManifest(ROOT);
  const done = loadSummaries(ROOT);
  const candidates: Record<string, Record<string, string>> = {};
  const seen = new Set<string>();
  let count = 0;
  for (const s of Object.values(allSources(manifest, loadConnectors(ROOT, manifest)))) {
    if (s.kind !== "skills-cli") continue;
    const key = summaryKey(s.repo, s.ref);
    if (seen.has(key)) continue; // two sources on one pin
    seen.add(key);
    for (const { name, description } of listing(s.repo, s.ref, recorded)) {
      const why = !description ? "empty" : description.length < UNCLEAR_BELOW ? "short" : !isSentence(description) ? "not a sentence" : null;
      if (!why || done[key]?.[name]) continue;
      (candidates[key] ??= {})[name] = "";
      count++;
      const offered = s.offer.some((o) => o.name === name) ? ", offered" : "";
      console.error(`${key.padEnd(60)} ${name} (${why}${offered})`);
    }
  }
  console.error(`${count} candidates`);
  console.log(JSON.stringify({ version: 1, summaries: candidates }, null, 2));
  process.exit(0);
}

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
