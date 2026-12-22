// `hashstack folder` (specs/folders): a profile's skills and rules in a folder
// of your own. Run against either CLI, with the fake skills CLI.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  assert.deepEqual(JSON.parse(ok(hs(home, ["list", "--json"])).out), [{ path: target, profile: "app", state: "upToDate" }]);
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
