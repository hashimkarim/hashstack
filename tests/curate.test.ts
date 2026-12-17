import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FIXTURES, ROOT, tempHome } from "./helpers.ts";

const SHA = "1".repeat(40);
const LOCK = join(FIXTURES, "stack", "skills-lock-v2.json");
const curate = (repo: string, ref: string, lockfile: string) =>
  spawnSync(process.execPath, [join(ROOT, "scripts", "curate.ts"), repo, ref, "--paths", lockfile], { cwd: ROOT, encoding: "utf8" });
/** The fixture lockfile with `edit` applied, in a temp folder. */
function variant(edit: (lock: { skills: Record<string, Record<string, string>> }) => void): string {
  const lock = JSON.parse(readFileSync(LOCK, "utf8"));
  edit(lock);
  const file = join(tempHome(), "skills-lock.json");
  writeFileSync(file, JSON.stringify(lock, null, 2));
  return file;
}

test("--paths prints each skill's skillPath from the lockfile, verbatim, ready to paste into the offer", () => {
  const r = curate("fixture-org/alpha-skills", SHA, LOCK);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n").slice(1), [
    `{ "name": "alpha-one", "path": "skills/alpha-one/SKILL.md" },`,
    `{ "name": "fx::colon-skill", "path": ".claude/skills/colon-skill/SKILL.md" },`,
  ]);
});

test("--paths refuses a lockfile from another commit or source", () => {
  const other = curate("fixture-org/alpha-skills", "2".repeat(40), LOCK);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /alpha-one came from fixture-org\/alpha-skills@1{40}, not fixture-org\/alpha-skills@2{40}/);
  assert.equal(curate("fixture-org/beta-skills", SHA, LOCK).status, 1);
});

test("--paths fails on a path that isn't a safe SKILL.md path", () => {
  const r = curate("fixture-org/alpha-skills", SHA, variant((l) => (l.skills["alpha-one"].skillPath = "../alpha-one/SKILL.md")));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a safe SKILL\.md path: alpha-one \(\.\.\/alpha-one\/SKILL\.md\)/);
});

test("--paths fails when a skill the stack offers from that repo is not in the lockfile", () => {
  // wokwi/skills at its pin, installed without one of the four offered skills.
  const [repo, ref] = ["wokwi/skills", "9088be33feac37f19150ae8ed1c29632a5aec7b7"];
  const lockfile = variant((l) => {
    l.skills = Object.fromEntries(["debug-esp32-firmware", "find-memory-leaks", "test-lvgl-ui"].map((n) => [n, { ...l.skills["alpha-one"], source: repo, ref, commit: ref, skillPath: `skills/${n}/SKILL.md` }]));
  });
  const r = curate(repo, ref, lockfile);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /offered but not in the lockfile: verify-esp-idf-build/);
});
