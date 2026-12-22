// Opt-in: HASHSTACK_E2E_NETWORK=1 HASHSTACK_TEST_BIN=<rust binary> node --test tests/installer-parity.e2e.ts
// The Rust built-in installer against the real pinned skills CLI on real
// repos: the same hashstack command in two temp HOMEs, one with
// HASHSTACK_INSTALLER=npx and one with =builtin, must leave the same files,
// modes, links and locks (install times aside). The weekly CI run executes
// it; normal test runs skip it. Offline coverage is tests/installer.test.ts.
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { CLI, RUST, isolatedEnv } from "./helpers.ts";

const skip = (process.env.HASHSTACK_E2E_NETWORK !== "1" && "set HASHSTACK_E2E_NETWORK=1 to run") || (!RUST && "set HASHSTACK_TEST_BIN to the Rust binary");
const run = promisify(execFile);
const AGENTS = [".claude", ".codex", ".gemini", ".cursor"];

/** A HOME with the agents a user typically has, and its real-network environment. */
function home(installer: "npx" | "builtin", agents = AGENTS): { h: string; env: NodeJS.ProcessEnv } {
  const h = mkdtempSync(join(tmpdir(), `hs-${installer}-`));
  for (const a of agents) mkdirSync(join(h, a));
  const env: NodeJS.ProcessEnv = { ...isolatedEnv(h), HASHSTACK_INSTALLER: installer, DISABLE_TELEMETRY: "1" };
  delete env.HASHSTACK_FETCH_BASE; // the real GitHub
  env.NODE_OPTIONS = ""; // and no network guard
  return { h, env };
}

/** Every path under `dir` with its mode, link target or content hash; lock times blanked. npm's cache, gh's device id and hashstack's own state are not the installer's. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const rel = relative(dir, p).split("\\").join("/");
      if ([".npm", ".cache", ".local/state/gh", ".config/hashstack"].includes(rel)) continue;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out.push(`${rel} -> ${readlinkSync(p)}`);
      else if (st.isDirectory()) { out.push(`${rel}/`); walk(p); }
      else if (/lock\.json$/.test(name)) out.push(`${rel} ${(st.mode & 0o777).toString(8)}\n${readFileSync(p, "utf8").replace(/"(installedAt|updatedAt)": "[^"]+"/g, '"$1": "T"')}`);
      else out.push(`${rel} ${(st.mode & 0o777).toString(8)} ${createHash("sha256").update(readFileSync(p)).digest("hex")}`);
    }
  };
  walk(dir);
  return out;
}

async function hashstack(env: NodeJS.ProcessEnv, cwd: string, args: string[]) {
  try {
    return (await run(process.execPath, [CLI, ...args], { cwd, env, encoding: "utf8", timeout: 10 * 60_000, maxBuffer: 64 << 20 })).stdout;
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    assert.fail(`${env.HASHSTACK_INSTALLER}: hashstack ${args.join(" ")}\n${err.stdout}\n${err.stderr}`);
  }
}

/** The same command under both installers, run side by side; then the two HOMEs compared. `args` may name the HOME as {home}. */
async function same(args: string[], prepare: (h: string) => void = () => {}, agents = AGENTS) {
  const both = (["npx", "builtin"] as const).map((i) => home(i, agents));
  try {
    for (const { h } of both) prepare(h);
    await Promise.all(both.map(({ h, env }) => hashstack(env, h, args.map((a) => a.replaceAll("{home}", h)))));
    const [a, b] = both.map(({ h }) => snapshot(h));
    assert.deepEqual(b, a, `the built-in installer differs from the skills CLI for: hashstack ${args.join(" ")}`);
    assert.ok(a.some((l) => l.includes("skills/")), "something was installed");
  } finally {
    // Each HOME holds its own npm cache.
    for (const { h } of both) rmSync(h, { recursive: true, force: true });
  }
}

// Presets chosen for their shapes: a plugin marketplace repo, a repo of many
// skills, a deep tree with executables, a skill at a repo's root.
for (const [category, preset] of [["design", "frontend-design-unslop"], ["coding", "dzhng-skills"], ["hardware", "boards"], ["documents", "convert-pdfs-to-markdown"]]) {
  test(`stack set ${category} ${preset}: the same install either way`, { skip, timeout: 15 * 60_000 }, () => same(["stack", "set", category, preset, "--yes"]));
}

test("with no agent found, a global install targets every agent the same way", { skip, timeout: 15 * 60_000 }, () => same(["stack", "set", "documents", "convert-pdfs-to-markdown", "--yes"], () => {}, []));

test("a project install: the same files and skills-lock.json either way", { skip, timeout: 15 * 60_000 }, () => {
  return same(["try", "design", "frontend-design-unslop", "--project", "{home}/proj", "--yes"], (h) => mkdirSync(join(h, "proj")));
});

test("sources --all: the same listing either way", { skip, timeout: 15 * 60_000 }, async () => {
  const both = (["npx", "builtin"] as const).map((i) => home(i));
  try {
    const [a, b] = await Promise.all(both.map(({ h, env }) => hashstack(env, h, ["sources", "--all", "--json"])));
    assert.deepEqual(JSON.parse(b), JSON.parse(a));
  } finally {
    for (const { h } of both) rmSync(h, { recursive: true, force: true });
  }
});

test("skill update of your own stale skill: the same result either way", { skip, timeout: 15 * 60_000 }, async () => {
  // A skill added with the real CLI, then made stale: an edited file and an old folder hash.
  const seed = home("npx");
  await run("npx", ["-y", "skills@1.11.0", "add", "https://github.com/hashimkarim/ci-optimization/tree/main/skills/ci-optimization", "-g", "-s", "ci-optimization", "-y"], { cwd: seed.h, env: seed.env, timeout: 10 * 60_000, shell: process.platform === "win32" });
  const lockPath = join(seed.h, ".agents", ".skill-lock.json");
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  lock.skills["ci-optimization"].skillFolderHash = "0".repeat(40);
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
  writeFileSync(join(seed.h, ".agents", "skills", "ci-optimization", "SKILL.md"), "stale\n");
  try {
    await same(["skill", "update", "agents:ci-optimization", "--yes"], (h) => cpSync(seed.h, h, { recursive: true, verbatimSymlinks: true }));
  } finally {
    rmSync(seed.h, { recursive: true, force: true });
  }
});

