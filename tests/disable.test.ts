// Disable, enable, delete and restore against temp HOMEs, with skills put there
// by the fake skills CLI (which behaves as the real one was recorded to).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { test } from "node:test";
import { managed, record } from "../src/install-record.ts";
import { acquireLock, lockPath } from "../src/lock.ts";
import { idOf } from "../src/inventory.ts";
import { listSkillBackups, disable, disabledStore, READER_ROOTS, readDisabledStore, remove, restore, rootDir, skillBackups, treeHash, enable } from "../src/disable.ts";
import type { DisableKey } from "../src/contract.ts";
import { install, lockOf } from "../src/skills-cli.ts";
import { CLI, ROOT, fakeBin, fakeRunner, isolatedEnv, tempHome } from "./helpers.ts";

const SHA = "1111111111111111111111111111111111111111";
const ALPHA = "fixture-org/alpha-skills";
const AGENTS = (home: string, name: string) => join(home, ".agents", "skills", name);
const LOCK = (home: string) => join(home, ".agents", ".skill-lock.json");
const read = (p: string) => readFileSync(p, "utf8");
const exists = (p: string) => lstatSync(p, { throwIfNoEntry: false }) !== undefined;

/** A temp HOME with Claude present and alpha-one, alpha-two installed by the fake skills CLI (folders in ~/.agents, links in ~/.claude). */
function installed(names = ["alpha-one", "alpha-two"]) {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  const env = isolatedEnv(home);
  const run = fakeRunner(home);
  install(home, { repo: ALPHA, ref: SHA, names, scope: "global" }, run, env);
  return { home, env, run };
}
const key = (name: string): DisableKey => ({ root: "agents", name });

test("a folder skill disables with its links and lockfile entry, stays disabled through update, and enables byte for byte", () => {
  const { home, env, run } = installed();
  const lockBefore = read(LOCK(home));
  const hash = treeHash(AGENTS(home, "alpha-one"));
  assert.deepEqual(Object.keys(JSON.parse(lockBefore).skills), ["alpha-one", "alpha-two"], "the disabled entry isn't the last one");

  const { meta, changed } = disable(home, key("alpha-one"), env);
  assert.ok(changed);
  assert.equal(meta.entry, "folder");
  assert.equal(meta.origin, "~/.agents/skills/alpha-one");
  assert.ok(!exists(AGENTS(home, "alpha-one")));
  assert.ok(!exists(join(home, ".claude", "skills", "alpha-one")), "Claude's link is removed");
  assert.ok(exists(join(home, ".claude", "skills", "alpha-two")), "other skills' links stay");
  assert.deepEqual(meta.links, [{ path: join(home, ".claude", "skills", "alpha-one"), target: join("..", "..", ".agents", "skills", "alpha-one") }]);
  assert.equal(meta.lockEntry?.name, "alpha-one");
  assert.deepEqual(meta.lockEntry?.entry, JSON.parse(lockBefore).skills["alpha-one"]);
  assert.deepEqual(Object.keys(JSON.parse(read(LOCK(home))).skills), ["alpha-two"]);
  assert.equal(treeHash(join(disabledStore(home), meta.disabledId, "files", "alpha-one")), hash);

  assert.equal(run("npx", ["-y", "skills@1.11.0", "update", "-g", "-y"]).code, 0);
  assert.ok(!exists(AGENTS(home, "alpha-one")), "update brought the disabled skill back");

  enable(home, meta.disabledId, env);
  assert.equal(treeHash(AGENTS(home, "alpha-one")), hash);
  assert.equal(readlinkSync(join(home, ".claude", "skills", "alpha-one")), join("..", "..", ".agents", "skills", "alpha-one"));
  assert.equal(read(LOCK(home)), lockBefore, "the lockfile is byte-identical after disable and enable");
  assert.deepEqual(readDisabledStore(home).disabled, []);
});

test("a link-only skill disables as the link; what it points to is never touched", () => {
  const home = tempHome();
  const checkout = mkdtempSync(join(tmpdir(), "hs-checkout-"));
  mkdirSync(join(checkout, "mine"));
  writeFileSync(join(checkout, "mine", "SKILL.md"), "---\nname: mine\ndescription: the user's own\n---\n");
  mkdirSync(join(home, ".claude", "skills"), { recursive: true });
  symlinkSync(join(checkout, "mine"), join(home, ".claude", "skills", "mine"));
  const before = treeHash(checkout);

  const { meta } = disable(home, { root: "claude", name: "mine" }, isolatedEnv(home));
  assert.equal(meta.entry, "link");
  assert.deepEqual(meta.links, []);
  assert.equal(meta.lockEntry, undefined);
  assert.ok(!exists(join(home, ".claude", "skills", "mine")));
  assert.equal(readlinkSync(join(disabledStore(home), meta.disabledId, "files", "mine")), join(checkout, "mine"));
  assert.equal(treeHash(checkout), before);

  enable(home, meta.disabledId, isolatedEnv(home));
  assert.equal(readlinkSync(join(home, ".claude", "skills", "mine")), join(checkout, "mine"));
  assert.equal(treeHash(checkout), before);
});

test("links from every other root, whatever their name or form, are removed on disable and recreated exactly on enable", () => {
  const { home, env } = installed(["alpha-one"]);
  const origin = AGENTS(home, "alpha-one");
  mkdirSync(join(home, ".cursor", "skills"), { recursive: true });
  mkdirSync(join(home, ".gemini", "skills"), { recursive: true });
  symlinkSync(origin, join(home, ".cursor", "skills", "alpha-one")); // absolute
  symlinkSync(join("..", "..", ".agents", "skills", "alpha-one"), join(home, ".gemini", "skills", "renamed")); // another name
  symlinkSync("/nowhere/at/all", join(home, ".gemini", "skills", "dangling")); // someone else's dangling link
  const links = () => ["claude/alpha-one", "cursor/alpha-one", "gemini/renamed", "gemini/dangling"].map((p) => {
    const [root, name] = p.split("/");
    const at = join(home, `.${root}`, "skills", name);
    return exists(at) ? readlinkSync(at) : null;
  });
  const before = links();

  const { meta } = disable(home, key("alpha-one"), env);
  assert.equal(meta.links.length, 3);
  assert.deepEqual(links(), [null, null, null, "/nowhere/at/all"]);
  enable(home, meta.disabledId, env);
  assert.deepEqual(links(), before);
});

test("a dangling link disables and enables as itself", () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude", "skills"), { recursive: true });
  symlinkSync("../../gone/forever", join(home, ".claude", "skills", "gone"));
  const env = isolatedEnv(home);
  const { meta } = disable(home, { root: "claude", name: "gone" }, env);
  assert.equal(meta.entry, "link");
  assert.ok(!exists(join(home, ".claude", "skills", "gone")));
  enable(home, meta.disabledId, env);
  assert.equal(readlinkSync(join(home, ".claude", "skills", "gone")), "../../gone/forever");
});

test("enabling onto an occupied place refuses and leaves both copies", () => {
  const { home, env } = installed(["alpha-one"]);
  const { meta } = disable(home, key("alpha-one"), env);
  mkdirSync(AGENTS(home, "alpha-one"));
  writeFileSync(join(AGENTS(home, "alpha-one"), "SKILL.md"), "a new one\n");
  const stored = join(disabledStore(home), meta.disabledId, "files", "alpha-one");
  assert.throws(() => enable(home, meta.disabledId, env), (e: Error) => e.message.includes(AGENTS(home, "alpha-one")) && e.message.includes(stored));
  assert.throws(() => disable(home, key("alpha-one"), env), /is taken/);
  assert.equal(read(join(AGENTS(home, "alpha-one"), "SKILL.md")), "a new one\n");
  assert.ok(existsSync(join(stored, "SKILL.md")));
  assert.equal(JSON.parse(read(LOCK(home))).skills["alpha-one"], undefined, "the old entry wasn't put back over the new folder");

  // A link path taken by a real folder refuses too, before anything moves.
  rmSync(AGENTS(home, "alpha-one"), { recursive: true });
  mkdirSync(join(home, ".claude", "skills", "alpha-one"));
  assert.throws(() => enable(home, meta.disabledId, env), /\.claude\/skills\/alpha-one is taken/);
  assert.ok(existsSync(join(stored, "SKILL.md")));
});

test("across devices a move copies without following links, verifies, then removes", () => {
  const { home, env } = installed(["alpha-one"]);
  const origin = AGENTS(home, "alpha-one");
  symlinkSync("SKILL.md", join(origin, "inner-link"));
  const hash = treeHash(origin);
  let calls = 0;
  const exdev = { rename: () => { calls++; throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" }); } };

  const { meta } = disable(home, key("alpha-one"), env, exdev);
  assert.ok(calls > 0);
  assert.ok(!exists(origin));
  const stored = join(disabledStore(home), meta.disabledId, "files", "alpha-one");
  assert.equal(treeHash(stored), hash);
  assert.ok(lstatSync(join(stored, "inner-link")).isSymbolicLink(), "links inside are copied as links");
  assert.ok(!existsSync(`${stored}.part`));
  enable(home, meta.disabledId, env, exdev);
  assert.equal(treeHash(origin), hash);

  // Any other rename error stops the disable with the folder where it was.
  const fail = { rename: () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); } };
  assert.throws(() => disable(home, key("alpha-one"), env, fail), /busy/);
  assert.equal(treeHash(origin), hash);
  assert.deepEqual(readDisabledStore(home).disabled, [], "a disable that didn't move isn't listed");
});

test("delete keeps a backup, forgets the install, and restore puts everything back byte for byte", () => {
  const { home, env } = installed();
  const ref = "alpha:alpha-one";
  const rec = { repo: ALPHA, ref: SHA, dir: "alpha-one", scope: "global" as const, installedAt: "2026-12-15T00:00:00.000Z" };
  record(home, ref, rec);
  const hash = treeHash(AGENTS(home, "alpha-one"));
  const lockBefore = read(LOCK(home));

  const b = remove(home, key("alpha-one"), env);
  assert.equal(b.managed, ref);
  assert.deepEqual(b.record, rec);
  assert.ok(!exists(AGENTS(home, "alpha-one")));
  assert.ok(!exists(join(home, ".claude", "skills", "alpha-one")));
  assert.deepEqual(readDisabledStore(home).disabled, [], "a deleted skill isn't disabled");
  assert.deepEqual(listSkillBackups(home).map((x) => x.backupId), [b.backupId]);
  assert.equal(treeHash(join(skillBackups(home), b.backupId, "files", "alpha-one")), hash);
  assert.equal(managed(home)[ref], undefined);

  restore(home, b.backupId, env);
  assert.equal(treeHash(AGENTS(home, "alpha-one")), hash);
  assert.ok(lstatSync(join(home, ".claude", "skills", "alpha-one")).isSymbolicLink());
  assert.equal(read(LOCK(home)), lockBefore);
  assert.deepEqual(managed(home)[ref], rec);
  assert.deepEqual(listSkillBackups(home), []);

  // A disabled skill can be deleted by its disable id.
  const { meta } = disable(home, key("alpha-two"), env);
  const b2 = remove(home, meta.disabledId, env);
  assert.equal(b2.disabledId, meta.disabledId);
  assert.ok(!existsSync(join(disabledStore(home), meta.disabledId)));
});

test("the disable store and backups sit outside every reader root, and a linked parent is refused", () => {
  const { home, env } = installed(["alpha-one"]);
  const { meta } = disable(home, key("alpha-one"), env);
  const store = join(disabledStore(home), meta.disabledId);
  for (const root of READER_ROOTS) {
    for (const p of [store, skillBackups(home)]) {
      const rel = relative(rootDir(home, root), p);
      assert.ok(rel.startsWith("..") || isAbsolute(rel), `${p} is inside ${root}`);
    }
  }
  enable(home, meta.disabledId, env);

  // ~/.config pointing into a skill root would hide disabled skills in plain sight.
  const real = join(home, ".config");
  renameSync(real, join(home, "config-real"));
  symlinkSync(join(home, "config-real"), real);
  assert.throws(() => disable(home, key("alpha-one"), env), /is a link/);
  assert.ok(existsSync(join(AGENTS(home, "alpha-one"), "SKILL.md")));

  // So is a skill root reached through a link (a dotfiles checkout, say).
  const { home: h2, env: e2 } = installed(["alpha-one"]);
  const dots = mkdtempSync(join(tmpdir(), "hs-dots-"));
  cpSync(join(h2, ".agents", "skills"), join(dots, "skills"), { recursive: true });
  rmSync(join(h2, ".agents", "skills"), { recursive: true });
  symlinkSync(join(dots, "skills"), join(h2, ".agents", "skills"));
  assert.throws(() => disable(h2, key("alpha-one"), e2), /is a link/);
  assert.ok(existsSync(join(dots, "skills", "alpha-one", "SKILL.md")));
});

test("disabling a disabled skill changes nothing", () => {
  const { home, env } = installed(["alpha-one"]);
  const first = disable(home, key("alpha-one"), env);
  const metaFile = join(disabledStore(home), first.meta.disabledId, "meta.json");
  const before = { meta: read(metaFile), lock: read(LOCK(home)), files: treeHash(disabledStore(home)) };
  const again = disable(home, key("alpha-one"), env);
  assert.equal(again.changed, false);
  assert.deepEqual({ meta: read(metaFile), lock: read(LOCK(home)), files: treeHash(disabledStore(home)) }, before);
  assert.equal(first.meta.disabledId, idOf(key("alpha-one")));
});

test("an unknown lockfile version or entry shape refuses before anything moves", () => {
  for (const spoil of [
    (l: any) => { l.version = 4; },
    (l: any) => { l.skills["alpha-one"].newField = "x"; },
    (l: any) => { delete l.skills["alpha-one"].source; },
  ]) {
    const { home, env } = installed(["alpha-one"]);
    const lock = JSON.parse(read(LOCK(home)));
    spoil(lock);
    writeFileSync(LOCK(home), JSON.stringify(lock, null, 2));
    const before = read(LOCK(home));
    assert.throws(() => disable(home, key("alpha-one"), env), /lockfile|recorded format/);
    assert.ok(existsSync(join(AGENTS(home, "alpha-one"), "SKILL.md")));
    assert.ok(lstatSync(join(home, ".claude", "skills", "alpha-one")).isSymbolicLink());
    assert.equal(read(LOCK(home)), before);
    assert.ok(!existsSync(disabledStore(home)));
  }
});

test("the global lock under $XDG_STATE_HOME is the one edited when that is set", () => {
  const home = tempHome();
  const state = mkdtempSync(join(tmpdir(), "hs-state-"));
  const env = { ...isolatedEnv(home), XDG_STATE_HOME: state };
  mkdirSync(join(state, "skills"), { recursive: true });
  cpSync(join(ROOT, "tests", "fixtures", "stack", "lock-v3.json"), join(state, "skills", ".skill-lock.json"));
  mkdirSync(AGENTS(home, "alpha-one"), { recursive: true });
  writeFileSync(join(AGENTS(home, "alpha-one"), "SKILL.md"), "---\nname: alpha-one\ndescription: x\n---\n");
  assert.equal(lockOf(home, "global", env).path, join(state, "skills", ".skill-lock.json"));
  const { meta } = disable(home, key("alpha-one"), env);
  assert.equal(meta.lockEntry?.name, "alpha-one");
  assert.deepEqual(JSON.parse(read(join(state, "skills", ".skill-lock.json"))).skills, {});
  assert.ok(!existsSync(LOCK(home)));
});

test("an independent same-name folder in another agent's root survives disable, enable and delete", () => {
  const { home, env } = installed(["alpha-one"]);
  const mine = ["gemini", "cursor", "codex"].map((r) => join(home, `.${r}`, "skills", "alpha-one"));
  for (const m of mine) {
    mkdirSync(m, { recursive: true });
    writeFileSync(join(m, "SKILL.md"), `---\nname: alpha-one\ndescription: the user's own copy in ${m}\n---\n`);
  }
  const hashes = () => mine.map((m) => treeHash(m));
  const before = hashes();
  const { meta } = disable(home, key("alpha-one"), env);
  assert.deepEqual(hashes(), before);
  enable(home, meta.disabledId, env);
  assert.deepEqual(hashes(), before);
  const b = remove(home, key("alpha-one"), env);
  assert.deepEqual(hashes(), before);
  restore(home, b.backupId, env);
  assert.deepEqual(hashes(), before);
});

test("a project skill disables with the project's v2 lock entry and links", () => {
  const home = tempHome();
  const project = mkdtempSync(join(tmpdir(), "hs-proj-"));
  const env = isolatedEnv(home);
  install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one"], scope: { project } }, fakeRunner(home), env);
  const lockBefore = read(join(project, "skills-lock.json"));
  const k: DisableKey = { project, root: "agents", name: "alpha-one" };
  const { meta } = disable(home, k, env);
  assert.equal(meta.origin, join(project, ".agents", "skills", "alpha-one"));
  assert.equal(meta.lockEntry?.lock, "project");
  assert.ok(!exists(join(project, ".claude", "skills", "alpha-one")));
  assert.deepEqual(JSON.parse(read(join(project, "skills-lock.json"))).skills, {});
  enable(home, meta.disabledId, env);
  assert.equal(read(join(project, "skills-lock.json")), lockBefore);
  assert.ok(lstatSync(join(project, ".claude", "skills", "alpha-one")).isSymbolicLink());
});

test("plugin skills and malformed addresses are refused", () => {
  const home = tempHome();
  const env = isolatedEnv(home);
  assert.throws(() => disable(home, { plugin: "p@m", skill: "s" }, env), /plugin/);
  for (const name of ["..", ".", "a/b", "a\\b", ""]) assert.throws(() => disable(home, { root: "agents", name }, env), /not a skill address/);
  assert.throws(() => disable(home, { root: "nope" as any, name: "x" }, env), /not a skill address/);
  assert.throws(() => disable(home, key("notInstalled"), env), /nothing to disable/);
});

// ---------------------------------------------------------------- the commands

function cli(home: string, args: string[]) {
  const { node } = fakeBin(["npx"]);
  return spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
}

test("disable, enable, remove and restore from the command line, each asking first", () => {
  const { home } = installed(["alpha-one"]);
  const declined = cli(home, ["disable", "agents:alpha-one"]);
  assert.equal(declined.status, 0);
  assert.match(declined.stdout, /no terminal/);
  assert.ok(existsSync(AGENTS(home, "alpha-one")));

  const p = cli(home, ["disable", "agents:alpha-one", "--yes"]);
  assert.equal(p.status, 0, p.stderr);
  const id = idOf(key("alpha-one"));
  assert.match(p.stdout, /1\. Disable ~\/.agents\/skills\/alpha-one\n[^]*\ndisable {2}agents:alpha-one\napplied {2}1 step/);
  assert.deepEqual(readDisabledStore(home).disabled.map((m) => m.disabledId), [id]);
  assert.match(cli(home, ["disable", "agents:alpha-one", "--yes"]).stdout, /nothing to do/);
  assert.match(cli(home, ["disable"]).stdout, new RegExp(`${id}  ~/.agents/skills/alpha-one`));

  assert.equal(cli(home, ["enable", id, "--yes"]).status, 0);
  assert.ok(existsSync(AGENTS(home, "alpha-one")));

  const d = cli(home, ["remove", "agents:alpha-one", "--yes"]);
  assert.equal(d.status, 0, d.stderr);
  const backupId = /; backup (\S+)/.exec(d.stdout)![1];
  assert.ok(!existsSync(AGENTS(home, "alpha-one")));
  const r = cli(home, ["restore", backupId, "--yes"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(AGENTS(home, "alpha-one"), "SKILL.md")));
  assert.ok(!existsSync(lockPath(home)), "the writer lock is released");

  const bad = cli(home, ["disable", "../etc", "--yes"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not a skill id/);
});

test("a held writer lock makes the commands report busy; a dead holder's lock is reported, not taken", () => {
  const { home } = installed(["alpha-one"]);
  mkdirSync(join(home, ".config", "hashstack"), { recursive: true });
  writeFileSync(lockPath(home), JSON.stringify({ pid: process.pid, command: "stack apply", startedAt: "now" }));
  const busy = cli(home, ["disable", "agents:alpha-one", "--yes"]);
  assert.equal(busy.status, 1);
  assert.match(busy.stderr, /busy: another hashstack is writing: stack apply/);
  assert.ok(existsSync(AGENTS(home, "alpha-one")));

  const dead = spawnSync(process.execPath, ["-e", "0"]).pid!;
  writeFileSync(lockPath(home), JSON.stringify({ pid: dead, command: "disable agents:x", startedAt: "then" }));
  const stale = cli(home, ["disable", "agents:alpha-one", "--yes"]);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /no longer running.*delete .*writer\.lock/s);
  assert.ok(existsSync(lockPath(home)), "the stale lock is left for the user");
  assert.ok(existsSync(AGENTS(home, "alpha-one")));
});

test("a rule-file backup id still restores rule files, untouched by skill restore", () => {
  const home = tempHome();
  assert.equal(cli(home, ["backup"]).status, 0);
  const id = readdirSync(join(home, ".config", "hashstack", "backups")).find((n) => n !== "skills")!;
  const r = cli(home, ["restore", id, "--yes"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`restored ${id}`));
});

test("disable takes the id hashstack skills prints, and leaves a same-name folder elsewhere alone", () => {
  const home = tempHome("installed");
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
  const rows = JSON.parse(cli("skills", "--json").stdout) as { id: string; where: { root: string }; name: string }[];
  const row = rows.find((r) => r.name === "alpha-one" && r.where.root === "agents")!;
  const r = cli("disable", row.id, "--yes");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!existsSync(join(home, ".agents", "skills", "alpha-one")));
  assert.ok(existsSync(join(home, ".codex", "skills", "alpha-one", "SKILL.md")), "the user's own copy in another root stays");
  assert.equal(cli("enable", row.id, "--yes").status, 0);
  assert.ok(existsSync(join(home, ".agents", "skills", "alpha-one", "SKILL.md")));
});

test("turning a category off disables its skills, never runs skills remove", () => {
  const home = tempHome();
  const { node } = fakeBin(["npx"]);
  const log = join(home, "fake.log");
  const cli = (...args: string[]) => spawnSync(node, [CLI, ...args, "--yes"], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home), HASHSTACK_FAKE_LOG: log } });
  assert.equal(cli("stack", "set", "coding", "dzhng-skills").status, 0);
  const r = cli("stack", "set", "coding", "off");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /disable {2}agents:write-spec/);
  assert.doesNotMatch(r.stdout, /skills remove/);
  const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l).argv[2]);
  assert.deepEqual(calls, ["add"], "the only skills CLI call was the install");
  assert.equal(readDisabledStore(home).disabled.length, 11);
});

test("disable and delete take a skill folder only: a folder without SKILL.md, or a link to one, is refused and nothing moves", () => {
  const home = tempHome();
  const env = isolatedEnv(home);
  const synced = join(home, "synced");
  mkdirSync(join(synced, "one"), { recursive: true });
  writeFileSync(join(synced, "one", "SKILL.md"), "---\nname: one\ndescription: d\n---\n");
  mkdirSync(join(home, ".claude", "skills", "notes"), { recursive: true });
  writeFileSync(join(home, ".claude", "skills", "notes", "README.md"), "not a skill\n");
  symlinkSync(synced, join(home, ".claude", "skills", "synced"));
  for (const name of ["notes", "synced"]) {
    assert.throws(() => disable(home, { root: "claude", name }, env), /isn't a skill folder/, name);
    assert.throws(() => remove(home, { root: "claude", name }, env), /isn't a skill folder/, name);
    assert.ok(exists(join(home, ".claude", "skills", name)), name);
  }
  assert.ok(existsSync(join(synced, "one", "SKILL.md")));
  assert.deepEqual(readDisabledStore(home).disabled, []);
  const r = cli(home, ["disable", "claude:synced", "--yes"]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no skill with id/);
  assert.ok(exists(join(home, ".claude", "skills", "synced")));
});

test("deleting a disabled skill that came back: an identical copy goes too; a different one is refused with both copies kept", () => {
  const home = tempHome();
  const env = isolatedEnv(home);
  const live = join(home, ".claude", "skills", "mine");
  const put = (v: string) => { mkdirSync(live, { recursive: true }); writeFileSync(join(live, "SKILL.md"), `---\nname: mine\ndescription: ${v}\n---\n`); };
  put("v1");
  const { meta } = disable(home, { root: "claude", name: "mine" }, env);
  put("v2");
  assert.throws(() => remove(home, meta.disabledId, env), /is taken, and the disabled copy is at/);
  assert.match(read(join(live, "SKILL.md")), /v2/);
  assert.match(read(join(disabledStore(home), meta.disabledId, "files", "mine", "SKILL.md")), /v1/);
  assert.deepEqual(listSkillBackups(home), []);
  const r = cli(home, ["remove", meta.disabledId, "--yes"]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /deleted/);

  put("v1");
  remove(home, meta.disabledId, env);
  assert.ok(!exists(live), "the live copy is still there after delete");
  assert.deepEqual(readDisabledStore(home).disabled, []);
  assert.equal(listSkillBackups(home).length, 1);
});

test("a writer lock still being written (empty or half written) is busy, not left behind", () => {
  const home = tempHome();
  mkdirSync(join(home, ".config", "hashstack"), { recursive: true });
  for (const body of ["", '{"pid": 12']) {
    writeFileSync(lockPath(home), body);
    assert.throws(() => acquireLock(home, "disable agents:x"), (e: Error) => /^busy: /.test(e.message) && /delete .*writer\.lock/.test(e.message) && !/no longer running/.test(e.message), JSON.stringify(body));
    assert.equal(read(lockPath(home)), body, "the lock was taken over");
  }
  rmSync(lockPath(home));
  const release = acquireLock(home, "disable agents:x");
  assert.equal(JSON.parse(read(lockPath(home))).pid, process.pid);
  release();
  assert.ok(!existsSync(lockPath(home)));
});
