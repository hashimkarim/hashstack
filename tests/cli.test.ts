import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "src", "cli.ts");

function run(args: string[], home?: string) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...(home ? { HOME: home } : {}) },
  });
}

test("manifest parses and entries are complete", () => {
  const bundles = JSON.parse(readFileSync(join(ROOT, "bundles", "bundles.json"), "utf8"));
  const names = Object.keys(bundles).filter((k) => k !== "_comment");
  assert.ok(names.length >= 5);
  for (const name of names) {
    const b = bundles[name];
    assert.ok(b.title && b.description && b.question, `${name} metadata`);
    for (const e of b.installs ?? []) {
      assert.ok(["skills-cli", "claude-plugin", "manual"].includes(e.kind), `${name} kind`);
      assert.ok(e.source && e.credit, `${name} source/credit`);
      if (e.kind === "manual") assert.ok(e.note, `${name} manual note`);
    }
  }
});

test("status is read-only and reports bundles", () => {
  const r = run(["status"], mkdtempSync(join(tmpdir(), "hs-")));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /bundles:/);
  assert.match(r.stdout, /context bill/);
});

test("unknown bundle fails", () => {
  const r = run(["enable", "definitely-not-a-bundle"], mkdtempSync(join(tmpdir(), "hs-")));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown bundle/);
});

test("enable does not record a bundle when confirmation is unavailable", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const r = run(["enable", "coding"], home); // no TTY, no --yes -> declined
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not enabled/);
  const cfgPath = join(home, ".config", "hashstack", "config.json");
  let enabled: string[] = [];
  try { enabled = JSON.parse(readFileSync(cfgPath, "utf8")).enabled; } catch {}
  assert.deepEqual(enabled, []);
});

test("init wiring is idempotent across agents (temp HOME)", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  for (const dir of [".claude", ".codex", ".gemini"]) mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "# my rules\n");
  writeFileSync(join(home, ".codex", "AGENTS.md"), "# codex rules\n");
  writeFileSync(join(home, ".gemini", "GEMINI.md"), "# gemini rules\n");
  // overlay present: must be wired too
  mkdirSync(join(home, ".config", "hashstack", "overlay"), { recursive: true });
  writeFileSync(join(home, ".config", "hashstack", "overlay", "AGENTS.md"), "## my overlay rule\n");

  const first = run(["update", "--yes"], home); // update wires rules without the interview
  assert.equal(first.status, 0, first.stderr);

  const snapshot = ["claude/CLAUDE.md", "codex/AGENTS.md", "gemini/GEMINI.md"].map((p) =>
    readFileSync(join(home, "." + p), "utf8"),
  );
  assert.match(snapshot[0], /@.*core\/AGENTS\.md/);
  assert.match(snapshot[0], /@.*overlay\/AGENTS\.md/);
  assert.match(snapshot[0], /# my rules/);
  for (const s of snapshot.slice(1)) {
    assert.match(s, /hashstack:begin/);
    assert.match(s, /Proof of done/);
    assert.match(s, /my overlay rule/);
  }

  const second = run(["update", "--yes"], home);
  assert.equal(second.status, 0, second.stderr);
  const snapshot2 = ["claude/CLAUDE.md", "codex/AGENTS.md", "gemini/GEMINI.md"].map((p) =>
    readFileSync(join(home, "." + p), "utf8"),
  );
  assert.deepEqual(snapshot2, snapshot, "second run must not change files");
});

test("committed core matches CORE_LOCK snapshot", async () => {
  const { createHash } = await import("node:crypto");
  const lock = JSON.parse(readFileSync(join(ROOT, "core", "CORE_LOCK.json"), "utf8"));
  const core = readFileSync(join(ROOT, "core", "AGENTS.md"), "utf8");
  assert.equal(lock.repo, "hashimkarim/hstack-core");
  assert.match(lock.sha, /^[0-9a-f]{40}$/);
  assert.equal(
    createHash("sha256").update(core).digest("hex"),
    lock.sha256,
    "core/AGENTS.md was edited without resyncing from hstack-core (run node scripts/sync-core.ts)",
  );
});

test("status never leaks manifest metadata", () => {
  const r = run(["status"]);
  assert.equal(r.status, 0);
  assert.ok(!r.stdout.includes("_comment"));
  assert.ok(!r.stdout.includes("undefined"));
});
