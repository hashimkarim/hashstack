// Claude plugins: listing, on/off, parking one skill inside a plugin, drift
// and unpark after an update, against temp HOMEs and the fake `claude`.
//
// The recorded real-Claude probe (Claude Code 2.1.346, specs/done/stack/assets/probes.md,
// "Claude plugins"): a plugin with its own source is read from
// ~/.claude/plugins/cache/<mkt>/<plugin>/<version>; moving skills/alpha out of
// it leaves `plugin details` showing only beta; `plugin update` to 2.0.0 writes
// a new 2.0.0/ folder with alpha back and marks 1.0.0/ with .orphaned_at. A
// plugin sourced inside its marketplace has `readFromFolder` and is read from
// there, so moving a skill out of the cache doesn't hide it. The fixtures below
// lay out folders the same way.
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { idOf, scan, skillDirs, type PluginPort, type PluginRecord } from "../src/inventory.ts";
import { listSkillBackups, NOT_PARKABLE, park, parkStore, readParkStore, remove, restore, treeHash, unpark } from "../src/park.ts";
import { installed, installedFile, setEnabled } from "../src/plugins.ts";
import { spawnRunner, type Runner } from "../src/run.ts";
import { CLI, FIXTURES, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const ID = "fixture-plugin@fixture-mkt";
const INLINE = "inline-plugin@fixture-mkt";
const cache = (home: string, version: string) => join(home, ".claude", "plugins", "cache", "fixture-mkt", "fixture-plugin", version);
const fakeList = (home: string) => join(home, ".claude", "fake-plugin-list.json");
const read = (p: string) => readFileSync(p, "utf8");
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

function skill(dir: string, name: string, body = `The ${name} skill.`) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${body}\n---\n\n${body}\n`);
}

/** A plugin version folder as Claude writes it: manifest, hooks, a command, and skills/<name>/. */
function version(home: string, v: string, skills: string[]) {
  const root = cache(home, v);
  mkdirSync(join(root, ".claude-plugin"), { recursive: true });
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "fixture-plugin", version: v }));
  mkdirSync(join(root, "hooks"), { recursive: true });
  writeFileSync(join(root, "hooks", "hooks.json"), JSON.stringify({ hooks: {} }));
  mkdirSync(join(root, "commands"), { recursive: true });
  writeFileSync(join(root, "commands", "hello.md"), "Say hello.\n");
  for (const s of skills) skill(join(root, "skills", s), s, `The ${s} skill, version ${v}.`);
  return root;
}

/** What `claude plugin update` leaves: a new version folder, the old one marked orphaned, the list pointing at the new one. */
function update(home: string, from: string, to: string, skills: string[]) {
  version(home, to, skills);
  writeFileSync(join(cache(home, from), ".orphaned_at"), "2026-12-16T00:00:00.000Z");
  const list = JSON.parse(read(fakeList(home)));
  const p = list.find((x: { id: string }) => x.id === ID);
  p.version = to;
  p.installPath = `$HOME/.claude/plugins/cache/fixture-mkt/fixture-plugin/${to}`;
  writeFileSync(fakeList(home), JSON.stringify(list, null, 2));
}

/**
 * A temp HOME with Claude's settings, installed_plugins.json, the fake
 * claude's plugin list, fixture-plugin 1.0.0 (alpha, beta) in the cache and
 * inline-plugin read from its marketplace folder.
 */
function pluginHome() {
  const home = tempHome();
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { [ID]: true, [INLINE]: true } }, null, 2));
  writeFileSync(installedFile(home), read(join(FIXTURES, "stack", "installed_plugins.json")).replaceAll("$HOME", home));
  cpSync(join(FIXTURES, "stack", "plugin-list.json"), fakeList(home));
  version(home, "1.0.0", ["alpha", "beta"]);
  skill(join(home, ".claude", "plugins", "marketplaces", "fixture-mkt", "plugins", "inline-plugin", "skills", "gamma"), "gamma");
  const { dir } = fakeBin(["claude"]);
  const claude = join(dir, process.platform === "win32" ? "claude.cmd" : "claude");
  const log = join(home, "fake.log");
  const run: Runner = (cmd, args, opts = {}) => spawnRunner(cmd === "claude" ? claude : cmd, args, { ...opts, env: { ...isolatedEnv(home), HASHSTACK_FAKE_LOG: log } });
  const plugins: PluginPort = { installed: () => installed(home, run) };
  const guarded = [join(home, ".claude", "settings.json"), installedFile(home)];
  const before = guarded.map(sha);
  /** Claude's own files are byte-identical: hashstack never writes them. */
  const untouched = () => assert.deepEqual(guarded.map(sha), before, "settings.json or installed_plugins.json changed");
  const calls = () => (existsSync(log) ? read(log).trim().split("\n").map((l) => JSON.parse(l).argv.slice(1).join(" ")) : []);
  return { home, env: isolatedEnv(home), run, plugins, untouched, calls, bin: dir };
}

const named = (home: string, plugins: PluginPort, name: string) => scan(home, { plugins, parked: readParkStore(home).parked.map((m) => m.key) }).filter((r) => r.name === name);

// ---------------------------------------------------------------- listing

test("plugin list --json is parsed; a plugin listed once per scope with one shared cache is listed once", () => {
  const { home, run, untouched } = pluginHome();
  const list = JSON.parse(read(fakeList(home)));
  list.push({ ...list[0], scope: "project", enabled: false, projectPath: join(home, "proj") });
  writeFileSync(fakeList(home), JSON.stringify(list));
  const records = installed(home, run);
  assert.deepEqual(records, [
    { id: ID, version: "1.0.0", enabled: true, installPath: cache(home, "1.0.0") },
    { id: INLINE, version: "1.0.0", enabled: true, installPath: join(home, ".claude/plugins/cache/fixture-mkt/inline-plugin/1.0.0"), readFromFolder: join(home, ".claude/plugins/marketplaces/fixture-mkt/plugins/inline-plugin") },
  ]);
  const rows = scan(home, { plugins: { installed: () => records } });
  assert.deepEqual(rows.map((r) => [r.name, r.owner]), [
    ["alpha", { kind: "plugin", plugin: ID }],
    ["beta", { kind: "plugin", plugin: ID }],
    ["gamma", { kind: "plugin", plugin: INLINE }],
  ]);
  untouched();
});

test("without installed_plugins.json there are no plugins, and claude isn't started", () => {
  const { home, run, calls } = pluginHome();
  rmSync(installedFile(home));
  assert.deepEqual(installed(home, run), []);
  assert.deepEqual(calls(), []);
});

test("claude missing or printing malformed JSON: installed_plugins.json is read, with enabled unknown", () => {
  const { home, untouched } = pluginHome();
  const missing: Runner = (_cmd, args, opts) => spawnRunner(join(mkdtempSync(join(tmpdir(), "hs-none-")), "claude"), args, opts);
  const garbled: Runner = () => ({ code: 0, stdout: "Plugins:\n  fixture-plugin ✔\n", stderr: "" });
  const notAList: Runner = () => ({ code: 0, stdout: '{"plugins": []}', stderr: "" });
  for (const run of [missing, garbled, notAList]) {
    assert.deepEqual(installed(home, run), [
      { id: ID, version: "1.0.0", enabled: "unknown", installPath: cache(home, "1.0.0") },
      { id: INLINE, version: "1.0.0", enabled: "unknown", installPath: join(home, ".claude/plugins/cache/fixture-mkt/inline-plugin/1.0.0") },
    ]);
  }
  // An unknown state may be loaded, so its skills are listed.
  assert.deepEqual(scan(home, { plugins: { installed: () => installed(home, missing) } }).map((r) => r.name), ["alpha", "beta"]);
  untouched();
});

test("a malformed installed_plugins.json lists nothing", () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  const missing: Runner = () => ({ code: 127, stdout: "", stderr: "spawn claude ENOENT" });
  for (const text of ["{ not json", JSON.stringify({ version: 1, plugins: {} }), JSON.stringify({ version: 2, plugins: { "no-marketplace": [{ version: "1", installPath: "/x" }] } })]) {
    writeFileSync(installedFile(home), text);
    assert.deepEqual(installed(home, missing), []);
  }
});

// ---------------------------------------------------------------- on and off

test("setEnabled runs claude plugin disable|enable once, checks before and after, and is idempotent", () => {
  const { home, run, calls, untouched } = pluginHome();
  assert.deepEqual(setEnabled(ID, false, run), { changed: true });
  assert.deepEqual(setEnabled(ID, false, run), { changed: false });
  assert.equal(installed(home, run).find((p) => p.id === ID)?.enabled, false);
  assert.deepEqual(setEnabled(ID, true, run), { changed: true });
  assert.deepEqual(setEnabled(ID, true, run), { changed: false });
  assert.deepEqual(calls().filter((c) => !c.startsWith("plugin list")), [`plugin disable ${ID}`, `plugin enable ${ID}`]);
  assert.throws(() => setEnabled("nope@nowhere", true, run), /isn't an installed Claude plugin/);
  const n = calls().length;
  assert.throws(() => setEnabled("x & calc", true, run), /not a plugin id/);
  assert.equal(calls().length, n, "an invalid id never reaches claude");
  const missing: Runner = () => ({ code: 127, stdout: "", stderr: "spawn claude ENOENT" });
  assert.throws(() => setEnabled(ID, false, missing), /claude.*must be on your PATH/);
  // A claude that exits 0 without switching is caught by the check after.
  const deaf: Runner = (cmd, args, opts) => (args[1] === "list" ? run(cmd, args, opts) : { code: 0, stdout: "", stderr: "" });
  assert.throws(() => setEnabled(ID, false, deaf), /still on/);
  untouched();
});

// ---------------------------------------------------------------- parking a plugin skill

test("parking a plugin skill moves its folder only; the sibling, hooks, commands and manifest stay", () => {
  const { home, env, plugins, untouched } = pluginHome();
  const v1 = cache(home, "1.0.0");
  const rest = ["hooks", "commands", ".claude-plugin", join("skills", "beta")].map((p) => [p, treeHash(join(v1, p))]);
  const { meta, changed } = park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
  assert.ok(changed);
  assert.deepEqual([meta.parkId, meta.entry, meta.origin, meta.plugin], [
    idOf({ plugin: ID, skill: "alpha" }), "folder", "~/.claude/plugins/cache/fixture-mkt/fixture-plugin/1.0.0/skills/alpha",
    { id: ID, version: "1.0.0", installPath: v1 },
  ]);
  assert.ok(!existsSync(join(v1, "skills", "alpha")));
  assert.ok(existsSync(join(parkStore(home), meta.parkId, "files", "alpha", "SKILL.md")));
  for (const [p, h] of rest) assert.equal(treeHash(join(v1, p)), h, `${p} changed`);
  assert.deepEqual(named(home, plugins, "beta").map((r) => r.state), ["active"]);
  assert.deepEqual(named(home, plugins, "alpha").map((r) => r.state), ["parked"]);
  assert.deepEqual(park(home, { plugin: ID, skill: "alpha" }, env, { plugins }).changed, false, "parking a parked skill changes nothing");

  unpark(home, meta.parkId, env, { plugins });
  assert.equal(read(join(v1, "skills", "alpha", "SKILL.md")), read(join(v1, "skills", "beta", "SKILL.md")).replaceAll("beta", "alpha"));
  assert.deepEqual(readParkStore(home).parked, []);
  untouched();
});

test("a plugin read from its marketplace folder, or one claude can't describe, refuses to park", () => {
  const { home, env, plugins, untouched } = pluginHome();
  assert.throws(() => park(home, { plugin: INLINE, skill: "gamma" }, env, { plugins }), new RegExp(NOT_PARKABLE));
  const blind: PluginPort = { installed: () => installed(home, () => ({ code: 127, stdout: "", stderr: "" })) };
  assert.throws(() => park(home, { plugin: ID, skill: "alpha" }, env, { plugins: blind }), /needs `claude` on your PATH/);
  assert.throws(() => park(home, { plugin: "dir-plugin", skill: "alpha" }, env, { plugins }), /not a skill address/);
  assert.throws(() => park(home, { plugin: ID, skill: "../beta" }, env, { plugins }), /not a skill address/);
  assert.throws(() => park(home, { plugin: ID, skill: "delta" }, env, { plugins }), /has no skill delta/);
  assert.ok(existsSync(join(home, ".claude/plugins/marketplaces/fixture-mkt/plugins/inline-plugin/skills/gamma/SKILL.md")));
  assert.deepEqual(readParkStore(home).parked, []);
  untouched();
});

test("an update brings a parked skill back: it shows as drifted, and parking again replaces the stored copy", () => {
  const { home, env, plugins, untouched } = pluginHome();
  const { meta } = park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
  update(home, "1.0.0", "2.0.0", ["alpha", "beta"]);
  const [row] = named(home, plugins, "alpha");
  assert.equal(row.state, "drifted");
  assert.equal(row.id, meta.parkId);

  const again = park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
  assert.ok(again.changed);
  assert.equal(again.meta.parkId, meta.parkId, "the park id holds across versions");
  assert.deepEqual(again.meta.plugin, { id: ID, version: "2.0.0", installPath: cache(home, "2.0.0") });
  assert.match(read(join(parkStore(home), meta.parkId, "files", "alpha", "SKILL.md")), /version 2\.0\.0/);
  assert.ok(!existsSync(join(cache(home, "2.0.0"), "skills", "alpha")));
  assert.ok(existsSync(join(cache(home, "2.0.0"), "skills", "beta", "SKILL.md")));
  assert.deepEqual(named(home, plugins, "alpha").map((r) => r.state), ["parked"]);
  untouched();
});

test("unpark after the old version folder is swept: into the current version, or kept when upstream moved it", () => {
  // Re-parked from the current version: it goes back there.
  {
    const { home, env, plugins, untouched } = pluginHome();
    park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
    update(home, "1.0.0", "2.0.0", ["alpha", "beta"]);
    const { meta } = park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
    rmSync(cache(home, "1.0.0"), { recursive: true });
    const back = unpark(home, meta.parkId, env, { plugins });
    assert.equal(back.dropped, undefined);
    assert.match(read(join(cache(home, "2.0.0"), "skills", "alpha", "SKILL.md")), /version 2\.0\.0/);
    assert.deepEqual(readParkStore(home).parked, []);
    untouched();
  }
  // The new version dropped the skill: moved or removed upstream, and the park stays.
  {
    const { home, env, plugins, untouched } = pluginHome();
    const { meta } = park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
    update(home, "1.0.0", "2.0.0", ["beta"]);
    rmSync(cache(home, "1.0.0"), { recursive: true });
    assert.throws(() => unpark(home, meta.parkId, env, { plugins }), /alpha moved or removed upstream: fixture-plugin@fixture-mkt 2\.0\.0 doesn't have it/);
    assert.ok(!existsSync(join(cache(home, "2.0.0"), "skills", "alpha")));
    assert.ok(existsSync(join(parkStore(home), meta.parkId, "files", "alpha", "SKILL.md")), "the parked copy is kept");
    assert.deepEqual(named(home, plugins, "alpha").map((r) => r.state), ["parked"]);
    untouched();
  }
  // The new version has it again (drifted, not yet re-parked): the live copy stays, the old one is dropped.
  {
    const { home, env, plugins, untouched } = pluginHome();
    const { meta } = park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
    update(home, "1.0.0", "2.0.0", ["alpha", "beta"]);
    rmSync(cache(home, "1.0.0"), { recursive: true });
    const back = unpark(home, meta.parkId, env, { plugins });
    assert.equal(back.dropped, true);
    assert.match(read(join(cache(home, "2.0.0"), "skills", "alpha", "SKILL.md")), /version 2\.0\.0/);
    assert.deepEqual(readParkStore(home).parked, []);
    untouched();
  }
});

test("a plugin skill can be deleted with a backup and restored, across an update too", () => {
  {
    const { home, env, plugins, untouched } = pluginHome();
    const b = remove(home, { plugin: ID, skill: "alpha" }, env, { plugins });
    assert.ok(!existsSync(join(cache(home, "1.0.0"), "skills", "alpha")));
    assert.deepEqual(listSkillBackups(home).map((x) => x.backupId), [b.backupId]);
    const r = restore(home, b.backupId, env, { plugins });
    assert.equal(r.dropped, undefined);
    assert.ok(existsSync(join(cache(home, "1.0.0"), "skills", "alpha", "SKILL.md")));
    untouched();
  }
  // Deleting a drifted skill by its park id takes the live copy, not just the stale one.
  {
    const { home, env, plugins, untouched } = pluginHome();
    const { meta } = park(home, { plugin: ID, skill: "alpha" }, env, { plugins });
    update(home, "1.0.0", "2.0.0", ["alpha", "beta"]);
    const b = remove(home, meta.parkId, env, { plugins });
    assert.ok(!existsSync(join(cache(home, "2.0.0"), "skills", "alpha")));
    assert.match(read(join(home, ".config", "hashstack", "backups", "skills", b.backupId, "files", "alpha", "SKILL.md")), /version 2\.0\.0/);
    assert.equal(b.plugin?.version, "2.0.0");
    untouched();
  }
  // Restoring after an update: a version that has the skill again keeps its own copy, and says so.
  {
    const { home, env, plugins, untouched } = pluginHome();
    const b = remove(home, { plugin: ID, skill: "alpha" }, env, { plugins });
    update(home, "1.0.0", "2.0.0", ["alpha", "beta"]);
    rmSync(cache(home, "1.0.0"), { recursive: true });
    const r = restore(home, b.backupId, env, { plugins });
    assert.equal(r.dropped, true);
    assert.equal(r.origin, "~/.claude/plugins/cache/fixture-mkt/fixture-plugin/2.0.0/skills/alpha");
    assert.match(read(join(cache(home, "2.0.0"), "skills", "alpha", "SKILL.md")), /version 2\.0\.0/);
    assert.deepEqual([readParkStore(home).parked, listSkillBackups(home)], [[], []]);
    untouched();
  }
});

// ---------------------------------------------------------------- where skills sit inside a plugin

test("skillDirs finds skills/*, manifest-declared paths and a root SKILL.md, bounded to the plugin folder", () => {
  const home = tempHome();
  const root = join(home, "plugin");
  skill(join(root, "skills", "one"), "one");
  skill(join(root, "extra", "two"), "two");
  skill(join(root, "solo"), "solo");
  skill(join(home, "outside", "evil"), "evil");
  mkdirSync(join(root, ".claude-plugin"), { recursive: true });
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "p", skills: ["./extra/", "./solo", "../outside"] }));
  symlinkSync(join(home, "outside", "evil"), join(root, "skills", "linked-out"), "dir");
  const rec = { id: "p@m", installPath: root };
  assert.deepEqual(skillDirs(rec), [
    { skill: "one", path: join(root, "skills", "one"), unit: join(root, "skills", "one") },
    { skill: "two", path: join(root, "extra", "two"), unit: join(root, "extra", "two") },
    { skill: "solo", path: join(root, "solo"), unit: join(root, "solo", "SKILL.md") },
  ]);

  // No skills/ and no manifest key: a root SKILL.md is one skill, named by its frontmatter, never by the version folder.
  const single = join(home, "single", "1.0.0");
  skill(single, "single-skill");
  assert.deepEqual(skillDirs({ id: "single@m", installPath: single }), [{ skill: "single-skill", path: single, unit: join(single, "SKILL.md") }]);
  writeFileSync(join(single, "SKILL.md"), "---\ndescription: No name.\n---\n");
  assert.deepEqual(skillDirs({ id: "single@m", installPath: single }).map((s) => s.skill), ["single"]);
});

test("a root skill parks as its SKILL.md alone, and comes back to the same place", () => {
  const { home, env, untouched } = pluginHome();
  const root = join(home, ".claude", "plugins", "cache", "fixture-mkt", "single", "1.0.0");
  skill(root, "single-skill");
  mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, "hooks", "hooks.json"), "{}");
  const record: PluginRecord = { id: "single@fixture-mkt", version: "1.0.0", enabled: true, installPath: root };
  const plugins: PluginPort = { installed: () => [record] };
  const { meta } = park(home, { plugin: record.id, skill: "single-skill" }, env, { plugins });
  assert.equal(meta.entry, "file");
  assert.ok(!existsSync(join(root, "SKILL.md")));
  assert.ok(existsSync(join(root, "hooks", "hooks.json")), "the plugin folder itself stays");
  assert.deepEqual(scan(home, { plugins, parked: [meta.key] }).map((r) => [r.name, r.state]), [["single-skill", "parked"]]);
  unpark(home, meta.parkId, env, { plugins });
  assert.ok(existsSync(join(root, "SKILL.md")));
  untouched();
});

// ---------------------------------------------------------------- the commands

function cli(home: string, bin: string, args: string[]) {
  const node = join(bin, process.platform === "win32" ? "node.exe" : "node");
  return spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home, { prepend: bin }) });
}

test("hashstack plugin on|off goes through claude plugin, asks first, and checks the id", () => {
  const { home, bin, run, calls, untouched } = pluginHome();
  const declined = cli(home, bin, ["plugin", "off", ID]);
  assert.equal(declined.status, 0);
  assert.equal(installed(home, run).find((p) => p.id === ID)?.enabled, true);
  const off = cli(home, bin, ["plugin", "off", ID, "--yes"]);
  assert.equal(off.status, 0, off.stderr);
  assert.match(off.stdout, new RegExp(`plugin  ${ID} is off`));
  assert.match(cli(home, bin, ["plugin", "off", ID, "--yes"]).stdout, /already off/);
  assert.equal(cli(home, bin, ["plugin", "on", ID, "--yes"]).status, 0);
  assert.equal(installed(home, run).find((p) => p.id === ID)?.enabled, true);
  const bad = cli(home, bin, ["plugin", "off", "x;rm", "--yes"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not a plugin id/);
  assert.equal(cli(home, bin, ["plugin", "toggle", ID]).status, 1);
  assert.ok(!calls().some((c) => c.includes("x;rm")));
  untouched();
});

test("skills lists plugin skills, marks the unparkable plugin, and shows drift after an update", () => {
  const { home, bin, untouched } = pluginHome();
  const list = cli(home, bin, ["skills"]);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /alpha[^\n]*\n {8}plugin fixture-plugin@fixture-mkt/);
  assert.match(list.stdout, new RegExp(`gamma\\n.*\\n.*\\n {8}${NOT_PARKABLE} \\(hashstack plugin off ${INLINE}\\)`));

  const id = idOf({ plugin: ID, skill: "alpha" });
  const p = cli(home, bin, ["park", id, "--yes"]);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, new RegExp(`parked  ~/.claude/plugins/cache/fixture-mkt/fixture-plugin/1.0.0/skills/alpha as ${id}`));
  assert.match(cli(home, bin, ["skills", "--parked"]).stdout, /alpha {2}\[parked\]/);
  const refused = cli(home, bin, ["park", idOf({ plugin: INLINE, skill: "gamma" }), "--yes"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, new RegExp(NOT_PARKABLE));

  update(home, "1.0.0", "2.0.0", ["alpha", "beta"]);
  assert.match(cli(home, bin, ["skills"]).stdout, /alpha {2}\[drifted/);
  assert.equal(cli(home, bin, ["park", id, "--yes"]).status, 0);
  assert.match(cli(home, bin, ["skills"]).stdout, /alpha {2}\[parked\]/);
  const u = cli(home, bin, ["unpark", id, "--yes"]);
  assert.equal(u.status, 0, u.stderr);
  assert.match(u.stdout, /unparked ~\/.claude\/plugins\/cache\/fixture-mkt\/fixture-plugin\/2.0.0\/skills\/alpha/);
  untouched();
});

test("plugin on|off is remembered in config, and stack apply switches it back and re-parks a plugin skill an update brought back", () => {
  const { home, bin, run, untouched } = pluginHome();
  assert.equal(cli(home, bin, ["plugin", "off", ID, "--yes"]).status, 0);
  assert.deepEqual(JSON.parse(read(join(home, ".config", "hashstack", "config.json"))).plugins, { [ID]: false });
  setEnabled(ID, true, run); // switched back on outside hashstack
  const id = idOf({ plugin: ID, skill: "alpha" });
  assert.equal(cli(home, bin, ["park", id, "--yes"]).status, 0);
  update(home, "1.0.0", "2.0.0", ["alpha", "beta"]);

  const preview = cli(home, bin, ["stack", "apply", "--dry-run"]);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, new RegExp(`park {5}${ID} alpha\\n {2}plugin {3}${ID} off`));
  const r = cli(home, bin, ["stack", "apply", "--yes"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(installed(home, run).find((p) => p.id === ID)?.enabled, false);
  assert.ok(!existsSync(join(cache(home, "2.0.0"), "skills", "alpha")), "the copy the update brought back is parked again");
  assert.match(cli(home, bin, ["stack", "apply"]).stdout, /nothing to do/);
  untouched();
});
