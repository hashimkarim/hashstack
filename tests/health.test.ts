// src/health.ts: what needs you, one fix per item (specs/panel/data.md,
// "Health"), in temp HOMEs. In-process tests read a real stack and may swap
// in rows or a manifest; the CLI tests run `health` the way the panel does.
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { ACTIONS } from "../src/actions.ts";
import { importOf } from "../src/agents.ts";
import type { Attention, AttentionKind, Health, SkillRow } from "../src/contract.ts";
import { health } from "../src/health.ts";
import { idOf } from "../src/inventory.ts";
import { EMPTY, type StackConfig } from "../src/stack-config.ts";
import { WORDS } from "../src/words.ts";
import { planOf, readState, type Place, type StackRead } from "../src/stack-state.ts";
import { build, run } from "./panel-fixture.ts";
import { CLI, FIXTURES, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const CORE = join(ROOT, "core", "AGENTS.md");

function place(scenario?: string): Place {
  const home = realpathSync(tempHome(scenario));
  return { home, root: ROOT, env: isolatedEnv(home) };
}
/** Health for a read, with no program on PATH: only folders in HOME say an agent is installed. */
const check = (read: StackRead) => health(read, { core: CORE, personalRules: join(read.place.home, ".config", "hashstack", "overlay", "AGENTS.md"), locate: () => null });
const of = (h: Health, kind: AttentionKind): Attention[] => h.attention.filter((a) => a.kind === kind);
const choose = (categories: StackConfig["categories"]): StackConfig => ({ ...EMPTY, categories });

/** A scan row, as src/inventory.ts makes one, with `over` on top. */
function row(over: Partial<SkillRow> & { name: string }): SkillRow {
  const path = `/x/.claude/skills/${over.name}`;
  return {
    id: idOf({ root: "claude", name: over.name }), dir: over.name, description: "", bytes: 10, tokens: 3,
    where: { scope: "global", root: "claude", path }, owner: { kind: "yours" }, readers: [], state: "enabled", installedTwice: [], similar: [],
    ...over,
  };
}
const withRows = (read: StackRead, rows: SkillRow[]): StackRead => ({ ...read, rows: () => rows });

function cli(home: string, args: string[], env: NodeJS.ProcessEnv = isolatedEnv(home)) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env });
}
const json = (r: ReturnType<typeof cli>) => {
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
};

test("an interrupted apply is one attention item whose fix is stack-apply", () => {
  const p = place();
  const h = check(readState(p, choose({ design: { preset: "frontend-design-unslop" } })));
  const items = of(h, "unfinishedApply");
  assert.equal(items.length, 1);
  assert.equal(items[0].severity, "act");
  assert.deepEqual(items[0].fix, { action: "stack-apply", body: {}, label: "Finish it" });
  assert.equal(check(readState(p)).attention.length, 0, "nothing chosen, nothing to finish");

  // The `interrupted` scenario, as a person runs it: the count is the steps `stack apply` would run.
  const b = build("interrupted");
  const left = JSON.parse(run(b, ["stack", "apply", "--dry-run", "--json"]).stdout).steps.length;
  assert.ok(left > 0);
  const out = run(b, ["health"]).stdout;
  assert.match(out, new RegExp(`Apply didn't finish: ${left} steps? left\n`));
  assert.match(out, /Finish it: hashstack stack apply\n/);
});

test("in every scenario, an unfinished apply is raised exactly when stack apply has steps, with the same count", () => {
  const goldens = join(FIXTURES, "panel", "scenarios");
  for (const scenario of readdirSync(goldens)) {
    const steps = (JSON.parse(readFileSync(join(goldens, scenario, "steps-apply.json"), "utf8")) as { steps: unknown[] }).steps.length;
    const item = of(JSON.parse(readFileSync(join(goldens, scenario, "health.json"), "utf8")) as Health, "unfinishedApply");
    assert.deepEqual(item.map((a) => a.detail), steps ? [WORDS.attention.unfinishedApply.detail(steps)] : [], scenario);
  }
});

test("a skill a plugin update re-enabled is one item whose fix is stack-apply, not an unfinished apply", () => {
  const p = place("installed");
  const folder = join(p.home, ".agents", "skills", "alpha-one");
  const text = readFileSync(join(folder, "SKILL.md"), "utf8");
  assert.equal(cli(p.home, ["disable", "agents:alpha-one", "--yes"]).status, 0);
  // Something (a plugin update, `skills update`) puts the folder back while hashstack still has it disabled.
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), text);
  const read = readState(p);
  assert.ok(planOf(read).ops.length > 0, "the plan disables it again");
  const h = check(read);
  const items = of(h, "reenabledByPlugin");
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "alpha-one was re-enabled by a plugin update");
  assert.deepEqual(items[0].fix, { action: "stack-apply", body: {}, label: "Disable again" });
  assert.deepEqual(of(h, "unfinishedApply"), [], "disabling it again is the only step, and that is this item's fix");
});

test("an agent without rules set up is one item per agent whose fix is rules-refresh", () => {
  const p = place();
  mkdirSync(join(p.home, ".codex")); // installed, no rule file
  mkdirSync(join(p.home, ".gemini"));
  writeFileSync(join(p.home, ".gemini", "GEMINI.md"), "My own rules.\n"); // a rule file without hashstack's block
  mkdirSync(join(p.home, ".claude"));
  writeFileSync(join(p.home, ".claude", "CLAUDE.md"), `${importOf(CORE)}\n`); // set up
  mkdirSync(join(p.home, ".cursor")); // reads rules per project
  const h = check(readState(p));
  const items = of(h, "rulesNotSetUp");
  assert.deepEqual(items.map((a) => a.key), ["rulesNotSetUp:codex", "rulesNotSetUp:gemini"]);
  assert.equal(items[0].title, "Codex doesn't have your rules yet");
  for (const a of items) assert.deepEqual(a.fix, { action: "rules-refresh", body: {}, label: "Set up rules" });
  assert.deepEqual(h.checks.filter((c) => !c.ok).map((c) => c.label), ["Codex", "Gemini"], "the checks say the same");
});

test("skills with updates are one item whose fix is skill-update-all", () => {
  const p = place();
  const update = { have: "a".repeat(40), pin: "b".repeat(40) };
  const h = check(withRows(readState(p), [
    row({ name: "one", updateAvailable: update }),
    row({ name: "two", updateAvailable: update }),
    // A project's copy stays at the commit it was tried at, so it isn't counted (B08-5).
    row({ name: "three", updateAvailable: update, where: { scope: { project: "/x/work" }, root: "claude", path: "/x/work/.claude/skills/three" } }),
  ]));
  const items = of(h, "updateAvailable");
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "2 skills have an update");
  assert.deepEqual(items[0].fix, { action: "skill-update-all", body: {}, label: "Update all" });
});

test("a moved tested version is info with no fix", () => {
  const p = place();
  const read = readState(p, choose({ design: { preset: "frontend-design-unslop" }, coding: { preset: "dzhng-skills" } }));
  assert.deepEqual(of(check(read), "testedVersionMoved"), [], "the shipped manifest's checks match its pins");
  const manifest = structuredClone(read.manifest);
  manifest.categories.design.presets["frontend-design-unslop"].check!.commits.unslop = "0".repeat(40);
  manifest.categories.design.presets["open-design"].check!.commits["open-design"] = "0".repeat(40); // not chosen: not yours to worry about
  const items = of(check({ ...read, manifest }), "testedVersionMoved");
  assert.deepEqual(items.map((a) => [a.key, a.severity, a.fix]), [["testedVersionMoved:design:frontend-design-unslop:unslop", "info", null]]);
});

test("a broken link's fix is skill-remove, and its preview runs", () => {
  const p = place();
  mkdirSync(join(p.home, ".claude", "skills"), { recursive: true });
  symlinkSync(join(p.home, "gone"), join(p.home, ".claude", "skills", "old-notes"));
  const items = of(check(readState(p)), "brokenLink");
  assert.equal(items.length, 1);
  assert.equal(items[0].detail, "~/.claude/skills/old-notes points at a folder that isn't there.");
  const fix = items[0].fix!;
  assert.ok("action" in fix && fix.action === "skill-remove");
  const args = ACTIONS[fix.action].preview(fix.body);
  assert.ok(Array.isArray(args), JSON.stringify(args));
  assert.equal(json(cli(p.home, args)).action, "skill-remove");
});

test("a skill installed twice is info with no fix; a disabled copy isn't loaded twice", () => {
  const p = place("installed"); // alpha-one in ~/.agents/skills and ~/.codex/skills
  const items = of(check(readState(p)), "installedTwice");
  assert.deepEqual(items.map((a) => [a.key, a.severity, a.fix]), [["installedTwice:alpha-one", "info", null]]);
  assert.equal(items[0].detail, "Copies in ~/.agents/skills/alpha-one, ~/.codex/skills/alpha-one.");
  assert.equal(cli(p.home, ["disable", "agents:alpha-one", "--yes"]).status, 0);
  assert.deepEqual(of(check(readState(p)), "installedTwice"), []);
});

test("the config notice has no fix", () => {
  const p = place();
  mkdirSync(join(p.home, ".config", "hashstack"), { recursive: true });
  writeFileSync(join(p.home, ".config", "hashstack", "config.json"), JSON.stringify({ version: 2, categories: { design: "off" } }));
  const items = of(check(readState(p)), "configNotice");
  assert.equal(items.length, 1);
  assert.equal(items[0].fix, null);
  assert.match(items[0].detail, /older than version 3/);
});

test("every fix names an action in ACTIONS whose preview takes its body", () => {
  // One HOME with a finding of every kind that has a fix, plus every golden's.
  const p = place();
  mkdirSync(join(p.home, ".codex"));
  const read = readState(p, choose({ design: { preset: "frontend-design-unslop" } }));
  const update = { have: "a".repeat(40), pin: "b".repeat(40) };
  const h = check(withRows(read, [row({ name: "one", state: "reenabled" }), row({ name: "two", state: "missing" }), row({ name: "three", updateAvailable: update })]));
  const goldens = join(FIXTURES, "panel", "scenarios");
  const golden = readdirSync(goldens).flatMap((s) => (existsSync(join(goldens, s, "health.json")) ? (JSON.parse(readFileSync(join(goldens, s, "health.json"), "utf8")) as Health).attention : []));
  const fixes = [...h.attention, ...golden].flatMap((a) => (a.fix ? [a.fix] : []));
  assert.deepEqual([...new Set(fixes.map((f) => ("action" in f ? f.action : "docs")))].sort(), ["rules-refresh", "skill-remove", "skill-update-all", "stack-apply"]);
  for (const f of fixes) {
    assert.ok("action" in f && Object.hasOwn(ACTIONS, f.action), JSON.stringify(f));
    assert.ok(Array.isArray(ACTIONS[f.action].preview({ action: f.action, ...f.body })), JSON.stringify(f));
  }
});

test("health never fetches", async () => {
  // A loopback fetch base that counts every request: health must make none, even for picks it has no listing for.
  let asked = 0;
  const server = createServer((_req, res) => { asked++; res.writeHead(500).end(); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const { port } = server.address() as { port: number };
    const p = place();
    mkdirSync(join(p.home, ".config", "hashstack"), { recursive: true });
    writeFileSync(join(p.home, ".config", "hashstack", "config.json"), JSON.stringify({ version: 3, categories: { design: { preset: "frontend-design-unslop" }, coding: { ownMix: ["open-design:design-brief"] } } }));
    const env = { ...isolatedEnv(p.home), HASHSTACK_FETCH_BASE: `http://127.0.0.1:${port}` };
    // Not spawnSync: the server answers on this process's event loop.
    const out = await new Promise<{ code: number | null; stdout: string }>((done) => {
      const child = spawn(process.execPath, [CLI, "health", "--json"], { cwd: ROOT, env });
      let stdout = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.on("close", (code) => done({ code, stdout }));
    });
    assert.equal(out.code, 0, out.stdout);
    assert.ok((JSON.parse(out.stdout) as Health).attention.length > 0);
    assert.equal(asked, 0);
  } finally {
    server.close();
  }
});

test("status stays Claude-free", () => {
  const p = place();
  // An installed plugin, so a command that lists plugins has to ask Claude.
  mkdirSync(join(p.home, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(p.home, ".claude", "plugins", "installed_plugins.json"), readFileSync(join(FIXTURES, "stack", "installed_plugins.json"), "utf8").replaceAll("$HOME", p.home));
  const fake = fakeBin(["claude"]);
  const log = join(p.home, "fake.log");
  const env = { ...isolatedEnv(p.home, { prepend: fake.dir }), HASHSTACK_FAKE_LOG: log };
  const claudeCalls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []);
  for (const args of [["status"], ["status", "--json"]]) assert.equal(cli(p.home, args, env).status, 0);
  assert.deepEqual(claudeCalls(), []);
  // The fake is on PATH and logs: a command that asks Claude is seen.
  assert.equal(cli(p.home, ["plugin", "list", "--json"], env).status, 0);
  assert.ok(claudeCalls().length > 0);
});

test("a missing need of a choice in use is one item whose fix is its docs; an unchosen source raises none", () => {
  const p = place();
  // An entry under home on PATH: a miss is a real miss, not a desktop PATH.
  const env = { ...p.env, PATH: join(p.home, ".local", "bin") };
  delete env.Path;
  const read = readState({ ...p, env }, choose({ design: { preset: "ui-ux-pro-max" } }));
  const run = () => assert.fail("no version is probed");
  const without = health(read, { core: CORE, personalRules: join(p.home, "none.md"), locate: () => null, run });
  assert.deepEqual(of(without, "needMissing"), [{
    kind: "needMissing", key: "needMissing:ui-ux-pro-max:Python 3 on PATH", title: "Needs Python 3 on PATH", detail: "It isn't installed.",
    severity: "act", fix: { docs: "https://www.python.org/downloads/", label: "How to install" },
  }]);
  assert.equal(without.needs.find((n) => n.source === "astryx")?.state, "notFound", "every source is checked");

  // A requirement without docs has no fix to offer, so its item is info.
  const noDocs = { ...read, manifest: { ...read.manifest, sources: { ...read.manifest.sources, "ui-ux-pro-max": { ...read.manifest.sources["ui-ux-pro-max"], requires: [{ label: "Python 3 on PATH", check: { bin: ["python3"] } }] } } } } as StackRead;
  assert.deepEqual(of(health(noDocs, { core: CORE, personalRules: join(p.home, "none.md"), locate: () => null, run }), "needMissing").map((a) => [a.severity, a.fix]), [["info", null]]);

  const withPython = health(read, { core: CORE, personalRules: join(p.home, "none.md"), locate: (bin) => (bin === "python3" ? "/opt/bin/python3" : null), run });
  assert.deepEqual(of(withPython, "needMissing"), []);
  assert.equal(withPython.needs.find((n) => n.source === "ui-ux-pro-max")?.state, "met");
});

test("health says a need is met with a fake python3 on PATH, and lists it in the attention list without one", () => {
  const home = realpathSync(tempHome());
  const bin = join(home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(home, ".config", "hashstack"), { recursive: true });
  writeFileSync(join(home, ".config", "hashstack", "config.json"), JSON.stringify({ ...choose({ design: { preset: "ui-ux-pro-max" } }), version: 3 }));
  const env = isolatedEnv(home, { only: bin });
  const missing = cli(home, ["health"], env);
  assert.equal(missing.status, 0, missing.stderr);
  assert.match(missing.stdout, /! Needs Python 3 on PATH: It isn't installed\.\n\s+How to install: https:\/\/www\.python\.org\/downloads\/\n/);
  assert.match(missing.stdout, /Needs Python 3 on PATH, which isn't installed\n/);

  if (process.platform === "win32") writeFileSync(join(bin, "python3.cmd"), "@echo Python 3.12.3\r\n");
  else writeFileSync(join(bin, "python3"), "#!/bin/sh\necho 'Python 3.12.3'\n", { mode: 0o755 });
  const met = cli(home, ["health"], env).stdout;
  assert.match(met, /ok {2}Needs Python 3 on PATH, which you have\n/);
  assert.doesNotMatch(met.split("\nneeds:")[0], /Python/, "not in the attention list");
});
