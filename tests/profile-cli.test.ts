// Stack profiles end to end: `profile save` and `profile use` carry rule files
// and stack choices together, in temp HOMEs, with the fake skills CLI and the
// fake claude (tests/fixtures/bin). The shipped manifest and the Minimal
// example are the real ones.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { installedFile } from "../src/plugins.ts";
import { lockPath } from "../src/lock.ts";
import { load } from "../src/stack-config.ts";
import { CLI, FIXTURES, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const AGENTS = (h: string, dir = "") => join(h, ".agents", "skills", dir);
const PROFILES = (h: string, name = "") => join(h, ".config", "hashstack", "profiles", name);
const read = (p: string) => readFileSync(p, "utf8");
const stackJson = (h: string, name: string) => JSON.parse(read(join(PROFILES(h, name), "stack.json")));
const FIXTURE_PLUGIN = "fixture-plugin@fixture-mkt";
const INLINE_PLUGIN = "inline-plugin@fixture-mkt";

/** A temp HOME with Claude, its two fixture plugins (both on), and a rule file of the user's own. */
function home() {
  const h = tempHome();
  mkdirSync(join(h, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(h, ".claude", "CLAUDE.md"), "work rules\n");
  writeFileSync(installedFile(h), read(join(FIXTURES, "stack", "installed_plugins.json")).replaceAll("$HOME", h));
  cpSync(join(FIXTURES, "stack", "plugin-list.json"), join(h, ".claude", "fake-plugin-list.json"));
  return h;
}
function cli(h: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
  const { dir, node } = fakeBin(["npx", "claude"]);
  return spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(h, { prepend: dir }), HASHSTACK_FAKE_LOG: join(h, "fake.log"), ...extra } });
}
const ok = (r: ReturnType<typeof cli>) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
/** Calls to the fake skills CLI; the fake claude logs to the same file, its argv starting with "claude". */
const npxCalls = (h: string) => (existsSync(join(h, "fake.log")) ? read(join(h, "fake.log")).trim().split("\n").filter((l) => JSON.parse(l).argv[0] !== "claude").length : 0);
const pluginOn = (h: string, id: string) => JSON.parse(read(join(h, ".claude", "fake-plugin-list.json"))).find((p: { id: string }) => p.id === id).enabled;
const preview = (h: string, name: string) => JSON.parse(ok(cli(h, ["profile", "use", name, "--dry-run", "--json"])));
/** A switch's plan steps: what comes after its backup and rule-file steps. */
const planSteps = (shown: { steps: { kind: string; text: string }[] }) => shown.steps.filter((x) => x.kind !== "backup" && x.kind !== "write");

/** A user's own skill in Claude's folder, which hashstack doesn't manage. */
function ownSkill(h: string, name: string) {
  mkdirSync(join(h, ".claude", "skills", name), { recursive: true });
  writeFileSync(join(h, ".claude", "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: my own ${name}\n---\n`);
}

test("save work, switch to Minimal (created only then), and switch back offline: rules, picks, the extra disable and the plugin all return", () => {
  const h = home();
  ownSkill(h, "mine");
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["stack", "enable", "coding", "dzhng-skills:write-spec", "--yes"]));
  ok(cli(h, ["disable", "claude:mine", "--yes"]));
  ok(cli(h, ["plugin", "disable", FIXTURE_PLUGIN, "--yes"]));
  ok(cli(h, ["profile", "save", "work"]));
  const work = stackJson(h, "work");
  assert.deepEqual(work.categories, {
    design: { preset: "frontend-design-unslop", picks: ["anthropic-skills:frontend-design", "unslop:unslop"] },
    coding: { ownMix: ["dzhng-skills:write-spec"] },
  });
  assert.deepEqual(work.disabled, [{ root: "claude", name: "mine" }]);
  assert.deepEqual(work.plugins, { [FIXTURE_PLUGIN]: false, [INLINE_PLUGIN]: true }, "every installed plugin's switch");
  assert.equal(read(join(PROFILES(h, "work"), ".claude", "CLAUDE.md")), "work rules\n");

  const status = JSON.parse(ok(cli(h, ["status", "--json"])));
  assert.deepEqual(status.rules.profiles.examples, ["minimal"]);
  const shown = preview(h, "minimal");
  assert.ok(!existsSync(PROFILES(h, "minimal")), "neither status nor a preview creates Minimal");
  assert.equal(shown.steps.find((x: { kind: string }) => x.kind === "write").text, "Switch the rule files to the profile minimal");
  assert.deepEqual(planSteps(shown).map((x) => x.kind), ["enable", "disable", "disable", "disable"]);
  assert.ok(shown.notices.includes(`not in this profile, so left as they are: ${FIXTURE_PLUGIN}, ${INLINE_PLUGIN}`), "Minimal names no plugins");

  const npx = npxCalls(h);
  const out = ok(cli(h, ["profile", "use", "minimal"]));
  assert.match(out, /saved current setup as "work"\nactive: minimal/);
  assert.deepEqual(readdirSync(AGENTS(h)), [], "every category is off, so its skills are disabled");
  assert.ok(existsSync(join(h, ".claude", "skills", "mine", "SKILL.md")), "Minimal disables nothing by hand, so the extra disable is undone");
  assert.match(read(join(h, ".claude", "CLAUDE.md")), /core\/AGENTS\.md/, "core rules only");
  assert.doesNotMatch(read(join(h, ".claude", "CLAUDE.md")), /work rules/);
  assert.deepEqual(stackJson(h, "minimal"), JSON.parse(read(join(ROOT, "stack", "profiles", "minimal.json"))), "created from the shipped JSON");
  assert.deepEqual(stackJson(h, "work"), work, "switching away saved work as it was");
  assert.equal(pluginOn(h, FIXTURE_PLUGIN), false, "a plugin Minimal doesn't name is left as it is");
  assert.equal(npxCalls(h), npx);

  const back = ok(cli(h, ["profile", "use", "work"]));
  assert.match(back, /Enable /);
  assert.equal(npxCalls(h), npx, "switching back runs no skills CLI: disables only");
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop", "write-spec"]);
  assert.ok(!existsSync(join(h, ".claude", "skills", "mine")), "the extra disable is back");
  assert.equal(read(join(h, ".claude", "CLAUDE.md")), "work rules\n");
  assert.deepEqual(load(h).categories, { design: { preset: "frontend-design-unslop" }, coding: { ownMix: ["dzhng-skills:write-spec"] } });
  assert.deepEqual(load(h).plugins, { [FIXTURE_PLUGIN]: false, [INLINE_PLUGIN]: true });
  assert.equal(pluginOn(h, FIXTURE_PLUGIN), false);
  assert.match(ok(cli(h, ["stack", "apply"])), /nothing to do/);
});

test("the steps of a switch and a save name every profile and rule file they write", () => {
  const h = home();
  const steps = (...args: string[]): { kind: string; text: string; destructive: boolean }[] => JSON.parse(ok(cli(h, [...args, "--dry-run", "--json"]))).steps;
  const texts = (name: string) => steps("profile", "use", name).filter((x) => x.kind === "backup" || x.kind === "write").map((x) => x.text).slice(1); // after the first backup
  // No profile yet: the setup now is kept as a new one. An example brings hashstack's rules, for every agent.
  assert.deepEqual(texts("minimal"), [
    "Save your current setup as the profile my-setup",
    "Switch the rule files to the profile minimal",
    "Set up hashstack's rules in ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md, ~/.gemini/GEMINI.md",
  ]);
  ok(cli(h, ["profile", "save", "work"]));
  ok(cli(h, ["profile", "new", "spare"]));
  assert.deepEqual(texts("spare"), ["Save your current setup as the profile work", "Switch the rule files to the profile spare"]);
  assert.deepEqual(texts("work"), ["Save your current rule files as the profile work", "Switch the rule files to the profile work"]);
  // Saving over another profile loses what it held; saving the active one, or a new name, doesn't.
  assert.deepEqual(["work", "other", "spare"].map((n) => steps("profile", "save", n)[0].destructive), [false, false, true]);
  assert.match(steps("profile", "save", "spare")[0].text, /replacing what it holds now/);
});

test("a profile switches only the plugins it names that are still installed; one installed later is left alone and named", () => {
  const h = home();
  ok(cli(h, ["plugin", "disable", FIXTURE_PLUGIN, "--yes"]));
  ok(cli(h, ["profile", "save", "work"]));
  // As if work was saved before inline-plugin was installed, and with a plugin that has since been removed.
  const work = stackJson(h, "work");
  delete work.plugins[INLINE_PLUGIN];
  work.plugins["gone@nowhere"] = true;
  writeFileSync(join(PROFILES(h, "work"), "stack.json"), JSON.stringify(work));
  ok(cli(h, ["plugin", "enable", FIXTURE_PLUGIN, "--yes"]));
  ok(cli(h, ["plugin", "disable", INLINE_PLUGIN, "--yes"]));

  const shown = preview(h, "work");
  assert.deepEqual(planSteps(shown), [{ kind: "plugin", text: `Disable the Claude plugin ${FIXTURE_PLUGIN}`, destructive: false }]);
  assert.deepEqual(shown.notices, [`not in this profile, so left as they are: ${INLINE_PLUGIN}`]);
  assert.deepEqual(shown.warnings, ["gone@nowhere is saved in this profile but isn't installed in Claude, so it is skipped"], "a plugin no longer installed is named (D11)");
  ok(cli(h, ["profile", "use", "work"]));
  assert.equal(pluginOn(h, FIXTURE_PLUGIN), false);
  assert.equal(pluginOn(h, INLINE_PLUGIN), false, "left as it was");
  assert.deepEqual(load(h).plugins, { [FIXTURE_PLUGIN]: false });
});

test("switching to a profile that names an uninstalled plugin warns and skips it", () => {
  const h = home();
  ok(cli(h, ["profile", "new", "old", "--empty"]));
  writeFileSync(join(PROFILES(h, "old"), "stack.json"), JSON.stringify({ version: 2, categories: {}, connected: [], disabled: [], plugins: { "gone@nowhere": false, [FIXTURE_PLUGIN]: false }, showAll: {} }));
  const shown = preview(h, "old");
  assert.deepEqual(shown.warnings, ["gone@nowhere is saved in this profile but isn't installed in Claude, so it is skipped"]);
  assert.deepEqual(planSteps(shown), [{ kind: "plugin", text: `Disable the Claude plugin ${FIXTURE_PLUGIN}`, destructive: false }], "the installed one is still switched");
  const out = ok(cli(h, ["profile", "use", "old"]));
  assert.match(out, /warning {2}gone@nowhere is saved in this profile but isn't installed/);
  assert.equal(pluginOn(h, FIXTURE_PLUGIN), false);
  assert.deepEqual(load(h).plugins, { [FIXTURE_PLUGIN]: false }, "the uninstalled one isn't written to config");
});

test("a preset that no longer exists falls back to your own mix with its saved picks, and says so", () => {
  const h = home();
  ok(cli(h, ["profile", "new", "old", "--empty"]));
  writeFileSync(join(PROFILES(h, "old"), "stack.json"), JSON.stringify({
    version: 2, categories: { design: { preset: "retired-preset", picks: ["anthropic-skills:frontend-design"] } }, connected: [], disabled: [], plugins: {}, showAll: {},
  }));
  const shown = preview(h, "old");
  assert.deepEqual(shown.warnings, ["design: the preset retired-preset no longer exists, so its saved skills are kept as your own mix"]);
  assert.deepEqual(planSteps(shown).map((x) => x.kind), ["install"], "the preview shows the download");
  assert.match(planSteps(shown)[0].text, /^Install frontend-design from /);
  const out = ok(cli(h, ["profile", "use", "old"]));
  assert.match(out, /warning {2}design: the preset retired-preset no longer exists/);
  assert.deepEqual(load(h).categories.design, { ownMix: ["anthropic-skills:frontend-design"] });
  assert.ok(existsSync(join(AGENTS(h, "frontend-design"), "SKILL.md")));
});

test("a failed download leaves config on the target and names what's left; using the profile again converges without rewriting either profile", () => {
  const h = home();
  ok(cli(h, ["profile", "save", "base"]));
  ok(cli(h, ["profile", "new", "design", "--empty"]));
  const want = JSON.stringify({
    version: 2, categories: { design: { preset: "frontend-design-unslop", picks: ["anthropic-skills:frontend-design", "unslop:unslop"] } }, connected: [], disabled: [], plugins: {}, showAll: {},
  });
  writeFileSync(join(PROFILES(h, "design"), "stack.json"), want);
  const base = read(join(PROFILES(h, "base"), "stack.json"));

  const r = cli(h, ["profile", "use", "design"], { HASHSTACK_FAKE_FAIL_REPO: "anthropics/skills" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /failed {3}Install frontend-design from anthropics\/skills@c82f95bc9d46: skills add exited 1/);
  assert.match(r.stderr, /not done:\n {2}Install unslop from heydamir\/unslop/);
  assert.match(r.stderr, /`hashstack profile use design` finishes the job/);
  assert.deepEqual(load(h).categories.design, { preset: "frontend-design-unslop" }, "config points at the target");
  assert.equal(JSON.parse(read(join(PROFILES(h), "profiles.json"))).active, "design");
  assert.ok(!existsSync(lockPath(h)), "the writer lock is released");

  ok(cli(h, ["profile", "use", "design"]));
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop"]);
  assert.equal(read(join(PROFILES(h, "design"), "stack.json")), want, "the rerun didn't save over the target");
  assert.equal(read(join(PROFILES(h, "base"), "stack.json")), base, "nor over the profile it left");
  assert.match(ok(cli(h, ["stack", "apply"])), /nothing to do/);
});

test("a profile with rule files only (profile split's) swaps the rules and leaves the stack alone", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const cfg = read(join(h, ".config", "hashstack", "config.json"));
  ok(cli(h, ["profile", "split", "--yes"]));
  assert.equal(read(join(h, ".config", "hashstack", "config.json")), cfg);
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop"]);
  ok(cli(h, ["profile", "new", "blank", "--empty"]));
  assert.match(ok(cli(h, ["profile", "use", "blank"])), /rule files only; your skills stay as they are/);
  assert.equal(read(join(h, ".config", "hashstack", "config.json")), cfg);
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop"]);
});

test("a switch whose release of a hand disable can't run yet finishes it later: using the profile again, or stack apply", () => {
  for (const finish of [["profile", "use", "b", "--yes"], ["stack", "apply", "--yes"]]) {
    const h = home();
    ownSkill(h, "mine");
    ok(cli(h, ["disable", "claude:mine", "--yes"]));
    ok(cli(h, ["profile", "save", "a"]));
    mkdirSync(PROFILES(h, "b"), { recursive: true });
    writeFileSync(join(PROFILES(h, "b"), "stack.json"), JSON.stringify({ version: 2, disabled: [] }));
    // Something else holds the place, so the release can't put the disabled copy back yet.
    ownSkill(h, "mine");
    writeFileSync(join(h, ".claude", "skills", "mine", "SKILL.md"), "---\nname: mine\ndescription: a different copy\n---\n");
    const first = cli(h, ["profile", "use", "b", "--yes"]);
    assert.match(first.stdout, /in place and disabled, and the two copies differ/, first.stdout + first.stderr);
    assert.deepEqual(load(h).disabled, []);
    rmSync(join(h, ".claude", "skills", "mine"), { recursive: true });
    const out = ok(cli(h, finish));
    assert.match(out, /Enable /, `${finish.join(" ")}: ${out}`);
    assert.match(read(join(h, ".claude", "skills", "mine", "SKILL.md")), /my own mine/, finish.join(" "));
    assert.deepEqual(readdirSync(join(h, ".config", "hashstack", "disabled")), [], finish.join(" "));
    assert.match(ok(cli(h, ["stack", "apply", "--yes"])), /nothing to do/, "the release is settled");
  }
});

// A rule-file backup holds ~/.claude/settings.json, and restore never writes it (D10).
const SETTINGS = (h: string) => join(h, ".claude", "settings.json");
const backupNow = (h: string) => {
  ok(cli(h, ["backup"]));
  return ok(cli(h, ["backup", "list"])).trim().split(/\s+/)[0];
};

test("restore leaves ~/.claude/settings.json byte-identical when the backup has it", () => {
  const h = home();
  writeFileSync(SETTINGS(h), '{"then":true}\n');
  const id = backupNow(h);
  assert.equal(read(join(h, ".config", "hashstack", "backups", id, "files", ".claude", "settings.json")), '{"then":true}\n', "still backed up");
  writeFileSync(SETTINGS(h), '{"now":true}\n');
  writeFileSync(join(h, ".claude", "CLAUDE.md"), "changed\n");
  ok(cli(h, ["restore", id, "--yes"]));
  assert.equal(read(join(h, ".claude", "CLAUDE.md")), "work rules\n", "the rule file came back");
  assert.equal(read(SETTINGS(h)), '{"now":true}\n');
});

test("restore leaves ~/.claude/settings.json byte-identical when the backup lacks it and the live file exists", () => {
  const h = home();
  const id = backupNow(h);
  mkdirSync(join(h, ".codex"), { recursive: true });
  writeFileSync(join(h, ".codex", "AGENTS.md"), "new since the backup\n");
  writeFileSync(SETTINGS(h), '{"now":true}\n');
  ok(cli(h, ["restore", id, "--yes"]));
  assert.ok(!existsSync(join(h, ".codex", "AGENTS.md")), "a rule file absent at backup time is removed");
  assert.equal(read(SETTINGS(h)), '{"now":true}\n');
});

test("restore puts back a skills folder that holds links, whatever is there now, and keeps what was added since", () => {
  const h = home();
  const shared = (name: string) => {
    mkdirSync(AGENTS(h, name), { recursive: true });
    writeFileSync(join(AGENTS(h, name), "SKILL.md"), `${name}\n`);
  };
  const live = (name: string) => join(h, ".claude", "skills", name);
  const link = (name: string) => symlinkSync(join("..", "..", ".agents", "skills", name), live(name), "junction");
  ownSkill(h, "mine");
  for (const name of ["same", "gone", "replaced"]) (shared(name), link(name));
  const id = backupNow(h);
  unlinkSync(live("gone"));
  unlinkSync(live("replaced"));
  ownSkill(h, "replaced");
  rmSync(live("mine"), { recursive: true });
  shared("elsewhere");
  symlinkSync(join("..", "..", ".agents", "skills", "elsewhere"), live("mine"), "junction");
  ownSkill(h, "added");
  ok(cli(h, ["restore", id, "--yes"]));
  for (const name of ["same", "gone", "replaced"]) {
    assert.ok(lstatSync(live(name)).isSymbolicLink(), `${name} is a link again`);
    assert.equal(read(join(live(name), "SKILL.md")), `${name}\n`);
  }
  assert.ok(!lstatSync(live("mine")).isSymbolicLink(), "the folder is a folder again");
  assert.match(read(join(live("mine"), "SKILL.md")), /my own mine/);
  assert.equal(read(join(AGENTS(h, "elsewhere"), "SKILL.md")), "elsewhere\n", "nothing was written through the link");
  assert.ok(existsSync(live("added")), "a skill added since stays");
});

for (const kind of ["relative", "absolute"]) {
  test(`a linked rule file (${kind}): a backup and a profile hold its text, and putting it back writes the file the link names`, { skip: process.platform === "win32" }, () => {
    const h = home();
    const rules = join(h, ".claude", "CLAUDE.md");
    const real = join(h, "dotfiles", "CLAUDE.md");
    mkdirSync(join(h, "dotfiles"));
    writeFileSync(real, "my dotfile\n");
    rmSync(rules);
    symlinkSync(kind === "relative" ? join("..", "dotfiles", "CLAUDE.md") : real, rules);

    const id = backupNow(h);
    const held = join(h, ".config", "hashstack", "backups", id, "files", ".claude", "CLAUDE.md");
    assert.ok(lstatSync(held).isFile(), "the backup holds a file, not the link");
    writeFileSync(real, "changed since\n");
    ok(cli(h, ["restore", id, "--yes"]));
    assert.equal(read(real), "my dotfile\n");
    assert.ok(lstatSync(rules).isSymbolicLink(), "the link stays");

    ok(cli(h, ["profile", "save", "work"]));
    ok(cli(h, ["profile", "use", "minimal", "--yes"]));
    assert.notEqual(read(rules), "my dotfile\n");
    ok(cli(h, ["profile", "use", "work", "--yes"]));
    assert.equal(read(rules), "my dotfile\n", "switching back brings the rules back");
  });
}

test("a skills folder that is itself a link is backed up with what it holds", { skip: process.platform === "win32" }, () => {
  const h = home();
  mkdirSync(join(h, "dotfiles", "skills", "mine"), { recursive: true });
  const skill = join(h, "dotfiles", "skills", "mine", "SKILL.md");
  writeFileSync(skill, "then\n");
  symlinkSync(join("..", "dotfiles", "skills"), join(h, ".claude", "skills"));
  const id = backupNow(h);
  writeFileSync(skill, "now\n");
  ok(cli(h, ["restore", id, "--yes"]));
  assert.equal(read(skill), "then\n");
  assert.ok(lstatSync(join(h, ".claude", "skills")).isSymbolicLink(), "the link stays");
});

test("the restore preview lists the exclusion", () => {
  const h = home();
  writeFileSync(SETTINGS(h), '{"then":true}\n');
  const id = backupNow(h);
  mkdirSync(join(h, ".codex"), { recursive: true });
  writeFileSync(join(h, ".codex", "AGENTS.md"), "new since the backup\n");
  const shown = JSON.parse(ok(cli(h, ["restore", id, "--dry-run", "--json"])));
  assert.equal(shown.action, "backup-restore");
  assert.deepEqual(shown.excluded, ["~/.claude/settings.json is backed up but never restored: restore never writes Claude's settings"]);
  assert.deepEqual(shown.steps.map((s: { kind: string; text: string }) => [s.kind, s.text]), [
    ["backup", "Back up 3 rule and settings files to ~/.config/hashstack/backups"],
    ["restore", "Put back ~/.claude/CLAUDE.md from the backup"],
    ["remove", "Remove ~/.codex/AGENTS.md: it didn't exist when the backup was made"],
  ]);
  assert.equal(read(join(h, ".codex", "AGENTS.md")), "new since the backup\n", "a dry run changes nothing");
});
