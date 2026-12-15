#!/usr/bin/env node
/**
 * Maintainer tool: what a source offers at a commit, as the pinned skills CLI
 * sees it, with each description's size (it is loaded into every session).
 *
 *   node scripts/curate.ts <owner/repo> <sha> [--record]
 *
 * --record saves the raw listing as a test fixture, which check-pins and the
 * fake skills CLI read.
 */
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COMMIT, REPO } from "../src/manifest.ts";
import { parseListing } from "../src/skills-cli.ts";
import { listingText, recordingName } from "./listing.ts";

const [repo, ref] = process.argv.slice(2);
if (!REPO.test(repo ?? "") || !COMMIT.test(ref ?? "")) {
  console.error("usage: node scripts/curate.ts <owner/repo> <40-hex sha> [--record]");
  process.exit(1);
}
const raw = listingText(repo, ref);
const skills = parseListing(raw);
if (process.argv.includes("--record")) {
  const file = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "tests", "fixtures", "stack", "upstream", recordingName(repo, ref));
  writeFileSync(file, raw);
  console.log(`recorded ${file}`);
}
console.log(`${skills.length} skills in ${repo}@${ref.slice(0, 12)}`);
for (const s of skills) console.log(`${String(Buffer.byteLength(s.description)).padStart(5)} B  ${s.name}`);
