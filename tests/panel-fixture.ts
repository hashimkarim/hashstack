// The one scenario producer for the panel's golden fixtures. build(scenario)
// makes a temp HOME the way a person would get there, by running the real
// CLI under isolatedEnv() with the fake skills CLI and the fake `claude`;
// outputs() runs every --json command a client reads and normalises it.
// tests/panel-contract.test.ts compares those to
// tests/fixtures/panel/scenarios/<scenario>/<output>.json.
//
// As a script it is the playable demo every visual slice uses:
//   node tests/panel-fixture.ts populated --serve
// builds the HOME and starts `hashstack ui --no-open` under it, printing the URL.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ACTIONS } from "../src/actions.ts";
import type { ActionId, Intent } from "../src/contract.ts";
import { idOf } from "../src/inventory.ts";
import { lockPath } from "../src/lock.ts";
import { CLI, FIXTURES, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

export const SCENARIOS = ["fresh", "populated", "conflicts", "interrupted", "offline", "protected"] as const;
export type Scenario = (typeof SCENARIOS)[number];
export type Built = { home: string; env: NodeJS.ProcessEnv; node: string };

/** Every ISO timestamp in a golden reads as this, and every stamp id (a timestamp with `-` for `:` and `.`) as its stamp form. */
export const FIXED_TIME = "2026-01-01T00:00:00.000Z";
const FIXED_STAMP = "2026-01-01T00-00-00-000Z";

const PLUGIN = "fixture-plugin@fixture-mkt";
const OFFICIAL = "frontend-design@claude-plugins-official";

function skill(dir: string, name: string, description: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\nThe ${name} skill.\n`);
}

/**
 * The fixture plugins (tests/fixtures/stack): one in Claude's cache and one
 * Claude reads from its marketplace folder, plus `extra` records for the
 * fake `claude` to list. Without `claude` on PATH, hashstack reads
 * installed_plugins.json and every plugin's state is unknown.
 */
function plugins(home: string, extra: object[] = []) {
  const read = (p: string) => readFileSync(p, "utf8").replaceAll("$HOME", home);
  const cache = join(home, ".claude", "plugins", "cache", "fixture-mkt", "fixture-plugin", "1.0.0");
  mkdirSync(join(cache, ".claude-plugin"), { recursive: true });
  writeFileSync(join(cache, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "fixture-plugin", version: "1.0.0" }));
  skill(join(cache, "skills", "alpha"), "alpha", "Plugin skill alpha.");
  skill(join(home, ".claude", "plugins", "marketplaces", "fixture-mkt", "plugins", "inline-plugin", "skills", "gamma"), "gamma", "Plugin skill gamma.");
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), read(join(FIXTURES, "stack", "installed_plugins.json")));
  const list = [...JSON.parse(read(join(FIXTURES, "stack", "plugin-list.json"))), ...extra];
  writeFileSync(join(home, ".claude", "fake-plugin-list.json"), JSON.stringify(list, null, 2));
}

/** Runs the real CLI in a scenario's HOME; throws with its output when it fails and `ok` is set. */
export function run(b: Built, args: string[], opts: { ok?: boolean; env?: NodeJS.ProcessEnv; input?: string } = {}) {
  const r = spawnSync(b.node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...b.env, ...opts.env }, input: opts.input });
  if ((opts.ok ?? true) && r.status !== 0) throw new Error(`hashstack ${args.join(" ")} failed (${r.status ?? r.signal}):\n${r.stdout}${r.stderr}`);
  return r;
}

/**
 * A HOME where Claude is present (so the skills CLI links into
 * ~/.claude/skills), with PATH holding only the fakes and `dirname` (the
 * fakes' launcher needs it): no real agent can be detected, so every
 * machine builds the same HOME. `claude: false` leaves the fake `claude` out.
 */
function fresh(claude = true): Built {
  const home = realpathSync(tempHome()); // the real path: macOS's tmpdir sits behind a link
  mkdirSync(join(home, ".claude"));
  const fake = fakeBin(claude ? ["npx", "claude"] : ["npx"]);
  const tools = join(fake.dir, "tools");
  mkdirSync(tools);
  const dirname = ["/usr/bin/dirname", "/bin/dirname"].find((p) => existsSync(p));
  if (dirname) symlinkSync(dirname, join(tools, "dirname"));
  return { home, node: fake.node, env: isolatedEnv(home, { only: [fake.dir, tools].join(delimiter) }) };
}

/**
 * Programs a requirement checks, as fakes in ~/.local/bin (added to PATH, so
 * PATH has an entry under home and a missing one reads notFound): each prints
 * its version line, or nothing.
 */
function needBins(b: Built, programs: Record<string, string>) {
  const dir = join(b.home, ".local", "bin");
  mkdirSync(dir, { recursive: true });
  for (const [name, line] of Object.entries(programs)) {
    if (process.platform === "win32") writeFileSync(join(dir, `${name}.cmd`), `@echo off\r\n${line ? `echo ${line}\r\n` : ""}`);
    else writeFileSync(join(dir, name), `#!/bin/sh\n${line ? `echo "${line}"\n` : ""}`, { mode: 0o755 });
  }
  const key = Object.keys(b.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  b.env[key] = [b.env[key], dir].join(delimiter);
}

const BUILD: Record<Scenario, () => Built> = {
  /** First run: nothing chosen, nothing installed. */
  fresh: () => fresh(),

  /**
   * A set-up machine: Design on its recommended preset, Coding on your own mix
   * picks, a connector connected, rules set up, your own skills (one twice,
   * one deleted, one disabled), an empty project folder listed, two saved
   * profiles (work active), a deploy target, and two Claude plugins, one read from its
   * marketplace folder. Python 3.12 and scrapling are on PATH, and a wokwi-cli
   * older than Wokwi needs.
   */
  populated: () => {
    const b = fresh();
    const { home } = b;
    needBins(b, { python3: "Python 3.12.3", scrapling: "", "wokwi-cli": "wokwi-cli 0.28.0" });
    plugins(home);
    skill(join(home, ".claude", "skills", "release-notes"), "release-notes", "Draft release notes from merged pull requests.");
    skill(join(home, ".agents", "skills", "release-notes"), "release-notes", "Draft release notes from merged pull requests.");
    skill(join(home, ".claude", "skills", "sql-review"), "sql-review", "Review SQL migrations for locking.");
    skill(join(home, ".claude", "skills", "old-notes"), "old-notes", "Notes nobody reads any more.");
    mkdirSync(join(home, "work", "demo"), { recursive: true });
    run(b, ["rules", "refresh", "--yes"]);
    run(b, ["stack", "set", "design", "frontend-design-unslop", "--yes"]);
    // A custom folder of what the setup is so far, so it is behind once `work` is saved again below.
    run(b, ["profile", "save", "work"]);
    run(b, ["folder", "add", join(home, "work", "second-codex"), "--profile", "work", "--agent", "codex", "--with", "none", "--yes"]);
    run(b, ["stack", "enable", "coding", "dzhng-skills:write-spec", "dzhng-skills:review", "--yes"]);
    run(b, ["connector", "on", "android-agent-lab", "--yes"]);
    run(b, ["projects", "add", join(home, "work", "demo"), "--yes"]);
    const rows: { id: string; name: string }[] = JSON.parse(run(b, ["skills", "--json"]).stdout);
    run(b, ["remove", rows.find((r) => r.name === "old-notes")!.id, "--yes"]);
    run(b, ["disable", "agents:release-notes", "--yes"]);
    run(b, ["profile", "save", "work"]);
    run(b, ["profile", "new", "spare"]);
    run(b, ["deploy", "add", "web", "--kind", "vps", "--host", "example.com", "--yes"]);
    return b;
  },

  /**
   * Things that can't all hold: two picks for one folder (Design's
   * frontend-design and Coding's show-all pick of another one), a Claude
   * plugin that brings the same skill, and your own skill twice.
   */
  conflicts: () => {
    const b = fresh();
    const { home } = b;
    const official = join(home, ".claude", "plugins", "cache", "claude-plugins-official", "frontend-design", "1.0.0");
    skill(join(official, "skills", "frontend-design"), "frontend-design", "Official frontend design plugin skill.");
    plugins(home, [{ id: OFFICIAL, version: "1.0.0", scope: "user", enabled: true, installPath: official, installedAt: FIXED_TIME, lastUpdated: FIXED_TIME, projectEnabled: false }]);
    skill(join(home, ".claude", "skills", "release-notes"), "release-notes", "Draft release notes from merged pull requests.");
    skill(join(home, ".agents", "skills", "release-notes"), "release-notes", "Draft release notes from merged pull requests.");
    run(b, ["sources", "open-design", "--all"]);
    run(b, ["stack", "set", "design", "frontend-design-unslop", "--yes"]);
    run(b, ["stack", "enable", "coding", "open-design:frontend-design", "--yes"]);
    return b;
  },

  /** An apply killed after its first install landed; the writer lock it left is cleared, as the CLI asks. */
  interrupted: () => {
    const b = fresh();
    const killed = run(b, ["stack", "set", "design", "frontend-design-unslop", "--yes"], { ok: false, env: { HASHSTACK_FAKE_KILL_PARENT: "1" } });
    if (killed.signal !== "SIGKILL") throw new Error(`interrupted: the apply wasn't killed:\n${killed.stdout}${killed.stderr}`);
    rmSync(lockPath(b.home));
    return b;
  },

  /**
   * No network, for this HOME's every command: Design was chosen, but nothing
   * could be installed or listed. One SKILL.md was read before, so it is in
   * the cache.
   */
  offline: () => {
    const b = fresh();
    b.env.HASHSTACK_FAKE_OFFLINE = "1";
    run(b, ["stack", "set", "design", "frontend-design-unslop", "--yes"], { ok: false });
    const cached = join(b.home, ".cache", "hashstack", "skill-md", "anthropics__skills@c82f95bc9d46711013adb11f692bcd915f559ce0");
    mkdirSync(cached, { recursive: true });
    writeFileSync(join(cached, "frontend-design.md"), "---\nname: frontend-design\ndescription: Distinctive, production-grade frontend interfaces.\n---\n\n# Frontend design\n");
    return b;
  },

  /**
   * What hashstack won't touch: Claude's skills folder is a link into your
   * dotfiles, and `claude` isn't on PATH, so every plugin's state is unknown
   * and none of their skills can be disabled.
   */
  protected: () => {
    const b = fresh(false);
    const { home } = b;
    const dotfiles = join(home, "dotfiles", "claude-skills");
    skill(join(dotfiles, "sql-review"), "sql-review", "Review SQL migrations for locking.");
    symlinkSync(dotfiles, join(home, ".claude", "skills"));
    plugins(home);
    run(b, ["stack", "set", "design", "frontend-design-unslop", "--yes"]);
    return b;
  },
};

export const build = (scenario: Scenario): Built => BUILD[scenario]();

type Body = Record<string, unknown>;
type Row = { id: string; name: string; state: string; owner: { kind: string } };
const rowId = (b: Built, name: string, is: (r: Row) => boolean) => (JSON.parse(run(b, ["skills", "--json"]).stdout) as Row[]).find((r) => r.name === name && is(r))!.id;
const yours = (r: Row) => r.owner.kind === "yours";

/**
 * One request body per panel action, each one `populated` can preview: the
 * `steps-<action>` goldens and tests/actions.test.ts send these through
 * ACTIONS, so a new action without a body here fails both.
 */
export const ACTION_BODIES: Record<ActionId, (b: Built) => Body> = {
  "stack-apply": () => ({}),
  "skill-remove": (b) => ({ id: rowId(b, "sql-review", yours) }),
  "skill-restore": (b) => ({ backup: (JSON.parse(run(b, ["status", "--json"]).stdout) as { removed: { id: string }[] }).removed[0].id }),
  "skill-update": (b) => ({ id: rowId(b, "frontend-design", (r) => r.owner.kind === "category") }),
  "skill-update-all": () => ({}),
  "stack-manage": (b) => ({ id: rowId(b, "frontend-design", (r) => r.owner.kind === "category") }),
  "plugin-update": () => ({ id: PLUGIN }),
  "rules-refresh": () => ({}),
  "rules-setup": () => ({}),
  "rules-profiles": () => ({}),
  backup: () => ({}),
  "backup-restore": (b) => ({ backup: (JSON.parse(run(b, ["status", "--json"]).stdout) as { rules: { backups: { id: string }[] } }).rules.backups[0].id }),
  "profile-use": () => ({ name: "minimal" }),
  "profile-save": () => ({ name: "work" }),
  "profile-new": () => ({ name: "extra" }),
  "profile-remove": () => ({ name: "spare" }),
  "projects-add": (b) => ({ dir: join(b.home, "work") }),
  "projects-remove": (b) => ({ dir: join(b.home, "work", "demo") }),
  "folder-add": (b) => ({ dir: join(b.home, "work", "second-claude"), profile: "spare", agent: "claude", with: ["own", "apps"], follow: true }),
  "folder-apply": (b) => ({ dir: join(b.home, "work", "second-codex") }),
  "folder-follow": (b) => ({ dir: join(b.home, "work", "second-codex"), on: true }),
  "folder-remove": (b) => ({ dir: join(b.home, "work", "second-codex") }),
  try: (b) => ({ category: "scraping", preset: "scrapling", project: join(b.home, "work", "demo") }),
  "deploy-save": () => ({ target: { name: "web", kind: "vps", host: "example.com", user: "deploy", port: "22", secrets: [{ key: "SSH_KEY", ref: "file:~/.ssh/id_ed25519" }] } }),
  "deploy-remove": () => ({ name: "web" }),
  "agent-install": () => ({ name: "codex" }),
  "setup-done": () => ({}),
  "hashstack-update": () => ({}),
  "hook-install": () => ({}),
  "hook-uninstall": () => ({}),
  "changes-apply": () => ({ intents: [{ kind: "choose", category: "academic", to: "off" }, { kind: "connector", id: "themespace", on: true }] }),
};

/** An action's preview for its body in `populated`: the CLI args and stdin ACTIONS gives it. */
export function actionPreview(action: ActionId, b: Built): { args: string[]; input?: string } {
  const spec = ACTIONS[action];
  const body = { action, ...ACTION_BODIES[action](b) };
  const args = spec.preview(body);
  if (!Array.isArray(args)) throw new Error(`${action}: ${args.error}`);
  return { args, input: spec.input?.(body) };
}

/** A batch of changes, previewed: the command reads them on stdin. */
const CHANGES = ["stack", "apply", "--changes", "-", "--dry-run", "--json"];
const changes = (intents: Intent[]) => ({ args: CHANGES, input: JSON.stringify({ version: 1, intents }) });

/** The commands each golden holds, by file name (without .json); a batch also has its stdin. */
function commands(scenario: Scenario, b: Built): Record<string, string[] | { args: string[]; input?: string }> {
  const all: Record<string, string[] | { args: string[]; input?: string }> = {
    status: ["status", "--json"],
    skills: ["skills", "--json"],
    plugins: ["plugin", "list", "--json"],
    folders: ["folder", "list", "--json"],
    sources: ["sources", "--json"],
    "compare-design": ["compare", "design", "--json"],
    "steps-apply": ["stack", "apply", "--dry-run", "--json"],
    health: ["health", "--json"],
  };
  if (scenario === "offline") {
    Object.assign(all, {
      "sources-open-design-all": ["sources", "open-design", "--all", "--json"],
      "show-cached": ["skills", "show", "anthropic-skills:frontend-design", "--json"],
      "show-uncached": ["skills", "show", "unslop:unslop", "--json"],
    });
  }
  if (scenario === "populated") {
    Object.assign(all, {
      "steps-set-design-off": ["stack", "set", "design", "off", "--dry-run", "--json"],
      "steps-pick-coding": ["stack", "disable", "coding", "dzhng-skills:review", "--dry-run", "--json"],
      "steps-disconnect": ["connector", "off", "android-agent-lab", "--dry-run", "--json"],
      "steps-profile-use": ["profile", "use", "minimal", "--dry-run", "--json"],
      "steps-try": ["try", "scraping", "scrapling", "--project", "~/work/demo", "--dry-run", "--json"],
      "show-own": ["skills", "show", idOf({ root: "claude", name: "release-notes" }), "--json"],
      "show-disabled": ["skills", "show", idOf({ root: "agents", name: "release-notes" }), "--json"],
      "show-installed": ["skills", "show", "dzhng-skills:write-spec", "--json"],
      "show-offered": ["skills", "show", "open-design:design-brief", "--json"],
      "steps-changes-mixed": changes([
        { kind: "choose", category: "design", to: "ownMix" },
        { kind: "skill", category: "design", ref: "unslop:unslop", on: false },
        { kind: "connector", id: "themespace", on: true },
        { kind: "plugin", id: PLUGIN, on: false },
        { kind: "disk", id: idOf({ root: "claude", name: "sql-review" }), on: false },
      ]),
    });
  }
  if (scenario === "populated") for (const action of Object.keys(ACTIONS) as ActionId[]) all[`steps-${action}`] = actionPreview(action, b);
  if (scenario === "conflicts") all["steps-changes-enable-all"] = changes([{ kind: "source", category: "design", source: "open-design", on: true }]);
  return all;
}

/** Text with every ISO timestamp, and every id made from one, fixed. */
export const fixTimes = (text: string) => text
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, FIXED_TIME)
  .replace(/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z/g, FIXED_STAMP);

/** A command's JSON with the temp HOME as `~` and every time fixed, re-indented. */
export function normalise(json: string, home: string): string {
  return JSON.stringify(JSON.parse(fixTimes(json.replaceAll(home, "~"))), null, 2) + "\n";
}

/** Every golden of a scenario: file name → normalised JSON. */
export function outputs(scenario: Scenario, b: Built = build(scenario)): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, command] of Object.entries(commands(scenario, b))) {
    const { args, input } = Array.isArray(command) ? { args: command, input: undefined } : command;
    out[name] = normalise(run(b, args.map((a) => a.replace(/^~(?=\/)/, b.home)), { input }).stdout, b.home);
  }
  return out;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [scenario, flag] = process.argv.slice(2);
  if (!SCENARIOS.includes(scenario as Scenario) || (flag !== undefined && flag !== "--serve")) {
    console.error(`usage: node tests/panel-fixture.ts <${SCENARIOS.join("|")}> [--serve]`);
    process.exit(1);
  }
  const b = build(scenario as Scenario);
  console.log(`HOME=${b.home}`);
  if (flag === "--serve") spawn(b.node, [CLI, "ui", "--no-open"], { cwd: ROOT, env: b.env, stdio: "inherit" });
}
