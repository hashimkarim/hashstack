// `hashstack folder` (specs/folders): a profile's skills and rules in a folder
// of your own. Run against either CLI, with the fake skills CLI.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { CLI, ROOT, RUST, fakeBin, isolatedEnv, snapshot, tempHome } from "./helpers.ts";

const { dir: BIN, node } = fakeBin();
const WIN = process.platform === "win32";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const put = (at: string, text: string) => { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); };
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const CORE = readFileSync(join(ROOT, "core", "AGENTS.md"), "utf8");
const manifest = json(join(ROOT, "stack", "manifest.json"));
const imported = (p: string) => `@${p.replaceAll("\\", "/").replaceAll(" ", "\\ ")}`;

type Ran = { status: number | null; out: string; err: string };
function hs(home: string, args: string[], env: NodeJS.ProcessEnv = {}): Ran {
  const r = spawnSync(node, [CLI, "folder", ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home, { prepend: BIN }), HASHSTACK_NODE: node, ...env } });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
const ok = (r: Ran) => { assert.equal(r.status, 0, r.out + r.err); return r; };
const no = (r: Ran, why: RegExp) => { assert.equal(r.status, 1, r.out + r.err); assert.match(r.err, why); };

const profileDir = (home: string, name = "app") => join(home, ".config", "hashstack", "profiles", name);
const PICKS = ["anthropic-skills:frontend-design", "unslop:unslop"];
function homeWith(stack: Record<string, unknown> = {}, name = "app") {
  const home = tempHome();
  put(join(profileDir(home, name), "stack.json"), JSON.stringify({ version: 2, categories: { design: { ownMix: PICKS } }, connected: [], disabled: [], plugins: {}, ...stack }));
  return home;
}
/** What a reader does: follow the pointer, then check every file. */
function load(path: string) {
  const pointer = json(join(path, "hashstack.json"));
  const dir = join(path, "versions", pointer.current);
  const raw = readFileSync(join(dir, "manifest.json"));
  assert.equal(sha(raw), pointer.manifestSha256);
  const m = JSON.parse(raw.toString());
  const found: string[] = [];
  const walk = (at: string, rel: string) => { for (const n of readdirSync(at)) { const st = lstatSync(join(at, n)); assert.ok(!st.isSymbolicLink()); st.isDirectory() ? walk(join(at, n), `${rel}${n}/`) : found.push(rel + n); } };
  walk(dir, "");
  assert.deepEqual(found.filter((f) => f !== "manifest.json").sort(), m.files.map((f: { path: string }) => f.path));
  for (const f of m.files) { const b = readFileSync(join(dir, f.path)); assert.equal(sha(b), f.sha256, f.path); assert.equal(b.length, f.bytes); }
  return { pointer, dir, m, versions: readdirSync(join(path, "versions")).sort(), text: (p: string) => readFileSync(join(dir, p), "utf8") };
}

test("add puts the profile's skills and rules there, pinned and listed, and nothing else changes", () => {
  const home = homeWith();
  put(join(home, ".claude", "CLAUDE.md"), "mine\n");
  put(join(profileDir(home), ".codex", "AGENTS.md"), "codex rules\n");
  const [agents, target] = [snapshot(join(home, ".claude")), join(home, "app folder")];
  ok(hs(home, ["add", target, "--profile", "app", "--yes"]));
  const { m, dir, pointer } = load(target);
  assert.deepEqual([m.formatVersion, pointer.formatVersion, pointer.madeBy, pointer.previous, m.profile, m.id], [1, 1, "hashstack", null, "app", pointer.current]);
  assert.deepEqual(m.skills, PICKS.map((ref) => { const [source, name] = ref.split(":"); return { ref, name, folder: name, repo: manifest.sources[source].repo, commit: manifest.sources[source].ref }; }));
  assert.deepEqual(m.rules, [{ agent: "codex", file: "rules/AGENTS.md" }]);
  assert.ok(existsSync(join(dir, "skills", "frontend-design", "SKILL.md")));
  assert.equal(snapshot(join(home, ".claude")), agents);
  assert.ok(!existsSync(join(home, ".agents")), "nothing in the real agent folders");
  assert.ok(!existsSync(join(home, ".config", "hashstack", "installed.json")));
  if (!WIN) for (const p of [target, join(target, "versions"), dir, join(dir, "skills", "unslop")]) assert.equal(lstatSync(p).mode & 0o777, 0o700, p);
  // A checkout's drive may mark every fixture executable, so the bit is compared with what the manifest says.
  if (!WIN) for (const f of [{ path: "manifest.json", executable: false }, ...m.files]) assert.equal(lstatSync(join(dir, f.path)).mode & 0o777, f.executable ? 0o700 : 0o600, f.path);
  assert.equal(m.files.find((f: { path: string }) => f.path === "rules/AGENTS.md").executable, false);
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out), [{ path: target, pathDisplay: "~/app folder", profile: "app", state: "upToDate" }]);
});

test("a dry run and a no change nothing", () => {
  const home = homeWith();
  const target = join(home, "t");
  const before = snapshot(home);
  const steps = JSON.parse(ok(hs(home, ["add", target, "--profile", "app", "--dry-run", "--json"])).out);
  assert.equal(steps.action, "folder-add");
  assert.deepEqual(steps.steps.map((s: { kind: string }) => s.kind), ["install", "install", "write"]);
  ok(hs(home, ["add", target, "--profile", "app"])); // no terminal: the answer is no
  assert.equal(snapshot(home), before);
});

test("variables that name an agent's real folder don't reach the install", () => {
  const home = homeWith();
  const real = join(home, "real");
  mkdirSync(real);
  ok(hs(home, ["add", join(home, "t"), "--profile", "app", "--yes"], { XDG_STATE_HOME: real, XDG_CONFIG_HOME: real, CLAUDE_CONFIG_DIR: real, CODEX_HOME: real, REASONIX_HOME: real }));
  assert.deepEqual(readdirSync(real), []);
});

test("a folder with files in it keeps them, and add says so", () => {
  const home = homeWith();
  const target = join(home, "account");
  put(join(target, ".credentials.json"), "secret");
  put(join(target, "skills", "own", "SKILL.md"), "own");
  chmodSync(join(target, ".credentials.json"), WIN ? 0o666 : 0o000); // unreadable: reading it would fail
  const r = ok(hs(home, ["add", target, "--profile", "app", "--yes"]));
  assert.match(r.out, /already holds other files/);
  assert.ok(!(r.out + r.err).includes("credentials"));
  assert.deepEqual(readdirSync(target).sort(), [".credentials.json", "hashstack.json", "skills", "versions"]);
  ok(hs(home, ["remove", target, "--yes"]));
  assert.deepEqual(readdirSync(target).sort(), [".credentials.json", "skills"]);
  assert.equal(readFileSync(join(target, "skills", "own", "SKILL.md"), "utf8"), "own");
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out), []);
});

test("Claude's rules are written out in full; other imports are left out and named", () => {
  const home = homeWith({ categories: {} });
  const personal = join(home, ".config", "hashstack", "overlay", "AGENTS.md");
  put(personal, "personal line\n@deep.md\n");
  put(join(profileDir(home), ".claude", "CLAUDE.md"), `@/some/where/hashstack/core/AGENTS.md\n${imported(personal)}\n\n@RTK.md\nmy line, mail a@b.c\n\`\`\`\n@kept/in/code\n\`\`\`\n`);
  put(join(profileDir(home), ".gemini", "GEMINI.md"), "top\n<!-- hashstack:begin -->\nold core\n<!-- hashstack:end -->\nend\n");
  const r = ok(hs(home, ["add", join(home, "t"), "--profile", "app", "--yes"]));
  assert.match(r.out, /include your personal rules/);
  const { m, text } = load(join(home, "t"));
  assert.equal(text("rules/CLAUDE.md"), `${CORE.replace(/\n$/, "")}\npersonal line\n\nmy line, mail a@b.c\n\`\`\`\n@kept/in/code\n\`\`\`\n`);
  assert.equal(text("rules/GEMINI.md"), `top\n<!-- hashstack:begin -->\n${CORE}\npersonal line\n@deep.md\n\n<!-- hashstack:end -->\nend\n`);
  assert.deepEqual(m.leftOut.map((l: { kind: string; name: string }) => [l.kind, l.name]), [["import", "deep.md"], ["import", "RTK.md"]]);
});

test("what a folder can't hold is left out with a reason", () => {
  const home = homeWith({
    connected: ["themespace"], plugins: { "on@mkt": true, "off@mkt": false },
    disabled: [{ root: "agents", name: "unslop" }],
  });
  ok(hs(home, ["add", join(home, "t"), "--profile", "app", "--yes"]));
  const { m } = load(join(home, "t"));
  assert.deepEqual(m.skills.map((s: { name: string }) => s.name), ["frontend-design"]);
  assert.deepEqual(m.leftOut.map((l: { kind: string; name: string }) => [l.kind, l.name]), [["skill", "unslop:unslop"], ["connector", "themespace"], ["plugin", "on@mkt"]]);
  assert.ok(m.leftOut.every((l: { reason: string }) => l.reason));
});

test("apply does nothing when up to date, writes a new version on a change, and keeps one before it", () => {
  const home = homeWith();
  const target = join(home, "t");
  const rules = (t: string) => put(join(profileDir(home), ".codex", "AGENTS.md"), t);
  const state = () => JSON.parse(ok(hs(home, ["list", "--json"])).out)[0].state;
  rules("one\n");
  ok(hs(home, ["add", target, "--profile", "app", "--yes"]));
  const first = load(target);
  assert.match(ok(hs(home, ["apply", target, "--yes"])).out, /is up to date/);
  assert.deepEqual(load(target).pointer, first.pointer);
  rules("two\n");
  assert.equal(state(), "changed");
  ok(hs(home, ["apply", target, "--yes"]));
  const second = load(target);
  assert.equal(second.pointer.previous, first.pointer.current);
  assert.equal(second.text("rules/AGENTS.md"), "two\n");
  assert.deepEqual(second.versions, [first.pointer.current, second.pointer.current].sort());
  rules("three\n");
  ok(hs(home, ["apply", target, "--yes"]));
  assert.deepEqual(load(target).versions, [second.pointer.current, load(target).pointer.current].sort());
  assert.equal(state(), "upToDate");
});

test("a changed, missing or extra file reads as damaged, and apply repairs it", () => {
  const home = homeWith();
  const target = join(home, "t");
  ok(hs(home, ["add", target, "--profile", "app", "--yes"]));
  const breaks: ((dir: string) => void)[] = [
    (d) => writeFileSync(join(d, "skills", "unslop", "SKILL.md"), "changed"),
    (d) => rmSync(join(d, "skills", "unslop", "SKILL.md")),
    (d) => writeFileSync(join(d, "extra"), "x"),
    (d) => writeFileSync(join(d, "manifest.json"), "{}"),
    (d) => rmSync(d, { recursive: true }),
    ...(WIN ? [] : [(d: string) => symlinkSync("/etc/hostname", join(d, "link"))]),
  ];
  for (const [i, damage] of breaks.entries()) {
    damage(load(target).dir);
    assert.equal(JSON.parse(ok(hs(home, ["list", "--json"])).out)[0].state, "damaged", `break ${i}`);
    ok(hs(home, ["apply", target, "--yes"]));
    load(target);
  }
});

test("a drive that marks every file executable doesn't read as damaged", { skip: WIN && "no execute bit" }, () => {
  const home = homeWith();
  const target = join(home, "t");
  ok(hs(home, ["add", target, "--profile", "app", "--yes"]));
  const { dir, m } = load(target);
  for (const f of m.files) chmodSync(join(dir, f.path), 0o777);
  assert.equal(JSON.parse(ok(hs(home, ["list", "--json"])).out)[0].state, "upToDate");
});

test("a failed or killed apply leaves the version that was there, and the next one clears up", { skip: WIN && "no SIGKILL" }, () => {
  const home = homeWith();
  const target = join(home, "t");
  // A first add that fails leaves no trace.
  no(hs(home, ["add", target, "--profile", "app", "--yes"], { HASHSTACK_FAKE_FAIL_REPO: "heydamir/unslop" }), /skills add exited/);
  assert.ok(!existsSync(target));
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out), []);
  ok(hs(home, ["add", target, "--profile", "app", "--yes"]));
  const before = load(target).pointer;
  put(join(profileDir(home), ".codex", "AGENTS.md"), "new\n");
  no(hs(home, ["apply", target, "--yes"], { HASHSTACK_FAKE_FAIL_REPO: "heydamir/unslop" }), /skills add exited/);
  assert.deepEqual([load(target).pointer, load(target).versions], [before, [before.current]]);
  // Killed part-way: a .part folder stays, unread, and the lock names a dead process.
  put(join(target, "versions", "2026-01-01T00-00-00-000Z.part", "skills", "x"), "half");
  assert.deepEqual(load(target).pointer, before);
  ok(hs(home, ["apply", target, "--yes"]));
  assert.equal(load(target).versions.length, 2);
});

test("someone else's hashstack.json or versions folder stops it, untouched", () => {
  const home = homeWith();
  const setups: ((t: string) => void)[] = [
    (t) => put(join(t, "hashstack.json"), '{"mine":true}'),
    (t) => put(join(t, "versions", "v1", "a.txt"), "mine"),
    (t) => put(join(t, "versions"), "a file"),
    ...(WIN ? [] : [(t: string) => { mkdirSync(t); mkdirSync(join(home, "elsewhere"), { recursive: true }); symlinkSync(join(home, "elsewhere"), join(t, "versions")); }]),
  ];
  for (const [i, setup] of setups.entries()) {
    const t = join(home, `t${i}`);
    setup(t);
    const before = snapshot(t);
    no(hs(home, ["add", t, "--profile", "app", "--yes"]), /left alone/);
    assert.equal(snapshot(t), before);
  }
});

test("bad paths, profiles and arguments are refused", () => {
  const home = homeWith();
  put(join(home, "file"), "x");
  const add = (p: string, profile = "app") => hs(home, ["add", p, "--profile", profile, "--yes"]);
  no(add("relative"), /absolute path/);
  no(add(join(home, "file")), /isn't a folder/);
  no(add(join(home, "no", "such")), /doesn't exist/);
  no(add(join(home, ".config", "hashstack", "x")), /hashstack's own folder/);
  if (!WIN) no(add("/"), /root of a drive/);
  no(add(join(home, "t"), "nope"), /no saved profile nope/);
  no(add(join(home, "t"), "../app"), /no saved profile/);
  no(hs(home, ["add", join(home, "t"), "--yes"]), /^usage: hashstack folder/);
  no(hs(home, ["apply", join(home, "t"), "--yes"]), /isn't one of your folders/);
  no(hs(home, ["nope"]), /^usage: hashstack folder/);
  assert.ok(!existsSync(join(home, "t")));
});

test("two folders hold two profiles; add again changes a folder's profile; a folder that has gone can be removed", () => {
  const home = homeWith();
  put(join(profileDir(home, "other"), ".codex", "AGENTS.md"), "other\n");
  const [a, b] = [join(home, "a"), join(home, "b")];
  ok(hs(home, ["add", a, "--profile", "app", "--yes"]));
  ok(hs(home, ["add", b, "--profile", "other", "--yes"]));
  assert.deepEqual([load(a).m.profile, load(b).m.profile], ["app", "other"]);
  ok(hs(home, ["add", a, "--profile", "other", "--yes"]));
  assert.deepEqual([load(a).m.profile, load(a).m.skills], ["other", []]);
  rmSync(b, { recursive: true });
  ok(hs(home, ["remove", b, "--yes"]));
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out).map((f: { path: string }) => f.path), [a]);
});

test("both CLIs write the same folder", { skip: !RUST && "needs HASHSTACK_TEST_BIN" }, () => {
  const home = homeWith({ categories: { design: { preset: "gone", picks: PICKS }, scraping: { preset: "scrapling" }, coding: { ownMix: ["dzhng-skills:review", "nope:x"] } }, connected: ["themespace"], plugins: { "a@b": true } });
  const personal = join(home, ".config", "hashstack", "overlay", "AGENTS.md");
  put(personal, "\ufeffpersonal\r\n@x.md\r\n日本語\r\n");
  put(join(profileDir(home), ".claude", "CLAUDE.md"), `  @/a\\ b/core/AGENTS.md  \r\n${imported(personal)}\r\n@/again/core/AGENTS.md\n@\n@two words\n   ~~~\n@in/fence\n~~~\n@last\r`);
  put(join(profileDir(home), ".codex", "AGENTS.md"), "a<!-- hashstack:begin --><!-- hashstack:end -->b");
  put(join(profileDir(home), ".gemini", "GEMINI.md"), "<!-- hashstack:end -->\n<!-- hashstack:begin -->\n");
  const written = (cli: string) => {
    const t = join(home, "t");
    const r = spawnSync(node, [cli, "folder", "add", t, "--profile", "app", "--yes"], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home, { prepend: BIN }), HASHSTACK_NODE: node } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const { m, pointer, text } = load(t);
    const all = { out: r.stdout, err: r.stderr, m: { ...m, id: "", created: "" }, keys: [Object.keys(m), Object.keys(pointer)], rules: m.rules.map((x: { file: string }) => text(x.file)) };
    // Either CLI reads what the other wrote as up to date.
    for (const c of [CLI, join(ROOT, "src", "cli.ts")]) assert.match(spawnSync(node, [c, "folder", "list"], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home, { prepend: BIN }), HASHSTACK_NODE: node } }).stdout, /up to date/);
    rmSync(t, { recursive: true });
    rmSync(join(home, ".config", "hashstack", "folders.json"));
    return all;
  };
  assert.deepEqual(written(CLI), written(join(ROOT, "src", "cli.ts")));
});

// ---------------------------------------------------------------- an agent's own config folder (--agent)
const backupsOf = (home: string) => join(home, ".config", "hashstack", "backups", "folders");
const stateIn = (home: string) => JSON.parse(ok(hs(home, ["list", "--json"])).out)[0].state;
const addTo = (home: string, path: string, ...more: string[]) => hs(home, ["add", path, "--profile", "app", "--agent", "claude", ...more]);
function agentHome() {
  const home = homeWith();
  put(join(profileDir(home), ".claude", "CLAUDE.md"), "@/x/core/AGENTS.md\nprofile rules\n");
  put(join(profileDir(home), ".codex", "AGENTS.md"), "codex rules\n");
  return { home, t: join(home, "claude two") };
}

test("--agent puts skills and that agent's rule file straight in the folder, beside what is there", () => {
  const { home, t } = agentHome();
  put(join(t, ".credentials.json"), "secret");
  put(join(t, "settings.json"), "{}");
  put(join(t, "skills", "own", "SKILL.md"), "own");
  if (!WIN) for (const f of [".credentials.json", "settings.json"]) chmodSync(join(t, f), 0o000); // unreadable: reading one would fail
  ok(addTo(home, t, "--yes"));
  assert.deepEqual(readdirSync(t).sort(), [".credentials.json", "CLAUDE.md", "hashstack.json", "settings.json", "skills"]);
  assert.deepEqual(readdirSync(join(t, "skills")).sort(), ["frontend-design", "own", "unslop"]);
  assert.equal(readFileSync(join(t, "CLAUDE.md"), "utf8"), `${CORE.replace(/\n$/, "")}\nprofile rules\n`);
  const m = json(join(t, "hashstack.json"));
  assert.deepEqual([m.formatVersion, m.madeBy, m.layout, m.agent, m.current, m.was, m.backups, m.rules], [1, "hashstack", "agent", "claude", undefined, undefined, [], [{ agent: "claude", file: "CLAUDE.md" }]]);
  for (const f of m.files) assert.equal(sha(readFileSync(join(t, f.path))), f.sha256, f.path);
  assert.ok(!m.files.some((f: { path: string }) => f.path.startsWith("skills/own/")));
  if (!WIN) for (const p of ["hashstack.json", "CLAUDE.md"]) assert.equal(lstatSync(join(t, p)).mode & 0o777, 0o600, p);
  assert.ok(!existsSync(backupsOf(home)));
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out), [{ path: t, pathDisplay: "~/claude two", profile: "app", agent: "claude", state: "upToDate" }]);
  assert.match(ok(hs(home, ["apply", t, "--yes"])).out, /is up to date/);
});

test("what was already there is named, backed up, then replaced; a no changes nothing", () => {
  const { home, t } = agentHome();
  put(join(t, "CLAUDE.md"), "my rules");
  put(join(t, "skills", "unslop", "SKILL.md"), "mine");
  const before = snapshot(home);
  const plan = JSON.parse(ok(addTo(home, t, "--dry-run", "--json")).out);
  const step = plan.steps.find((s: { text: string }) => s.text.startsWith("Replace"));
  assert.match(step.text, /^Replace CLAUDE\.md, skills\/unslop in /);
  assert.equal(step.destructive, true);
  ok(addTo(home, t));
  assert.equal(snapshot(home), before);
  ok(addTo(home, t, "--yes"));
  const [id] = readdirSync(backupsOf(home));
  assert.equal(readFileSync(join(backupsOf(home), id, "CLAUDE.md"), "utf8"), "my rules");
  assert.equal(readFileSync(join(backupsOf(home), id, "skills", "unslop", "SKILL.md"), "utf8"), "mine");
  assert.deepEqual(json(join(backupsOf(home), id, "folder.json")), { path: t });
  assert.notEqual(readFileSync(join(t, "skills", "unslop", "SKILL.md"), "utf8"), "mine");
  assert.deepEqual(json(join(t, "hashstack.json")).backups, [id]);
  assert.match(ok(hs(home, ["remove", t, "--yes"])).out, new RegExp(`is kept in .*${id}`));
});

test("a change of yours to what hashstack wrote is backed up on apply, and a skill the profile dropped goes", () => {
  const { home, t } = agentHome();
  ok(addTo(home, t, "--yes"));
  writeFileSync(join(t, "CLAUDE.md"), "edited");
  assert.equal(stateIn(home), "damaged");
  put(join(t, "skills", "frontend-design", "notes.md"), "my note");
  put(join(profileDir(home), "stack.json"), JSON.stringify({ version: 2, categories: { design: { ownMix: [PICKS[1]] } }, connected: [], disabled: [], plugins: {} }));
  ok(hs(home, ["apply", t, "--yes"]));
  const [id] = readdirSync(backupsOf(home));
  assert.equal(readFileSync(join(backupsOf(home), id, "CLAUDE.md"), "utf8"), "edited");
  assert.equal(readFileSync(join(backupsOf(home), id, "skills", "frontend-design", "notes.md"), "utf8"), "my note");
  assert.deepEqual(readdirSync(join(t, "skills")), ["unslop"]);
  assert.equal(stateIn(home), "upToDate");
  // Untouched ones need no backup.
  put(join(profileDir(home), "stack.json"), JSON.stringify({ version: 2, categories: {}, connected: [], disabled: [], plugins: {} }));
  assert.match(ok(hs(home, ["apply", t, "--yes"])).out, /Remove skills\/unslop from/);
  assert.deepEqual([readdirSync(backupsOf(home)), existsSync(join(t, "skills"))], [[id], false]);
});

test("a file a skill made for itself doesn't read as damage", () => {
  const { home, t } = agentHome();
  ok(addTo(home, t, "--yes"));
  put(join(t, "skills", "unslop", "__pycache__", "x.pyc"), "x");
  assert.equal(stateIn(home), "upToDate");
});

test("remove takes out what is as hashstack wrote it, and leaves the rest", () => {
  const { home, t } = agentHome();
  put(join(t, "history.jsonl"), "h");
  ok(addTo(home, t, "--yes"));
  writeFileSync(join(t, "CLAUDE.md"), "edited");
  assert.match(ok(hs(home, ["remove", t, "--yes"])).out, /CLAUDE\.md changed since hashstack wrote it, so it stays/);
  assert.deepEqual(readdirSync(t).sort(), ["CLAUDE.md", "history.jsonl"]);
  assert.equal(readFileSync(join(t, "CLAUDE.md"), "utf8"), "edited");
});

test("a failed download changes nothing; an apply that was cut short is finished by the next, without a backup of its own files", () => {
  const { home, t } = agentHome();
  no(hs(home, ["add", t, "--profile", "app", "--agent", "claude", "--yes"], { HASHSTACK_FAKE_FAIL_REPO: "heydamir/unslop" }), /skills add exited/);
  assert.ok(!existsSync(t));
  put(join(t, "CLAUDE.md"), "mine");
  const before = snapshot(t);
  no(hs(home, ["add", t, "--profile", "app", "--agent", "claude", "--yes"], { HASHSTACK_FAKE_FAIL_REPO: "heydamir/unslop" }), /skills add exited/);
  assert.equal(snapshot(t), before);
  assert.ok(!existsSync(backupsOf(home)) || !readdirSync(backupsOf(home)).length);
  rmSync(join(t, "CLAUDE.md"));
  ok(addTo(home, t, "--yes"));
  // As a kill between two swaps leaves it: the record lists both sets, and one skill is gone.
  const p = join(t, "hashstack.json");
  const m = json(p);
  writeFileSync(p, JSON.stringify({ ...m, was: m.files, files: m.files.map((f: { path: string }) => (f.path === "CLAUDE.md" ? { ...f, sha256: "0".repeat(64) } : f)) }));
  rmSync(join(t, "skills", "unslop"), { recursive: true });
  put(join(t, ".hashstack-2026-01-01T00-00-00-000Z", "new", "x"), "half");
  assert.equal(stateIn(home), "damaged");
  ok(hs(home, ["apply", t, "--yes"]));
  assert.equal(stateIn(home), "upToDate");
  assert.ok(!existsSync(join(t, ".hashstack-2026-01-01T00-00-00-000Z")));
  assert.ok(!existsSync(backupsOf(home)) || !readdirSync(backupsOf(home)).length);
});

test("links: a linked skills folder stops it; a linked skill or rule file is replaced without touching where it leads", { skip: WIN && "links need rights" }, () => {
  const { home, t } = agentHome();
  const real = join(home, "real");
  put(join(real, "unslop", "SKILL.md"), "real");
  put(join(real, "CLAUDE.md"), "real rules");
  mkdirSync(t);
  symlinkSync(real, join(t, "skills"));
  no(addTo(home, t, "--yes"), /is a link or a file/);
  rmSync(join(t, "skills"));
  mkdirSync(join(t, "skills"));
  symlinkSync(join(real, "unslop"), join(t, "skills", "unslop"));
  symlinkSync(join(real, "CLAUDE.md"), join(t, "CLAUDE.md"));
  const before = snapshot(real);
  ok(addTo(home, t, "--yes"));
  assert.equal(snapshot(real), before);
  const [id] = readdirSync(backupsOf(home));
  assert.equal(readlinkSync(join(backupsOf(home), id, "skills", "unslop")), join(real, "unslop"));
  assert.ok(lstatSync(join(t, "CLAUDE.md")).isFile());
});

test("a hashstack.json that lists other paths is refused, and nothing it names is removed", () => {
  const { home, t } = agentHome();
  ok(addTo(home, t, "--yes"));
  const p = join(t, "hashstack.json");
  const m = json(p);
  put(join(t, "settings.json"), "mine");
  for (const path of ["settings.json", "../x", "skills/../settings.json", "skills/own", "skills/a/../../../x", "skills\\a\\b", "AGENTS.md"]) {
    writeFileSync(p, JSON.stringify({ ...m, files: [{ path, sha256: sha("mine"), bytes: 4, executable: false }] }));
    no(hs(home, ["remove", t, "--yes"]), /not in a format/);
    no(hs(home, ["apply", t, "--yes"]), /not in a format/);
  }
  assert.equal(readFileSync(join(t, "settings.json"), "utf8"), "mine");
});

test("your main config folders, another layout and unknown agents are refused", () => {
  const { home, t } = agentHome();
  no(addTo(home, join(home, ".claude"), "--yes"), /already sets up/); // before the agent has made it too
  mkdirSync(join(home, ".claude"));
  no(addTo(home, join(home, ".claude"), "--yes"), /already sets up/);
  no(hs(home, ["add", t, "--profile", "app", "--agent", "cursor", "--yes"]), /^usage: hashstack folder/);
  no(hs(home, ["add", t, "--profile", "app", "--agent"]), /^usage: hashstack folder/);
  ok(hs(home, ["add", t, "--profile", "app", "--yes"]));
  no(addTo(home, t, "--yes"), /another layout/);
  ok(hs(home, ["remove", t, "--yes"]));
  ok(addTo(home, t, "--yes"));
  no(hs(home, ["add", t, "--profile", "app", "--agent", "codex", "--yes"]), /another layout/);
  // Without --agent, a folder keeps the layout it has.
  put(join(profileDir(home, "other"), ".claude", "CLAUDE.md"), "other\n");
  ok(hs(home, ["add", t, "--profile", "other", "--yes"]));
  assert.equal(readFileSync(join(t, "CLAUDE.md"), "utf8"), "other\n");
});

test("both CLIs write the same agent folder and finish each other's", { skip: !RUST && "needs HASHSTACK_TEST_BIN" }, () => {
  const TS = join(ROOT, "src", "cli.ts");
  const run = (cli: string, home: string, args: string[]) => {
    const r = spawnSync(node, [cli, "folder", ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home, { prepend: BIN }), HASHSTACK_NODE: node } });
    return [r.status, r.stdout, r.stderr].join("\n").replaceAll(home, "~~").replace(/\d{4}-\d\d-\d\dT[\d-]+Z/g, "ID");
  };
  const written = (first: string, second: string) => {
    const { home, t } = agentHome();
    put(join(t, "CLAUDE.md"), "mine");
    put(join(t, "skills", "unslop", "deep", "a"), "mine");
    const out = [run(first, home, ["add", t, "--profile", "app", "--agent", "claude", "--dry-run", "--json"]), run(first, home, ["add", t, "--profile", "app", "--agent", "claude", "--yes"]), run(second, home, ["list"])];
    const m = json(join(t, "hashstack.json"));
    const keys = Object.keys(m);
    put(join(t, "skills", "unslop", "extra"), "x");
    put(join(profileDir(home), "stack.json"), JSON.stringify({ version: 2, categories: {}, connected: [], disabled: [], plugins: {} }));
    out.push(run(second, home, ["apply", t, "--yes"]));
    writeFileSync(join(t, "CLAUDE.md"), "edited");
    out.push(run(first, home, ["remove", t]), run(first, home, ["remove", t, "--yes"]));
    return { out, keys, m: { ...m, created: "", backups: m.backups.length }, left: readdirSync(t) };
  };
  const a = written(CLI, TS);
  assert.deepEqual(a, written(TS, CLI));
  assert.match(a.out[3], /^0\n/);
});

// ---------------------------------------------------------------- following
function any(home: string, args: string[], env: NodeJS.ProcessEnv = {}): Ran {
  const r = spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home, { prepend: BIN }), HASHSTACK_NODE: node, ...env } });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
/** A home whose active profile is `app`, with a folder of it: saving the profile changes what the folder should hold. */
function following(...flags: string[]) {
  const home = tempHome();
  const claude = join(home, ".claude", "CLAUDE.md");
  put(claude, "one\n");
  ok(any(home, ["profile", "save", "app", "--yes"]));
  const t = join(home, "t");
  ok(hs(home, ["add", t, "--profile", "app", ...flags, "--yes"]));
  return { home, t, claude, save: (env = {}) => any(home, ["profile", "save", "app", "--yes"], env) };
}

test("a folder follows its profile only when asked to, and off stops it", () => {
  const { home, t, claude, save } = following();
  put(claude, "two\n");
  ok(save());
  assert.equal(load(t).text("rules/CLAUDE.md"), "one\n");
  assert.equal(stateIn(home), "changed");
  assert.match(ok(hs(home, ["follow", t, "on", "--yes"])).out, /~\/t follows app/);
  assert.match(ok(hs(home, ["follow", t, "on", "--yes"])).out, /already follows/);
  assert.equal(JSON.parse(ok(hs(home, ["list", "--json"])).out)[0].follow, true);
  put(claude, "three\n");
  assert.match(ok(save()).out, /updated ~\/t, which follows app/);
  assert.equal(load(t).text("rules/CLAUDE.md"), "three\n");
  assert.ok(!ok(save()).out.includes("updated"), "nothing to do the second time");
  ok(hs(home, ["follow", t, "off", "--yes"]));
  put(claude, "four\n");
  ok(save());
  assert.equal(load(t).text("rules/CLAUDE.md"), "three\n");
});

test("--follow on a folder that is up to date turns it on; adding again keeps it", () => {
  const { home, t } = following();
  const before = load(t).pointer;
  assert.match(ok(hs(home, ["add", t, "--profile", "app", "--follow", "--yes"])).out, /Keep ~\/t up to date/);
  assert.deepEqual(load(t).pointer, before);
  put(join(profileDir(home, "other"), ".codex", "AGENTS.md"), "other\n");
  ok(hs(home, ["add", t, "--profile", "other", "--yes"]));
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out)[0], { path: t, pathDisplay: "~/t", profile: "other", follow: true, state: "upToDate" });
});

test("following never replaces a person's own change, and never fails the command", () => {
  for (const flags of [[], ["--agent", "claude"]]) {
    const { t, claude, save } = following("--follow", ...flags);
    const file = flags.length ? join(t, "CLAUDE.md") : join(load(t).dir, "rules", "CLAUDE.md");
    writeFileSync(file, "my own");
    put(claude, "two\n");
    const r = ok(save());
    assert.match(r.err, /couldn't update ~\/t, which follows app: something in it was changed/);
    assert.equal(readFileSync(file, "utf8"), "my own");
    rmSync(t, { recursive: true });
    assert.match(ok(save()).err, /couldn't update ~\/t/);
    assert.ok(!existsSync(t));
  }
});

test("a dry run and a no don't update a following folder", () => {
  const { home, t, claude } = following("--follow");
  put(claude, "two\n");
  put(join(profileDir(home), ".claude", "CLAUDE.md"), "two\n");
  ok(any(home, ["profile", "save", "app", "--dry-run"]));
  mkdirSync(join(home, "work"));
  ok(any(home, ["projects", "add", join(home, "work")])); // no terminal: the answer is no
  assert.equal(load(t).text("rules/CLAUDE.md"), "one\n");
});

test("bad follow arguments are refused", () => {
  const { home, t } = following();
  for (const args of [["follow", t], ["follow", t, "maybe"], ["follow", "on"], ["follow", t, "on", "off"], ["apply", t, "--follow"]]) no(hs(home, args), /^usage: hashstack folder/);
});

// ---------------------------------------------------------------- asking for more (--with)
const skill = (at: string, description = "Does a thing.") => put(join(at, "SKILL.md"), `---\nname: x\ndescription: ${description}\n---\nbody\n`);
/** A home with skills of its own, a connected app and a Claude plugin, all in the profile. */
function richHome(more: Record<string, unknown> = {}) {
  const home = homeWith({ connected: ["android-agent-lab", "themespace"], plugins: { "p@m": true, "gone@m": true, "off@m": false }, ...more });
  skill(join(home, ".claude", "skills", "mine"));
  put(join(home, ".claude", "skills", "mine", "scripts", "run.sh"), "#!/bin/sh\n");
  const plugin = join(home, ".claude", "plugins", "cache", "m", "p", "1");
  skill(join(plugin, "skills", "plugged"));
  put(join(plugin, "hooks", "hooks.json"), "{}");
  put(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "p@m": [{ scope: "user", version: "1", installPath: plugin }] } }));
  put(join(home, ".claude", "fake-plugin-list.json"), JSON.stringify([{ id: "p@m", version: "1", enabled: true, installPath: plugin }]));
  return { home, t: join(home, "t"), plugin };
}
const left = (m: { leftOut: { kind: string; name: string; reason: string }[] }, name: string) => m.leftOut.find((l) => l.name === name)?.reason;

test("nothing beyond the profile's picks is added without its own yes: --yes only says what is there", () => {
  const { home, t } = richHome();
  const r = ok(hs(home, ["add", t, "--profile", "app", "--yes"]));
  assert.match(r.out, /not included: your own skills \(1\), your connected apps' skills \(2\), your Claude plugins' skills \(2\); add --with own,apps,plugins/);
  const { m } = load(t);
  assert.equal(m.copiedSkills, undefined);
  assert.deepEqual(m.skills.map((s: { ref: string }) => s.ref), PICKS);
  assert.ok(!ok(hs(home, ["apply", t, "--dry-run"])).out.includes("not included:"), "asked once");
});

test("--with puts your own, connected apps' and plugins' skills there, and says what it can't", () => {
  const { home, t } = richHome();
  const r = ok(hs(home, ["add", t, "--profile", "app", "--with", "plugins,own,apps", "--yes"]));
  assert.match(r.out, /Copy your own skills into ~\/t: mine/);
  assert.match(r.out, /Copy the skills of p@m into ~\/t: plugged/);
  const { m, text, dir } = load(t);
  assert.deepEqual(m.copiedSkills.map((c: { sha256: string }) => ({ ...c, sha256: /^[0-9a-f]{64}$/.test(c.sha256) })), [{ name: "mine", folder: "mine", from: "own", sha256: true }, { name: "plugged", folder: "plugged", from: "p@m", sha256: true }]);
  assert.deepEqual(m.skills.map((s: { ref: string }) => s.ref), [...PICKS, "android-agent-lab:adb-coordination", "android-agent-lab:android-agent-lab-projects"]);
  assert.match(text("skills/mine/scripts/run.sh"), /^#!/);
  assert.ok(!existsSync(join(dir, "hooks")));
  assert.match(left(m, "p@m")!, /only its skills/);
  assert.match(left(m, "gone@m")!, /isn't installed/);
  assert.match(left(m, "themespace")!, /no skills to install/);
  assert.equal(left(m, "off@m"), undefined);
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out)[0], { path: t, pathDisplay: "~/t", profile: "app", with: ["own", "apps", "plugins"], state: "upToDate" });
  // A change to one is a change of the folder, and `none` takes them out.
  put(join(home, ".claude", "skills", "mine", "scripts", "run.sh"), "new\n");
  assert.equal(stateIn(home), "changed");
  ok(hs(home, ["apply", t, "--yes"]));
  assert.equal(load(t).text("skills/mine/scripts/run.sh"), "new\n");
  assert.match(ok(hs(home, ["add", t, "--profile", "app", "--with", "none", "--yes"])).out, /gets only what the profile picks/);
  assert.equal(load(t).m.copiedSkills, undefined);
});

test("copies leave out secrets and tool folders, and skills that can't be copied, with the reason", () => {
  const { home, t } = richHome({ disabled: [{ root: "claude", name: "not-this" }, { plugin: "p@m", skill: "plugged" }] });
  const at = (n: string) => join(home, ".claude", "skills", n);
  for (const f of [".env", ".env.local", ".git/config", "node_modules/x/i.js", "__pycache__/a.pyc"]) put(join(at("mine"), f), "TOKEN=hunter2");
  skill(at("not-this"));
  skill(at("unslop"));
  skill(at("empty"), "");
  put(join(at("many"), "SKILL.md"), "---\ndescription: d\n---\n");
  for (let i = 0; i < 2000; i++) put(join(at("many"), "f", String(i)), "");
  if (!WIN) { skill(at("linked")); symlinkSync("/etc/hostname", join(at("linked"), "out")); skill(join(home, "repo")); symlinkSync(join(home, "repo"), at("checkout")); }
  ok(hs(home, ["add", t, "--profile", "app", "--with", "own,plugins", "--yes"]));
  const { m } = load(t);
  assert.deepEqual(m.copiedSkills.map((c: { name: string }) => c.name), WIN ? ["mine"] : ["checkout", "mine"]);
  assert.deepEqual(m.files.filter((f: { path: string }) => f.path.startsWith("skills/mine/")).map((f: { path: string }) => f.path), ["skills/mine/SKILL.md", "skills/mine/scripts/run.sh"]);
  assert.match(left(m, "unslop")!, /same folder as unslop:unslop/);
  assert.match(left(m, "empty")!, /no description/);
  assert.match(left(m, "many")!, /2,000 files/);
  if (!WIN) assert.match(left(m, "linked")!, /is a link/);
  assert.ok(!JSON.stringify(m).includes("not-this") && !JSON.stringify(m.copiedSkills).includes("plugged"));
});

test("an agent's folder takes them too, and remove takes them out", () => {
  const { home, t } = richHome();
  ok(hs(home, ["add", t, "--profile", "app", "--agent", "claude", "--with", "own", "--yes"]));
  assert.deepEqual(readdirSync(join(t, "skills")).sort(), ["frontend-design", "mine", "unslop"]);
  assert.equal(stateIn(home), "upToDate");
  assert.ok(!existsSync(backupsOf(home)));
  ok(hs(home, ["remove", t, "--yes"]));
  assert.deepEqual(readdirSync(t), []);
  assert.ok(existsSync(join(home, ".claude", "skills", "mine", "SKILL.md")));
});

test("bad --with values are refused", () => {
  const { home, t } = richHome();
  for (const w of [["--with"], ["--with", "all"], ["--with", "own,none"], ["--with", ""]]) no(hs(home, ["add", t, "--profile", "app", ...w]), /^usage: hashstack folder/);
  no(hs(home, ["apply", t, "--with", "own"]), /^usage: hashstack folder/);
});

test("both CLIs copy the same skills", { skip: !RUST && "needs HASHSTACK_TEST_BIN" }, () => {
  const written = (cli: string) => {
    const { home, t } = richHome();
    skill(join(home, ".agents", "skills", "Odd Näme"));
    skill(join(home, ".codex", "skills", "mine"));
    put(join(home, ".claude", "skills", "mine", "a-b"), "1");
    put(join(home, ".claude", "skills", "mine", "a", "b"), "é");
    const run = (args: string[]) => { const r = spawnSync(node, [cli, "folder", ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home, { prepend: BIN }), HASHSTACK_NODE: node } }); return [r.status, r.stdout, r.stderr].join("\n").replaceAll(home, "~~"); };
    const out = [run(["add", t, "--profile", "app", "--dry-run"]), run(["add", t, "--profile", "app", "--with", "own,apps,plugins", "--yes"]), run(["list"])];
    const { m } = load(t);
    for (const c of [CLI, join(ROOT, "src", "cli.ts")]) assert.match(spawnSync(node, [c, "folder", "list"], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(home, { prepend: BIN }), HASHSTACK_NODE: node } }).stdout, /up to date/);
    return { out, keys: Object.keys(m), m: { ...m, id: "", created: "" } };
  };
  assert.deepEqual(written(CLI), written(join(ROOT, "src", "cli.ts")));
});
