#!/usr/bin/env node
/**
 * hashstack — a curated agent stack you can keep or customize.
 *
 * Zero dependencies; runs directly on Node >= 22.20 (native type stripping; the pinned skills CLI needs 22.20).
 * Commands: init, status, skills, skill update, stack, sources, compare, try,
 * connector, deploy, health, update, rules, secrets, disable, enable, remove,
 * restore, plugin, projects. Words: specs/panel/words.md.
 * Nothing is changed without confirmation; status, skills, compare and health are read-only.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { catalog, type AgentSpec } from "./agents.ts";
import { backedUpFiles, backup, backups, checkNew, checkRemove, example, exampleNames, freeName, newProfile, profileConfig, profiles, PROFILE_NAME, readStack, removeProfile, restore, RULE_FILES, saveProfile, stackSnapshot, useProfile } from "./profiles.ts";
import { idOf, keyOf, sameScope, tilde, tokenBill, tokensOf, type PluginPort, type PluginRecord } from "./inventory.ts";
import { CLI_ROOT, PROJECT_ROOTS, READERS, ROOTS } from "./readers.ts";
import { picksOf, toggle } from "./selection.ts";
import type { ActionId, AgentName, Choice, DisableKey, PluginListed, RulesState, SkillRow, SkillText, State, Step, Steps } from "./contract.ts";
import { COMMIT, offerOf, refOf, splitRef, type SkillRef } from "./manifest.ts";
import { loadConnectors, loadManifest } from "./stack-files.ts";
import { findLockEntry, install, lockOf, skillsRoot, updateTracked } from "./skills-cli.ts";
import { configDir } from "./store.ts";
import { checkProjectDir, load as loadStack, save as saveStack, type StackConfig } from "./stack-config.ts";
import { planInto, recordKey } from "./plan.ts";
import { say, step, stepsOf, stepText, toSteps } from "./steps.ts";
import { adapters, apply } from "./apply.ts";
import { managed, managedIn, record } from "./install-record.ts";
import { checkPick, compareState, removeRefusal, listedRow, manualChanges, ownersRecord, disableRefusal, pinsOf, planOf, readState, sourceListings, sourcesOf, stackState, cardSource, layers, type Place, type StackPlan } from "./stack-state.ts";
import { spawnRunner } from "./run.ts";
import { installed as installedPlugins, setEnabled, switchVerb, update as updatePlugin } from "./plugins.ts";
import { acquireLock } from "./lock.ts";
import { disable, DISABLED_ID, disabledStore, enable, listSkillBackups, NOT_DISABLABLE, parseAddress, pluginDisableRefusal, readDisabledStore, remove, restore as restoreSkill, SKILL_BACKUP_ID, skillBackups } from "./disable.ts";
import { WORDS } from "./words.ts";
import { cmdDeploy, load as loadProfiles, LOOKS_SECRET, NAME as DEPLOY_NAME, parse as parseDeploy, REF_KINDS, SECRET_KEY } from "./deploy.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = homedir();
const CONFIG_DIR = configDir(HOME);
const OVERLAY = join(CONFIG_DIR, "overlay");
const OVERLAY_RULES = join(OVERLAY, "AGENTS.md");
const SHIPPED_CORE = join(ROOT, "core", "AGENTS.md");
// A clone is a stable path, so agents import the core in place and a pull
// updates it. An installed package can move (the npx cache does), so its core
// is copied to the config dir and agents import the copy.
const CORE = existsSync(join(ROOT, ".git")) ? SHIPPED_CORE : join(CONFIG_DIR, "core", "AGENTS.md");
const DEPLOY_DIR = join(CONFIG_DIR, "deploy");
const DEPLOY_PROFILES = join(DEPLOY_DIR, "profiles.json");
const DEPLOY_DOC = join(DEPLOY_DIR, "DEPLOY.md");
const BACKUP_DIR = join(CONFIG_DIR, "backups");
const PROFILES_DIR = join(CONFIG_DIR, "profiles");
const MARK_BEGIN = "<!-- hashstack:begin -->";
const MARK_END = "<!-- hashstack:end -->";

/** The agents whose rules hashstack sets up; each key is a catalog id. */
const AGENTS: Record<Extract<AgentName, "claude" | "codex" | "gemini" | "cursor">, { home: string; bin: string; rules: string | null }> = {
  claude: { home: join(HOME, ".claude"), bin: "claude", rules: join(HOME, ".claude", "CLAUDE.md") },
  codex: { home: join(HOME, ".codex"), bin: "codex", rules: join(HOME, ".codex", "AGENTS.md") },
  gemini: { home: join(HOME, ".gemini"), bin: "gemini", rules: join(HOME, ".gemini", "GEMINI.md") },
  cursor: { home: join(HOME, ".cursor"), bin: "cursor-agent", rules: null }, // project-level rules only
};
const CATALOG = catalog(HOME, process.env.LOCALAPPDATA ?? join(HOME, "AppData", "Local"));

// ---------------------------------------------------------------- helpers
const read = (p: string) => readFileSync(p, "utf8");
const connectors = () => loadConnectors(ROOT, loadManifest(ROOT));

/** The program's path on PATH, or null. */
function locate(bin: string): string | null {
  const r = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const hits = r.stdout.split(/\r?\n/).filter(Boolean);
  // `where` also lists npm's extensionless sh script, which Windows can't run.
  return (process.platform === "win32" ? hits.find((h) => /\.(exe|cmd|bat)$/i.test(h)) : hits[0]) ?? null;
}
const which = (bin: string) => locate(bin) !== null;

/** An agent's binary: on PATH, or where its official installer puts it (a fresh install isn't on this process's PATH yet). */
const locateAgent = (spec: AgentSpec): string | null =>
  locate(spec.bin) ?? (process.platform === "win32" ? spec.paths?.windows : spec.paths?.unix)?.find((p) => existsSync(p)) ?? null;

const detectAgents = (): Record<string, boolean> =>
  Object.fromEntries(
    Object.entries(AGENTS).map(([n, a]) => [n, existsSync(a.home) || which(a.bin) || Object.values(CATALOG).some((s) => s.rules === n && locateAgent(s) !== null)]),
  );

let rl: ReturnType<typeof createInterface> | null = null;
async function confirm(prompt: string, assumeYes: boolean): Promise<boolean> {
  if (assumeYes) {
    console.log(`${prompt} [y/N] y  (--yes)`);
    return true;
  }
  if (!process.stdin.isTTY) {
    console.log(`${prompt} [y/N] n  (no terminal; rerun with --yes to accept)`);
    return false;
  }
  rl ??= createInterface({ input: process.stdin, output: process.stdout });
  try {
    const a = (await rl.question(`${prompt} [y/N] `)).trim().toLowerCase();
    return a === "y" || a === "yes";
  } catch {
    console.log("(input ended — assuming no)");
    return false;
  }
}

/** `--yes`, and whether this run only previews (`--dry-run`), as JSON (`--dry-run --json`). */
type Mode = { assumeYes: boolean; dryRun: boolean; json: boolean };
const modeOf = (rest: string[], assumeYes: boolean): Mode => {
  const dryRun = rest.includes("--dry-run");
  return { assumeYes, dryRun, json: dryRun && rest.includes("--json") };
};

/** Steps as a person reads them: warnings and notes, then each step's line, numbered in run order. */
function printSteps(s: Steps, empty = "nothing to do") {
  for (const w of s.warnings) console.log(`warning  ${w}`);
  for (const n of s.notices) console.log(`note     ${n}`);
  if (s.nothingToDo) return console.log(empty);
  console.log(`${s.steps.length} step${s.steps.length === 1 ? "" : "s"}:`);
  s.steps.forEach((x, i) => console.log(`  ${i + 1}. ${x.text}`));
}

/** A dry run's whole answer: the Steps as one JSON object, or printed. True when the command stops here, having changed nothing. */
function dryRun(s: Steps, mode: Mode, empty?: string): boolean {
  if (!mode.dryRun) return false;
  if (mode.json) console.log(JSON.stringify(s, null, 2));
  else {
    printSteps(s, empty);
    console.log("dry run: nothing saved or changed");
  }
  return true;
}

// ---------------------------------------------------------------- rule shims
/** The personal rules' text, or null when there is no file. */
const overlayNow = () => (existsSync(OVERLAY_RULES) ? read(OVERLAY_RULES) : null);

/** Core text plus the user's overlay rules, embedded for agents without imports. */
function embeddedBlock(overlay: string | null): string {
  let text = read(SHIPPED_CORE);
  if (overlay !== null) text += `\n${overlay}`;
  return `${MARK_BEGIN}\n${text}\n${MARK_END}\n`;
}

/** Replace the marker block without regex, so core content can't break the substitution. */
function replaceBlock(existing: string, block: string): string {
  const start = existing.indexOf(MARK_BEGIN);
  const end = existing.indexOf(MARK_END);
  if (start === -1 || end === -1) return existing;
  return existing.slice(0, start) + block + existing.slice(end + MARK_END.length).replace(/^\n/, "");
}

/** The hashstack checkout whose core these rules import, when this copy isn't it. */
// A Claude Code import line. In imports a backslash escapes a space, so
// Windows paths are written with forward slashes and spaces are escaped.
const importOf = (path: string) => "@" + path.replaceAll("\\", "/").replaceAll(" ", "\\ ");

function checkoutSetUpIn(rules: string): string | null {
  for (const m of rules.matchAll(/^@(.+)\/core\/AGENTS\.md$/gm)) {
    const root = m[1].replaceAll("\\ ", " ");
    if (importOf(root) !== importOf(ROOT) && existsSync(join(root, ".git")) && existsSync(join(root, "src", "cli.ts"))) return resolve(root);
  }
  return null;
}

let backedUp = false;
/** A backup before the first rule file hashstack ever writes; `force` makes a fresh one now. */
function ensureBackup(force = false) {
  if (backedUp || (!force && backups(BACKUP_DIR).length)) return;
  const m = backup(HOME, BACKUP_DIR);
  backedUp = true;
  console.log(`backup  ${m.present.length} rule and settings file${m.present.length === 1 ? "" : "s"} to ${join(BACKUP_DIR, m.id)}`);
}

/** One rule file setting up the rules would write: the whole new text, the question asked first, and the line printed after. */
type RuleWrite = { file: string; text: string; ask: string; done: string; step: Step };
/**
 * What setting up the rules would do, in order, without doing it. `owner`:
 * another hashstack checkout owns these rule files, so nothing is written.
 */
type RulePlan = { owner: string | null; copyCore: boolean; lines: ({ ok: string } | RuleWrite)[]; cursor: boolean };

/**
 * `all`: also write rule files for agents that aren't installed yet, so their
 * rules start set up. `overlay`: the personal rules' text as it will be
 * (deploy add previews the pointer line it adds).
 */
function rulePlan(all: boolean, overlay = overlayNow()): RulePlan {
  const detected = { ...detectAgents(), ...(all ? { claude: true, codex: true, gemini: true } : {}) };
  // One owner per set of rule files. An installed copy (npm, the desktop app)
  // defers to a checkout whose rules are already set up, rather than adding its own
  // core beside it or refreshing blocks with an older core.
  const claudeRules = AGENTS.claude.rules!;
  const owner = CORE !== SHIPPED_CORE && existsSync(claudeRules) ? checkoutSetUpIn(read(claudeRules)) : null;
  const plan: RulePlan = { owner, copyCore: false, lines: [], cursor: detected.cursor };
  if (owner) return plan;
  plan.copyCore = CORE !== SHIPPED_CORE && (!existsSync(CORE) || read(CORE) !== read(SHIPPED_CORE));

  if (detected.claude) {
    const f = AGENTS.claude.rules!;
    const existing = existsSync(f) ? read(f) : "";
    // A checkout takes over from an installed copy's core instead of importing both.
    const installedCore = importOf(join(CONFIG_DIR, "core", "AGENTS.md"));
    const kept = CORE === SHIPPED_CORE ? existing.split("\n").filter((l) => l !== installedCore).join("\n").replace(/^\n+/, "") : existing;
    const imports = [importOf(CORE), ...(overlay !== null ? [importOf(OVERLAY_RULES)] : [])];
    const missing = imports.filter((l) => !kept.includes(l));
    if (missing.length === 0 && kept === existing) plan.lines.push({ ok: `ok      ${f} already imports the core` });
    else plan.lines.push({ file: f, text: missing.length ? `${missing.join("\n")}\n\n${kept}` : kept, ask: `Point ${f} at the hashstack core?`, done: `set up  ${f}`, step: say.pointRules(tilde(HOME, f)) });
  }

  for (const name of ["codex", "gemini"] as const) {
    if (!detected[name]) continue;
    const f = AGENTS[name].rules!;
    const existing = existsSync(f) ? read(f) : "";
    const block = embeddedBlock(overlay);
    if (existing.includes(MARK_BEGIN)) {
      const updated = replaceBlock(existing, block);
      if (updated === existing) plan.lines.push({ ok: `ok      ${f}` });
      else plan.lines.push({ file: f, text: updated, ask: `Refresh hashstack block in ${f}?`, done: `updated ${f}`, step: say.refreshRules(tilde(HOME, f)) });
    } else plan.lines.push({ file: f, text: `${block}\n${existing}`, ask: `Prepend hashstack core block to ${f}?`, done: `set up  ${f}`, step: say.prependRules(tilde(HOME, f)) });
  }
  return plan;
}

const OWNED_ELSEWHERE = (owner: string) => `your rule files are set up from the hashstack checkout at ${owner}; run hashstack rules refresh from there`;
const CURSOR_NOTE = "Cursor reads project-level rules; add AGENTS.md per project.";

/** A rule plan's steps, with the backup the first write makes (`freshBackup`: one is made first in any case). */
function ruleSteps(p: RulePlan, freshBackup: boolean): Step[] {
  const fresh = freshBackup ? [say.backup(backedUpFiles(HOME).length, tilde(HOME, BACKUP_DIR))] : [];
  if (p.owner) return fresh;
  const writes = p.lines.flatMap((l) => ("file" in l ? [l.step] : []));
  const first = !freshBackup && writes.length && !backups(BACKUP_DIR).length ? [say.backup(backedUpFiles(HOME).length, tilde(HOME, BACKUP_DIR))] : [];
  return [...fresh, ...(p.copyCore ? [say.copyCore(tilde(HOME, CORE))] : []), ...first, ...writes];
}
const ruleNotices = (p: RulePlan) => (p.owner ? [OWNED_ELSEWHERE(p.owner)] : p.cursor ? [CURSOR_NOTE] : []);

async function setUpRules(assumeYes: boolean, all = false, freshBackup = false) {
  if (freshBackup) ensureBackup(true);
  const plan = rulePlan(all);
  if (plan.owner) return console.log(`ok      ${OWNED_ELSEWHERE(plan.owner)}`);
  if (plan.copyCore) {
    mkdirSync(dirname(CORE), { recursive: true });
    writeFileSync(CORE, read(SHIPPED_CORE));
    console.log(`copied  core to ${CORE}`);
  }
  for (const l of plan.lines) {
    if ("ok" in l) console.log(l.ok);
    else if (await confirm(l.ask, assumeYes)) {
      ensureBackup();
      mkdirSync(dirname(l.file), { recursive: true });
      writeFileSync(l.file, l.text);
      console.log(l.done);
    }
  }
  if (plan.cursor) console.log(`note    ${CURSOR_NOTE}`);
}

/** `rules refresh` (`all` false) and `rules setup [--backup]`. */
async function cmdRules(action: "rules-refresh" | "rules-setup", all: boolean, freshBackup: boolean, mode: Mode) {
  const plan = rulePlan(all);
  if (dryRun(stepsOf(action, ruleSteps(plan, freshBackup), { notices: ruleNotices(plan) }), mode)) return;
  await setUpRules(mode.assumeYes, all, freshBackup);
}

// ---------------------------------------------------------------- skills on disk
/**
 * Claude's plugins, as `claude plugin list --json` reports them, asked once per
 * run (disabling a skill doesn't change them). Only `skills` and the disable
 * commands ask; `status` doesn't count plugin skills.
 */
let pluginRecords: PluginRecord[] | undefined;
const claudePlugins: PluginPort = { installed: () => (pluginRecords ??= installedPlugins(HOME, spawnRunner)) };
const PLACE: Place = { home: HOME, root: ROOT, env: process.env };
/** One read of the stack for config `cfg` (now's by default); `plugins` when the command asks Claude. */
const stackRead = (cfg: StackConfig = loadStack(HOME), plugins?: PluginPort) => readState(PLACE, cfg, plugins);
/** Every skill any agent can see, from a fresh read. */
const skillRows = (plugins?: PluginPort) => stackRead(loadStack(HOME), plugins).rows();
/** The stack's plan for config `cfg`, with what to print for manual sources that changed since `before`. */
function stackPlan(cfg: StackConfig, opts: { plugins?: PluginPort; before?: StackConfig } = {}) {
  const r = stackRead(cfg, opts.plugins);
  return planOf(r, opts.before ? manualChanges(r, opts.before, cfg) : []);
}

// ---------------------------------------------------------------- state (machine-readable)
/** A rule file's text without hashstack's own lines: the marked block and the core and overlay imports. */
function withoutOurs(text: string): string {
  let t = text;
  const start = t.indexOf(MARK_BEGIN);
  const end = t.indexOf(MARK_END);
  if (start !== -1 && end !== -1) t = t.slice(0, start) + t.slice(end + MARK_END.length);
  const ours = new Set([importOf(CORE), importOf(OVERLAY_RULES), importOf(join(CONFIG_DIR, "core", "AGENTS.md"))]);
  return t.split(/\r?\n/).filter((l) => !ours.has(l.trim())).join("\n").replace(/^\s*\n/, "");
}
const hasOwnRules = (f: string) => existsSync(f) && withoutOurs(read(f)).trim() !== "";

const rulesState = (name: keyof typeof AGENTS): RulesState => {
  const f = AGENTS[name].rules;
  if (!f) return "projectLevel";
  if (!existsSync(f)) return "missing";
  const t = read(f);
  // An import of another hashstack checkout's core counts: that checkout owns the rules.
  return t.includes(importOf(CORE)) || t.includes(MARK_BEGIN) || checkoutSetUpIn(t) ? "setUp" : "notSetUp";
};

/** Everything `status` knows, as data. The control panel and the gpui app read only this. */
function state(): State {
  const cfg = loadStack(HOME);
  const detected = detectAgents();
  const agents = (Object.keys(AGENTS) as (keyof typeof AGENTS)[]).map((name) => {
    const rules = detected[name] ? rulesState(name) : null;
    // Rules need nothing when they are set up, or when the agent reads them per project.
    return { name, label: WORDS.agent[name], found: detected[name], rules, rulesLabel: rules && WORDS.rules[rules], rulesOk: rules && (rules === "setUp" || rules === "projectLevel") };
  });
  const r = stackRead(cfg);
  const p = planOf(r);
  const bill = tokenBill(r.rows());
  const core = { bytes: read(SHIPPED_CORE).length, overlayBytes: existsSync(OVERLAY_RULES) ? read(OVERLAY_RULES).length : 0 };
  return {
    // First run is derived, not only recorded: a machine already set up by
    // hand or by the CLI never sees the setup wizard.
    setup: { done: cfg.setupDone || Object.values(cfg.categories).some((c) => c !== "off") || cfg.connected.length > 0 || agents.some((a) => a.rules === "setUp") },
    agents,
    rules: {
      files: Object.entries(RULE_FILES).map(([agent, rel]) => ({ agent, path: `~/${rel}`, exists: existsSync(join(HOME, rel)), own: hasOwnRules(join(HOME, rel)) })),
      profiles: profileList(),
      backups: backups(BACKUP_DIR).map((b) => ({ id: b.id, files: b.present.length })),
    },
    core: { ...core, overlay: OVERLAY_RULES },
    skills: bill.map(({ name, bytes }) => ({ name, bytes })),
    layers: layers(p, bill, core),
    stack: stackState(p),
    home: HOME,
    projects: r.projects.dirs,
    projectsDisplay: r.projects.dirs.map((d) => tilde(HOME, d)),
    removed: listSkillBackups(HOME).map((b) => ({ id: b.backupId, origin: b.origin, originDisplay: tilde(HOME, b.origin), removedAt: b.removedAt })),
    connectors: Object.entries(p.connectors).map(([name, c]) => ({
      name, title: c.title, description: c.description, question: c.question, on: cfg.connected.includes(name), source: cardSource(p, name, c.source),
    })),
    // References, never values: profiles can only hold references (deploy.ts).
    deploy: Object.entries(loadProfiles(DEPLOY_PROFILES)).map(([name, p]) => ({
      name,
      kind: p.kind ?? null,
      host: p.host ?? null,
      user: p.user ?? null,
      port: p.port ?? null,
      url: p.url ?? null,
      notes: p.notes ?? null,
      secrets: Object.entries(p.secrets ?? {}).map(([key, ref]) => ({ key, ref })),
    })),
    // The page checks input with these before sending; the server re-checks with checkProfile.
    deployRules: {
      name: DEPLOY_NAME.source,
      secretKey: SECRET_KEY.source,
      looksSecret: LOOKS_SECRET.source,
      refs: REF_KINDS.map(([re, hint]) => ({ pattern: re.source, hint })),
    },
    profileRules: { name: PROFILE_NAME.source },
  };
}

// ---------------------------------------------------------------- commands
function cmdStatus() {
  const cfg = loadStack(HOME);
  const detected = detectAgents();
  const r = stackRead(cfg);
  const p = planOf(r);
  console.log("agents :", Object.keys(detected).filter((k) => detected[k]).join(", ") || "none detected");
  console.log("connected:", cfg.connected.join(", ") || "none");
  console.log("\ncategories:");
  for (const c of stackState(p).categories) console.log(`  ${c.id.padEnd(10)} ${modeLabel(c).padEnd(28)} ${c.title}`);
  for (const n of p.notices) console.log(`note: ${n}`);
  const rows = tokenBill(r.rows());
  const total = rows.reduce((s, r) => s + r.bytes, 0);
  console.log(`\nloaded into every session: ~${total} bytes (~${tokensOf(total)} tokens) of skill descriptions`);
  for (const r of rows.slice(0, 5)) console.log(`  ${String(r.bytes).padStart(6)}  ${r.name}`);
  if (rows.length > 5) console.log(`  ...and ${rows.length - 5} more (hashstack health shows all)`);
}

const OWNERS: SkillRow["owner"]["kind"][] = ["category", "connector", "plugin", "notChosen", "yours"];
const STATES = Object.keys(WORDS.state) as SkillRow["state"][];

/** Every skill any agent can see, in HOME and the configured project folders (read-only). */
function cmdSkills(rest: string[]) {
  if (rest[0] === "show") return cmdSkillShow(rest[1], rest.includes("--json"));
  const flag = (f: string) => { const i = rest.indexOf(f); return i < 0 ? undefined : rest[i + 1] ?? ""; };
  const agent = flag("--agent");
  const owner = flag("--owner");
  const state = flag("--state");
  const valued = new Set(["--agent", "--owner", "--state"].flatMap((f) => (rest.includes(f) ? [rest.indexOf(f) + 1] : [])));
  const unknown = rest.some((a, i) => a.startsWith("-") && !valued.has(i) && !["--json", "--duplicates", "--updates", "--agent", "--owner", "--state"].includes(a));
  if (unknown || (agent !== undefined && !(agent in READERS)) || (owner !== undefined && !OWNERS.includes(owner as SkillRow["owner"]["kind"])) || (state !== undefined && !STATES.includes(state as SkillRow["state"]))) {
    console.error(`usage: hashstack skills [--json] [--agent ${Object.keys(READERS).join("|")}] [--owner ${OWNERS.join("|")}] [--state ${STATES.join("|")}] [--duplicates] [--updates]`);
    process.exitCode = 1;
    return;
  }
  const records = claudePlugins.installed();
  const rows = skillRows(claudePlugins).filter((r) =>
    (agent === undefined || r.readers.some((x) => x.agent === (agent as AgentName))) &&
    (owner === undefined || r.owner.kind === owner) &&
    (state === undefined || r.state === state) &&
    (!rest.includes("--duplicates") || r.installedTwice.length > 0 || r.similar.length > 0) &&
    (!rest.includes("--updates") || r.updateAvailable !== undefined));
  if (rest.includes("--json")) return console.log(JSON.stringify(rows.map((r) => listedRow(HOME, r, records)), null, 2));
  if (!rows.length) return console.log("no skills found");
  for (const r of rows) {
    const version = r.owner.kind === "plugin" ? records.find((p) => p.id === (r.owner as { plugin: string }).plugin)?.version : undefined;
    const owned = r.owner.kind === "category" ? `category ${r.owner.category}` : r.owner.kind === "plugin" ? `plugin ${r.owner.plugin}${version ? ` ${version}` : ""}` : r.owner.kind === "connector" ? `connector ${r.owner.connector}` : WORDS.owner[r.owner.kind].toLowerCase();
    const flags = [r.state === "enabled" ? "" : WORDS.state[r.state].toLowerCase(), r.installedTwice.length ? "installed twice" : "", r.similar.length ? "similar to another skill" : "", r.updateAvailable ? "update available" : ""].filter(Boolean).join(", ");
    console.log(`${String(r.tokens).padStart(6)}  ${r.name}${flags ? `  [${flags}]` : ""}`);
    console.log(`        ${owned} · ${tilde(HOME, r.where.path)}${r.where.link ? ` -> ${tilde(HOME, r.where.link)}` : ""}`);
    console.log(`        read by: ${r.readers.map((x) => (x.confidence === "documented" ? x.agent : `${x.agent} (${x.confidence})`)).join(", ") || "no agent"}`);
    if (r.updateAvailable) console.log(`        installed at ${r.updateAvailable.have.slice(0, 12)}, tested version ${r.updateAvailable.pin.slice(0, 12)} (hashstack skill update ${r.id})`);
    else if (r.tracked) console.log(`        from ${r.tracked.source}, not held to a tested version by hashstack (hashstack skill update ${r.id} runs skills update)`);
    const why = disableRefusal(HOME, r, records);
    if (why && r.owner.kind === "plugin") console.log(`        ${why}${why === NOT_DISABLABLE ? ` (hashstack plugin disable ${r.owner.plugin})` : ""}`);
  }
}

/** The most of a SKILL.md that `skills show` prints, and the panel's reader shows. */
const SHOW_LIMIT = 256 * 1024;

/** `skills show <id>`: one live skill's SKILL.md, looked up by id in a fresh scan, read up to SHOW_LIMIT bytes. */
function cmdSkillShow(id: string | undefined, json: boolean) {
  try {
    if (!id || !DISABLED_ID.test(id)) throw new Error("usage: hashstack skills show <id>   (an id from hashstack skills)");
    const row = skillRows(claudePlugins).find((r) => r.id === id);
    if (!row) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
    if (row.state === "disabled") throw new Error(`${row.name} is disabled; enable it to read it`);
    if (row.state === "missing") throw new Error(`${row.name} is a broken link`);
    const fd = openSync(join(row.where.path, "SKILL.md"), "r");
    let buf: Buffer;
    let bytes: number;
    try {
      bytes = fstatSync(fd).size;
      buf = Buffer.alloc(Math.min(bytes, SHOW_LIMIT));
      buf = buf.subarray(0, readSync(fd, buf, 0, buf.length, 0));
    } finally {
      closeSync(fd);
    }
    const truncated = bytes > buf.length;
    // A cut can split a multibyte character; drop the half character it leaves.
    const text = truncated ? buf.toString("utf8").replace(/\uFFFD$/, "") : buf.toString("utf8");
    if (json) return console.log(JSON.stringify({ id, text, bytes, truncated } satisfies SkillText));
    process.stdout.write(text);
    if (truncated) console.error(`\n(cut at ${SHOW_LIMIT / 1024} KB of ${bytes} bytes)`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

function listConnectors() {
  const cfg = loadStack(HOME);
  console.log("Connected apps: optional apps that plug into your agents. Off unless you turn them on.\n");
  for (const [name, c] of Object.entries(connectors())) {
    const state = cfg.connected.includes(name) ? "ON" : "off";
    console.log(`  ${name.padEnd(18)} ${state.padEnd(10)} ${c.title}`);
    console.log(`  ${"".padEnd(18)} ${"".padEnd(10)} ${c.description}`);
  }
  console.log("\nhashstack connector on <name>   ·   hashstack connector off <name>");
}

/** `connector` lists the connected apps; `connector on|off <name>`: a connector's skills are a fixed selection, installed and disabled through the same plan. */
async function cmdConnector(rest: string[], assumeYes: boolean) {
  const [sub, name] = rest.filter((a) => !a.startsWith("-"));
  if (!sub) return listConnectors();
  if ((sub !== "on" && sub !== "off") || !name) {
    console.error("usage: hashstack connector [on|off <name> [--dry-run [--json]] [--yes]]");
    process.exitCode = 1;
    return;
  }
  const all = connectors();
  if (!Object.hasOwn(all, name)) {
    console.error(`unknown connector: ${name}. Available: ${Object.keys(all).join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const on = sub === "on";
  const connected = (cfg: StackConfig) => (on ? [...new Set([...cfg.connected, name])] : cfg.connected.filter((n) => n !== name));
  await changeStack(on ? "connector-on" : "connector-off", `connector ${sub} ${name}`, (cfg) => ({ ...cfg, connected: connected(cfg) }), modeOf(rest, assumeYes));
}

async function cmdInit(assumeYes: boolean) {
  console.log("hashstack init — a curated agent stack. Answer a few questions;");
  console.log("nothing installs without your confirmation.\n");
  const detected = detectAgents();
  console.log("agents :", Object.keys(detected).filter((k) => detected[k]).join(", ") || "none");
  if (!Object.values(detected).some(Boolean)) {
    console.log("\nNo coding agent found. Install one first, e.g. Claude Code:");
    console.log("  https://claude.com/claude-code");
    process.exitCode = 1;
    return;
  }

  mkdirSync(OVERLAY, { recursive: true });
  await setUpRules(assumeYes);

  // Each yes sets that category to its recommended preset; one preview and apply covers them all.
  const categories: Record<string, Choice> = {};
  for (const [id, c] of Object.entries(loadManifest(ROOT).categories)) {
    const [preset, p] = Object.entries(c.presets).find(([, x]) => x.recommended) ?? Object.entries(c.presets)[0] ?? [];
    if (c.comingSoon || !preset || !p) continue;
    if (await confirm(`\n${c.question}\n  -> set ${c.title} to "${p.title}"?`, assumeYes)) categories[id] = { preset };
  }
  await changeStack("stack-set", "init", (now) => ({ ...now, categories: { ...now.categories, ...categories } }), { assumeYes, dryRun: false, json: false });

  const names = Object.keys(connectors());
  if (names.length) console.log(`\nOptional connected apps (off): ${names.join(", ")} — see \`hashstack connector\`.`);

  console.log(`\nDone. Personal rules go in ${OVERLAY_RULES} — updates never touch it;`);
  console.log("run `hashstack rules refresh` after editing it so embedded copies refresh.");
  console.log("`hashstack status` shows what loads into every session; keep it lean.");
}

function cmdHealth() {
  console.log("health check (read-only):\n");
  const detected = detectAgents();
  for (const [name, spec] of Object.entries(AGENTS)) {
    console.log(`  agent ${name.padEnd(7)} ${detected[name] ? "found" : "not found"}`);
    if (detected[name] && spec.rules && existsSync(spec.rules)) {
      const t = read(spec.rules);
      const setUp = t.includes(importOf(CORE)) || t.includes(MARK_BEGIN);
      console.log(`        rules   ${setUp ? "set up" : "NOT set up (run hashstack init)"}`);
    }
  }
  const lock = lockOf(HOME, "global", process.env).path;
  console.log(`  skills lockfile ${existsSync(lock) ? "present" : "absent"} (${lock})`);
  console.log(`  personal rules  ${existsSync(OVERLAY_RULES) ? OVERLAY_RULES : "none (optional)"}`);
  for (const r of tokenBill(skillRows())) console.log(`  ${String(r.bytes).padStart(6)}  ${r.name}`);
}

async function cmdUpdate(assumeYes: boolean) {
  if (existsSync(join(ROOT, ".git")) && (await confirm(`git pull hashstack at ${ROOT}?`, assumeYes))) {
    spawnSync("git", ["-C", ROOT, "pull", "--ff-only"], { stdio: "inherit" });
  }
  await setUpRules(assumeYes); // refresh embedded core and personal-rules blocks
  // Installs stay at the manifest's pinned refs: versions move only when the
  // curated manifest moves, never by an unpinned `skills update`.
  const cfg = loadStack(HOME);
  if (Object.values(cfg.categories).some((c) => c !== "off") || cfg.connected.length) await cmdStack(["apply"], assumeYes);
  // A count only: a skill moves to a new pin when you ask (hashstack skill update <id>).
  const updates = skillRows().filter((r) => r.updateAvailable).length;
  if (updates) console.log(`${updates} skill${updates === 1 ? " has an update" : "s have updates"} available: hashstack skills --updates lists them, hashstack skill update <id> updates one`);
  console.log("personal rules untouched:", OVERLAY);
}

function cmdSecrets() {
  console.log(`hashstack coordinates secrets; it does not store them.

  CI secrets        gh secret set NAME            (GitHub Actions)
  local secrets     your OS keychain, or sops/age encrypted files
  SSH               ssh-keygen + ssh-copy-id; keys never leave ~/.ssh
  deploy targets    hashstack deploy add — stores references, never values

Type values into hidden prompts of those tools — never paste a secret into
an AI chat; chats are transcripts.

An encrypted vault for deploy credentials (backup + new-machine restore)
is planned; it ships only after an independent security review.`);
}

// ---------------------------------------------------------------- backups and profiles
async function cmdRestore(id: string | undefined, mode: Mode) {
  const assumeYes = mode.assumeYes;
  if (id && SKILL_BACKUP_ID.test(id)) return cmdSkill("restore", id, mode);
  if (!id) {
    console.error("usage: hashstack restore <id>   (a removed skill's backup id, listed below, or a rule-file backup id from hashstack backup list)\n");
    listSkillStore();
    process.exitCode = 1;
    return;
  }
  if (!backups(BACKUP_DIR).some((b) => b.id === id)) {
    console.error(`no backup ${id}; hashstack backup list shows them`);
    process.exitCode = 1;
    return;
  }
  if (mode.dryRun) {
    console.error("putting back a rule-file backup can't be previewed yet");
    process.exitCode = 1;
    return;
  }
  if (!(await confirm(`Put back backup ${id}? Your current files are backed up first.`, assumeYes))) return;
  let release: () => void;
  try {
    release = acquireLock(HOME, `restore ${id}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
    return;
  }
  try {
    ensureBackup(true);
    restore(HOME, BACKUP_DIR, id);
  } finally {
    release();
  }
  console.log(`restored ${id}`);
}

// ---------------------------------------------------------------- disabled and removed skills
/** Disabled skills and skill backups, with the ids the commands take. */
function listSkillStore() {
  const disabled = readDisabledStore(HOME).disabled;
  const removed = listSkillBackups(HOME);
  console.log(disabled.length ? "disabled (hashstack enable <id>):" : `nothing disabled (${disabledStore(HOME)})`);
  for (const m of disabled) console.log(`  ${m.disabledId}  ${m.origin}${m.entry === "link" ? "  (link)" : ""}`);
  if (removed.length) console.log("\nremoved, kept as a backup (hashstack restore <id>):");
  for (const b of removed) console.log(`  ${b.backupId}  ${b.origin}`);
}

/** The row a `hashstack skills` id, or a `<root>:<folder>` address, names now, from a fresh scan. */
function rowOf(id: string) {
  const want = DISABLED_ID.test(id) ? id : idOf(parseAddress(id));
  return skillRows(claudePlugins).find((r) => r.id === want);
}

/** A skill named by its `hashstack skills` id (which is also its disabled id) or by `<root>:<folder>`. */
function keyFor(id: string): DisableKey {
  if (!DISABLED_ID.test(id)) return parseAddress(id);
  const row = rowOf(id);
  if (!row) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
  return keyOf(row);
}

/**
 * Enables one skill in a category, or disables it in every category that
 * chooses it, through the same preview, confirm and apply as `stack enable`
 * and `stack disable`. Enabling also forgets disabling it by hand
 * (`disabledId`), which would otherwise win over the choice.
 */
async function pickOne(category: string, ref: SkillRef, on: boolean, command: string, mode: Mode, disabledId?: string) {
  const manifest = loadManifest(ROOT);
  const picking = (cfg: StackConfig) => Object.keys(manifest.categories).filter((id) => picksOf(cfg.categories[id], manifest.categories[id]).includes(ref));
  const title = (id: string) => manifest.categories[id].title;
  const notices = on
    ? [`enabling ${ref} adds it to ${title(category)} again`]
    : picking(loadStack(HOME)).map((id) => `${ref} is chosen in ${title(id)}: disabling it takes it out there, so ${title(id)} becomes your own mix`);
  await changeStack(on ? "skill-enable" : "skill-disable", command, (cfg) => {
    const categories = { ...cfg.categories };
    for (const id of on ? [category] : picking(cfg)) categories[id] = toggle(cfg.categories[id] ?? "off", manifest.categories[id], ref, on);
    return { ...cfg, disabled: cfg.disabled.filter((k) => idOf(k) !== disabledId), categories };
  }, mode, notices);
}
const disabledIdOf = (id: string) => (DISABLED_ID.test(id) ? id : idOf(parseAddress(id)));

/** What disable, enable, remove or restore of one skill would do, checked as the command checks it; throws what it would refuse. `unchosen`: an enabled skill no category chooses. */
function skillSteps(cmd: "disable" | "enable" | "remove" | "restore", id: string, unchosen?: SkillRef): Steps {
  const stored = (disabledId: string) => readDisabledStore(HOME).disabled.find((m) => m.disabledId === disabledId);
  if (cmd === "disable") {
    const key = keyFor(id);
    const row = rowOf(id);
    const why = row && disableRefusal(HOME, row, claudePlugins.installed());
    if (why) throw new Error(why);
    return stepsOf("skill-disable", [step("disable", stepText({ op: "disable", key }))]);
  }
  if (cmd === "enable") {
    const entry = stored(disabledIdOf(id));
    if (!entry) throw new Error(`nothing is disabled as ${disabledIdOf(id)}`);
    const notices = unchosen ? [`no category chooses ${unchosen}, so the next stack apply disables it again; enable it in a category to keep it`] : [];
    return stepsOf("skill-enable", [step("enable", stepText({ op: "enable", disabledId: entry.disabledId }, () => tilde(HOME, entry.origin)))], { notices });
  }
  if (cmd === "remove") {
    const entry = DISABLED_ID.test(id) ? stored(id) : undefined;
    const origin = entry?.origin ?? rowOf(id)?.where.path;
    if (!origin) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
    return stepsOf("skill-remove", [say.skillRemove(tilde(HOME, origin))]);
  }
  const b = listSkillBackups(HOME).find((x) => x.backupId === id);
  if (!b) throw new Error(`no skill backup ${id}`);
  if (stored(b.disabledId)) throw new Error(`${b.origin} is disabled again (${b.disabledId}); enable or remove that first`);
  return stepsOf("skill-restore", [say.skillRestore(tilde(HOME, b.origin))]);
}

/** disable takes a `hashstack skills` id or `<root>:<folder>` (e.g. agents:write-docs); enable and remove also take a disabled id, restore a skill backup id. */
async function cmdSkill(cmd: "disable" | "enable" | "remove" | "restore", id: string | undefined, mode: Mode) {
  if (!id) {
    console.log(`usage: hashstack ${cmd} <id>   (an id from hashstack skills, or <root>:<folder> such as agents:write-docs${cmd === "disable" ? "" : ", or an id listed below"})\n`);
    listSkillStore();
    process.exitCode = 1;
    return;
  }
  try {
    // Explorer actions agree with apply: a category's choice changes rather than the skill being disabled behind its back.
    // Choices and connectors are global; a project row is only ever disabled or removed itself.
    if (cmd === "disable" || cmd === "remove") {
      const row = rowOf(id);
      const owner = row?.where.scope === "global" ? row.owner : undefined;
      const refused = cmd === "remove" && row ? removeRefusal(row) : null;
      if (refused) throw new Error(refused);
      if (cmd === "disable" && owner?.kind === "category") {
        const [connector] = (stackRead().resolved.by[owner.ref] ?? []).flatMap((w) => ("connector" in w ? [w.connector] : []));
        if (connector) throw new Error(`this skill comes with the connector ${connector} too, so taking it out of the category wouldn't disable it; turn off ${connector} first`);
        return await pickOne(owner.category, owner.ref, false, `disable ${id}`, mode);
      }
    }
    // Choices are global: only a global folder can be chosen again. A project's or a plugin's disabled skill just comes back.
    const slot = cmd === "enable" ? readDisabledStore(HOME).disabled.find((m) => m.disabledId === disabledIdOf(id)) : undefined;
    const ref = slot && !("plugin" in slot.key) && !("project" in slot.key) ? slot.managed : undefined;
    let unchosen = false;
    if (ref) {
      const { resolved, manifest } = stackRead();
      unchosen = !resolved.by[ref];
      const offering = Object.entries(manifest.categories).filter(([, c]) => !c.comingSoon && sourcesOf(c).has(splitRef(ref).source));
      if (unchosen && offering.length === 1) return await pickOne(offering[0][0], ref, true, `enable ${id}`, mode, disabledIdOf(id));
    }
    if (mode.dryRun) return void dryRun(skillSteps(cmd, id, unchosen ? ref : undefined), mode);
    const prompt = {
      disable: () => (keyFor(id), `Disable ${id}? Its folder moves to ${disabledStore(HOME)}; agents stop loading it from their next session.`),
      enable: () => `Put disabled skill ${disabledIdOf(id)} back where it was?`,
      remove: () => `Remove ${id}? It is kept as a backup in ${skillBackups(HOME)} first.`,
      restore: () => `Put removed skill ${id} back where it was?`,
    }[cmd]();
    if (!(await confirm(prompt, mode.assumeYes))) return;
    const release = acquireLock(HOME, `${cmd} ${id}`);
    try {
      // Disabling by hand is kept in config, so the next `stack apply` doesn't undo it.
      const remember = (disabledId: string, key?: DisableKey) => {
        const cfg = loadStack(HOME);
        cfg.disabled = [...cfg.disabled.filter((k) => idOf(k) !== disabledId), ...(key ? [key] : [])];
        saveStack(HOME, cfg);
      };
      if (cmd === "disable") {
        const { meta, changed } = disable(HOME, keyFor(id), process.env, { plugins: claudePlugins });
        remember(meta.disabledId, meta.key);
        console.log(changed ? `disabled ${meta.origin} as ${meta.disabledId}${meta.links.length ? `, with ${meta.links.length} link${meta.links.length === 1 ? "" : "s"}` : ""}${meta.lockEntry ? "; its skills lockfile entry is kept with it" : ""}` : `ok      ${meta.origin} is already disabled (${meta.disabledId})`);
      } else if (cmd === "enable") {
        const meta = enable(HOME, disabledIdOf(id), process.env, { plugins: claudePlugins });
        remember(meta.disabledId);
        console.log(meta.dropped ? `ok      ${meta.origin} is back in ${meta.plugin?.id}'s current version; dropped the disabled copy` : `enabled ${meta.origin}`);
        if (unchosen) console.log(`note     no category chooses ${ref}, so the next stack apply disables it again; enable it in a category to keep it`);
      } else if (cmd === "remove") {
        const b = remove(HOME, DISABLED_ID.test(id) && readDisabledStore(HOME).disabled.some((m) => m.disabledId === id) ? id : keyFor(id), process.env, { plugins: claudePlugins });
        remember(b.disabledId);
        console.log(`removed ${b.origin}; backup ${b.backupId} (hashstack restore ${b.backupId})`);
      } else {
        const b = restoreSkill(HOME, id, process.env, { plugins: claudePlugins });
        console.log(b.dropped ? `ok      ${b.origin} is back in ${b.plugin?.id}'s current version; dropped the restored copy` : `restored ${b.origin}`);
      }
    } finally {
      release();
    }
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

/**
 * `skill update <id>`: a skill hashstack installed is installed again at its
 * source's pin (never `skills update`, which can't be held to a pin); a disabled
 * one is enabled, updated and disabled again. Your own lock-tracked skill runs
 * the unpinned `skills update`; a plugin skill runs `claude plugin update`.
 */
async function cmdSkillUpdate(id: string | undefined, mode: Mode) {
  try {
    if (!id) throw new Error("usage: hashstack skill update <id>   (an id from hashstack skills)");
    const row = rowOf(id);
    if (!row) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
    if (row.owner.kind === "plugin") return await updatePluginOf(row.owner.plugin, mode, "skill-update");
    if (row.where.scope !== "global") throw new Error(`${row.name} is in a project folder; hashstack updates only global skills, and a project install (Try) stays at the commit it was tried at`);
    // A disabled folder's own record names its skill; two picks that share the folder are both recorded.
    // Only a global one: the install record's managed set is global, and a project's disabled entry names a project record.
    const slot = row.state === "disabled" ? readDisabledStore(HOME).disabled.find((m) => m.disabledId === row.id) : undefined;
    const disabledRef = slot && !("plugin" in slot.key) && !("project" in slot.key) ? slot.managed : undefined;
    if (disabledRef && managed(HOME)[disabledRef]?.scope === "global") return await updateManaged(row, disabledRef, mode);
    const hit = row.where.root === CLI_ROOT && !row.where.link ? Object.entries(ownersRecord(PLACE)).find(([, s]) => s.dir === row.dir && sameScope(s.scope, row.where.scope)) : undefined;
    if (hit) return await updateManaged(row, hit[0], mode);
    if (row.state === "disabled") throw new Error(`${row.name} is disabled; enable it to update it`);
    if (!row.tracked) throw new Error(`${row.name}: upstream unknown. No skills lockfile entry names where it came from, so there's nothing to update it from`);
    const name = findLockEntry(lockOf(HOME, "global", process.env), row.dir)?.name;
    if (!name) throw new Error(`${row.name} has no skills lockfile entry any more`);
    if (dryRun(stepsOf("skill-update", [say.skillsUpdate(name)]), mode)) return;
    if (!(await confirm(`Update ${name} from ${row.tracked.source} with skills update? It's your own skill, so hashstack doesn't pin it: it moves to whatever its skills lockfile entry names. Edits you made to its folder are lost.`, mode.assumeYes))) return;
    const release = acquireLock(HOME, `skill update ${id}`);
    try {
      updateTracked(name, spawnRunner, { stream: true });
    } finally {
      release();
    }
    console.log(`updated ${name} (unpinned, through skills update)`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

/** A skill hashstack installed, to its source's pin now. A failed install leaves the record at the old commit, so it still shows an update available. */
async function updateManaged(row: SkillRow, ref: SkillRef, mode: Mode) {
  const offer = pinsOf(stackRead(), [ref])[ref];
  if (!offer) throw new Error(`${ref}'s source isn't in the manifest any more, so there's no pin to update it to`);
  const was = managed(HOME)[ref];
  const atPin = was.ref === offer.pin && was.repo === offer.repo;
  const disabled = row.state === "disabled";
  const preview = atPin
    ? stepsOf("skill-update", [], { notices: [`${ref} is at its tested version (${offer.pin.slice(0, 12)})`] })
    : stepsOf("skill-update", [say.skillUpdate(ref, was.ref, offer.pin, disabled)]);
  if (dryRun(preview, mode)) return;
  if (atPin) return console.log(`ok      ${ref} is at its pin (${offer.pin.slice(0, 12)})`);
  const prompt = `Update ${ref} from ${was.ref.slice(0, 12)} to the manifest's pin ${offer.pin.slice(0, 12)}? Its folder is replaced, so edits you made to it are lost.${disabled ? " It's disabled: the disabled copy is updated and stays disabled." : ""}`;
  if (!(await confirm(prompt, mode.assumeYes))) return;
  const release = acquireLock(HOME, `skill update ${row.id}`);
  try {
    if (disabled) enable(HOME, row.id, process.env, { plugins: claudePlugins });
    let failed: unknown;
    try {
      const [landed] = install(HOME, { repo: offer.repo, ref: offer.pin, names: [offer.name], scope: was.scope }, spawnRunner, process.env, { stream: true });
      record(HOME, ref, { ...was, repo: offer.repo, ref: offer.pin, dir: landed.dir, installedAt: new Date().toISOString() });
    } catch (e) {
      failed = e;
    }
    // Updated or not, a disabled skill stays disabled. A failed install's error is the one reported.
    if (disabled) {
      try {
        disable(HOME, recordKey(managed(HOME)[ref]), process.env, { plugins: claudePlugins });
      } catch (e) {
        if (!failed) throw e;
        console.error(`and disabling it again failed: ${(e as Error).message}`);
      }
    }
    if (failed) throw failed;
  } finally {
    release();
  }
  console.log(`updated ${ref} to ${offer.pin.slice(0, 12)}${disabled ? "; it stays disabled" : ""}`);
}

/** `claude plugin update`, then the check for skills it re-enabled: skills of it that were disabled and came back are disabled again. */
async function updatePluginOf(plugin: string, mode: Mode, action: "skill-update" | "plugin-update") {
  const before = claudePlugins.installed().find((p) => p.id === plugin);
  if (!before) throw new Error(`${plugin} isn't an installed Claude plugin (claude plugin list)`);
  if (dryRun(stepsOf(action, [say.pluginUpdate(plugin)], { notices: [`${plugin} is at ${before.version} now; skills of it you disabled stay disabled`] }), mode)) return;
  if (!(await confirm(`Update the Claude plugin ${plugin} (now ${before.version})? hashstack runs \`claude plugin update ${plugin}\`; skills of it you disabled stay disabled.`, mode.assumeYes))) return;
  const release = acquireLock(HOME, `skill update ${plugin}`);
  try {
    updatePlugin(plugin, spawnRunner, { stream: true });
    pluginRecords = undefined; // the update wrote a new version folder
    const after = claudePlugins.installed().find((p) => p.id === plugin);
    for (const r of skillRows(claudePlugins).filter((x) => x.state === "reenabled" && x.owner.kind === "plugin" && x.owner.plugin === plugin)) {
      disable(HOME, keyOf(r), process.env, { plugins: claudePlugins });
      console.log(`disabled ${r.name} again: the update re-enabled it`);
    }
    console.log(after && after.version !== before.version ? `updated ${plugin} ${before.version} -> ${after.version}` : `ok      ${plugin} is at ${before.version}`);
  } finally {
    release();
  }
}

/** `plugin list`: every installed plugin, enabled or disabled; `plugin enable|disable <id>`: Claude's own switch, `claude plugin enable|disable`, checked before and after. */
async function cmdPlugin(rest: string[], mode: Mode) {
  const [verb, id] = rest.filter((a) => !a.startsWith("-"));
  if (verb === "list") {
    const records = claudePlugins.installed();
    const listed = records.map((r): PluginListed => { const why = pluginDisableRefusal(HOME, r.id, records); return { id: r.id, version: r.version, enabled: r.enabled, ...(why ? { disableRefused: why } : {}) }; });
    if (rest.includes("--json")) return console.log(JSON.stringify(listed, null, 2));
    if (!listed.length) return console.log("no Claude plugins installed");
    for (const p of listed) console.log(`  ${p.id}  ${p.version}  ${p.enabled === true ? "enabled" : p.enabled === false ? "disabled" : "unknown"}`);
    return;
  }
  if ((verb !== "enable" && verb !== "disable" && verb !== "update") || !id) {
    console.error("usage: hashstack plugin list [--json] | enable|disable|update <plugin>@<marketplace> [--dry-run [--json]] [--yes]");
    process.exitCode = 1;
    return;
  }
  try {
    if (verb === "update") return await updatePluginOf(id, mode, "plugin-update");
    const on = verb === "enable";
    if (dryRun(stepsOf("plugin-set", [step("plugin", stepText({ op: "plugin", id, enabled: on }))]), mode)) return;
    if (!(await confirm(`${on ? "Enable" : "Disable"} the Claude plugin ${id}? hashstack runs \`claude plugin ${switchVerb(on)} ${id}\`.`, mode.assumeYes))) return;
    const release = acquireLock(HOME, `plugin ${verb} ${id}`);
    try {
      const { changed } = setEnabled(id, on, spawnRunner);
      const cfg = loadStack(HOME);
      saveStack(HOME, { ...cfg, plugins: { ...cfg.plugins, [id]: on } }); // stack apply keeps it so
      console.log(changed ? `plugin  ${id} is ${verb}d` : `ok      ${id} is already ${verb}d`);
    } finally {
      release();
    }
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

/** `projects`: the project folders whose skills are listed too; `projects add <folder>` adds one, checked by checkProjectDir. */
async function cmdProjects(rest: string[], mode: Mode) {
  const [sub, dir] = rest.filter((a) => !a.startsWith("-"));
  try {
    if (!sub) {
      const cfg = loadStack(HOME);
      if (!cfg.projects.length) return console.log("no project folders (hashstack projects add <folder>)");
      for (const p of cfg.projects) console.log(`  ${p}`);
      return;
    }
    if (sub !== "add" || !dir) throw new Error("usage: hashstack projects [add <folder>]");
    const real = checkProjectDir(HOME, dir);
    const listed = loadStack(HOME).projects.includes(real);
    if (dryRun(listed ? stepsOf("projects-add", [], { notices: [`${tilde(HOME, real)} is already listed`] }) : stepsOf("projects-add", [say.projectAdd(tilde(HOME, real))]), mode)) return;
    if (listed) return console.log(`ok      ${real} is already listed`);
    if (!(await confirm(`List the skills in ${real} too?`, mode.assumeYes))) return;
    const release = acquireLock(HOME, `projects add ${real}`);
    try {
      const cfg = loadStack(HOME);
      saveStack(HOME, { ...cfg, projects: [...cfg.projects, real] });
    } finally {
      release();
    }
    console.log(`added   ${real}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------- stack: categories, presets, apply
const MATCHES = "the disk matches your choices; nothing to do";

/** The CLI's lower-case "off" and "coming soon", else the category's mode title. */
const modeLabel = (c: ReturnType<typeof stackState>["categories"][number]) => (c.comingSoon ? "coming soon" : c.mode === "off" ? "off" : c.modeTitle);

function cmdStackShow(json: boolean) {
  const p = stackPlan(loadStack(HOME), { plugins: claudePlugins });
  if (json) return console.log(JSON.stringify(stackState(p), null, 2));
  for (const c of stackState(p).categories) {
    console.log(`  ${c.id.padEnd(10)} ${modeLabel(c)}${c.mode === "ownMix" ? `: ${c.picks.join(", ")}` : ""}${c.manual.length ? `  (+ by hand: ${c.manual.join(", ")})` : ""}`);
  }
  console.log("");
  printSteps(toSteps("stack-apply", p), MATCHES);
}

const stackAdapters = () => adapters(HOME, process.env, spawnRunner, claudePlugins, { stream: true });

/**
 * Runs the steps; a failure leaves the saved choice in place and names what
 * is left. `held`: the caller already holds the writer lock. `rerun`: the
 * command that finishes the job.
 */
function runSteps(p: Pick<StackPlan, "ops" | "origin">, opts: { held?: boolean; rerun?: string } = {}) {
  const release = opts.held ? () => {} : acquireLock(HOME, "stack apply");
  let r: ReturnType<typeof apply>;
  try {
    r = apply(p.ops, { ...stackAdapters(), lock: () => () => {} }, { stream: (op) => console.log(stepText(op, p.origin)) });
    settleReleasing();
  } finally {
    release();
  }
  if (!r.failed) return console.log(`applied  ${r.done.length} step${r.done.length === 1 ? "" : "s"}`);
  console.error(`failed   ${stepText(r.failed.op, p.origin)}: ${r.failed.error}`);
  if (r.remaining.length) console.error(`not done:\n${r.remaining.map((op) => `  ${stepText(op, p.origin)}`).join("\n")}`);
  console.error(`your choices are saved; \`${opts.rerun ?? "hashstack stack apply"}\` finishes the job once the problem is fixed`);
  process.exitCode = 1;
}

/** Under the writer lock: forgets each released skill that is enabled now (gone from the disabled store) or disabled by hand again. */
function settleReleasing() {
  const cfg = loadStack(HOME);
  if (!cfg.releasing.length) return;
  const stored = new Set(readDisabledStore(HOME).disabled.map((m) => m.disabledId));
  const releasing = cfg.releasing.filter((k) => stored.has(idOf(k)) && !cfg.disabled.some((x) => idOf(x) === idOf(k)));
  if (releasing.length !== cfg.releasing.length) saveStack(HOME, { ...cfg, releasing });
}

/**
 * set and pick: preview, ask, save the choice, then apply. Declined, or a dry
 * run, and nothing changes. `change` makes the next config from the current
 * one; it runs again under the writer lock, on config as it is then, and the
 * steps are planned again there, so a change saved meanwhile isn't lost.
 */
async function changeStack(action: ActionId, command: string, change: (cfg: StackConfig) => StackConfig, mode: Mode, notices: string[] = []) {
  const before = loadStack(HOME);
  const next = change(before);
  const p = stackPlan(next, { plugins: claudePlugins, before });
  const shown = toSteps(action, { ...p, notices: [...notices, ...p.notices] });
  if (dryRun(shown, mode, MATCHES)) return;
  printSteps(shown, MATCHES);
  const assumeYes = mode.assumeYes;
  const changed = JSON.stringify(next) !== JSON.stringify(before);
  if (!changed && !p.ops.length) return;
  if (!(await confirm(changed ? "Save this choice and apply it?" : "Apply?", assumeYes))) return;
  const release = acquireLock(HOME, command);
  try {
    const was = loadStack(HOME);
    const now = change(was);
    if (JSON.stringify(now) !== JSON.stringify(was)) saveStack(HOME, now);
    const q = stackPlan(now, { plugins: claudePlugins, before: was });
    if (q.ops.length) runSteps(q, { held: true });
  } finally {
    release();
  }
}

async function cmdStackApply(mode: Mode) {
  const p = stackPlan(loadStack(HOME), { plugins: claudePlugins });
  if (dryRun(toSteps("stack-apply", p), mode, MATCHES)) return;
  printSteps(toSteps("stack-apply", p), MATCHES);
  if (p.ops.length && (await confirm("Apply?", mode.assumeYes))) runSteps(p);
}

/** A skill installed outside hashstack becomes hashstack's to look after: its skills lockfile entry says which offer it is. */
async function cmdStackManage(id: string | undefined, mode: Mode) {
  if (!id) throw new Error("usage: hashstack stack manage <id>   (an id from hashstack skills, or agents:<folder>)");
  const key = keyFor(id);
  if ("plugin" in key || "project" in key || key.root !== CLI_ROOT) throw new Error(`only a skill in ~/${ROOTS[CLI_ROOT]}, where the skills CLI installs, can be managed`);
  const path = join(skillsRoot(HOME, "global"), key.name);
  if (!existsSync(join(path, "SKILL.md"))) throw new Error(`no skill folder at ${tilde(HOME, path)}`);
  const owner = Object.entries(managed(HOME)).find(([, s]) => s.dir === key.name);
  if (owner) {
    if (dryRun(stepsOf("stack-manage", [], { notices: [`${tilde(HOME, path)} is already managed as ${owner[0]}`] }), mode)) return;
    return console.log(`ok      ${tilde(HOME, path)} is already managed as ${owner[0]}`);
  }
  const hit = findLockEntry(lockOf(HOME, "global", process.env), key.name);
  const entry = hit?.entry as { source?: string; ref?: string; commit?: string } | undefined;
  const commit = [entry?.commit, entry?.ref].find((c) => typeof c === "string" && COMMIT.test(c));
  if (!hit || !commit) throw new Error(`the skills lockfile doesn't say which commit ${tilde(HOME, path)} came from, so hashstack can't manage it`);
  const manifest = loadManifest(ROOT);
  const refs = Object.entries(manifest.sources).flatMap(([sid, s]) => (s.kind === "skills-cli" && s.repo === entry?.source && s.offer.some((o) => o.name === hit.name) ? [refOf(sid, hit.name)] : []));
  if (refs.length !== 1) throw new Error(`${hit.name} from ${entry?.source} isn't a skill the manifest offers`);
  if (dryRun(stepsOf("stack-manage", [say.manage(tilde(HOME, path), refs[0])]), mode)) return;
  if (!(await confirm(`Let hashstack look after ${tilde(HOME, path)} as ${refs[0]}? When no category chooses it, apply disables it.`, mode.assumeYes))) return;
  const release = acquireLock(HOME, `stack manage ${id}`);
  try {
    record(HOME, refs[0], { repo: entry!.source!, ref: commit, dir: key.name, scope: "global", installedAt: new Date().toISOString() });
  } finally {
    release();
  }
  console.log(`managed ${tilde(HOME, path)} as ${refs[0]}`);
}

const STACK_USAGE = "usage: hashstack stack [--json] | set <category> <preset|off> | enable <category> <skill>… [--disable <skill>…] | disable <category> <skill>… [--enable <skill>…] | apply | manage <id>   [--dry-run [--json]] [--yes]";

async function cmdStack(rest: string[], assumeYes: boolean) {
  const [sub, ...args] = rest.filter((a) => !a.startsWith("-"));
  try {
    if (!sub) return cmdStackShow(rest.includes("--json"));
    const mode = modeOf(rest, assumeYes);
    if (sub === "apply") return await cmdStackApply(mode);
    if (sub === "manage") return await cmdStackManage(args[0], mode);
    if (sub !== "set" && sub !== "enable" && sub !== "disable") throw new Error(STACK_USAGE);
    const manifest = loadManifest(ROOT);
    const [cat, ...values] = args;
    const category = cat !== undefined && Object.hasOwn(manifest.categories, cat) ? manifest.categories[cat] : undefined;
    if (!category) throw new Error(`unknown category: ${cat ?? ""}. Categories: ${Object.keys(manifest.categories).join(", ")}`);
    if (category.comingSoon) throw new Error(`${cat} is not released yet: ${category.description}`);
    const cfg = loadStack(HOME);
    let choice: (was: Choice) => Choice;
    if (sub === "set") {
      const [value] = values;
      if (values.length !== 1 || (value !== "off" && !Object.hasOwn(category.presets, value))) throw new Error(`usage: hashstack stack set ${cat} <${[...Object.keys(category.presets), "off"].join("|")}>`);
      choice = () => (value === "off" ? "off" : { preset: value });
    } else {
      // The skills after the category take the command's verb; the ones after
      // `--enable` or `--disable`, the other verb, in the same preview (the
      // panel sends an own-mix edit as one command).
      const lists = { enable: [] as string[], disable: [] as string[] };
      let into = lists[sub];
      for (const a of rest.slice(rest.indexOf(cat) + 1)) {
        if (a === "--enable" || a === "--disable") into = lists[a.slice(2) as "enable" | "disable"];
        else if (!a.startsWith("-")) into.push(a);
      }
      const { enable: add, disable: drop } = lists;
      if (!lists[sub].length) throw new Error(`usage: hashstack stack ${sub} ${cat} <source:skill>… [--${sub === "enable" ? "disable" : "enable"} <source:skill>…]`);
      // An enabled skill must be offered or in the source's cached listing; a disabled one may be anything chosen now.
      const current = picksOf(cfg.categories[cat], category);
      for (const ref of add) checkPick(HOME, manifest, ref);
      for (const ref of drop) if (!current.includes(ref)) checkPick(HOME, manifest, ref);
      // Disables first, then enables, so an enabled skill's same-folder partner is disabled last.
      choice = (was) => add.reduce<Choice>((c, ref) => toggle(c, category, ref, true), drop.reduce<Choice>((c, ref) => toggle(c, category, ref, false), was));
    }
    await changeStack(sub === "set" ? "stack-set" : "stack-pick", `stack ${sub} ${cat}`, (now) => ({ ...now, categories: { ...now.categories, [cat]: choice(now.categories[cat] ?? "off") } }), mode);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------- everything upstream, compare, try
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * `sources [<id>] [--all] [--json]`: each source's curated skills, or with
 * `--all` every skill the pinned skills CLI finds in it at the pin, fetched
 * once and cached. A source that can't be listed says why; the others, and
 * its curated skills, still show.
 */
function cmdSources(rest: string[]) {
  const [id] = rest.filter((a) => !a.startsWith("-"));
  const all = rest.includes("--all");
  const manifest = loadManifest(ROOT);
  const ids = Object.keys(manifest.sources).filter((sid) => manifest.sources[sid].kind === "skills-cli");
  if (id !== undefined && !ids.includes(id)) {
    console.error(`unknown source: ${id}. Sources: ${ids.join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const listings = sourceListings(HOME, manifest, id ? [id] : ids, all ? spawnRunner : undefined);
  if (rest.includes("--json")) return console.log(JSON.stringify(id ? listings[0] : listings, null, 2));
  for (const l of listings) {
    const curated = l.skills.filter((x) => x.curated);
    console.log(`${l.id}  ${l.repo}@${l.ref.slice(0, 12)}  ${plural(curated.length, "curated skill")}${l.state === "cached" || l.state === "empty" ? `, ${l.skills.length} at the pin` : ""}`);
    if (l.error) {
      console.log(`  couldn't list it: ${l.error}`);
      process.exitCode = 1;
    }
    if (all || id) for (const x of all ? l.skills : curated) console.log(`  ${x.curated ? "*" : " "} ${x.name}${x.description ? `  ${x.description.length > 100 ? `${x.description.slice(0, 99)}…` : x.description}` : ""}`);
  }
  if (!all) console.log("\n--all lists every skill a source has at its pin (fetched once, then cached); * marks the curated ones");
}

/** `compare <category> [presets…] [--json]`, read-only. */
function cmdCompare(rest: string[]) {
  const [cat, ...wanted] = rest.filter((a) => !a.startsWith("-"));
  try {
    if (!cat) throw new Error("usage: hashstack compare <category> [presets…] [--json]");
    const cmp = compareState(stackRead(loadStack(HOME), claudePlugins), cat, wanted);
    if (rest.includes("--json")) return console.log(JSON.stringify(cmp, null, 2));
    for (const p of cmp.presets) {
      const current = typeof cmp.current === "object" && cmp.current.preset === p.id;
      console.log(`${p.title}${p.recommended ? " (recommended)" : ""}${current ? "  [your choice]" : ""}`);
      console.log(`  skills    ${p.skills.map((x) => x.ref).join(", ") || "none"}${p.manual.length ? `  (+ by hand: ${p.manual.join(", ")})` : ""}`);
      console.log(`  tokens    ${p.tokens.unknown === p.count ? "unknown until installed" : `~${p.tokens.known}${p.tokens.unknown ? `, plus ${p.tokens.unknown} not on disk, cost unknown` : ""}`}`);
      if (p.requires.length) console.log(`  needs     ${p.requires.map((r) => r.label).join("; ")}`);
      if (p.skills.length) console.log(`  licence   ${[...new Set(p.skills.map((x) => x.licence))].join(", ")}`);
      if (p.check) console.log(`  checked   ${p.check.date} at ${Object.entries(p.check.commits).map(([sid, sha]) => `${sid}@${sha.slice(0, 7)}`).join(", ")}: ${p.check.note}`);
      for (const w of p.conflicts) console.log(`  warning   ${w.refs.join(" + ")}: ${w.why}`);
      console.log("");
    }
    for (const l of cmp.listed) console.log(`also worth knowing: ${l.title}: ${l.note} (${l.url})`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

/**
 * `try <category> <preset|skill…> --project <dir>`: installs into one project
 * only, with the skills CLI's -p run in that folder. The folder is added to
 * config `projects` before anything runs, and the install is recorded under
 * it; the global choice, global skills and global lockfile are untouched.
 * Nothing is installed over a skill already in the project.
 */
async function cmdTry(rest: string[], mode: Mode) {
  const at = rest.indexOf("--project");
  const dir = at >= 0 ? rest[at + 1] : undefined;
  const [cat, ...values] = rest.filter((a, i) => !a.startsWith("-") && !(at >= 0 && i === at + 1));
  try {
    if (!cat || !values.length || dir === undefined) throw new Error("usage: hashstack try <category> <preset|skill…> --project <dir> [--dry-run [--json]] [--yes]");
    const manifest = loadManifest(ROOT);
    const c = Object.hasOwn(manifest.categories, cat) ? manifest.categories[cat] : undefined;
    if (!c || c.comingSoon) throw new Error(`unknown category: ${cat}`);
    const project = checkProjectDir(HOME, dir);
    const preset = values.length === 1 && Object.hasOwn(c.presets, values[0]) ? c.presets[values[0]] : undefined;
    const picks = preset ? preset.picks : values;
    if (!preset) for (const ref of picks) checkPick(HOME, manifest, ref);

    const desired = picks.map((ref) => { const { source, name } = offerOf(manifest.sources, ref)!; return { ref, repo: source.repo, pin: source.ref, name }; });
    const manual = (preset?.manual ?? []).flatMap((m) => { const s = manifest.sources[m]; return s?.kind === "manual" ? [{ source: m, note: `${s.note} (${s.url})` }] : []; });
    const held = (folder: string) => PROJECT_ROOTS.map((r) => join(project, ROOTS[r], folder)).find((p) => existsSync(p));
    const { ops, warnings } = planInto(project, desired, managedIn(HOME, { project }), new Set(readDisabledStore(HOME).disabled.map((m) => m.disabledId)), held, manual);
    const origin = () => undefined;
    const shown = toSteps("try", { ops, origin, warnings, notices: [`installs into ${project} only; your global setup is untouched`] });
    const empty = `nothing to install into ${project}`;
    if (dryRun(shown, mode, empty)) return;
    printSteps(shown, empty);
    if (shown.nothingToDo) return;
    if (!(await confirm(`Install into ${project}? Your global setup is untouched.`, mode.assumeYes))) return;
    const cfg = loadStack(HOME);
    if (!cfg.projects.includes(project)) {
      const release = acquireLock(HOME, `try ${cat}`);
      try { saveStack(HOME, { ...cfg, projects: [...cfg.projects, project] }); } finally { release(); }
    }
    runSteps({ ops, origin }, { rerun: `hashstack try ${[cat, ...values].join(" ")} --project ${project}` });
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

/** Your rule files become one profile, hashstack's rules another (the setup's "profiles" choice). */
/** The backup a write makes first: always (`fresh`), or only when there is none yet. */
const backupStep = (fresh: boolean): Step[] => (fresh || !backups(BACKUP_DIR).length ? [say.backup(backedUpFiles(HOME).length, tilde(HOME, BACKUP_DIR))] : []);

async function cmdProfileSplit(mode: Mode) {
  const mine = profiles(PROFILES_DIR).active ?? freeName(PROFILES_DIR, "my-setup");
  const ours = freeName(PROFILES_DIR, "hashstack");
  const rules = say.setUpRules(Object.values(RULE_FILES).map((rel) => `~/${rel}`));
  if (dryRun(stepsOf("rules-profiles", [...backupStep(true), ...say.profileSplit(mine, ours), rules]), mode)) return;
  if (!(await confirm("Save your rule files as a profile and give hashstack's rules a profile of their own?", mode.assumeYes))) return;
  let release: () => void;
  try {
    release = acquireLock(HOME, "profile split");
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
    return;
  }
  try {
    await splitProfiles();
  } finally {
    release();
  }
}

async function splitProfiles() {
  ensureBackup(true);
  const mine = profiles(PROFILES_DIR).active ?? freeName(PROFILES_DIR, "my-setup");
  const stack = snapshotNow();
  saveProfile(HOME, PROFILES_DIR, mine, stack);
  const ours = freeName(PROFILES_DIR, "hashstack");
  newProfile(HOME, PROFILES_DIR, ours, { rules: false, stack: null });
  useProfile(HOME, PROFILES_DIR, ours, stack);
  // After the switch, which saved the live files into it: your profile holds
  // only your rules, even if an earlier run merged hashstack's in.
  for (const rel of Object.values(RULE_FILES)) {
    const kept = join(PROFILES_DIR, mine, rel);
    if (!existsSync(kept)) continue;
    const own = withoutOurs(read(kept));
    if (own.trim()) writeFileSync(kept, own);
    else rmSync(kept);
  }
  await setUpRules(true, true);
  saveProfile(HOME, PROFILES_DIR, ours, stack);
  console.log(`\nprofiles: your rules are in "${mine}", hashstack's in "${ours}" (active).`);
  console.log(`switch back any time: hashstack profile use ${mine}`);
}

/** Saved profiles, and the shipped examples not created yet (`profile use` creates one on first use). */
function profileList() {
  const p = profiles(PROFILES_DIR);
  return { ...p, examples: exampleNames(ROOT).filter((n) => !p.list.some((x) => x.name === n)) };
}

/** The stack choices a profile saves now. */
const snapshotNow = () => stackSnapshot(loadStack(HOME), loadManifest(ROOT), claudePlugins.installed());

/**
 * `profile use <name>`: under the writer lock, back up, save the outgoing
 * profile, swap the rule files, write config, then make the disk match. A
 * failure leaves config pointing at the target; using it again finishes the
 * job. A shipped example is created on first use, like `profile split`
 * makes hashstack's profile. A dry run only previews, and creates nothing.
 */
async function cmdProfileUse(name: string, mode: Mode) {
  const saved = existsSync(join(PROFILES_DIR, name));
  const shipped = saved ? null : example(ROOT, name);
  if (!saved && !shipped) throw new Error(`no profile ${name}`);
  const prof = saved ? readStack(PROFILES_DIR, name) : shipped;
  const before = loadStack(HOME);
  const target = prof && profileConfig(before, prof, loadManifest(ROOT), claudePlugins.installed());
  const planFor = (was: StackConfig, t: NonNullable<typeof target>) => stackPlan(t.next, { plugins: claudePlugins, before: was });
  const p = target && planFor(before, target);
  const v = toSteps("profile-use", p ?? { ops: [], warnings: [], notices: ["this profile holds rule files only; your skills stay as they are"] }, [...backupStep(false), say.profileUse(name)]);
  const shown = { ...v, warnings: [...(target?.warnings ?? []), ...v.warnings], notices: [...(target?.notices ?? []), ...v.notices] };
  if (dryRun(shown, mode)) return;
  printSteps(shown);
  const release = acquireLock(HOME, `profile use ${name}`);
  try {
    ensureBackup();
    if (shipped) newProfile(HOME, PROFILES_DIR, name, { rules: false, stack: shipped });
    // Config as it is now, under the lock: a change saved since the preview is the one switched from.
    const was = loadStack(HOME);
    const t = prof && profileConfig(was, prof, loadManifest(ROOT), claudePlugins.installed());
    const savedAs = useProfile(HOME, PROFILES_DIR, name, snapshotNow());
    if (t) saveStack(HOME, t.next);
    if (shipped) {
      await setUpRules(true, true);
      saveProfile(HOME, PROFILES_DIR, name, shipped);
    }
    if (savedAs !== name) console.log(`saved current setup as "${savedAs}"`);
    console.log(`active: ${name} (agents read it from their next session)`);
    // Planned again under the lock, against the disk as it is now.
    const now = t && planFor(was, t);
    if (now?.ops.length) runSteps(now, { held: true, rerun: `hashstack profile use ${name}` });
  } finally {
    release();
  }
}

async function cmdProfile(rest: string[], mode: Mode) {
  const [sub, name] = [rest[0], rest.slice(1).find((a) => !a.startsWith("-"))];
  const fail = (msg: string) => {
    console.error(msg);
    process.exitCode = 1;
  };
  try {
    if (!sub || sub === "list") {
      const { active, list, examples } = profileList();
      if (!list.length) console.log("no profiles yet. hashstack profile save <name> stores your current rule files and stack.");
      for (const p of list) console.log(`  ${p.name === active ? "*" : " "} ${p.name.padEnd(20)} ${p.agents.join(", ") || "no rule files"}`);
      for (const n of examples) console.log(`    ${n.padEnd(20)} example (hashstack profile use ${n} creates it)`);
      return;
    }
    if (!name) return fail(`usage: hashstack profile ${sub} <name>`);
    if (!PROFILE_NAME.test(name)) return fail(`profile names are lowercase letters, digits and dashes, like work or my-setup`);
    if (sub === "use") return await cmdProfileUse(name, mode);
    if (sub !== "save" && sub !== "new" && sub !== "remove") return fail("usage: hashstack profile list|use|save|new|remove <name>");
    const empty = rest.includes("--empty");
    if (sub === "new") checkNew(PROFILES_DIR, name);
    if (sub === "remove") checkRemove(PROFILES_DIR, name);
    const preview = sub === "save" ? say.profileSave(name) : sub === "new" ? say.profileNew(name, empty) : say.profileRemove(name);
    if (dryRun(stepsOf(`profile-${sub}`, [preview]), mode)) return;
    const release = acquireLock(HOME, `profile ${sub} ${name}`);
    try {
      if (sub === "save") {
        saveProfile(HOME, PROFILES_DIR, name, snapshotNow());
        console.log(`saved current rule files and stack as "${name}" (active)`);
      } else if (sub === "new") {
        newProfile(HOME, PROFILES_DIR, name, empty ? { rules: false, stack: null } : { rules: true, stack: snapshotNow() });
        console.log(`created ${name}${empty ? " (empty)" : " from your current rule files and stack"}. hashstack profile use ${name} switches to it.`);
      } else {
        removeProfile(PROFILES_DIR, name);
        console.log(`removed ${name}`);
      }
    } finally {
      release();
    }
  } catch (err) {
    fail((err as Error).message);
  }
}

// ---------------------------------------------------------------- agents
/** Exit code of the agent's own sign-in check: true, false, or null when it can't tell. */
function signedIn(path: string, argv: string[]): Promise<boolean | null> {
  return new Promise((done) => {
    // A .cmd shim (npm install on Windows) starts only through a shell; argv is from the catalog.
    const shim = /\.(cmd|bat)$/i.test(path);
    const child = spawn(shim ? `"${path}"` : path, argv, { stdio: "ignore", shell: shim, windowsHide: true, timeout: 8000 });
    child.on("error", () => done(null));
    child.on("close", (code, signal) => done(signal ? null : code === 0));
  });
}

async function agentsState() {
  const detected = detectAgents();
  return Promise.all(
    Object.entries(CATALOG).map(async ([id, s]) => {
      const path = locateAgent(s);
      const install = s.install ? (process.platform === "win32" ? s.install.windows : s.install.unix) : null;
      return {
        id,
        label: s.label,
        blurb: s.blurb,
        docs: s.docs,
        featured: s.featured,
        installed: path !== null,
        path,
        install,
        signedIn: path && s.auth ? await signedIn(path, s.auth) : null,
        signIn: s.signIn ?? null,
        rules: s.rules && detected[s.rules] ? rulesState(s.rules) : null,
      };
    }),
  );
}

async function cmdAgentInstall(id: string | undefined, mode: Mode) {
  const spec = id && Object.hasOwn(CATALOG, id) ? CATALOG[id] : undefined;
  if (!spec?.install) {
    const ids = Object.keys(CATALOG).filter((k) => CATALOG[k].install);
    console.error(`usage: hashstack agents install <${ids.join("|")}>`);
    process.exitCode = 1;
    return;
  }
  const before = locateAgent(spec);
  const win = process.platform === "win32";
  const command = win ? spec.install.windows : spec.install.unix;
  // What the installer does is the vendor's: the preview says what runs, not what it installs.
  if (dryRun(before ? stepsOf("agent-install", [], { notices: [`${spec.label} is already installed at ${before}`] }) : stepsOf("agent-install", [say.agentInstall(spec.label, command)]), mode)) return;
  if (before) {
    console.log(`ok      ${spec.label} is already installed at ${before}`);
    return;
  }
  if (!(await confirm(`Run the official ${spec.label} installer: \`${command}\`?`, mode.assumeYes))) return;
  // The vendor's script, unpinned: the one thing hashstack runs from the
  // internet as-is. No stdin, so no installer waits on a prompt nobody sees.
  const env = { ...process.env, CODEX_NON_INTERACTIVE: "1" };
  const [shell, ...args] = win ? ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command] : [spec.install.shell, "-c", command];
  const r = spawnSync(shell, args, { stdio: ["ignore", "inherit", "inherit"], env, windowsHide: true, timeout: 10 * 60_000 });
  // `curl | sh` can exit 0 when the download failed, so the binary decides.
  const path = locateAgent(spec);
  if (!path) {
    console.log(`\nnot installed: ${spec.label} isn't on PATH or where its installer puts it${r.status ? ` (installer exit ${r.status})` : ""}. Install guide: ${spec.docs}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\ninstalled: ${spec.label} at ${path}`);
  if (spec.signIn) console.log(`sign in from a terminal: ${spec.signIn}`);
}

async function cmdAgents(rest: string[], assumeYes: boolean) {
  if (rest[0] === "install") return cmdAgentInstall(rest.find((a, i) => i > 0 && !a.startsWith("-")), modeOf(rest, assumeYes));
  const list = await agentsState();
  if (rest.includes("--json")) return console.log(JSON.stringify(list, null, 2));
  for (const a of list) {
    const status = !a.installed ? "not installed" : a.signedIn === true ? "signed in" : a.signedIn === false ? "not signed in" : "installed";
    console.log(`  ${a.id.padEnd(9)} ${status.padEnd(14)} ${a.label}${a.rules ? `  (${WORDS.rules[a.rules].toLowerCase()})` : ""}`);
  }
  console.log("\nhashstack agents install <claude|codex|agy>   ·   more agents: their own install guides (agents --json lists links)");
}

// ---------------------------------------------------------------- main
const DEPLOY_POINTER =
  "- Deploy targets and secret references: read ~/.config/hashstack/deploy/DEPLOY.md when deploying; it never holds secret values.";

/** The personal rules with the deploy pointer line added. */
const withPointer = (overlay: string) => `${overlay}${overlay && !overlay.endsWith("\n") ? "\n" : ""}${DEPLOY_POINTER}\n`;

/** `deploy add` and `deploy remove` preview their writes; add's pointer line in the personal rules refreshes the rule files too. */
function deploySteps(args: string[]): Steps {
  const [sub, name] = parseDeploy(args).positional;
  if (sub === "remove") return stepsOf("deploy-remove", [say.deployRemove(name)]);
  const saved = Object.hasOwn(loadProfiles(DEPLOY_PROFILES), name);
  const save = say.deploySave(name, saved ? (args.includes("--replace") ? "replace" : "merge") : "new");
  const overlay = overlayNow() ?? "";
  if (overlay.includes("deploy/DEPLOY.md")) return stepsOf("deploy-save", [save]);
  const rules = rulePlan(false, withPointer(overlay));
  return stepsOf("deploy-save", [save, say.deployPointer(tilde(HOME, OVERLAY_RULES)), ...ruleSteps(rules, false)], { notices: ruleNotices(rules) });
}

async function deploy(args: string[], assumeYes: boolean) {
  const mode = modeOf(args, assumeYes);
  process.exitCode = cmdDeploy(args, DEPLOY_DIR, DEPLOY_PROFILES, DEPLOY_DOC, { dryRun: mode.dryRun });
  if (process.exitCode !== 0) return;
  if (mode.dryRun) {
    if (args[0] === "add" || args[0] === "remove") dryRun(deploySteps(args), mode);
    return;
  }
  if (args[0] !== "add") return;
  const overlay = overlayNow() ?? "";
  if (overlay.includes("deploy/DEPLOY.md")) return;
  if (await confirm(`Add one line to your personal rules so agents know where deploy targets live?`, assumeYes)) {
    mkdirSync(OVERLAY, { recursive: true });
    writeFileSync(OVERLAY_RULES, withPointer(overlay));
    await setUpRules(assumeYes);
  }
}

const USAGE = `usage: hashstack <command> [--yes] [--dry-run [--json]]

  A command that writes (all but init and update) takes --dry-run: it shows
  the numbered steps and changes nothing; with --json, as one JSON object.

  init                     detect agents, set up hashstack's rules, choose categories
  init --done              mark first-run setup finished (the control panel's setup runs this)
  agents [--json]          coding agents: installed, signed in, rules set up
  agents install <a>       install claude, codex or agy with its official installer
  status [--json]          categories and what loads into every session (read-only)
  health                   health check: agents, rules, skills lockfile (read-only)
  skills [--json] [--agent a] [--owner o] [--state s] [--duplicates] [--updates]
                           every skill any agent can see (read-only); --state disabled
                           lists disabled skills
  skills show <id> [--json]  print one skill's SKILL.md (read-only)
  skill update <id>        update one skill: hashstack's to its tested version (--updates lists them),
                           yours through skills update, a plugin's through claude plugin update
  projects [add <folder>]  project folders whose skills are listed too
  stack [--json]           categories: each one's preset, your own mix or off
  stack set <c> <preset|off>
  stack enable|disable <c> <skill>…
                           choose, preview, then make the disk match
  stack apply              make the disk match your choices
  stack manage <id>        let hashstack look after a skill installed outside it
  sources [<id>] [--all] [--json]
                           each source's curated skills; --all: everything this source offers
  compare <c> [presets…] [--json]
                           a category's presets side by side (read-only)
  try <c> <preset|skill…> --project <dir>
                           try in one project only; the global setup is untouched
  connector                connected apps: optional apps that plug into your agents
  connector on|off <c>     install a connected app's skills, or disable them
  deploy <list|show|add|remove>   deploy targets + secret references
  update                   pull hashstack, refresh rules, apply your categories, count skill updates
  rules refresh            refresh rule files after editing your personal rules
  rules setup [--backup]   write rule files for every agent, installed or not;
                           --backup backs up first
  backup [list]            back up agents' rule and settings files, or list backups
  restore <id>             put back a removed skill (a skill backup id) or
                           a rule-file backup (an id from backup list)
  disable | enable <id>    disable a skill without removing it, or enable it again
  remove <id>              remove a skill, keeping a backup
  plugin list [--json] | enable|disable|update <id>
                           Claude plugins, through claude plugin
  profile list|use|save|new|remove <name>   save and switch whole setups: rule files,
                           categories, disabled skills, plugins (new --empty: start blank)
  profile split            your rule files become one profile, hashstack's rules another
  ui [--port N] [--no-open] local control panel in your browser
    [--exit-with-stdin]    stop when stdin closes (for a window that owns it)
  secrets                  where secrets go`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const yes = rest.includes("--yes") || rest.includes("-y");
  const mode = modeOf(rest, yes);
  const arg = rest.find((a) => !a.startsWith("-"));
  const need = (what: string) => {
    console.error(`usage: hashstack ${cmd} <${what}>`);
    process.exitCode = 1;
  };
  switch (cmd) {
    case "init":
      if (rest.includes("--done")) {
        if (dryRun(stepsOf("setup-done", [say.setupDone()]), mode)) break;
        try {
          const release = acquireLock(HOME, "init --done");
          try { saveStack(HOME, { ...loadStack(HOME), setupDone: true }); } finally { release(); } // the panel's setup was finished or skipped
          console.log("setup marked done");
        } catch (err) {
          console.error((err as Error).message);
          process.exitCode = 1;
        }
      } else await cmdInit(yes);
      break;
    case "agents": await cmdAgents(rest, yes); break;
    case "status": rest.includes("--json") ? console.log(JSON.stringify(state(), null, 2)) : cmdStatus(); break;
    case "health": cmdHealth(); break;
    case "skills": cmdSkills(rest); break;
    case "skill":
      if (rest[0] === "update") await cmdSkillUpdate(rest.slice(1).find((a) => !a.startsWith("-")), mode);
      else need("update <id>");
      break;
    case "update": await cmdUpdate(yes); break;
    case "rules":
      if (rest[0] === "refresh") await cmdRules("rules-refresh", false, false, mode);
      else if (rest[0] === "setup") await cmdRules("rules-setup", true, rest.includes("--backup"), mode);
      else need("refresh|setup");
      break;
    case "backup":
      if (rest[0] === "list") {
        const all = backups(BACKUP_DIR);
        if (!all.length) console.log("no backups yet");
        for (const b of all) console.log(`  ${b.id}  ${b.present.length} file${b.present.length === 1 ? "" : "s"}`);
      } else if (!dryRun(stepsOf("backup", backupStep(true)), mode)) ensureBackup(true);
      break;
    case "restore": await cmdRestore(arg, mode); break;
    case "profile":
      if (rest[0] === "split") await cmdProfileSplit(mode);
      else await cmdProfile(rest, mode);
      break;
    case "secrets": cmdSecrets(); break;
    case "ui": {
      const p = rest.indexOf("--port");
      const port = p >= 0 ? Number(rest[p + 1]) : 0;
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        console.error("usage: hashstack ui [--port 1-65535] [--no-open] [--exit-with-stdin]");
        process.exitCode = 1;
        break;
      }
      const { startUi } = await import("./ui.ts");
      await startUi({ port, open: !rest.includes("--no-open") });
      // The pipe closes however the owner dies (quit, kill, crash), so the server can't outlive it.
      if (rest.includes("--exit-with-stdin")) process.stdin.on("end", () => process.exit(0)).on("close", () => process.exit(0)).resume();
      break;
    }
    case "disable":
    case "enable":
    case "remove": await cmdSkill(cmd, arg, mode); break;
    case "plugin": await cmdPlugin(rest, mode); break;
    case "projects": await cmdProjects(rest, mode); break;
    case "stack": await cmdStack(rest, yes); break;
    case "sources": cmdSources(rest); break;
    case "compare": cmdCompare(rest); break;
    case "try": await cmdTry(rest, mode); break;
    case "deploy": await deploy(rest, yes); break;
    case "connector": await cmdConnector(rest, yes); break;
    default:
      console.log(USAGE);
      if (cmd) process.exitCode = 1;
  }
  rl?.close();
}

main();
