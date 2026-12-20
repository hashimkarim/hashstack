// The stack commands end to end, against the shipped stack/manifest.json, in
// temp HOMEs, with the fake skills CLI (tests/fixtures/bin/npx.mjs) serving
// synthetic stand-ins for the three repos the Design presets use.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { idOf } from "../src/inventory.ts";
import { lockPath } from "../src/lock.ts";
import { disabledStore } from "../src/disable.ts";
import { checkProjectDir, configPath, load, save } from "../src/stack-config.ts";
import { CLI, ROOT, cliOf, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const AGENTS = (home: string, dir = "") => join(home, ".agents", "skills", dir);
const CLAUDE = (home: string, dir = "") => join(home, ".claude", "skills", dir);
const LOCK = (home: string) => join(home, ".agents", ".skill-lock.json");
const read = (p: string) => readFileSync(p, "utf8");
const exists = (p: string) => lstatSync(p, { throwIfNoEntry: false }) !== undefined;
const json = (p: string) => JSON.parse(read(p));
const lockNames = (home: string) => Object.keys(json(LOCK(home)).skills).sort();
const managedRefs = (home: string) => Object.keys(json(join(home, ".config", "hashstack", "installed.json")).skills).sort();
const disables = (home: string) => (existsSync(disabledStore(home)) ? readdirSync(disabledStore(home)) : []);

/** A temp HOME where Claude is present, so the fake skills CLI links skills into ~/.claude/skills too. */
function home() {
  const h = tempHome();
  mkdirSync(join(h, ".claude"));
  return h;
}
function cli(h: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
  const { node } = fakeBin(["npx"]);
  return spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(h), HASHSTACK_FAKE_LOG: join(h, "fake.log"), ...extra } });
}
const ok = (r: ReturnType<typeof cli>) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
const npxCalls = (h: string) => (existsSync(join(h, "fake.log")) ? read(join(h, "fake.log")).trim().split("\n").length : 0);

/** Installs a skill with the skills CLI directly, as a user would: hashstack doesn't manage it. */
function installByHand(h: string, repo: string, sha: string, name: string) {
  const { node } = fakeBin(["npx"]);
  const r = spawnSync(node, [join(ROOT, "tests", "fixtures", "bin", "npx.mjs"), "-y", "skills@1.11.0", "add", `https://github.com/${repo}/tree/${sha}`, "-g", "-s", name, "-y"], { encoding: "utf8", env: isolatedEnv(h) });
  assert.equal(r.status, 0, r.stderr);
}
const ANTHROPIC = ["anthropics/skills", "c82f95bc9d46711013adb11f692bcd915f559ce0"] as const;
const UNSLOP = ["heydamir/unslop", "896748a3220f50b16070b065941d9abba9e9b4f3"] as const;
const OPEN_DESIGN = ["nexu-io/open-design", "b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b"] as const;

/** Every path, link target and file under a folder, hashed: "changes nothing" means this stays equal. */
function snapshot(dir: string): string {
  const h = createHash("sha256");
  const walk = (p: string, rel: string) => {
    const st = lstatSync(p);
    if (st.isSymbolicLink()) h.update(`L ${rel} ${readlinkSync(p)}\0`);
    else if (st.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), `${rel}/${n}`);
    else h.update(`F ${rel}\0`).update(readFileSync(p));
  };
  walk(dir, "");
  return h.digest("hex");
}

/** Exactly one copy of each skill: in place (with Claude's link) or in the disable store, never both, never neither. */
function oneCopyEach(h: string, dirs: string[]) {
  for (const dir of dirs) {
    const here = exists(join(AGENTS(h, dir), "SKILL.md"));
    const disabled = disables(h).filter((id) => exists(join(disabledStore(h), id, "files", dir, "SKILL.md"))).length;
    assert.equal(Number(here) + disabled, 1, `${dir}: ${Number(here)} in place, ${disabled} disabled`);
  }
}

test("set a preset, pick a skill to make it your own mix, set Off to disable everything, set the preset again to enable offline", () => {
  const h = home();
  const set = ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  assert.match(set, /Install frontend-design from anthropics\/skills@c82f95bc9d46[\s\S]*Install unslop from heydamir\/unslop/);
  assert.ok(existsSync(join(AGENTS(h, "frontend-design"), "SKILL.md")));
  assert.equal(readlinkSync(CLAUDE(h, "unslop")), join("..", "..", ".agents", "skills", "unslop"));
  assert.deepEqual(managedRefs(h), ["anthropic-skills:frontend-design", "unslop:unslop"]);

  ok(cli(h, ["stack", "enable", "design", "open-design:design-brief", "--yes"]));
  const shown = ok(cli(h, ["stack"]));
  assert.match(shown, /design {5}Your own mix: anthropic-skills:frontend-design, unslop:unslop, open-design:design-brief/);
  assert.match(shown, /nothing to do/);
  const state = JSON.parse(ok(cli(h, ["stack", "--json"])));
  assert.equal(state.categories.find((c: { id: string }) => c.id === "design").mode, "ownMix");

  const off = ok(cli(h, ["stack", "set", "design", "off", "--yes"]));
  assert.match(off, /Disable agents:frontend-design/);
  assert.deepEqual(readdirSync(AGENTS(h)), []);
  assert.deepEqual(readdirSync(CLAUDE(h)), [], "Claude's links go with them");
  assert.deepEqual(lockNames(h), [], "their skills lockfile entries are kept in the disable store");
  assert.equal(disables(h).length, 3);
  assert.deepEqual(managedRefs(h), ["anthropic-skills:frontend-design", "open-design:design-brief", "unslop:unslop"], "a disable is not a removal");

  const calls = npxCalls(h);
  const back = ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  assert.match(back, /Enable ~\/.agents\/skills\/frontend-design/);
  assert.equal(npxCalls(h), calls, "enabling runs no skills CLI, so it works offline");
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop"]);
  assert.deepEqual(lockNames(h), ["frontend-design", "unslop"]);
  assert.equal(disables(h).length, 1, "design-brief stays disabled");
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);
});

test("a batch takes enables and disables in one call, and --dry-run --json previews it without saving or touching anything", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const before = snapshot(h);
  const calls = npxCalls(h);
  const file = join(mkdtempSync(join(tmpdir(), "hs-changes-")), "changes.json");
  writeFileSync(file, JSON.stringify({ version: 1, intents: [{ kind: "skill", category: "design", ref: "unslop:unslop", on: false }, { kind: "skill", category: "design", ref: "open-design:design-brief", on: true }] }));
  const draft = ["stack", "apply", "--changes", file];
  const preview = JSON.parse(ok(cli(h, [...draft, "--dry-run", "--json"])));
  assert.deepEqual(preview.steps.map((x: { kind: string }) => x.kind), ["disable", "install"]);
  assert.match(preview.steps[0].text, /^Disable agents:unslop$/);
  assert.match(preview.steps[1].text, /^Install design-brief from nexu-io\/open-design@/);
  assert.deepEqual(preview.warnings, []);
  assert.match(ok(cli(h, [...draft, "--dry-run"])), /dry run: nothing saved or changed/);
  assert.equal(snapshot(h), before, "a dry run saves and changes nothing");
  assert.equal(npxCalls(h), calls);

  ok(cli(h, [...draft, "--yes"]));
  assert.deepEqual(load(h).categories.design, { ownMix: ["anthropic-skills:frontend-design", "open-design:design-brief"] });
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["design-brief", "frontend-design"]);
  assert.deepEqual(JSON.parse(ok(cli(h, ["stack", "apply", "--dry-run", "--json"]))).steps, []);
});

test("stack --json carries each card: presets with checks, sources with credit, licence and needs, and where each skill stands", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const design = () => JSON.parse(ok(cli(h, ["stack", "--json"]))).categories.find((c: { id: string }) => c.id === "design");
  const d = design();
  assert.equal(d.question, "Do you build user interfaces?");
  assert.deepEqual(d.presets.filter((x: { recommended: boolean }) => x.recommended).map((x: { id: string }) => x.id), ["frontend-design-unslop"]);
  assert.ok(d.presets.filter((x: { recommended: boolean }) => !x.recommended).every((x: { check: { note: string } | null }) => x.check?.note), "every other preset has its check note");
  assert.deepEqual(d.sources.slice(0, 2).map((x: { id: string }) => x.id), ["anthropic-skills", "unslop"], "sources in preset order");
  const stitch = d.sources.find((x: { id: string }) => x.id === "stitch");
  assert.match(stitch.requires[0].label, /Stitch MCP server/);
  assert.equal(stitch.requires[0].value, undefined);
  const skill = (id: string, name: string) => design().sources.find((x: { id: string }) => x.id === id).skills.find((x: { name: string }) => x.name === name);
  const fd = skill("anthropic-skills", "frontend-design");
  assert.deepEqual(fd, {
    ref: "anthropic-skills:frontend-design", name: "frontend-design", dir: "frontend-design",
    licence: "Apache-2.0 (per skill)", credit: "Anthropic skills (Apache-2.0) — https://github.com/anthropics/skills", state: "enabled", curated: true,
    id: idOf({ root: "agents", name: "frontend-design" }), description: fd.description, summary: null, tokens: fd.tokens, updateAvailable: null,
    similar: [], installedTwice: [], toggle: [{ kind: "skill", category: "design", ref: "anthropic-skills:frontend-design", on: false }],
  });
  assert.match(fd.description, /design-judgment/, "its own description, from the SKILL.md on disk");
  assert.equal(fd.tokens.exact, true);
  assert.ok(d.sources.every((x: { listing: string }) => x.listing === "notCached"), "no listing is cached");
  assert.equal(skill("stitch", "stitch::generate-design").dir, "stitch-generate-design");
  assert.equal(skill("open-design", "design-brief").state, "notInstalled");
  // Each card skill's switch is the details view's, so a page that adds it reads "In Unsaved changes" there.
  assert.deepEqual(skill("open-design", "design-brief").toggle, [{ kind: "skill", category: "design", ref: "open-design:design-brief", on: true }]);
  for (const ref of ["anthropic-skills:frontend-design", "open-design:design-brief"]) {
    const { toggle } = JSON.parse(ok(cli(h, ["skills", "show", ref, "--json"]))).description;
    assert.deepEqual(skill(ref.split(":")[0], ref.split(":")[1]).toggle, toggle, ref);
  }
  // A chosen skill disabled by hand: only releasing it brings it back, so that is its switch.
  const byHand = join(h, "by-hand.json");
  const id = idOf({ root: "agents", name: "frontend-design" });
  writeFileSync(byHand, JSON.stringify({ version: 1, intents: [{ kind: "disk", id, on: false }] }));
  ok(cli(h, ["stack", "apply", "--changes", byHand, "--yes"]));
  assert.deepEqual(skill("anthropic-skills", "frontend-design").toggle, [{ kind: "disk", id, on: true }]);
  assert.equal(d.listed[0].title, "Open Design app");
  assert.deepEqual(d.pairs, [], "no two design skills share a folder");
  ok(cli(h, ["stack", "set", "design", "off", "--yes"]));
  assert.equal(skill("anthropic-skills", "frontend-design").state, "disabled");
  const hardware = JSON.parse(ok(cli(h, ["stack", "--json"]))).categories.find((c: { id: string }) => c.id === "hardware");
  const manual = hardware.sources.find((x: { kind: string }) => x.kind === "manual");
  assert.equal(manual.id, "embedded-debugger-mcp");
  assert.equal(manual.listing, null, "a manual source has no listing");
  assert.match(manual.url, /^https:\/\//);
  assert.ok(manual.note);
});

test("a card skill, its preset and compare --json report the same tokens", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"])); // installed: exact
  ok(cli(h, ["sources", "stitch", "--all"])); // listed only: an estimate
  type Tokens = { value: number; exact: boolean } | null;
  const design = JSON.parse(ok(cli(h, ["status", "--json"]))).stack.categories.find((c: { id: string }) => c.id === "design");
  const card = new Map<string, Tokens>(design.sources.flatMap((s: { skills?: { ref: string; tokens: Tokens }[] }) => (s.skills ?? []).map((x) => [x.ref, x.tokens])));
  const cmp = JSON.parse(ok(cli(h, ["compare", "design", "--json"])));
  const sum = (all: Tokens[]): Tokens => (all.some((t) => t === null) ? null : { value: all.reduce((n, t) => n + t!.value, 0), exact: all.every((t) => t!.exact) });
  for (const preset of design.presets as { id: string; picks: string[]; tokens: Tokens }[]) {
    assert.deepEqual(preset.tokens, sum(preset.picks.map((r) => card.get(r)!)), `${preset.id}: the preset is the sum of its card skills`);
    const compared = cmp.presets.find((x: { id: string }) => x.id === preset.id);
    assert.deepEqual(compared.tokens, preset.tokens, `${preset.id}: compare says the same`);
    for (const x of compared.skills as { ref: string; tokens: Tokens }[]) assert.deepEqual(x.tokens, card.get(x.ref), x.ref);
  }
  const byId = (id: string) => design.presets.find((x: { id: string }) => x.id === id).tokens;
  assert.equal(byId("frontend-design-unslop").exact, true);
  assert.equal(byId("stitch").exact, false);
  assert.equal(byId("astryx"), null, "a source with no listing cached has no figure");
});

test("without a terminal and without --yes, set, pick, apply and manage change nothing", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  writeFileSync(configPath(h), read(configPath(h)).replace("frontend-design-unslop", "open-design")); // so apply has work to do
  installByHand(h, ...OPEN_DESIGN, "design-brief"); // so manage has something to manage
  const before = snapshot(h);
  const calls = npxCalls(h);
  for (const args of [["stack", "set", "design", "off"], ["stack", "disable", "design", "open-design:design-brief"], ["stack", "apply"], ["stack", "manage", "agents:design-brief"]]) {
    const r = ok(cli(h, args));
    assert.match(r, /no terminal; rerun with --yes/, args.join(" "));
  }
  assert.equal(npxCalls(h), calls);
  assert.equal(snapshot(h), before);
});

test("a failure mid-apply keeps the saved choice, names what's left, and a rerun converges", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "open-design", "--yes"]));
  const r = cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"], { HASHSTACK_FAKE_FAIL_REPO: "anthropics/skills" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Disable agents:design-brief\nDisable agents:reference-design-contract\nInstall frontend-design/);
  assert.match(r.stderr, /failed {3}Install frontend-design from anthropics\/skills@c82f95bc9d46: skills add exited 1/);
  assert.match(r.stderr, /not done:\n {2}Install unslop from heydamir\/unslop/);
  assert.match(r.stderr, /stack apply` finishes the job/);
  assert.deepEqual(load(h).categories.design, { preset: "frontend-design-unslop" }, "the choice was saved before applying");
  assert.ok(!managedRefs(h).includes("anthropic-skills:frontend-design"), "a skill that didn't land isn't recorded");
  assert.ok(!existsSync(lockPath(h)), "the writer lock is released");

  const again = ok(cli(h, ["stack", "apply", "--yes"]));
  assert.match(again, /Install frontend-design[\s\S]*Install unslop/);
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop"]);
  assert.match(ok(cli(h, ["stack", "apply"])), /nothing to do/);
});

test("a second writer is refused by the lock and changes nothing", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  writeFileSync(configPath(h), read(configPath(h)).replace("frontend-design-unslop", "open-design"));
  writeFileSync(lockPath(h), JSON.stringify({ pid: process.pid, command: "stack apply", startedAt: "now" }));
  const before = snapshot(h);
  for (const args of [["stack", "apply", "--yes"], ["stack", "set", "design", "off", "--yes"]]) {
    const r = cli(h, args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, /busy: another hashstack is writing: stack apply/);
  }
  assert.equal(snapshot(h), before);
});

test("kill test: a process killed after an install lands, before it would be recorded, is finished by a rerun", () => {
  const h = home();
  const killed = cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"], { HASHSTACK_FAKE_KILL_PARENT: "1" });
  assert.equal(killed.signal, "SIGKILL");
  assert.ok(existsSync(join(AGENTS(h, "frontend-design"), "SKILL.md")), "the first install landed");
  const stale = cli(h, ["stack", "apply", "--yes"]);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /no longer running.*delete .*writer\.lock/s, "the dead process's lock is reported, not taken over");
  rmSync(lockPath(h));

  const rerun = ok(cli(h, ["stack", "apply", "--yes"]));
  assert.doesNotMatch(rerun, /present, not managed/, "the killed install still belongs to hashstack");
  assert.doesNotMatch(rerun, /Install frontend-design/);
  assert.match(rerun, /Install unslop/);
  assert.deepEqual(managedRefs(h), ["anthropic-skills:frontend-design", "unslop:unslop"]);
  oneCopyEach(h, ["frontend-design", "unslop"]);
  assert.match(ok(cli(h, ["stack", "apply"])), /nothing to do/);
});

/** Runs disable or enable in a child that SIGKILLs itself the moment the folder has moved, before the rest of the records change. */
function killAfterMove(h: string, call: string) {
  const code = `
    import { renameSync } from "node:fs";
    import { disable, enable } from ${JSON.stringify(join(ROOT, "src", "disable.ts"))};
    const io = { rename: (a, b) => { renameSync(a, b); process.kill(process.pid, "SIGKILL"); } };
    const env = process.env;
    ${call};`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: isolatedEnv(h) });
  assert.equal(r.signal, "SIGKILL", r.stderr);
}

test("kill test: killed between a disable's move and its link and lockfile updates, or an enable's move and its record, a rerun converges with one copy of every skill", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const cfg = load(h);
  save(h, { ...cfg, categories: { design: "off" } });
  killAfterMove(h, `disable(${JSON.stringify(h)}, { root: "agents", name: "frontend-design" }, env, io)`);
  assert.ok(exists(CLAUDE(h, "frontend-design")), "Claude's link was still there when the process died");
  assert.ok(lockNames(h).includes("frontend-design"), "so was the lockfile entry");
  oneCopyEach(h, ["frontend-design", "unslop"]);

  const disabled = ok(cli(h, ["stack", "apply", "--yes"]));
  assert.match(disabled, /Disable agents:frontend-design\nDisable agents:unslop/);
  assert.ok(!exists(CLAUDE(h, "frontend-design")));
  assert.deepEqual(lockNames(h), []);
  oneCopyEach(h, ["frontend-design", "unslop"]);
  assert.match(ok(cli(h, ["stack", "apply"])), /nothing to do/);

  save(h, cfg);
  killAfterMove(h, `enable(${JSON.stringify(h)}, ${JSON.stringify(idOf({ root: "agents", name: "unslop" }))}, env, io)`);
  assert.ok(existsSync(join(AGENTS(h, "unslop"), "SKILL.md")), "the folder was back when the process died");
  assert.ok(existsSync(join(disabledStore(h), idOf({ root: "agents", name: "unslop" }), "meta.json")), "its disable record wasn't");
  oneCopyEach(h, ["frontend-design", "unslop"]);

  const back = ok(cli(h, ["stack", "apply", "--yes"]));
  assert.match(back, /Enable ~\/.agents\/skills\/frontend-design\nEnable ~\/.agents\/skills\/unslop/);
  assert.equal(readlinkSync(CLAUDE(h, "unslop")), join("..", "..", ".agents", "skills", "unslop"));
  assert.deepEqual(lockNames(h), ["frontend-design", "unslop"]);
  assert.deepEqual(disables(h), []);
  oneCopyEach(h, ["frontend-design", "unslop"]);
  assert.match(ok(cli(h, ["stack", "apply"])), /nothing to do/);
});

test("a skill already on disk is present, not managed: never installed over or disabled, until it is managed", () => {
  const h = home();
  installByHand(h, ...ANTHROPIC, "frontend-design");
  const theirs = snapshot(AGENTS(h, "frontend-design"));

  const set = ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const id = idOf({ root: "agents", name: "frontend-design" });
  assert.match(set, new RegExp(`anthropic-skills:frontend-design is installed outside hashstack .*hashstack stack manage ${id}`));
  assert.doesNotMatch(set, /Install frontend-design/);
  const card = (s: string) => JSON.parse(s).categories.find((c: { id: string }) => c.id === "design").sources.find((x: { id: string }) => x.id === "anthropic-skills").skills[0];
  assert.equal(card(ok(cli(h, ["stack", "--json"]))).state, "outsideHashstack", "the panel shows it as someone else's");
  assert.match(ok(cli(h, ["stack", "set", "design", "off", "--yes"])), /Disable agents:unslop\n/);
  assert.equal(snapshot(AGENTS(h, "frontend-design")), theirs, "off disables only what hashstack installed");

  const managed = ok(cli(h, ["stack", "manage", id, "--yes"]));
  assert.match(managed, /managed ~\/.agents\/skills\/frontend-design as anthropic-skills:frontend-design/);
  assert.match(ok(cli(h, ["stack", "apply", "--yes"])), /Disable agents:frontend-design/);
  assert.ok(!exists(AGENTS(h, "frontend-design")));
  const refused = cli(h, ["stack", "manage", "agents:nothing-here", "--yes"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /no skill folder/);
  mkdirSync(AGENTS(h, "by-hand"), { recursive: true });
  writeFileSync(join(AGENTS(h, "by-hand"), "SKILL.md"), "---\nname: by-hand\ndescription: Copied here by hand.\n---\n");
  const unknown = cli(h, ["stack", "manage", "agents:by-hand", "--yes"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /the skills lockfile doesn't say which commit ~\/\.agents\/skills\/by-hand came from/);
});

test("a disabled skill that comes back is disabled again when identical, and shown with its disabled copy when not", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["stack", "set", "design", "off", "--yes"]));
  installByHand(h, ...ANTHROPIC, "frontend-design");
  installByHand(h, ...UNSLOP, "unslop");
  writeFileSync(join(AGENTS(h, "unslop"), "SKILL.md"), "---\nname: unslop\ndescription: edited since\n---\n");

  const r = ok(cli(h, ["stack", "apply", "--yes"]));
  assert.match(r, /warning {2}agents:unslop is in place and disabled, and the two copies differ/);
  assert.match(r, /Disable agents:frontend-design/);
  assert.ok(!exists(AGENTS(h, "frontend-design")));
  assert.deepEqual(lockNames(h), ["unslop"]);
  assert.match(read(join(AGENTS(h, "unslop"), "SKILL.md")), /edited since/, "the different copy is left for the user");
  oneCopyEach(h, ["frontend-design"]);
});

test("status --json carries stack and no bundles, and reports an unreadable disable instead of failing", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  mkdirSync(join(disabledStore(h), "0123456789ab"), { recursive: true });
  writeFileSync(join(disabledStore(h), "0123456789ab", "meta.json"), "{ not json");
  mkdirSync(join(disabledStore(h), "ba9876543210"), { recursive: true });
  writeFileSync(join(disabledStore(h), "ba9876543210", "meta.json"), JSON.stringify({ disabledId: "ba9876543210", key: {} }));
  const s = JSON.parse(ok(cli(h, ["status", "--json"])));
  assert.equal(s.bundles, undefined, "the bundle model is gone");
  assert.equal(s.setup.done, true, "a category that is on counts as set up");
  const design = s.stack.categories.find((c: { id: string }) => c.id === "design");
  assert.deepEqual(design.mode, { preset: "frontend-design-unslop" });
  assert.deepEqual(design.picks, ["anthropic-skills:frontend-design", "unslop:unslop"]);
  assert.deepEqual(s.stack.plan.steps, []);
  assert.match(s.stack.notices[0], /0123456789ab\/meta\.json can't be read/);
  assert.match(s.stack.notices[1], /ba9876543210\/meta\.json can't be read \(not a disabled record\)/);
  assert.match(ok(cli(h, ["status"])), /note: .*0123456789ab\/meta\.json can't be read/);
});

test("a config without version 3 reads as empty with one notice, and the first save drops its old fields", () => {
  const h = home();
  mkdirSync(dirname(configPath(h)), { recursive: true });
  const old = { enabled: ["coding"], connected: ["themespace"], setupDone: true, categories: { design: { preset: "stitch" } } };
  writeFileSync(configPath(h), JSON.stringify(old));
  assert.deepEqual(load(h).categories, {}, "no migration: nothing of it counts");
  assert.deepEqual(load(h).connected, []);
  const s = JSON.parse(ok(cli(h, ["status", "--json"])));
  assert.equal(s.setup.done, false);
  assert.ok(s.stack.categories.every((c: { mode: string }) => c.mode === "off"));
  assert.equal(s.connectors.find((c: { name: string }) => c.name === "themespace").on, false);
  assert.match(s.stack.notices[0], /config\.json is older than version 3 \(it has no "version": 3\), so it reads as empty/);
  assert.equal(ok(cli(h, ["status"])).match(/older than version 3/g)?.length, 1, "status says so once");
  assert.ok(!existsSync(AGENTS(h)), "nothing was installed from it");

  ok(cli(h, ["init", "--done"]));
  assert.deepEqual(json(configPath(h)), { version: 3, setupDone: true, connected: [], categories: {}, disabled: [], plugins: {}, projects: [] });
  assert.doesNotMatch(ok(cli(h, ["status"])), /older hashstack/);
});

test("connect installs a connector's skills through the plan, disconnect disables them, and a manual connector only prints its steps", () => {
  const h = home();
  const preview = JSON.parse(ok(cli(h, ["connector", "on", "android-agent-lab", "--dry-run", "--json"])));
  assert.deepEqual(preview.steps.map((x: { kind: string }) => x.kind), ["install"]);
  assert.match(preview.steps[0].text, /^Install adb-coordination, android-agent-lab-projects from /);
  assert.equal(npxCalls(h), 0);
  const on = ok(cli(h, ["connector", "on", "android-agent-lab", "--yes"]));
  assert.match(on, /Install adb-coordination, android-agent-lab-projects from hashimkarim\/android-agent-lab@79b6d844096e/);
  assert.deepEqual(load(h).connected, ["android-agent-lab"]);
  assert.deepEqual(managedRefs(h), ["android-agent-lab:adb-coordination", "android-agent-lab:android-agent-lab-projects"]);
  const owners = JSON.parse(ok(cli(h, ["skills", "--json"]))).map((r: { owner: unknown }) => r.owner);
  assert.deepEqual(owners, [{ kind: "connector", connector: "android-agent-lab" }, { kind: "connector", connector: "android-agent-lab" }]);
  const s = JSON.parse(ok(cli(h, ["status", "--json"])));
  const aal = s.connectors.find((c: { name: string }) => c.name === "android-agent-lab");
  assert.equal(aal.on, true);
  assert.deepEqual(aal.source.skills.map((x: { state: string }) => x.state), ["enabled", "enabled"]);

  const off = ok(cli(h, ["connector", "off", "android-agent-lab", "--yes"]));
  assert.match(off, /Disable agents:adb-coordination/);
  assert.deepEqual(readdirSync(AGENTS(h)), []);
  assert.deepEqual(load(h).connected, []);

  const manual = ok(cli(h, ["connector", "on", "themespace", "--yes"]));
  assert.match(manual, /Set up by hand: themespace: Design or remix a theme/);
  assert.deepEqual(load(h).connected, ["themespace"]);
  assert.match(ok(cli(h, ["connector", "off", "themespace", "--yes"])), /Set up by hand: themespace: no longer selected; remove it the way you installed it/);
  const unknown = cli(h, ["connector", "on", "nope", "--yes"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown connector: nope/);
});

test("update applies the categories that are set", () => {
  const h = home();
  save(h, { categories: { design: { preset: "frontend-design-unslop" } }, showAll: {}, disabled: [], plugins: {}, projects: [] });
  // A pull that succeeds, by the fake git: the real one would reach this checkout's origin.
  const git = fakeBin(["npx", "git"]);
  const r = ok(spawnSync(git.node, [CLI, "update", "--yes"], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(h, { prepend: git.dir }), HASHSTACK_FAKE_LOG: join(h, "fake.log"), HASHSTACK_FAKE_GIT_PULL: "1" } }));
  assert.match(r, /Install frontend-design/);
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop"]);
});

test("unknown categories, presets and refs are refused before anything is saved", () => {
  const h = home();
  for (const [args, msg] of [
    [["stack", "set", "nope", "x"], /unknown category: nope/],
    [["stack", "set", "design", "nope"], /design has no preset nope\. Presets: frontend-design-unslop, /],
    [["stack", "set", "release", "nope"], /release has no preset nope\. Presets: ci-optimization, off$/m],
    [["stack", "enable", "design", "nope:x"], /nope:x isn't offered/],
    [["stack", "enable", "design"], /usage: hashstack stack enable design <source:skill>…$/m],
    [["stack", "frobnicate"], /usage: hashstack stack/],
  ] as const) {
    const r = cli(h, [...args, "--yes"]);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, msg);
  }
  assert.ok(!existsSync(configPath(h)));
});

test("checkProjectDir accepts only an absolute path to a real folder that isn't HOME or a root, and stored projects that fail it are skipped with a notice", () => {
  const h = tempHome();
  const project = mkdtempSync(join(tmpdir(), "hs-project-"));
  const linked = join(h, "linked");
  symlinkSync(project, linked);
  assert.equal(checkProjectDir(h, project), project);
  assert.equal(checkProjectDir(h, linked), project, "the real path is returned");
  writeFileSync(join(project, "file"), "");
  for (const [dir, msg] of [["relative/path", /absolute/], [join(project, "missing"), /isn't a folder/], [join(project, "file"), /isn't a folder/], [h, /home folder/], ["/", /filesystem root/]] as const) {
    assert.throws(() => checkProjectDir(h, dir), msg, dir);
  }
  save(h, { ...load(h), projects: [project, join(project, "missing")] });
  const s = JSON.parse(ok(cli(h, ["stack", "--json"])));
  assert.equal(s.notices.length, 1);
  assert.match(s.notices[0], /missing isn't a folder; skipped/);
});

test("a project folder in config is listed by skills, and its skills disable and enable by id", () => {
  const h = tempHome();
  const project = mkdtempSync(join(tmpdir(), "hs-project-"));
  mkdirSync(join(project, ".agents", "skills", "local"), { recursive: true });
  writeFileSync(join(project, ".agents", "skills", "local", "SKILL.md"), "---\nname: local\ndescription: a project skill\n---\n");
  save(h, { ...load(h), projects: [project] });
  const rows = JSON.parse(ok(cli(h, ["skills", "--json"]))) as { id: string; name: string; where: { scope: unknown } }[];
  const local = rows.find((r) => r.name === "local");
  assert.deepEqual(local?.where.scope, { project, projectDisplay: project }, "a project outside HOME shows as itself");
  ok(cli(h, ["disable", local!.id, "--yes"]));
  assert.ok(!existsSync(join(project, ".agents", "skills", "local")));
  ok(cli(h, ["enable", local!.id, "--yes"]));
  assert.ok(existsSync(join(project, ".agents", "skills", "local", "SKILL.md")));
});

test("an explicit disable is kept in config, so stack apply doesn't undo it; enable forgets it", () => {
  const home = tempHome("installed");
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
  assert.equal(cli("disable", "agents:alpha-one", "--yes").status, 0);
  const disabled = () => JSON.parse(readFileSync(join(home, ".config", "hashstack", "config.json"), "utf8")).disabled;
  assert.deepEqual(disabled(), [{ root: "agents", name: "alpha-one" }]);
  assert.equal(cli("enable", "agents:alpha-one", "--yes").status, 0);
  assert.deepEqual(disabled(), []);
});

test("enabling a project skill only puts it back in the project: no category is ticked and nothing is installed globally", () => {
  const h = home();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "hs-project-")));
  ok(cli(h, ["try", "scraping", "scrapling", "--project", project, "--yes"]));
  const id = idOf({ project, root: "agents", name: "scrapling-official" });
  ok(cli(h, ["disable", id, "--yes"]));
  const calls = npxCalls(h);
  const out = ok(cli(h, ["enable", id, "--yes"]));
  assert.ok(existsSync(join(project, ".agents", "skills", "scrapling-official", "SKILL.md")), out);
  assert.deepEqual(load(h).categories, {}, "a global category was ticked");
  assert.equal(npxCalls(h), calls, "enable ran the skills CLI");
  assert.ok(!exists(AGENTS(h, "scrapling-official")), "the skill was installed globally");
  assert.deepEqual(disables(h), []);
});

test("disabling a skill picked in two categories unticks it in both, so it is disabled", () => {
  const h = home();
  ok(cli(h, ["stack", "enable", "design", "anthropic-skills:frontend-design", "--yes"]));
  save(h, { ...load(h), categories: { ...load(h).categories, coding: { ownMix: ["anthropic-skills:frontend-design"] } } });
  assert.match(ok(cli(h, ["stack", "apply", "--yes"])), /nothing to do/);
  const out = ok(cli(h, ["disable", "agents:frontend-design", "--yes"]));
  assert.match(out, /1\. Disable anthropic-skills:frontend-design in Design\n/);
  assert.match(out, /2\. Disable anthropic-skills:frontend-design in Coding/);
  assert.deepEqual(load(h).categories, { design: { ownMix: [] }, coding: { ownMix: [] } });
  assert.ok(!exists(AGENTS(h, "frontend-design")), "the skill is still in place");
  assert.equal(disables(h).length, 1);
});

test("two picks that share a folder, both turned off: deleting the slot's disabled copy, as the warning says, keeps the one in place", () => {
  const h = home();
  ok(cli(h, ["sources", "open-design", "--all"]));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["stack", "enable", "design", "open-design:frontend-design", "--yes"])); // Anthropic's is disabled in the folder's slot
  const off = ok(cli(h, ["stack", "set", "design", "off", "--yes"]));
  const disabledId = /hashstack remove ([0-9a-f]{12})/.exec(off)?.[1];
  assert.ok(disabledId, off);
  const del = cli(h, ["remove", disabledId, "--yes"]);
  assert.equal(del.status, 0, del.stdout + del.stderr);
  assert.match(del.stdout, /removed/);
  assert.ok(exists(join(AGENTS(h, "frontend-design"), "SKILL.md")), "the pick in place went with the remove");
  assert.equal(json(LOCK(h)).skills["frontend-design"].source, "nexu-io/open-design");
});

test("disabling a category pick that a connected connector also selects is refused, since unticking it wouldn't disable it", () => {
  const h = home();
  ok(cli(h, ["connector", "on", "android-agent-lab", "--yes"]));
  save(h, { ...load(h), categories: { coding: { ownMix: ["android-agent-lab:adb-coordination"] } } }); // written by hand: the pick is ignored, but it still names the skill
  const r = cli(h, ["disable", "agents:adb-coordination", "--yes"]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /comes with the connector android-agent-lab too.*turn off android-agent-lab first/);
  // Its locked switch in a list gives that same reason.
  const row = JSON.parse(ok(cli(h, ["skills", "--json"]))).find((x: { name: string }) => x.name === "adb-coordination");
  assert.deepEqual(row.toggle, []);
  assert.ok(row.disableRefused && r.stderr.includes(row.disableRefused), `${row.disableRefused} | ${r.stderr}`);
  assert.ok(ok(cli(h, ["skills"])).includes(row.disableRefused), "skills prints the reason too");
  assert.ok(exists(join(AGENTS(h, "adb-coordination"), "SKILL.md")));
  assert.deepEqual(load(h).categories, { coding: { ownMix: ["android-agent-lab:adb-coordination"] } }, "config changed");
});

test("a same-folder pair marks both skills and offers keep-this-one", () => {
  const h = home();
  ok(cli(h, ["sources", "open-design", "--all"]));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  // Pick open-design:frontend-design in Design too (show-all pick): Design's card now has both frontend-design refs.
  ok(cli(h, ["stack", "enable", "design", "open-design:frontend-design", "--yes"]));
  const view = JSON.parse(ok(cli(h, ["status", "--json"]))).stack;
  const design = view.categories.find((c: { id: string }) => c.id === "design");
  assert.equal(design.pairs.length, 1);
  const pair = design.pairs[0];
  assert.deepEqual(pair.refs, ["anthropic-skills:frontend-design", "open-design:frontend-design"]);
  assert.equal(pair.label, "These two can't both be on");
  assert.deepEqual(pair.keep["anthropic-skills:frontend-design"], {
    action: "changes-apply",
    body: { intents: [{ kind: "skill", category: "design", ref: "open-design:frontend-design", on: false }] },
    label: "Keep this one",
  });
  assert.deepEqual(pair.keep["open-design:frontend-design"], {
    action: "changes-apply",
    body: { intents: [{ kind: "skill", category: "design", ref: "anthropic-skills:frontend-design", on: false }] },
    label: "Keep this one",
  });

  // Cross-category conflict: picking both across Design and Coding produces a ConflictView with a runnable fix.
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["stack", "enable", "coding", "open-design:frontend-design", "--yes"]));
  const both = JSON.parse(ok(cli(h, ["status", "--json"]))).stack;
  assert.equal(both.conflicts.length, 1);
  const conflict = both.conflicts[0];
  assert.equal(conflict.kind, "samePlace");
  assert.equal(conflict.label, "These two can't both be on");
  assert.deepEqual(conflict.refs, ["anthropic-skills:frontend-design", "open-design:frontend-design"]);
  assert.deepEqual(conflict.fix, {
    action: "changes-apply",
    body: { intents: [{ kind: "skill", category: "coding", ref: "open-design:frontend-design", on: false }] },
    label: "Keep anthropic-skills:frontend-design",
  });
  // `stack` text prints the indicator under the category.
  const text = ok(cli(h, ["stack"]));
  assert.match(text, /These two can't both be on: anthropic-skills:frontend-design \+ open-design:frontend-design \(Keep anthropic-skills:frontend-design\)/);
  // Applying the fix clears the conflict.
  const { node } = fakeBin(["npx"]);
  const fixed = spawnSync(node, [CLI, "stack", "apply", "--changes", "-", "--yes"], {
    cwd: ROOT, encoding: "utf8", env: isolatedEnv(h), input: JSON.stringify({ version: 1, ...conflict.fix.body }),
  });
  assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
  assert.deepEqual(JSON.parse(ok(cli(h, ["status", "--json"]))).stack.conflicts, []);
});

test("installed twice lists both row ids", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  // Add an independent second copy of frontend-design in ~/.claude/skills.
  const extra = join(h, ".claude", "skills", "frontend-design");
  rmSync(extra, { recursive: true, force: true });
  mkdirSync(extra, { recursive: true });
  writeFileSync(join(extra, "SKILL.md"), "---\nname: frontend-design\ndescription: A second independent copy.\n---\n\nbody\n");
  const status = JSON.parse(ok(cli(h, ["status", "--json"])));
  const design = status.stack.categories.find((c: { id: string }) => c.id === "design");
  const fd = design.sources.find((s: { id: string }) => s.id === "anthropic-skills").skills.find((s: { name: string }) => s.name === "frontend-design");
  assert.deepEqual(
    [...fd.installedTwice].sort(),
    [idOf({ root: "agents", name: "frontend-design" }), idOf({ root: "claude", name: "frontend-design" })].sort(),
  );
  assert.match(ok(cli(h, ["stack"])), /anthropic-skills:frontend-design: Installed twice/);
});

test("a source only category.sources lists, that no preset picks, has its card and switches, and one switch or Enable all installs from it", () => {
  // A copy of the package whose Coding workflow lists thesis-skills, with nothing else offering it.
  const root = mkdtempSync(join(tmpdir(), "hs-package-"));
  for (const part of ["package.json", "src", "stack", "core"]) cpSync(join(ROOT, part), join(root, part), { recursive: true });
  const file = join(root, "stack", "manifest.json");
  const manifest = json(file);
  delete manifest.categories.academic;
  manifest.categories.coding.sources.push("thesis-skills");
  writeFileSync(file, JSON.stringify(manifest));
  const h = home();
  const copy = cliOf(root);
  const run = (args: string[]) => ok(spawnSync(fakeBin(["npx"]).node, [copy.cli, ...args], { cwd: root, encoding: "utf8", env: { ...isolatedEnv(h), ...copy.env } }));
  const coding = () => JSON.parse(run(["stack", "--json"])).categories.find((c: { id: string }) => c.id === "coding");
  const source = () => coding().sources.find((x: { id: string }) => x.id === "thesis-skills");
  const apply = (intent: object) => {
    writeFileSync(join(h, "changes.json"), JSON.stringify({ version: 1, intents: [intent] }));
    run(["stack", "apply", "--changes", join(h, "changes.json"), "--yes"]);
  };
  const names = manifest.sources["thesis-skills"].offer.map((o: { name: string }) => o.name);

  assert.ok(coding().presets.every((x: { picks: string[] }) => !x.picks.some((r) => r.startsWith("thesis-skills:"))), "no preset picks from it");
  assert.deepEqual(source().skills.map((x: { name: string }) => x.name), names);
  const on = { kind: "skill", category: "coding", ref: "thesis-skills:thesis-writing", on: true };
  const writing = () => source().skills.find((x: { ref: string }) => x.ref === on.ref);
  assert.deepEqual(writing().toggle, [on]);

  apply(writing().toggle[0]);
  assert.deepEqual(coding().mode, "ownMix");
  assert.deepEqual([writing().state, writing().toggle], ["enabled", [{ ...on, on: false }]]);
  assert.deepEqual(readdirSync(AGENTS(h)), ["thesis-writing"]);

  apply({ kind: "source", category: "coding", source: "thesis-skills", on: true });
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), [...names].sort());
  apply({ kind: "source", category: "coding", source: "thesis-skills", on: false });
  assert.ok(source().skills.every((x: { state: string }) => x.state === "disabled"));
});
