// specs/requirement-installs.md: hashstack installs the programs a chosen
// skill needs, as a previewed step. Against the shipped manifest, in temp
// HOMEs whose PATH holds only the fakes (tests/fixtures/bin/npm.mjs and
// uv.mjs, which "install" by writing a fake program into ~/.local/bin), so
// no real npm or uv can ever be found.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { adapters, apply, type ToolOp } from "../src/apply.ts";
import type { Installable } from "../src/contract.ts";
import { health } from "../src/health.ts";
import { idOf, NO_PLUGINS } from "../src/inventory.ts";
import { recordKey } from "../src/plan.ts";
import { spawnRunner, type Runner } from "../src/run.ts";
import { EMPTY, type StackConfig } from "../src/stack-config.ts";
import { loadManifest } from "../src/stack-files.ts";
import { planOf, readState, toolOps, type StackRead } from "../src/stack-state.ts";
import { WORDS } from "../src/words.ts";
import { CLI, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const manifest = loadManifest(ROOT);
const recipe = (source: string, label: string): Installable => {
  const r = manifest.sources[source].requires?.find((x) => x.label === label);
  assert.ok(r?.install && typeof r.check === "object", `${source} has the recipe ${label}`);
  return r as Installable;
};
const ASTRYX = recipe("astryx", "The Astryx CLI");
const SCRAPLING = recipe("scrapling", "The Scrapling CLI");
const toolOp = (source: string, requirement: Installable): ToolOp => ({ op: "tool", source, requirement });
const choose = (categories: StackConfig["categories"]): StackConfig => ({ ...EMPTY, categories });

/**
 * A temp HOME and a PATH of the fakes (`managers`), `dirname` (their launcher
 * needs it) and ~/.local/bin, where the fakes install: an entry under home,
 * so a missing program reads `notFound`, not the desktop-PATH `cantCheck`.
 */
function machine(managers: string[] = ["npm", "uv"]) {
  const home = realpathSync(tempHome());
  const fake = fakeBin(managers);
  const tools = join(fake.dir, "tools");
  mkdirSync(tools);
  const dirname = ["/usr/bin/dirname", "/bin/dirname"].find((p) => existsSync(p));
  if (dirname) symlinkSync(dirname, join(tools, "dirname"));
  const bin = join(home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  const log = join(home, "fake.log");
  const envOf = (path: string[]) => ({ ...isolatedEnv(home, { only: path.join(delimiter) }), HASHSTACK_FAKE_LOG: log, HASHSTACK_FAKE_INSTALL_DIR: bin });
  const env = envOf([fake.dir, tools, bin]);
  /** The same PATH without ~/.local/bin, as a desktop session may give an app. */
  const desktop = envOf([fake.dir, tools]);
  return { home, node: fake.node, bin, env, desktop, calls: (): string[][] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l).argv) : []) };
}
/** A fake program already on PATH. */
function put(bin: string, name: string) {
  if (process.platform === "win32") writeFileSync(join(bin, `${name}.cmd`), "@echo ok\r\n");
  else writeFileSync(join(bin, name), "#!/bin/sh\necho ok\n", { mode: 0o755 });
}
const noProbe: Runner = () => assert.fail("no version probe should run");

// ---------------------------------------------------------------- planning (src/stack-state.ts)

test("an install step is planned for a source in use whose program isn't found and whose package manager is on PATH", () => {
  const m = machine();
  const read = (cfg: StackConfig) => readState({ home: m.home, root: ROOT, env: m.env }, cfg);
  assert.deepEqual(toolOps(read(choose({ design: { preset: "astryx" } })), { run: noProbe }), [toolOp("astryx", ASTRYX)]);
  // Scrapling's Python requirement has no recipe, so only its CLI is installed, and nothing is probed.
  assert.deepEqual(toolOps(read(choose({ scraping: { preset: "scrapling" } })), { run: noProbe }), [toolOp("scrapling", SCRAPLING)]);
  // planOf hands them to the plan, after the skill install.
  const ops = planOf(read(choose({ design: { preset: "astryx" } })), [], { run: noProbe }).ops;
  assert.deepEqual(ops.map((o) => o.op), ["install", "tool"]);

  assert.deepEqual(toolOps(read(EMPTY), { run: noProbe }), [], "not in use: nothing to install");
  put(m.bin, "astryx");
  assert.deepEqual(toolOps(read(choose({ design: { preset: "astryx" } })), { run: noProbe }), [], "found: an apply after a successful install plans nothing");
});

test("no install step without the package manager, or when the need can't be checked", () => {
  const cfg = choose({ design: { preset: "astryx" }, scraping: { preset: "scrapling" } });
  const noNpm = machine(["uv"]);
  assert.deepEqual(toolOps(readState({ home: noNpm.home, root: ROOT, env: noNpm.env }, cfg), { run: noProbe }).map((o) => o.source), ["scrapling"]);
  // A desktop PATH (nothing under home) reads cantCheck: a PATH that can't see your tools mustn't reinstall them.
  const m = machine();
  assert.deepEqual(toolOps(readState({ home: m.home, root: ROOT, env: m.desktop }, cfg), { run: noProbe }), []);
});

// ---------------------------------------------------------------- running (src/apply.ts)

test("the npm recipe runs npm install -g with the exact package, then the need reads met", () => {
  const m = machine();
  adapters(m.home, { ...m.env, HASHSTACK_FAKE_INSTALL_BIN: "astryx" }, spawnRunner, NO_PLUGINS).tool(toolOp("astryx", ASTRYX));
  assert.deepEqual(m.calls(), [["npm", "install", "-g", "@astryxdesign/cli@0.7.29"]]);
});

test("the uv recipe runs uv tool install, then each follow-up with the installed program", () => {
  const m = machine();
  adapters(m.home, { ...m.env, HASHSTACK_FAKE_INSTALL_BIN: "scrapling" }, spawnRunner, NO_PLUGINS, { stream: true }).tool(toolOp("scrapling", SCRAPLING));
  assert.deepEqual(m.calls(), [["uv", "tool", "install", "scrapling[all]==0.5.4"], ["scrapling", "install"]]);

  const failing = machine();
  const env = { ...failing.env, HASHSTACK_FAKE_INSTALL_BIN: "scrapling", HASHSTACK_FAKE_THEN_EXIT: "3" };
  assert.throws(() => adapters(failing.home, env, spawnRunner, NO_PLUGINS).tool(toolOp("scrapling", SCRAPLING)), { message: "scrapling install exited with code 3: scrapling: download failed" });
});

test("a failed install says what the package manager said, and an apply stops there", () => {
  const m = machine();
  // Streaming adapters, as the CLI makes them: the install's stderr is still read.
  const real = adapters(m.home, { ...m.env, HASHSTACK_FAKE_INSTALL: "fail" }, spawnRunner, NO_PLUGINS, { stream: true });
  const manual = { op: "manual" as const, source: "x", note: "by hand" };
  const r = apply([toolOp("astryx", ASTRYX), manual], { ...real, lock: () => () => {} });
  assert.equal(r.failed?.op.op, "tool");
  assert.equal(r.failed?.error, "npm install -g @astryxdesign/cli@0.7.29 exited with code 1: npm: resolving the package\nnpm: network error\nnpm: could not install");
  assert.deepEqual(r.remaining, [manual]);
});

test("npm's permission error says to fix the npm prefix, and nothing is retried", () => {
  const m = machine();
  assert.throws(() => adapters(m.home, { ...m.env, HASHSTACK_FAKE_INSTALL: "eacces" }, spawnRunner, NO_PLUGINS).tool(toolOp("astryx", ASTRYX)), { message: WORDS.tool.npmAccess });
  assert.deepEqual(m.calls(), [["npm", "install", "-g", "@astryxdesign/cli@0.7.29"]], "one call, never sudo");
  assert.match(WORDS.tool.npmAccess, /docs\.npmjs\.com/);
});

test("an install that exits 0 but leaves the program off PATH fails, with the docs link", () => {
  const m = machine();
  assert.throws(
    () => adapters(m.home, { ...m.env, HASHSTACK_FAKE_INSTALL: "offpath" }, spawnRunner, NO_PLUGINS).tool(toolOp("scrapling", SCRAPLING)),
    { message: "installed, but scrapling isn't on your PATH: npm's global bin folder or uv's tool folder may be missing from it (https://github.com/D4Vinci/Scrapling)" },
  );
  assert.deepEqual(m.calls(), [["uv", "tool", "install", "scrapling[all]==0.5.4"]], "the follow-up needs the program, so it doesn't run");
});

// ---------------------------------------------------------------- health (src/health.ts)

test("a missing program with a usable recipe gets Install it, not a docs link; without its manager, the detail names it", () => {
  const m = machine([]);
  const core = join(ROOT, "core", "AGENTS.md");
  const read = readState({ home: m.home, root: ROOT, env: m.env }, choose({ design: { preset: "astryx" } }));
  // The astryx skill is in place, so the only step left is the program.
  const rec = { repo: "meta/astryx", ref: manifest.sources.astryx.kind === "skills-cli" ? manifest.sources.astryx.ref : "", dir: "astryx", scope: "global" as const, installedAt: "2026-12-18T00:00:00.000Z" };
  const id = idOf(recordKey(rec));
  const settled: StackRead = {
    ...read,
    installRecord: { "astryx:astryx": rec },
    rows: () => [{ id, name: "astryx", dir: "astryx", description: "", bytes: 1, tokens: 1, where: { scope: "global", root: "agents", path: join(m.home, ".agents", "skills", "astryx") }, owner: { kind: "category", category: "design", ref: "astryx:astryx" }, readers: [], state: "enabled", installedTwice: [], similar: [] }],
  };
  const withNpm = (bin: string) => (bin === "npm" ? "/fake/npm" : null);
  const h = health(settled, { core, personalRules: join(m.home, "none.md"), locate: withNpm, run: noProbe });
  const item = h.attention.filter((a) => a.kind === "needMissing");
  assert.deepEqual(item, [{ kind: "needMissing", key: "needMissing:astryx:The Astryx CLI", title: "Needs The Astryx CLI", detail: "It isn't installed.", severity: "act", fix: { action: "stack-apply", body: {}, label: "Install it" } }]);
  assert.deepEqual(h.attention.filter((a) => a.kind === "unfinishedApply"), [], "the program's step is its needMissing item, not an unfinished apply");

  const without = health(settled, { core, personalRules: join(m.home, "none.md"), locate: () => null, run: noProbe });
  assert.deepEqual(without.attention.filter((a) => a.kind === "needMissing").map((a) => [a.detail, a.fix]), [
    ["It isn't installed. Installing it needs npm on your PATH.", { docs: "https://github.com/meta/astryx", label: "How to install" }],
  ]);
});

// ---------------------------------------------------------------- the CLI

test("stack set --dry-run lists the install step and runs no package manager", () => {
  const m = machine();
  const cli = (args: string[], env = m.env) => spawnSync(m.node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env });
  const preview = cli(["stack", "set", "design", "astryx", "--dry-run", "--json"]);
  assert.equal(preview.status, 0, preview.stdout + preview.stderr);
  const steps: { kind: string; text: string }[] = JSON.parse(preview.stdout).steps;
  assert.deepEqual(steps.at(-1), { kind: "install", text: "Install the Astryx CLI with npm (@astryxdesign/cli@0.7.29)", destructive: false });
  const dry = cli(["stack", "set", "design", "astryx", "--dry-run"]);
  assert.match(dry.stdout, /\d\. Install the Astryx CLI with npm \(@astryxdesign\/cli@0\.7\.29\)\n/);
  assert.deepEqual(m.calls().filter((c) => c[0] === "npm" || c[0] === "uv"), [], "a preview starts no package manager");

  const noNpm = machine(["uv"]);
  const without = spawnSync(noNpm.node, [CLI, "stack", "set", "design", "astryx", "--dry-run", "--json"], { cwd: ROOT, encoding: "utf8", env: noNpm.env });
  assert.equal(without.status, 0, without.stderr);
  assert.ok(!JSON.parse(without.stdout).steps.some((s: { text: string }) => s.text.includes("Astryx CLI")), "no npm, no step");
});
