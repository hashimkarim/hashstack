// The test harness itself: isolation from the real profile, and fakes that
// behave as the real skills CLI and Claude Code were recorded to behave
// (specs/done/stack/assets/probes.md).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CLI, FIXTURES, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const SHA = "1111111111111111111111111111111111111111";
const ALPHA = `https://github.com/fixture-org/alpha-skills/tree/${SHA}`;
const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function fake(home: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  const { dir } = fakeBin();
  const log = join(home, "fake.log");
  const r = spawnSync(join(dir, process.platform === "win32" ? "npx.cmd" : "npx"), ["-y", "skills@1.11.0", ...args], {
    cwd: opts.cwd ?? home, encoding: "utf8", shell: process.platform === "win32",
    env: { ...(opts.env ?? isolatedEnv(home)), HASHSTACK_FAKE_LOG: log },
  });
  return { ...r, log };
}

test("isolatedEnv clears every variable that points a tool outside HOME", () => {
  const sentinel = mkdtempSync(join(tmpdir(), "hs-sentinel-"));
  const parent = { ...process.env };
  try {
    for (const k of ["XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "CLAUDE_CODE_PLUGIN_CACHE_DIR"]) process.env[k] = join(sentinel, k);
    const home = tempHome();
    const env = isolatedEnv(home);
    assert.equal(env.HOME, home);
    assert.equal(env.USERPROFILE, home);
    for (const k of Object.keys(env)) assert.ok(!env[k]?.startsWith(sentinel), `${k} still points at the parent's folder`);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in parent)) delete process.env[k];
    Object.assign(process.env, parent);
  }
});

test("status and an install under the fakes leave the parent's XDG_STATE_HOME untouched", () => {
  const sentinel = mkdtempSync(join(tmpdir(), "hs-sentinel-"));
  const home = tempHome();
  const { node } = fakeBin();
  // What a desktop session looks like: the parent points the state folder elsewhere.
  const parent = { ...isolatedEnv(home), XDG_STATE_HOME: sentinel };
  const env = isolatedEnv(home);
  assert.equal(env.XDG_STATE_HOME, undefined);

  const status = spawnSync(node, [CLI, "status", "--json"], { cwd: ROOT, encoding: "utf8", env });
  assert.equal(status.status, 0, status.stderr);
  const install = fake(home, ["add", ALPHA, "-g", "-s", "alpha-one", "-y"]);
  assert.equal(install.status, 0, install.stderr);

  assert.ok(lines(install.log).length > 0, "the fake npx ran, so no real skills CLI reached the network");
  assert.ok(existsSync(join(home, ".agents", ".skill-lock.json")), "the lock landed in the temp HOME");
  assert.deepEqual(readdirSync(sentinel), []);
  // And the fake honours the variable when it is set, as the real CLI does: so the test above means something.
  const leaky = fake(home, ["add", ALPHA, "-g", "-s", "alpha-two", "-y"], { env: parent });
  assert.equal(leaky.status, 0, leaky.stderr);
  assert.ok(existsSync(join(sentinel, "skills", ".skill-lock.json")));
});

test("fake npx installs by frontmatter name, sanitising :: into the folder name, and writes a v3 lock", () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  const r = fake(home, ["add", ALPHA, "-g", "-s", "fx::colon-skill", "-s", "colon", "-y"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(home, ".agents", "skills", "fx-colon-skill", "SKILL.md")));
  assert.ok(lstatSync(join(home, ".claude", "skills", "fx-colon-skill")).isSymbolicLink());
  assert.match(r.stdout, /skipped: no skill named colon/, "a folder name is not a skill name");
  const lock = JSON.parse(readFileSync(join(home, ".agents", ".skill-lock.json"), "utf8"));
  assert.equal(lock.version, 3);
  assert.deepEqual(Object.keys(lock.skills), ["fx::colon-skill"]);
  assert.equal(lock.skills["fx::colon-skill"].ref, SHA);
  assert.deepEqual(lines(r.log)[0].argv.slice(0, 4), ["-y", "skills@1.11.0", "add", ALPHA]);
});

test("fake npx synthesises a skill per name for a repo with no fixture source, so any manifest source installs offline", () => {
  const home = tempHome();
  const repo = `https://github.com/no-fixture-org/no-fixture-repo/tree/${SHA}`;
  const r = fake(home, ["add", repo, "-g", "-s", "first-skill", "-s", "ns::second", "-y"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(home, ".agents", "skills", "ns-second", "SKILL.md"), "utf8"), /^---\nname: ns::second\ndescription: Synthetic stand-in/);
  const lock = JSON.parse(readFileSync(join(home, ".agents", ".skill-lock.json"), "utf8"));
  assert.deepEqual(Object.keys(lock.skills).sort(), ["first-skill", "ns::second"]);
  assert.equal(lock.skills["first-skill"].source, "no-fixture-org/no-fixture-repo");
  const listed = fake(home, ["add", repo, "-l"]);
  assert.equal(listed.status, 1, "a listing has no names to synthesise, so it still fails loudly");
});

test("fake npx add -p writes only inside the project, with a v2 project lock", () => {
  const home = tempHome();
  const project = mkdtempSync(join(tmpdir(), "hs-proj-"));
  const r = fake(home, ["add", ALPHA, "-s", "alpha-one", "--no-gitignore", "-y"], { cwd: project });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(project, ".agents", "skills", "alpha-one", "SKILL.md")));
  assert.equal(JSON.parse(readFileSync(join(project, "skills-lock.json"), "utf8")).version, 2);
  assert.deepEqual(readdirSync(home).sort(), ["fake.log"]);
});

test("fake npx -l prints the recorded listing and refuses --json, as the real CLI does", () => {
  const home = tempHome();
  const od = "https://github.com/nexu-io/open-design/tree/b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b";
  const r = fake(home, ["add", od, "-l"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Found 170 skills/);
  const j = fake(home, ["add", od, "-l", "--json"]);
  assert.equal(j.status, 1);
  assert.match(j.stderr, /The --json flag cannot be combined with --list\./);
});

test("fake npx remove sweeps same-name folders in other agents' roots, as the probe recorded", () => {
  const home = tempHome("installed");
  for (const root of [".gemini", ".cursor"]) cpSync(join(home, ".codex", "skills", "alpha-one"), join(home, root, "skills", "alpha-one"), { recursive: true });
  const r = fake(home, ["remove", "-g", "alpha-one", "-y"]);
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents", ".gemini", ".cursor"]) assert.ok(!existsSync(join(home, root, "skills", "alpha-one")), `${root} copy deleted`);
  assert.ok(existsSync(join(home, ".codex", "skills", "alpha-one")), "Codex's root is not swept");
  assert.deepEqual(JSON.parse(readFileSync(join(home, ".agents", ".skill-lock.json"), "utf8")).skills, {});
});

test("fake npx update reinstalls a locked skill whose folder is gone, at the locked ref", () => {
  const home = tempHome("installed");
  const skill = join(home, ".agents", "skills", "alpha-one");
  renameSync(skill, join(mkdtempSync(join(tmpdir(), "hs-disable-")), "alpha-one"));
  const r = fake(home, ["update", "-g", "-y"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(skill, "SKILL.md")), "moving a folder away does not disable it");
  assert.equal(JSON.parse(readFileSync(join(home, ".agents", ".skill-lock.json"), "utf8")).skills["alpha-one"].ref, SHA);

  // With its lock entry taken out, the same move survives update: the disable recipe slice 05 builds on.
  const lockPath = join(home, ".agents", ".skill-lock.json");
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  delete lock.skills["alpha-one"];
  writeFileSync(lockPath, JSON.stringify(lock));
  rmSync(skill, { recursive: true });
  assert.equal(fake(home, ["update", "-g", "-y"]).status, 0);
  assert.ok(!existsSync(skill));
});

test("fake claude answers plugin list from HOME and flips enable state there", () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  cpSync(join(FIXTURES, "stack", "plugin-list.json"), join(home, ".claude", "fake-plugin-list.json"));
  const { dir } = fakeBin(["claude"]);
  const claude = (...args: string[]) =>
    spawnSync(join(dir, process.platform === "win32" ? "claude.cmd" : "claude"), args, { encoding: "utf8", shell: process.platform === "win32", env: isolatedEnv(home) });
  const list = () => JSON.parse(claude("plugin", "list", "--json").stdout);
  assert.ok(list()[0].installPath.startsWith(home.split("\\").join("/")));
  assert.equal(claude("plugin", "disable", "fixture-plugin@fixture-mkt").status, 0);
  assert.equal(list().find((p: { id: string }) => p.id === "fixture-plugin@fixture-mkt").enabled, false);
  assert.equal(claude("plugin", "enable", "nope@nowhere").status, 1);
});
