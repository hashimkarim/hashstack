#!/usr/bin/env node
/**
 * hashstack — a curated agent stack you can keep or customize.
 *
 * Zero dependencies; runs directly on Node >= 22.20 (native type stripping; the pinned skills CLI needs 22.20).
 * Commands: init, status, skills, skill update, stack, sources, compare, try,
 * connector, deploy, health, update, rules, secrets, disable, enable, remove,
 * restore, plugin, projects, profile, backup, hook. Words: specs/panel/words.md.
 * Nothing is changed without confirmation; status, skills, compare, health,
 * profile show, rules show and update --check are read-only.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { AGENTS, catalogFor, checkoutSetUpIn, detectAgents, importOf, locateAgent, MARK_BEGIN, MARK_END, RULE_FILES, rulesState, type RuleAgent, type RulePaths, type RulesAgent } from "./agents.ts";
import { backedUpFiles, backup, backups, checkNew, checkRemove, example, exampleNames, freeName, newProfile, profileConfig, profiles, PROFILE_NAME, NEVER_RESTORED, outgoingName, readStack, removeProfile, restore, restorePlan, saveProfile, stackSnapshot, useProfile } from "./profiles.ts";
import { idOf, keyOf, sameScope, tilde, tokenBill, tokensOf, type PluginPort, type PluginRecord } from "./inventory.ts";
import { CLI_ROOT, PROJECT_ROOTS, READERS, ROOTS } from "./readers.ts";
import type { AgentName, BackupListed, DisableKey, FolderListed, Intent, PluginListed, ProfileShown, ProjectListed, RulesText, SkillRow, SkillShown, State, Step, Steps, UpdateCheck } from "./contract.ts";
import { describe, text as skillText, TEXT_LIMIT } from "./describe.ts";
import { fetcher } from "./fetch.ts";
import { changesOf, commit, intend, intentsFor, labelsOf, switchOf } from "./changes.ts";
import { allSources, offerOf, type SkillRef } from "./manifest.ts";
import { loadConnectors, loadManifest } from "./stack-files.ts";
import { findLockEntry, install, lockOf, skillsRoot, updateTracked } from "./skills-cli.ts";
import { configDir, stampId } from "./store.ts";
import { checkProjectDir, load as loadStack, save as saveStack, type StackConfig } from "./stack-config.ts";
import { itemsOf, type HomeState, type Rules } from "./sync-model.ts";
import { keyLabel, planInto, recordKey } from "./plan.ts";
import { say, step, stepsOf, stepText, toSteps } from "./steps.ts";
import { adapters, apply } from "./apply.ts";
import { managed, managedIn, record, type InstalledSkill } from "./install-record.ts";
import { checkPick, compareState, removeRefusal, listedRow, manualChanges, offerInLock, ownersRecord, pinsOf, planOf, readState, sourceListings, stackState, cardSource, layers, type Place, type StackPlan } from "./stack-state.ts";
import { spawnRunner } from "./run.ts";
import { checkForUpdate } from "./update-check.ts";
import { installed as installedPlugins, update as updatePlugin } from "./plugins.ts";
import { acquireLock, lockTaken } from "./lock.ts";
import { disable, DISABLED_ID, disabledStore, enable, listSkillBackups, NOT_DISABLABLE, parseAddress, pluginDisableRefusal, readDisabledStore, remove, restore as restoreSkill, SKILL_BACKUP_ID, skillBackups } from "./disable.ts";
import { WORDS } from "./words.ts";
import { health } from "./health.ts";
import { ACTIONS } from "./actions.ts";
import { stampLive } from "./live.ts";
import { HARNESSES, isHarness, main as runHook, type Harness } from "./hashstack-hook.ts";
import { batches, checkFolder, checkOurs, clearFolder, contentsOf, holdsOthers, readFolders, saveFolders, stateOf, writeFolder, isRuleAgent, ownIn, skillFolders, type Folder, type OwnSkill, type FolderState, type WriteOpts } from "./folders.ts";
import { INCLUDES, isInclude, type Include } from "./folder-copies.ts";
import { agentStateOf, checkAgentFolder, clearAgentFolder, clearing, folderBackups, removing, writeAgentFolder } from "./folder-agent.ts";
import { found as foundHarnesses, hookChanges, hookCommand, MARK as HOOK_MARK, TARGETS as HOOK_TARGETS, writeChanges } from "./hook-install.ts";
import { locate } from "./needs.ts";
import * as routes from "./routes.ts";
import * as runners from "./runners.ts";
import * as apps from "./apps.ts";
import { cmdDeploy, load as loadProfiles, LOOKS_SECRET, NAME as DEPLOY_NAME, parse as parseDeploy, REF_KINDS, SECRET_KEY, writeDoc } from "./deploy.ts";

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
const RULE_PATHS: RulePaths = { home: HOME, root: ROOT, core: CORE };
const rulesOf = (name: RuleAgent) => join(HOME, RULE_FILES[name]);
const CATALOG = catalogFor(HOME, process.env);
/** The hook agents run (src/hashstack-hook.ts), beside this file: dist/hashstack-hook.js in a build. */
const HOOK_FILE = join(dirname(fileURLToPath(import.meta.url)), `hashstack-hook${extname(fileURLToPath(import.meta.url))}`);
const HOOK_BACKUPS = join(CONFIG_DIR, "hook-backups");

// ---------------------------------------------------------------- helpers
const read = (p: string) => readFileSync(p, "utf8");
const connectors = () => loadConnectors(ROOT, loadManifest(ROOT));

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
  for (const x of s.excluded) console.log(`skipped  ${x}`);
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
  const detected = { ...detectAgents(HOME, process.env), ...(all ? { claude: true, codex: true, gemini: true } : {}) };
  // One owner per set of rule files. An installed copy (npm, the desktop app)
  // defers to a checkout whose rules are already set up, rather than adding its own
  // core beside it or refreshing blocks with an older core.
  const claudeRules = rulesOf("claude");
  const owner = CORE !== SHIPPED_CORE && existsSync(claudeRules) ? checkoutSetUpIn(read(claudeRules), ROOT) : null;
  const plan: RulePlan = { owner, copyCore: false, lines: [], cursor: detected.cursor };
  if (owner) return plan;
  plan.copyCore = CORE !== SHIPPED_CORE && (!existsSync(CORE) || read(CORE) !== read(SHIPPED_CORE));

  if (detected.claude) {
    const f = claudeRules;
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
    const f = rulesOf(name);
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

/** Whether this run may have changed rule text outside the writer lock: live.json is stamped then too. */
let rulesWritten = false;

async function setUpRules(assumeYes: boolean, all = false, freshBackup = false) {
  if (freshBackup) ensureBackup(true);
  const plan = rulePlan(all);
  if (plan.owner) return console.log(`ok      ${OWNED_ELSEWHERE(plan.owner)}`);
  if (plan.copyCore) {
    mkdirSync(dirname(CORE), { recursive: true });
    writeFileSync(CORE, read(SHIPPED_CORE));
    rulesWritten = true;
    console.log(`copied  core to ${CORE}`);
  }
  for (const l of plan.lines) {
    if ("ok" in l) console.log(l.ok);
    else if (await confirm(l.ask, assumeYes)) {
      ensureBackup();
      mkdirSync(dirname(l.file), { recursive: true });
      writeFileSync(l.file, l.text);
      rulesWritten = true;
      console.log(l.done);
    }
  }
  if (plan.cursor) console.log(`note    ${CURSOR_NOTE}`);
}

/** `rules show core|personal`: hashstack's rules as agents import them, or Your personal rules, as plain text (read-only). */
function cmdRulesShow(which: string | undefined, json: boolean) {
  if (which !== "core" && which !== "personal") {
    console.error("usage: hashstack rules show core|personal [--json]");
    process.exitCode = 1;
    return;
  }
  const path = which === "core" ? CORE : OVERLAY_RULES;
  const text = existsSync(path) ? read(path) : "";
  const shown: RulesText = { which, path, exists: existsSync(path), text, bytes: Buffer.byteLength(text) };
  if (json) return console.log(JSON.stringify(shown, null, 2));
  if (!shown.exists) return console.log(`${path} doesn't exist yet${which === "personal" ? "; write your own rules there and run hashstack rules refresh" : "; hashstack rules refresh copies it there"}`);
  process.stdout.write(text);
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

// ---------------------------------------------------------------- device sync (specs/device-sync)
/** Without any hashstack copy's core import (the shape checkoutSetUpIn reads): each names a folder on one computer. */
const withoutCoreImports = (text: string) => text.split(/\r?\n/).filter((l) => { const t = l.trim(); return !(t.length > "@/core/AGENTS.md".length && t.startsWith("@") && t.endsWith("/core/AGENTS.md")); }).join("\n");
/** Rule text that syncs: each file's own lines, kept only when there are some. `at`: where the rule files are. */
function ownRules(at: string, personal: string | null): Rules {
  const r: Rules = {};
  if (personal !== null && personal.trim() !== "") r.personal = personal;
  for (const a of Object.keys(RULE_FILES) as RuleAgent[]) {
    const f = join(at, RULE_FILES[a]);
    const own = existsSync(f) ? withoutOurs(withoutCoreImports(read(f))) : "";
    if (own.trim() !== "") r[a] = own;
  }
  return r;
}

/** What this computer holds that can sync, read from disk; the model leaves out everything that never syncs. */
function homeState(): HomeState {
  const { categories, connected, disabled, plugins } = loadStack(HOME);
  return {
    stack: { categories, connected, disabled, plugins },
    rules: ownRules(HOME, overlayNow()),
    profiles: Object.fromEntries(profiles(PROFILES_DIR).list.map(({ name }) => [name, { stack: readStack(PROFILES_DIR, name), rules: ownRules(join(PROFILES_DIR, name), null) }])),
    deploy: loadProfiles(DEPLOY_PROFILES),
  };
}

/** `sync items [--json]`: this computer's items and their hashes. No network. */
function cmdSyncItems(rest: string[]) {
  const items = itemsOf(homeState()).map(({ id, hash }) => ({ id, hash }));
  if (rest.includes("--json")) console.log(JSON.stringify(items, null, 2));
  else for (const i of items) console.log(`  ${i.hash.slice(0, 12)}  ${i.id}`);
}

/** Everything `status` knows, as data. The control panel and the gpui app read only this. */
function state(): State {
  const cfg = loadStack(HOME);
  const detected = detectAgents(HOME, process.env);
  const agents = (Object.keys(AGENTS) as RulesAgent[]).map((name) => {
    const rules = detected[name] ? rulesState(name, RULE_PATHS) : null;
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
    personalRules: { path: OVERLAY_RULES, exists: existsSync(OVERLAY_RULES), bytes: Buffer.byteLength(overlayNow() ?? "") },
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
  const detected = detectAgents(HOME, process.env);
  const r = stackRead(cfg);
  const p = planOf(r);
  console.log("agents :", Object.keys(detected).filter((k) => detected[k as RulesAgent]).join(", ") || "none detected");
  console.log("connected:", cfg.connected.join(", ") || "none");
  console.log("\ncategories:");
  for (const c of stackState(p).categories) console.log(`  ${c.id.padEnd(10)} ${modeLabel(c).padEnd(28)} ${c.title}`);
  for (const n of p.notices) console.log(`note: ${n}`);
  const rows = tokenBill(r.rows());
  const total = rows.reduce((s, r) => s + r.bytes, 0);
  console.log(`\nloaded into every session: ~${total} bytes (~${tokensOf(total)} tokens) of skill descriptions`);
  for (const r of rows.slice(0, 5)) console.log(`  ${String(r.bytes).padStart(6)}  ${r.name}`);
  if (rows.length > 5) console.log(`  ...and ${rows.length - 5} more (hashstack skills --sort tokens lists all)`);
}

const OWNERS: SkillRow["owner"]["kind"][] = ["category", "connector", "plugin", "notChosen", "yours"];
const STATES = Object.keys(WORDS.state) as SkillRow["state"][];

const SORTS = ["tokens", "name"] as const;
const SKILLS_USAGE = `usage: hashstack skills [--json] [--search <text>] [--sort ${SORTS.join("|")}] [--scope global|<project folder>] [--agent ${Object.keys(READERS).join("|")}] [--owner ${OWNERS.join("|")}] [--state ${STATES.join("|")}] [--duplicates] [--updates]`;

/** Every skill any agent can see, in HOME and the configured project folders (read-only). */
function cmdSkills(rest: string[]) {
  if (rest[0] === "show") return cmdSkillShow(rest[1], rest.includes("--json"));
  // Each valued flag takes the next argument as its value, never as a flag of its own.
  const values: Record<string, string> = {};
  const switches = new Set<string>();
  let bad = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (["--search", "--sort", "--scope", "--agent", "--owner", "--state"].includes(a) && i + 1 < rest.length) values[a] = rest[++i];
    else if (["--json", "--duplicates", "--updates"].includes(a)) switches.add(a);
    else if (a.startsWith("-")) bad = true;
  }
  const { "--agent": agent, "--owner": owner, "--state": state, "--search": search, "--sort": sort, "--scope": scopeArg } = values;
  let scope: string | undefined;
  if (scopeArg !== undefined && scopeArg !== "global") {
    const real = existsSync(scopeArg) ? realpathSync(scopeArg) : scopeArg;
    scope = stackRead().projects.dirs.find((d) => d === real);
    if (!scope) bad = true;
  } else scope = scopeArg;
  if (bad || (agent !== undefined && !(agent in READERS)) || (owner !== undefined && !OWNERS.includes(owner as SkillRow["owner"]["kind"])) || (state !== undefined && !STATES.includes(state as SkillRow["state"])) || (sort !== undefined && !SORTS.includes(sort as (typeof SORTS)[number]))) {
    console.error(scope === undefined && scopeArg !== undefined ? `${scopeArg} isn't a listed project folder (hashstack projects lists them)\n${SKILLS_USAGE}` : SKILLS_USAGE);
    process.exitCode = 1;
    return;
  }
  const needle = search?.toLowerCase();
  const read = stackRead(loadStack(HOME), claudePlugins);
  const records = claudePlugins.installed();
  // The scan sees no file for a disabled skill; its description is in its disabled copy.
  const rows = read.rows().map((r) => (r.state === "disabled" ? { ...r, description: describe(read, r.id).own ?? "" } : r)).filter((r) =>
    (agent === undefined || r.readers.some((x) => x.agent === (agent as AgentName))) &&
    (owner === undefined || r.owner.kind === owner) &&
    (state === undefined || r.state === state) &&
    (scope === undefined || (scope === "global" ? r.where.scope === "global" : r.where.scope !== "global" && r.where.scope.project === scope)) &&
    (needle === undefined || r.name.toLowerCase().includes(needle) || r.description.toLowerCase().includes(needle)) &&
    (!switches.has("--duplicates") || r.installedTwice.length > 0 || r.similar.length > 0) &&
    (!switches.has("--updates") || r.updateAvailable !== undefined));
  if (sort === "tokens") rows.sort((a, b) => b.tokens - a.tokens);
  else if (sort === "name") rows.sort((a, b) => a.name.localeCompare(b.name));
  if (switches.has("--json")) return console.log(JSON.stringify(rows.map((r) => listedRow(read, r)), null, 2));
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
    const { refused } = switchOf(read, { id: r.id, ref: null, state: r.state });
    if (refused) console.log(`        ${refused}${refused === NOT_DISABLABLE && r.owner.kind === "plugin" ? ` (hashstack plugin disable ${r.owner.plugin})` : ""}`);
  }
}

/**
 * `skills show <id|ref>`: any skill, on disk, disabled or only offered: its
 * description, token figure and tested version, then its SKILL.md as plain
 * text (src/describe.ts). Fetches at most once per skill and pin.
 */
async function cmdSkillShow(idOrRef: string | undefined, json: boolean) {
  try {
    if (!idOrRef) throw new Error("usage: hashstack skills show <id|ref> [--json]   (an id from hashstack skills, or a ref like anthropic-skills:frontend-design)");
    const read = stackRead(loadStack(HOME), claudePlugins);
    const text = await skillText(read, idOrRef, fetcher()); // first: a text it fetches is cached, so the description reads it
    const description = describe(read, idOrRef);
    if (json) return console.log(JSON.stringify({ description, text } satisfies SkillShown, null, 2));
    const d = description;
    console.log(`${d.name}${d.ref ? `  (${d.ref})` : ""}  ${d.state === "notInstalled" ? WORDS.card.notInstalled : WORDS.state[d.state]}`);
    if (d.own) console.log(d.own);
    if (d.summary) console.log(`summary: ${d.summary}`);
    if (d.tokens) console.log(`${WORDS.figure.tokens(d.tokens.value, d.tokens.exact)} loaded into every session`);
    if (d.testedVersion) console.log(`tested version: ${d.testedVersion.repo} at ${d.testedVersion.commit.slice(0, 12)}${d.testedVersion.checked ? `, checked ${d.testedVersion.checked}` : ""}`);
    if (d.licence) console.log(`licence: ${d.licence}`);
    console.log("");
    if ("unavailable" in text) return console.log(`(no SKILL.md to show: ${text.unavailable})`);
    process.stdout.write(text.text);
    if (text.truncated) console.error(`\n(cut at ${TEXT_LIMIT / 1024} KB of ${text.bytes} bytes)`);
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
  const on = sub === "on";
  await changeStack(`connector ${sub} ${name}`, [{ kind: "connector", id: name, on }], modeOf(rest, assumeYes));
}

async function cmdInit(assumeYes: boolean) {
  console.log("hashstack init — a curated agent stack. Answer a few questions;");
  console.log("nothing installs without your confirmation.\n");
  const detected = detectAgents(HOME, process.env);
  console.log("agents :", Object.keys(detected).filter((k) => detected[k as RulesAgent]).join(", ") || "none");
  if (!Object.values(detected).some(Boolean)) {
    console.log("\nNo coding agent found. Install one first, e.g. Claude Code:");
    console.log("  https://claude.com/claude-code");
    process.exitCode = 1;
    return;
  }

  mkdirSync(OVERLAY, { recursive: true });
  await setUpRules(assumeYes);

  // Each yes sets that category to its recommended preset; one preview and apply covers them all.
  const choices: Intent[] = [];
  for (const [id, c] of Object.entries(loadManifest(ROOT).categories)) {
    const [preset, p] = Object.entries(c.presets).find(([, x]) => x.recommended) ?? Object.entries(c.presets)[0] ?? [];
    if (c.comingSoon || !preset || !p) continue;
    if (await confirm(`\n${c.question}\n  -> set ${c.title} to "${p.title}"?`, assumeYes)) choices.push({ kind: "choose", category: id, to: { preset } });
  }
  await changeStack("init", choices, { assumeYes, dryRun: false, json: false });

  const names = Object.keys(connectors());
  if (names.length) console.log(`\nOptional connected apps (off): ${names.join(", ")} — see \`hashstack connector\`.`);

  console.log(`\nDone. Personal rules go in ${OVERLAY_RULES} — updates never touch it;`);
  console.log("run `hashstack rules refresh` after editing it so embedded copies refresh.");
  console.log("`hashstack status` shows what loads into every session; keep it lean.");
}

/** `health [--json]`: what needs you, each with its fix, then needs and the checks (read-only; never fetches; asks `claude plugin list` once). */
function cmdHealth(json: boolean) {
  const h = health(stackRead(loadStack(HOME), claudePlugins), { core: CORE, personalRules: OVERLAY_RULES });
  if (json) return console.log(JSON.stringify(h, null, 2));
  console.log(h.attention.length ? "needs your attention:" : "nothing needs your attention");
  for (const a of h.attention) {
    console.log(`  ${a.severity === "act" ? "!" : "-"} ${a.title}: ${a.detail}`);
    if (a.fix && "action" in a.fix) {
      const spec = ACTIONS[a.fix.action];
      const args = spec.args(a.fix.body);
      // A batch of changes reads its intents on stdin, so the line pipes them in and keeps --yes: with stdin taken, it can't ask.
      const stdin = spec.input ? `echo '${spec.input(a.fix.body)}' | ` : "";
      if (Array.isArray(args)) console.log(`      ${a.fix.label}: ${stdin}hashstack ${args.filter((x) => spec.input || x !== "--yes").join(" ")}`);
    } else if (a.fix) console.log(`      ${a.fix.label}: ${a.fix.docs}`);
  }
  if (h.needs.length) console.log("\nneeds:");
  for (const n of h.needs) {
    console.log(`  ${n.state === "met" ? "ok" : n.state === "notFound" ? "!!" : "? "}  ${n.line}`);
  }
  console.log("\nchecks:");
  for (const c of h.checks) console.log(`  ${c.ok ? "ok" : "!!"}  ${c.label.padEnd(20)} ${c.detail}`);
}

/**
 * `update`: pull hashstack (a clone), refresh the rules, make the disk match
 * your choices, then count skill updates. A failed pull stops it: nothing
 * after it runs, so it never reports an update that didn't happen. `--check` only asks whether a newer
 * hashstack exists; `--dry-run` previews the steps.
 */
async function cmdUpdate(rest: string[], mode: Mode) {
  if (rest.includes("--check")) return updateCheck(rest.includes("--json"));
  if (dryRun(updateSteps(), mode)) return;
  const assumeYes = mode.assumeYes;
  if (existsSync(join(ROOT, ".git")) && (await confirm(`git pull hashstack at ${ROOT}?`, assumeYes))) {
    // In the checkout as the working directory, never as an argument (the Runner uses a shell on Windows).
    if (spawnRunner("git", ["pull", "--ff-only"], { cwd: ROOT, stream: true }).code !== 0) {
      console.error("git pull failed, so hashstack wasn't updated; your rules and skills weren't touched");
      process.exitCode = 1;
      return;
    }
    rulesWritten = true; // a clone's agents import its core in place
  }
  await setUpRules(assumeYes); // refresh embedded core and personal-rules blocks
  // Installs stay at the manifest's pinned refs: versions move only when the
  // curated manifest moves, never by an unpinned `skills update`.
  if (choosesAnything(loadStack(HOME))) await cmdStack(["apply"], assumeYes);
  // A count only: a skill moves to a new pin when you ask (hashstack skill update <id>).
  const updates = skillRows().filter((r) => r.updateAvailable).length;
  if (updates) console.log(`${updates} skill${updates === 1 ? " has an update" : "s have updates"} available: hashstack skills --updates lists them, hashstack skill update <id> updates one, hashstack skill update --all updates every one`);
  console.log("personal rules untouched:", OVERLAY);
}

const choosesAnything = (cfg: StackConfig) => Object.values(cfg.categories).some((c) => c !== "off") || cfg.connected.length > 0;

/** `update`'s steps as this hashstack plans them: the pull (a clone only), the rule files, then the stack plan. */
function updateSteps(): Steps {
  const pull = existsSync(join(ROOT, ".git")) ? [say.hashstackPull()] : [];
  const rules = rulePlan(false);
  const cfg = loadStack(HOME);
  const p = choosesAnything(cfg) ? stackPlan(cfg, { plugins: claudePlugins }) : { ops: [], warnings: [], notices: [] };
  const s = toSteps("hashstack-update", p, [...pull, ...ruleSteps(rules, false)]);
  const later = pull.length ? ["the steps after the pull are planned by the hashstack you have now; a newer one may plan more"] : [];
  return { ...s, notices: [...ruleNotices(rules), ...later, ...s.notices] };
}

/** `update --check`: whether a newer hashstack exists, through git or npm; nothing is written. */
function updateCheck(json: boolean) {
  const c: UpdateCheck = checkForUpdate(ROOT, spawnRunner);
  if (json) return console.log(JSON.stringify(c, null, 2));
  const short = (v: string) => (c.install === "clone" ? v.slice(0, 12) : v);
  if (c.latest === null) {
    console.error(`couldn't check for a newer hashstack: ${c.why}`);
    process.exitCode = 1;
  } else if (c.newer) console.log(`a newer hashstack is available: ${short(c.latest)} (you have ${short(c.have)}); ${c.install === "clone" ? "hashstack update pulls it" : "update the package you installed hashstack from"}`);
  else console.log(`hashstack is up to date (${short(c.have)})`);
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
  const { put, removed } = restorePlan(HOME, BACKUP_DIR, id);
  const shown = (p: string) => tilde(HOME, join(HOME, p));
  const s = stepsOf("backup-restore", [...backupStep(true), ...put.map((p) => say.backupPut(shown(p))), ...removed.map((p) => say.backupRemove(shown(p)))], { excluded: NEVER_RESTORED.map((p) => say.neverRestored(shown(p))) });
  if (dryRun(s, mode)) return;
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

const disabledIdOf = (id: string) => (DISABLED_ID.test(id) ? id : idOf(parseAddress(id)));

/** What remove or restore of one skill would do, checked as the command checks it; throws what it would refuse. */
function skillSteps(cmd: "remove" | "restore", id: string): Steps {
  const stored = (disabledId: string) => readDisabledStore(HOME).disabled.find((m) => m.disabledId === disabledId);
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
    if (cmd === "disable" || cmd === "enable") {
      return await changeStack(`${cmd} ${id}`, intentsFor(stackRead(loadStack(HOME), claudePlugins), disabledIdOf(id), cmd === "enable"), mode);
    }
    if (cmd === "remove") {
      const row = rowOf(id);
      const refused = row ? removeRefusal(row) : null;
      if (refused) throw new Error(refused);
    }
    if (dryRun(skillSteps(cmd, id), mode)) return;
    const prompt = cmd === "remove" ? `Remove ${id}? It is kept as a backup in ${skillBackups(HOME)} first.` : `Put removed skill ${id} back where it was?`;
    if (!(await confirm(prompt, mode.assumeYes))) return;
    const release = acquireLock(HOME, `${cmd} ${id}`);
    try {
      if (cmd === "remove") {
        const b = remove(HOME, DISABLED_ID.test(id) && readDisabledStore(HOME).disabled.some((m) => m.disabledId === id) ? id : keyFor(id), process.env, { plugins: claudePlugins });
        // A removed skill is no longer disabled by hand.
        const cfg = loadStack(HOME);
        saveStack(HOME, { ...cfg, disabled: cfg.disabled.filter((k) => idOf(k) !== b.disabledId) });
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
    if (!id) throw new Error("usage: hashstack skill update <id> | --all   (an id from hashstack skills)");
    const row = rowOf(id);
    if (!row) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
    if (row.owner.kind === "plugin") return await updatePluginOf(row.owner.plugin, mode, "skill-update");
    if (row.where.scope !== "global") throw new Error(`${row.name} is in a project folder; hashstack updates only global skills, and a project install (Try) stays at the commit it was tried at`);
    const ref = managedRefOf(row);
    if (ref) return await updateManaged(pinUpdate(row, ref), mode);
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

/**
 * The install record's name for a global skill hashstack installed, or
 * undefined. A disabled folder's own record names its skill; two picks that
 * share the folder are both recorded. Only a global one: the install
 * record's managed set is global, and a project's disabled entry names a
 * project record.
 */
function managedRefOf(row: SkillRow): SkillRef | undefined {
  const slot = row.state === "disabled" ? readDisabledStore(HOME).disabled.find((m) => m.disabledId === row.id) : undefined;
  const disabledRef = slot && !("plugin" in slot.key) && !("project" in slot.key) ? slot.managed : undefined;
  if (disabledRef && managed(HOME)[disabledRef]?.scope === "global") return disabledRef;
  const hit = row.where.root === CLI_ROOT && !row.where.link ? Object.entries(ownersRecord(PLACE)).find(([, s]) => s.dir === row.dir && sameScope(s.scope, row.where.scope)) : undefined;
  return hit?.[0];
}

/** A skill hashstack installed and its source's pin now. */
type PinUpdate = { row: SkillRow; ref: SkillRef; was: InstalledSkill; offer: { repo: string; pin: string; name: string }; atPin: boolean };
function pinUpdate(row: SkillRow, ref: SkillRef): PinUpdate {
  const offer = pinsOf(stackRead(), [ref])[ref];
  if (!offer) throw new Error(`${ref}'s source isn't in the manifest any more, so there's no pin to update it to`);
  const was = managed(HOME)[ref];
  return { row, ref, was, offer, atPin: was.ref === offer.pin && was.repo === offer.repo };
}
const pinStep = (u: PinUpdate) => say.skillUpdate(u.ref, u.was.ref, u.offer.pin, u.row.state === "disabled");

/**
 * Under the writer lock: a skill to its source's pin. A disabled one is
 * enabled, installed and disabled again. A failed install leaves the record
 * at the old commit, so it still shows an update available.
 */
function installAtPin(u: PinUpdate) {
  const disabled = u.row.state === "disabled";
  if (disabled) enable(HOME, u.row.id, process.env, { plugins: claudePlugins });
  let failed: unknown;
  try {
    const [landed] = install(HOME, { repo: u.offer.repo, ref: u.offer.pin, names: [u.offer.name], scope: u.was.scope }, spawnRunner, process.env, { stream: true });
    record(HOME, u.ref, { ...u.was, repo: u.offer.repo, ref: u.offer.pin, dir: landed.dir, installedAt: new Date().toISOString() });
  } catch (e) {
    failed = e;
  }
  // Updated or not, a disabled skill stays disabled. A failed install's error is the one reported.
  if (disabled) {
    try {
      disable(HOME, recordKey(managed(HOME)[u.ref]), process.env, { plugins: claudePlugins });
    } catch (e) {
      if (!failed) throw e;
      console.error(`and disabling it again failed: ${(e as Error).message}`);
    }
  }
  if (failed) throw failed;
  console.log(`updated ${u.ref} to ${u.offer.pin.slice(0, 12)}${disabled ? "; it stays disabled" : ""}`);
}

/** A skill hashstack installed, to its source's pin now. */
async function updateManaged(u: PinUpdate, mode: Mode) {
  const preview = u.atPin
    ? stepsOf("skill-update", [], { notices: [`${u.ref} is at its tested version (${u.offer.pin.slice(0, 12)})`] })
    : stepsOf("skill-update", [pinStep(u)]);
  if (dryRun(preview, mode)) return;
  if (u.atPin) return console.log(`ok      ${u.ref} is at its pin (${u.offer.pin.slice(0, 12)})`);
  const prompt = `Update ${u.ref} from ${u.was.ref.slice(0, 12)} to the manifest's pin ${u.offer.pin.slice(0, 12)}? Its folder is replaced, so edits you made to it are lost.${u.row.state === "disabled" ? " It's disabled: the disabled copy is updated and stays disabled." : ""}`;
  if (!(await confirm(prompt, mode.assumeYes))) return;
  const release = acquireLock(HOME, `skill update ${u.row.id}`);
  try {
    installAtPin(u);
  } finally {
    release();
  }
}

/**
 * `skill update --all`: every global skill hashstack installed whose tested
 * version moved goes to its pin, with one preview, one question and one
 * writer lock. A failure is reported and the rest still update. Your own
 * and plugin skills are never in it: they have no tested version.
 */
async function cmdSkillUpdateAll(mode: Mode) {
  const updates: PinUpdate[] = [];
  const notices: string[] = [];
  for (const row of skillRows().filter((r) => r.updateAvailable)) {
    if (row.where.scope !== "global") {
      notices.push(`${row.name} in ${tilde(HOME, row.where.scope.project)} stays at the commit it was tried at; hashstack updates only global skills`);
      continue;
    }
    const ref = managedRefOf(row);
    if (!ref || updates.some((u) => u.ref === ref)) continue;
    try {
      const u = pinUpdate(row, ref);
      if (!u.atPin) updates.push(u);
    } catch (e) {
      notices.push((e as Error).message); // its source left the manifest
    }
  }
  const steps = stepsOf("skill-update-all", updates.map(pinStep), { notices });
  const atPins = "every skill hashstack installed is at its tested version";
  if (dryRun(steps, mode, atPins)) return;
  printSteps(steps, atPins);
  if (!updates.length) return;
  if (!(await confirm(`Update ${plural(updates.length, "skill")} to ${updates.length === 1 ? "its" : "their"} tested version? Each folder is replaced, so edits you made to it are lost; a disabled one stays disabled.`, mode.assumeYes))) return;
  const release = acquireLock(HOME, "skill update --all");
  let failed = 0;
  try {
    for (const u of updates) {
      try {
        installAtPin(u);
      } catch (e) {
        failed++;
        console.error(`failed  ${u.ref}: ${(e as Error).message}`);
      }
    }
  } finally {
    release();
  }
  if (failed) {
    console.error(`${plural(failed, "skill")} not updated; hashstack skill update --all tries again`);
    process.exitCode = 1;
  }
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
  if (verb === "update") {
    try {
      return await updatePluginOf(id, mode, "plugin-update");
    } catch (err) {
      console.error((err as Error).message);
      process.exitCode = 1;
      return;
    }
  }
  // Kept in config, so stack apply keeps it so; the plan runs `claude plugin enable|disable`.
  await changeStack(`plugin ${verb} ${id}`, [{ kind: "plugin", id, on: verb === "enable" }], mode);
}

/**
 * `projects`: the project folders whose skills are listed too; `projects add
 * <folder>` adds one, checked by checkProjectDir; `projects remove <folder>`
 * stops listing one, matched as config holds it (a folder that is gone can be
 * removed), unless a skill disabled by hand in it still needs it.
 */
async function cmdProjects(rest: string[], mode: Mode) {
  const [sub, dir] = rest.filter((a) => !a.startsWith("-"));
  try {
    if (!sub) {
      const cfg = loadStack(HOME);
      if (rest.includes("--json")) return console.log(JSON.stringify(cfg.projects.map((p): ProjectListed => ({ path: p, pathDisplay: tilde(HOME, p) })), null, 2));
      if (!cfg.projects.length) return console.log("no project folders (hashstack projects add <folder>)");
      for (const p of cfg.projects) console.log(`  ${p}`);
      return;
    }
    if (sub === "remove" && dir) return await removeProject(dir, mode);
    if (sub !== "add" || !dir) throw new Error("usage: hashstack projects [--json] | add <folder> | remove <folder>");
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

/** The listed folder `dir` names, as config holds it, or why it can't be removed: not listed, or a key disabled by hand still names it. */
function projectToRemove(cfg: StackConfig, dir: string): string {
  const listed = cfg.projects.find((p) => p === dir || (existsSync(dir) && existsSync(p) && realpathSync(p) === realpathSync(dir)));
  if (!listed) throw new Error(`${dir} isn't a listed project folder (hashstack projects lists them)`);
  const holding = [...cfg.disabled, ...cfg.releasing].filter((k) => "project" in k && k.project === listed);
  if (holding.length) throw new Error(`${listed} still has skills disabled by hand: ${holding.map(keyLabel).join(", ")}. Enable them first (hashstack enable <id>), or they could never be enabled again`);
  return listed;
}

async function removeProject(dir: string, mode: Mode) {
  const listed = projectToRemove(loadStack(HOME), dir);
  if (dryRun(stepsOf("projects-remove", [say.projectRemove(tilde(HOME, listed))]), mode)) return;
  if (!(await confirm(`Stop listing the skills in ${listed}? The folder and its skills stay as they are.`, mode.assumeYes))) return;
  const release = acquireLock(HOME, `projects remove ${listed}`);
  try {
    // Checked again under the lock, on config as it is now.
    const cfg = loadStack(HOME);
    const now = projectToRemove(cfg, dir);
    saveStack(HOME, { ...cfg, projects: cfg.projects.filter((p) => p !== now) });
  } finally {
    release();
  }
  console.log(`removed ${listed} from the list`);
}

// ---------------------------------------------------------------- stack: categories, presets, apply
const MATCHES = "the disk matches your choices; nothing to do";

/** The CLI's lower-case "off" and "coming soon", else the category's mode title. */
const modeLabel = (c: ReturnType<typeof stackState>["categories"][number]) => (c.comingSoon ? "coming soon" : c.mode === "off" ? "off" : c.modeTitle);

function cmdStackShow(json: boolean) {
  const p = stackPlan(loadStack(HOME), { plugins: claudePlugins });
  const view = stackState(p);
  if (json) return console.log(JSON.stringify(view, null, 2));
  for (const c of view.categories) {
    console.log(`  ${c.id.padEnd(10)} ${modeLabel(c)}${c.mode === "ownMix" ? `: ${c.picks.join(", ")}` : ""}${c.manual.length ? `  (+ by hand: ${c.manual.join(", ")})` : ""}`);
    const skills = c.sources.flatMap((s) => (s.kind === "skills-cli" ? s.skills : []));
    const refs = new Set([...c.picks, ...skills.map((sk) => sk.ref)]);
    const conflicts = view.conflicts.filter((w) => w.refs.some((r) => refs.has(r)));
    for (const w of conflicts) console.log(`    ! ${w.label}: ${w.refs.join(" + ")}${w.fix ? ` (${w.fix.label})` : ""}`);
    for (const pair of c.pairs) {
      if (conflicts.some((w) => pair.refs.every((r) => w.refs.includes(r)))) continue;
      console.log(`    - ${pair.label}: ${pair.refs.join(" + ")}`);
    }
    for (const sk of skills) {
      if (sk.installedTwice.length) console.log(`    - ${sk.ref}: Installed twice`);
      if (sk.similar.length) console.log(`    - ${sk.ref}: Similar to ${sk.similar.map((s) => s.name).join(", ")}`);
    }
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
 * Every config change: intents → `intend` → preview, ask, save once, then
 * apply. Declined, refused, or a dry run, and nothing changes. Under the
 * writer lock the intents are resolved again on config as it is then, and
 * the steps planned again there, so a change saved meanwhile isn't lost.
 */
async function changeStack(command: string, intents: Intent[], mode: Mode) {
  const refuse = (refused: { why: string }[]) => {
    for (const r of refused) console.error(r.why);
    process.exitCode = 1;
  };
  const before = loadStack(HOME);
  const read = stackRead(before, claudePlugins);
  const { cfg: next, kept, refused } = intend(before, read, intents);
  if (refused.length) return refuse(refused);
  const p = stackPlan(next, { plugins: claudePlugins, before });
  const labels = labelsOf(read, intents);
  const shown = toSteps("changes-apply", p, [], { kept, intents: labels });
  if (mode.json) return console.log(JSON.stringify(shown, null, 2));
  console.log(`${plural(labels.length, "change")}:`);
  labels.forEach((l, i) => console.log(`  ${i + 1}. ${l.label}`));
  for (const k of kept) console.log(`note     kept ${k.kept}, not ${k.dropped}: ${k.why}`);
  if (dryRun(shown, mode, MATCHES)) return;
  printSteps(shown, MATCHES);
  const changed = JSON.stringify(next) !== JSON.stringify(before);
  if (!changed && !p.ops.length) return;
  if (!(await confirm(changed ? "Save this choice and apply it?" : "Apply?", mode.assumeYes))) return;
  const release = acquireLock(HOME, command);
  try {
    const done = commit(intents, {
      load: () => loadStack(HOME),
      read: (cfg) => stackRead(cfg, claudePlugins),
      save: (cfg) => saveStack(HOME, cfg),
      plan: (cfg, was) => stackPlan(cfg, { plugins: claudePlugins, before: was }),
      run: (q) => { if (q.ops.length) runSteps(q, { held: true }); },
    });
    if (done.refused.length) refuse(done.refused);
  } finally {
    release();
  }
}

/** `stack apply`, or with `--changes <file|->` a batch of intents read from a file or stdin. */
async function cmdStackApply(rest: string[], mode: Mode) {
  const at = rest.indexOf("--changes");
  if (at >= 0) {
    const from = rest[at + 1];
    if (from === undefined || (from.startsWith("-") && from !== "-")) throw new Error("usage: hashstack stack apply --changes <file|-> [--dry-run [--json]] [--yes]");
    const text = readFileSync(from === "-" ? 0 : from, "utf8");
    let json: unknown;
    try { json = JSON.parse(text); } catch { throw new Error(`${from === "-" ? "stdin" : from}: not JSON`); }
    return await changeStack("stack apply --changes", changesOf(json), mode);
  }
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
  const { ref, repo, commit } = offerInLock(PLACE, loadManifest(ROOT), key.name);
  if (dryRun(stepsOf("stack-manage", [say.manage(tilde(HOME, path), ref)]), mode)) return;
  if (!(await confirm(`Let hashstack look after ${tilde(HOME, path)} as ${ref}? When no category chooses it, apply disables it.`, mode.assumeYes))) return;
  const release = acquireLock(HOME, `stack manage ${id}`);
  try {
    record(HOME, ref, { repo, ref: commit, dir: key.name, scope: "global", installedAt: new Date().toISOString() });
  } finally {
    release();
  }
  console.log(`managed ${tilde(HOME, path)} as ${ref}`);
}

const STACK_USAGE = "usage: hashstack stack [--json] | set <category> <preset|off> | enable <category> <skill>… | disable <category> <skill>… | apply [--changes <file|->] | manage <id>   [--dry-run [--json]] [--yes]";

async function cmdStack(rest: string[], assumeYes: boolean) {
  const [sub, ...args] = rest.filter((a) => !a.startsWith("-"));
  try {
    if (!sub) return cmdStackShow(rest.includes("--json"));
    const mode = modeOf(rest, assumeYes);
    if (sub === "apply") return await cmdStackApply(rest, mode);
    if (sub === "manage") return await cmdStackManage(args[0], mode);
    if (sub !== "set" && sub !== "enable" && sub !== "disable") throw new Error(STACK_USAGE);
    const [category, ...values] = args;
    if (!category) throw new Error(STACK_USAGE);
    let intents: Intent[];
    if (sub === "set") {
      if (values.length !== 1) throw new Error(`usage: hashstack stack set ${category} <preset|off>`);
      intents = [{ kind: "choose", category, to: values[0] === "off" ? "off" : { preset: values[0] } }];
    } else {
      if (!values.length) throw new Error(`usage: hashstack stack ${sub} ${category} <source:skill>…`);
      intents = values.map((ref) => ({ kind: "skill", category, ref, on: sub === "enable" }));
    }
    await changeStack(`stack ${sub} ${category}`, intents, mode);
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
 * its curated skills, still show. A connected app's source is listed only by
 * name (its id is the app's).
 */
function cmdSources(rest: string[]) {
  const [id] = rest.filter((a) => !a.startsWith("-"));
  const all = rest.includes("--all");
  const manifest = loadManifest(ROOT);
  const sources = allSources(manifest, loadConnectors(ROOT, manifest));
  const ids = Object.keys(sources).filter((sid) => sources[sid].kind === "skills-cli");
  if (id !== undefined && !ids.includes(id)) {
    console.error(`unknown source: ${id}. Sources: ${ids.join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const listings = sourceListings(HOME, sources, id ? [id] : ids.filter((sid) => Object.hasOwn(manifest.sources, sid)), all ? spawnRunner : undefined);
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
      console.log(`  tokens    ${p.tokens ? WORDS.figure.tokens(p.tokens.value, p.tokens.exact) : "unknown until installed or listed"}`);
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
  const mine = outgoingName(PROFILES_DIR);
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
  const mine = outgoingName(PROFILES_DIR);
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
  const keptAs = outgoingName(PROFILES_DIR);
  const v = toSteps("profile-use", p ?? { ops: [], warnings: [], notices: ["this profile holds rule files only; your skills stay as they are"] }, [
    ...backupStep(false),
    say.profileKeep(keptAs, keptAs === name),
    say.profileUse(name),
    ...(shipped ? [say.setUpRules(Object.values(RULE_FILES).map((rel) => `~/${rel}`))] : []),
  ]);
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

/** `profile show <name>`: what a saved profile, or a shipped example not created yet, holds (read-only). */
function profileShow(name: string, json: boolean) {
  const saved = existsSync(join(PROFILES_DIR, name));
  const stack = saved ? readStack(PROFILES_DIR, name) : example(ROOT, name);
  if (!saved && !stack) throw new Error(`no profile ${name}`);
  const held = saved ? profiles(PROFILES_DIR).list.find((p) => p.name === name)!.agents : [];
  const shown: ProfileShown = {
    name,
    active: profiles(PROFILES_DIR).active === name,
    example: !saved,
    ruleFiles: held.map((agent) => ({ agent, path: `~/${RULE_FILES[agent]}` })),
    stack: stack && { ...stack, disabled: stack.disabled.map((key) => ({ key, label: keyLabel(key) })) },
  };
  if (json) return console.log(JSON.stringify(shown, null, 2));
  console.log(`${name}${shown.active ? " (active)" : ""}${shown.example ? " (example: hashstack profile use " + name + " creates it)" : ""}`);
  console.log(`  rule files  ${shown.ruleFiles.map((f) => f.path).join(", ") || "none"}`);
  if (!shown.stack) return console.log("  stack       not saved: switching to it leaves your skills as they are");
  const categories = Object.entries(shown.stack.categories);
  console.log(categories.length ? "  categories" : "  categories  none");
  for (const [id, c] of categories) console.log(`    ${id.padEnd(10)} ${c === "off" ? "off" : "preset" in c ? `preset ${c.preset}` : `your own mix: ${c.ownMix.join(", ") || "nothing"}`}`);
  console.log(`  connected   ${shown.stack.connected.join(", ") || "none"}`);
  console.log(`  disabled    ${shown.stack.disabled.map((d) => d.label).join(", ") || "none"}`);
  const plugins = Object.entries(shown.stack.plugins);
  console.log(`  plugins     ${plugins.map(([id, on]) => `${id} ${on ? "enabled" : "disabled"}`).join(", ") || "none"}`);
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
    if (sub === "show") return profileShow(name, rest.includes("--json"));
    if (sub !== "save" && sub !== "new" && sub !== "remove") return fail("usage: hashstack profile list|show|use|save|new|remove <name>");
    const empty = rest.includes("--empty");
    if (sub === "new") checkNew(PROFILES_DIR, name);
    if (sub === "remove") checkRemove(PROFILES_DIR, name);
    const preview = sub === "save" ? say.profileSave(name, existsSync(join(PROFILES_DIR, name)) && profiles(PROFILES_DIR).active !== name) : sub === "new" ? say.profileNew(name, empty) : say.profileRemove(name);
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

// ---------------------------------------------------------------- custom folders (specs/folders)
const FOLDER_STATE: Record<FolderState, string> = { upToDate: "up to date", changed: "its profile or hashstack's versions changed: apply it to update", damaged: "damaged: apply it to repair", notWritten: "nothing written yet: apply it" };

/** What `profile` puts in a folder now. */
/** Your own skills in this computer's skill folders, in one order. */
let ownFound: OwnSkill[] | undefined;
const ownSkills = () => (ownFound ??= skillRows()
  .filter((r) => r.owner.kind === "yours" && r.where.scope === "global" && r.where.root !== "plugin" && r.state !== "missing")
  .map((r) => ({ id: r.id, name: r.dir, from: "own", path: r.where.path, description: r.description, off: r.state === "disabled" }))
  .sort((a, b) => (`${a.name}\0${a.path}` < `${b.name}\0${b.path}` ? -1 : 1)));
const INCLUDE_WORDS: Record<Include, string> = { own: "your own skills", apps: "your connected apps' skills", plugins: "your Claude plugins' skills" };
/** What could be added to a folder of this profile, by name. */
function folderOffers(profile: string): Record<Include, string[]> {
  const stack = readStack(PROFILES_DIR, profile);
  return {
    own: ownIn({ stack, own: ownSkills }).filter((o) => !o.off).map((o) => o.name),
    apps: stack?.connected ?? [],
    plugins: Object.entries(stack?.plugins ?? {}).flatMap(([id, on]) => (on ? [id] : [])),
  };
}

function folderContents({ profile, agent, with: include = [] }: Pick<Folder, "profile" | "agent" | "with">) {
  const dir = join(PROFILES_DIR, profile);
  if (!PROFILE_NAME.test(profile) || !existsSync(dir)) throw new Error(`no saved profile ${profile}; hashstack profile list shows them`);
  const manifest = loadManifest(ROOT);
  return contentsOf(profile, {
    manifest, connectors: loadConnectors(ROOT, manifest), dir, stack: readStack(PROFILES_DIR, profile), core: read(SHIPPED_CORE), personal: overlayNow(),
    personalImport: importOf(OVERLAY_RULES), listed: (ref) => { try { checkPick(HOME, manifest, ref); return true; } catch { return false; } }, agent,
    include, own: ownSkills, plugins: () => claudePlugins.installed(),
  });
}

const folderState = (f: Folder, want: ReturnType<typeof folderContents>) => (f.agent ? agentStateOf(f.path, f.agent, want) : stateOf(f.path, want));

function folderList(json: boolean) {
  const rows = readFolders(HOME).map((f): FolderListed => {
    const { path, ...more } = f;
    const row = { path, pathDisplay: tilde(HOME, path), ...more } as Omit<FolderListed, "state">;
    try { return { ...row, state: folderState(f, folderContents(f)) }; } catch (e) { return { ...row, state: "error", error: (e as Error).message }; }
  });
  if (json) return console.log(JSON.stringify(rows, null, 2));
  if (!rows.length) console.log("no folders yet. hashstack folder add <path> --profile <name> puts a profile's skills and rules in one.");
  for (const r of rows) console.log(`  ${r.pathDisplay}  ${r.profile}${r.agent ? ` (${r.agent})` : ""}${r.follow ? ", following" : ""}${r.with ? `, with ${r.with.map((i) => INCLUDE_WORDS[i]).join(", ")}` : ""}  ${r.state === "error" ? r.error : FOLDER_STATE[r.state]}`);
}

function removeNotices(path: string, agent: RuleAgent): string[] {
  const { left, backups } = removing(path, agent);
  return [
    ...(left.length ? [`${left.join(", ")} changed since hashstack wrote ${left.length === 1 ? "it" : "them"}, so ${left.length === 1 ? "it stays" : "they stay"}`] : []),
    ...(backups.length ? [`what hashstack replaced here is kept in ${backups.map((b) => tilde(HOME, join(folderBackups(HOME), b))).join(", ")}`] : []),
  ];
}

/** Writes `want` into a folder, under the writer lock. */
function putFolder({ path, agent }: Folder, want: ReturnType<typeof folderContents>) {
  const opts: WriteOpts = { stream: true, onBatch: (b) => console.log(`install ${b.skills.map((x) => x.name).join(", ")} from ${b.repo}`) };
  const backup = agent ? writeAgentFolder(HOME, path, agent, want, spawnRunner, process.env, opts) : null;
  if (!agent) writeFolder(HOME, path, want, spawnRunner, process.env, opts);
  if (backup) console.log(`what was replaced is in ${tilde(HOME, join(folderBackups(HOME), backup))}`);
}

/** Brings each following folder that is behind its profile up to date, after a command that changed something. Never over a person's own changes, and never failing that command. */
function followFolders() {
  pluginRecords = undefined; // the command may have moved a plugin
  let list: Folder[] = [];
  try { list = readFolders(HOME).filter((f) => f.follow); } catch { /* folder list says what is wrong with it */ }
  for (const f of list) {
    const shown = tilde(HOME, f.path);
    try {
      if (f.agent) checkAgentFolder(HOME, checkFolder(HOME, f.path), f.agent);
      const want = folderContents(f);
      const state = folderState(f, want);
      if (state === "upToDate") continue;
      if (state !== "changed" || (f.agent && clearing(f.path, f.agent, want).theirs.length)) throw new Error(`something in it was changed or is missing; hashstack folder apply ${shown} shows what it would do`);
      const release = acquireLock(HOME, `folder apply ${f.path}`);
      try { putFolder(f, want); } finally { release(); }
      console.log(`updated ${shown}, which follows ${f.profile}`);
    } catch (err) {
      console.error(`couldn't update ${shown}, which follows ${f.profile}: ${(err as Error).message}`);
    }
  }
}

/** `folder list|add|apply|follow|remove`: a profile's skills and rules in a folder of your own. */
async function cmdFolder(rest: string[], mode: Mode) {
  const usage = "usage: hashstack folder list | add <path> --profile <name> [--agent claude|codex|gemini] [--follow] [--with own,apps,plugins|none] | apply <path> | follow <path> on|off | remove <path>";
  try {
    const [sub = "list"] = rest;
    if (sub === "list" || sub === "--json") return folderList(rest.includes("--json"));
    const [at, atAgent, atWith] = ["--profile", "--agent", "--with"].map((o) => rest.indexOf(o));
    const [named, asked, added] = [at, atAgent, atWith].map((i) => (i >= 0 ? rest[i + 1] : undefined));
    const switched = sub === "follow" ? rest.filter((a) => a === "on" || a === "off") : [];
    const [given, ...more] = rest.filter((a, i) => i > 0 && !a.startsWith("-") && ![at, atAgent, atWith].some((o) => o >= 0 && i === o + 1) && !switched.includes(a));
    if (!["add", "apply", "follow", "remove"].includes(sub) || (sub === "follow") !== (switched.length === 1) || (rest.includes("--follow") && sub !== "add") || !given || more.length || (sub === "add") !== (at >= 0) || (at >= 0 && !named) || (atAgent >= 0 && (sub !== "add" || !isRuleAgent(asked)))
      || (atWith >= 0 && (sub !== "add" || (added !== "none" && !added?.split(",").every(isInclude))))) throw new Error(usage);
    const listed = readFolders(HOME).find((f) => f.path === given);
    // A folder that has gone, or whose parent has, can still be taken off the list.
    const path = sub === "remove" && listed ? given : checkFolder(HOME, given);
    const have = readFolders(HOME).find((f) => f.path === path);
    if (sub !== "add" && !have) throw new Error(`${given} isn't one of your folders; hashstack folder list shows them`);
    const shownPath = tilde(HOME, path);
    const agent = isRuleAgent(asked) ? asked : have?.agent;
    if (!agent) checkOurs(path);
    else if (sub !== "remove" || existsSync(path)) checkAgentFolder(HOME, path, agent);
    const others = (list: ReturnType<typeof readFolders>) => list.filter((f) => f.path !== path);

    if (sub === "remove") {
      const s = stepsOf("folder-remove", [say.folderRemove(shownPath)], { notices: agent ? removeNotices(path, agent) : [] });
      if (dryRun(s, mode)) return;
      printSteps(s);
      if (!(await confirm(`Take hashstack's files out of ${shownPath}?`, mode.assumeYes))) return;
      const release = acquireLock(HOME, `folder remove ${path}`);
      try { if (agent) clearAgentFolder(path, agent); else clearFolder(path); saveFolders(HOME, others(readFolders(HOME))); } finally { release(); }
      return console.log(`removed ${shownPath} from your folders`);
    }

    if (sub === "follow") {
      const on = switched[0] === "on";
      const s = stepsOf("folder-follow", on === !!have!.follow ? [] : [say.folderFollow(shownPath, have!.profile, on)]);
      const same = on ? `${shownPath} already follows ${have!.profile}` : `${shownPath} doesn't follow its profile`;
      if (dryRun(s, mode, same)) return;
      printSteps(s, same);
      if (s.nothingToDo || !(await confirm(on ? `Let ${shownPath} follow ${have!.profile}?` : `Stop ${shownPath} following ${have!.profile}?`, mode.assumeYes))) return;
      const release = acquireLock(HOME, `folder follow ${path}`);
      try { saveFolders(HOME, readFolders(HOME).map((f) => (f.path === path ? { ...f, follow: on || undefined } : f))); } finally { release(); }
      return console.log(on ? `${shownPath} follows ${have!.profile}` : `${shownPath} no longer follows ${have!.profile}`);
    }

    const profile = named ?? have!.profile;
    const follow = rest.includes("--follow") || have?.follow;
    let include = added !== undefined ? INCLUDES.filter((i) => added.split(",").includes(i)) : have?.with ?? [];
    const notices: string[] = [];
    if (sub === "add" && !have && added === undefined) {
      // Asked once, when a folder is new. --yes doesn't answer these: more than the profile picks takes a yes of its own.
      const offers = folderOffers(profile);
      const some = INCLUDES.filter((i) => offers[i].length);
      if (process.stdin.isTTY && !mode.dryRun && !mode.assumeYes) {
        for (const i of some) if (await confirm(`Also put ${INCLUDE_WORDS[i]} there (${offers[i].join(", ")})?`, false)) include = [...include, i];
      } else if (some.length) notices.push(`not included: ${some.map((i) => `${INCLUDE_WORDS[i]} (${offers[i].length})`).join(", ")}; add --with ${some.join(",")} to include them`);
    }
    const folder: Folder = { path, profile, ...(agent && { agent }), ...(follow && { follow }), ...(include.length && { with: include }) };
    const want = folderContents(folder);
    const state = folderState(folder, want);
    const settled = state === "upToDate" && have?.profile === profile;
    const c = agent && !settled ? clearing(path, agent, want) : { gone: [], theirs: [] };
    const gone = c.gone.filter((p) => !c.theirs.includes(p));
    const following = [
      ...((have?.with ?? []).join() !== include.join() ? [say.folderWith(shownPath, include.map((i) => INCLUDE_WORDS[i]))] : []),
      ...(follow && !have?.follow ? [say.folderFollow(shownPath, profile, true)] : []),
    ];
    const steps = settled ? following : [
      ...batches(want.skills).map((b) => step("install", stepText({ op: "install", repo: b.repo, ref: b.commit, names: b.skills.map((x) => x.name), refs: b.skills.map((x) => x.ref), scope: { project: shownPath } }))),
      ...[...new Set(want.copied.map((x) => x.from))].map((from) => say.folderCopy(want.copied.filter((x) => x.from === from).map((x) => x.name), from === "own" ? null : from, shownPath)),
      ...(want.rules.length ? [say.folderRules(want.rules.map((r) => r.file.replace(/^rules\//, "")), shownPath)] : []),
      ...(c.theirs.length ? [say.folderReplace(c.theirs, shownPath, tilde(HOME, folderBackups(HOME)))] : []),
      ...(gone.length ? [say.folderDrop(gone, shownPath)] : []),
      agent ? say.folderRecord(shownPath) : say.folderUse(shownPath, state !== "notWritten"),
      ...following,
    ];
    const s = stepsOf(`folder-${sub}`, steps, {
      warnings: want.warnings,
      notices: [
        ...(state === "damaged" ? [`the files hashstack put in ${shownPath} were changed or are missing; this writes them again`] : []),
        ...(want.personal ? ["the rule files include your personal rules"] : []),
        ...(profiles(PROFILES_DIR).active === profile ? [`${profile} is your active profile: this uses what was last saved in it (hashstack profile save ${profile} saves your setup as it is now)`] : []),
        ...(state === "notWritten" && holdsOthers(path) ? [`${shownPath} already holds other files; hashstack ${agent ? "changes only what is listed here" : "adds hashstack.json and versions/"} and leaves the rest alone`] : []),
        ...(want.copied.length ? ["copied skills have no tested version: each apply takes them as they are on this computer"] : []),
        ...notices,
        ...(agent === "codex" && skillFolders(want).length ? ["Codex's own docs don't say it reads skills from this folder, so check that they show up there"] : []),
      ],
      excluded: want.leftOut.map((l) => `Left out: ${l.name} (${l.reason})`),
    });
    const empty = `${shownPath} is up to date`;
    if (dryRun(s, mode, empty)) return;
    printSteps(s, empty);
    if (s.nothingToDo) return;
    if (!(await confirm(`Put the profile ${profile} in ${shownPath}? This computer's own setup stays as it is.`, mode.assumeYes))) return;
    const release = acquireLock(HOME, `folder ${sub} ${path}`);
    try {
      if (!settled) putFolder(folder, want);
      saveFolders(HOME, [...others(readFolders(HOME)), folder]);
    } finally {
      release();
    }
    console.log(`done: ${shownPath} holds ${profile}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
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
  const detected = detectAgents(HOME, process.env);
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
        rules: s.rules && detected[s.rules] ? rulesState(s.rules, RULE_PATHS) : null,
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
  "- Machines, CI runners and deploy targets: read ~/.config/hashstack/deploy/DEPLOY.md before deploying or choosing a GitHub Actions runner; it never holds secret values.";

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

const APP_USAGE = `usage:
  hashstack deploy app list [--json]
  hashstack deploy app show <app> [--json]
  hashstack deploy app add <app> [--repo OWNER/NAME] [--env ENV] [--build BUILD]
                                 [--method METHOD] [--on TARGET] [--with SKILL]
                                 [--needs linux|windows|macos] [--branch BRANCH]
                                 [--url URL] [--secret NAME=REF]...
  hashstack deploy app remove <app> [--env ENV]
  hashstack deploy routes <app> [--env ENV] [--on TARGET] [--json]

An environment is production unless you name another. Adding one again changes
only what you give. BUILD is github:linux, github:windows, github:macos, here,
server:TARGET or runner:LABEL. METHOD is dokploy, ssh-compose or ssh-files, as
the target allows, or publish for a store or a registry (no --on).`;

/** `deploy app`, `deploy builds` and `deploy routes` (specs/deploy/README.md). Throws with what is wrong. */
function deployApps(args: string[], mode: Mode) {
  const json = args.includes("--json"), { positional, flags } = parseDeploy(args), [sub, second, third] = positional;
  const only = (...known: string[]) => {
    const unknown = Object.keys(flags).filter((k) => !known.includes(k));
    if (unknown.length) throw new Error(`unknown flag(s): ${unknown.map((k) => `--${k}`).join(" ")}\n${APP_USAGE}`);
  };
  const profiles = loadProfiles(DEPLOY_PROFILES), all = apps.loadApps(DEPLOY_DIR), managed = routes.managedRunners(HOME);
  const saved = (name: string | undefined) => {
    if (!name) throw new Error(APP_USAGE);
    if (!Object.hasOwn(all, name)) throw new Error(`no app named ${name}: hashstack deploy app add ${DEPLOY_NAME.test(name) ? name : "<app>"} --repo me/app ...`);
    return all[name];
  };
  const has = (name: string, env: string) => {
    if (!Object.hasOwn(all[name].environments, env)) throw new Error(`${name} has no environment named ${env}. It has: ${Object.keys(all[name].environments).sort().join(", ")}`);
  };

  if (sub === "builds") {
    only();
    const builds = routes.buildsNow(profiles), machines = routes.runnerMachines(profiles, managed);
    if (json) return console.log(JSON.stringify({ builds, machines }, null, 2));
    const about = (b: routes.Build) => (b.runsOn ? `GitHub's own, runs-on: ${b.runsOn}` : b.server ? "on the server itself" : "this computer");
    for (const b of builds) console.log(`  ${b.id.padEnd(18)} ${routes.SYSTEMS[b.system].name.padEnd(8)} ${about(b)}`);
    if (!machines.length) return;
    console.log("\nMachines for GitHub runners. Each repository needs its own there:");
    for (const m of machines) console.log(`  ${m.name.padEnd(18)} ${routes.SYSTEMS[m.system].name.padEnd(8)} ${m.repos.length ? `added for ${m.repos.join(", ")}` : m.canAdd ? `hashstack runners add <owner/repo> --on ${m.name}` : "set up by hand"}`);
    return console.log("\nhashstack deploy routes <app> asks GitHub which runners that app has.");
  }
  if (sub === "routes") {
    only("env", "on");
    const app = saved(second), env = flags.env?.at(-1), on = flags.on?.at(-1);
    if (env !== undefined) has(second, env);
    if (on !== undefined && !Object.hasOwn(profiles, on)) throw new Error(`no deploy target named ${on}`);
    const answer = routes.askGitHub(runnerPort(), app.repo);
    const list = (env === undefined ? Object.keys(app.environments).sort() : [env]).map((x) => routes.routesOf(second, app, x, profiles, managed, answer, on));
    if (json) return console.log(JSON.stringify(list, null, 2));
    return list.forEach((r, i) => { if (i) console.log(""); routes.printRoutes(r); });
  }
  if (second === undefined || second === "list") {
    only();
    if (json) return console.log(JSON.stringify(all, null, 2));
    if (!Object.keys(all).length) return console.log("no apps yet. hashstack deploy app add <app> --repo me/app --build github:linux --method ssh-compose --on <target>");
    for (const name of Object.keys(all).sort()) {
      console.log(`${name}  ${all[name].repo}`);
      for (const env of Object.keys(all[name].environments).sort()) console.log(`  ${env.padEnd(14)} ${apps.routeOf(all[name].environments[env])}`);
    }
    return;
  }
  if (second === "show") {
    only();
    const app = saved(third);
    return console.log(json ? JSON.stringify({ name: third, ...app }, null, 2) : apps.renderApp(third, app));
  }
  const keep = (next: apps.Apps) => { apps.saveApps(DEPLOY_DIR, next); writeDoc(DEPLOY_DIR, DEPLOY_DOC, profiles); };
  // Terminal only, so these two have no panel action to take a title from.
  const shown = (action: string, title: string, list: Step[], notices: string[] = []) => ({ ...stepsOf("deploy-save", list, { notices }), action, title }) as unknown as Steps;
  if (second === "add") {
    only("repo", "env", "build", "method", "on", "with", "needs", "branch", "url", "secret");
    if (!third) throw new Error(APP_USAGE);
    const plan = routes.planApp(all, profiles, third, flags);
    if (typeof plan === "string") throw new Error(plan);
    if (dryRun(shown("deploy-app-save", "Save this app?", [step("write", `Save ${plan.text}`)], plan.notices), mode)) return;
    keep({ ...all, [third]: plan.app });
    console.log(`saved ${plan.text}`);
    for (const n of plan.notices) console.log(`note  ${n}`);
    return console.log(`hashstack deploy routes ${third} says which other ways work`);
  }
  if (second === "remove") {
    only("env");
    const app = saved(third), env = flags.env?.at(-1);
    if (env !== undefined) has(third, env);
    const { [env ?? ""]: _, ...left } = app.environments, whole = env === undefined || !Object.keys(left).length;
    const text = whole ? third : `${third} ${env}`;
    if (dryRun(shown("deploy-app-remove", "Remove this app?", [step("remove", `Remove ${text} from hashstack's list. What runs on a server stays there`, true)]), mode)) return;
    const { [third]: __, ...others } = all;
    keep(whole ? others : { ...all, [third]: { ...app, environments: left } });
    return console.log(`removed ${text} from hashstack's list. What runs on a server stays there`);
  }
  throw new Error(APP_USAGE);
}

async function deploy(args: string[], assumeYes: boolean) {
  const mode = modeOf(args, assumeYes);
  if (["app", "builds", "routes"].includes(args[0])) {
    try { deployApps(args, mode); } catch (err) { console.error((err as Error).message); process.exitCode = 1; }
    return;
  }
  process.exitCode = cmdDeploy(args, DEPLOY_DIR, DEPLOY_PROFILES, DEPLOY_DOC, { dryRun: mode.dryRun, json: args.includes("--json") });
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
    rulesWritten = true;
    await setUpRules(assumeYes);
  }
}

// ---------------------------------------------------------------- runners (specs/runners/README.md)
const RUNNERS_USAGE = `usage:
  hashstack runners list [--all] [--json]
  hashstack runners add <owner/repo> --on <machine> [--label L]... [--keep-on]
  hashstack runners remove|sleep|wake <owner/repo> --on <machine>
  hashstack runners keep-on <owner/repo> --on <machine> on|off
  hashstack runners tick

A machine is a deploy target of kind windows-runner. Private repositories only.
The label is windows-ci unless you name others: use it as runs-on.`;

const runnerPort = (): runners.Port => ({
  home: HOME, run: spawnRunner, now: () => new Date(), wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  files: { hook: read(join(ROOT, "stack", "runners", "hook.ps1")), runner: read(join(ROOT, "stack", "runners", "runner.ps1")) },
});
/** An answer --yes doesn't give (R5). */
const confirmInPerson = async (prompt: string) => {
  if (process.stdin.isTTY) return confirm(prompt, false);
  throw new Error(`${prompt}\nThat needs your own answer in a terminal; --yes doesn't give it.`);
};

async function runnersList(p: runners.Port, all: boolean, json: boolean) {
  const s = runners.load(HOME);
  const mine = s.runners.map((r) => r.repo);
  let repos = s.repos;
  if (all) {
    if (!json) console.log("Asking GitHub about every repository you own. This takes a little while.");
    repos = (await runners.reposWithRunners(p)).filter((r) => !mine.includes(r));
    runners.save(HOME, { ...runners.load(HOME), repos });
  }
  const shown = [...new Set([...mine, ...repos])].sort().map((repo) => {
    const live = runners.runnersOf(p, repo);
    const ours = s.runners.filter((m) => m.repo === repo);
    const rows = [
      ...ours.map((m) => {
        const r = live.find((x) => x.name === m.name);
        return { name: m.name, state: m.asleep ? "asleep" : !r ? "not on GitHub" : r.busy ? "running a job" : r.status, labels: r?.labels ?? m.labels, machine: m.machine as string | null, keepOn: !!m.keepOn, ours: true };
      }),
      ...live.filter((x) => !ours.some((m) => m.name === x.name)).map((r) => ({ name: r.name, state: r.busy ? "running a job" : r.status, labels: r.labels, machine: null, keepOn: false, ours: false })),
    ];
    return { repo, runners: rows };
  });
  if (json) return console.log(JSON.stringify(shown, null, 2));
  if (!shown.length) return console.log("No runners known here. hashstack runners list --all looks through every repository you own.");
  for (const { repo, runners: rows } of shown) {
    console.log(repo);
    if (!rows.length) console.log("  no runners any more");
    for (const r of rows) console.log(`  ${r.name.padEnd(28)} ${r.state.padEnd(14)} ${r.labels.join(", ")}${r.ours ? `  (on ${r.machine}${r.keepOn ? ", kept on" : ""})` : "  (not added by hashstack)"}`);
  }
}

async function cmdRunners(rest: string[], mode: Mode) {
  const sub = rest[0] ?? "list", args: string[] = [], labels: string[] = [];
  let on: string | undefined, keepOn = false;
  for (let i = 1; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--on" || a === "--label") {
      const v = rest[++i];
      if (!v || v.startsWith("-")) throw new Error(`${a} needs a value`);
      if (a === "--on") on = v; else labels.push(v);
    } else if (a === "--keep-on") keepOn = true;
    else if (["--all", "--json", "--yes", "-y", "--dry-run"].includes(a)) continue;
    else if (a.startsWith("-")) throw new Error(`unknown option ${a}\n${RUNNERS_USAGE}`);
    else args.push(a);
  }
  if (sub === "list") return runnersList(runnerPort(), rest.includes("--all"), rest.includes("--json"));
  if (sub === "tick") {
    const release = runners.lock(HOME);
    if (!release) return console.log("another hashstack is changing runners; the next look is in 2 minutes");
    try {
      const problems = await runners.tick(runnerPort(), loadProfiles(DEPLOY_PROFILES), (line) => console.log(line));
      for (const x of problems) console.error(x);
      if (problems.length) process.exitCode = 1;
    } finally { release(); }
    return;
  }
  const [repo, value] = args;
  if (!["add", "remove", "sleep", "wake", "keep-on"].includes(sub) || !repo || !on || (sub === "keep-on") !== (value === "on" || value === "off")) throw new Error(RUNNERS_USAGE);
  const p = runnerPort(), machine = runners.machineOf(loadProfiles(DEPLOY_PROFILES), on), s = runners.load(HOME);
  const timers = process.platform === "linux", timer = timers && runners.timerOn(spawnRunner, HOME);
  const planned = sub === "add" ? runners.planAdd(p, s, repo, machine, labels.length ? labels : ["windows-ci"], keepOn) : null;
  const m = planned?.runner ?? runners.find(s, repo, on);
  if (!m) throw new Error(`hashstack didn't add a runner for ${repo} on ${on}`);
  const steps = {
    add: [
      step("install", `Set up a runner for ${m.repo} on ${on}, named ${m.name}, with ${m.labels.length === 1 ? "the label" : "the labels"} ${m.labels.join(", ")}`),
      step("write", `Let it take only ${m.branch} and v* tags, one job at a time on ${on}`),
      ...(timers && !timer ? [step("write", "Look for waiting jobs every 2 minutes while this computer is on, with a timer of your own user")] : []),
    ],
    remove: [
      step("remove", `Stop ${m.name} and delete its folder on ${on}, with what its jobs built there`, true),
      step("remove", `Take ${m.name} off ${m.repo} on GitHub`, true),
      ...(timer && s.runners.length === 1 ? [step("remove", "Take out the timer that looks for waiting jobs")] : []),
    ],
    sleep: m.asleep ? [] : [step("disable", `Stop ${m.name} on ${on} until a job waits for it`)],
    wake: m.asleep ? [step("enable", `Start ${m.name} on ${on}`)] : [],
    "keep-on": !!m.keepOn === (value === "on") ? [] : [step("write", value === "on" ? `Never put ${m.name} to sleep by itself` : `Put ${m.name} to sleep after ${runners.IDLE_DAYS} days without a job`)],
  }[sub as "add"];
  const notices = [
    ...(planned && !planned.mine ? [`${m.repo} belongs to someone else or an organization: that needs your own answer in a terminal`] : []),
    ...(!timers && sub === "add" ? ["Jobs waking a runner by themselves needs Linux on this computer so far; use hashstack runners wake"] : []),
  ];
  // No panel action has these yet, so the title and name are this command's own.
  const shown = { ...stepsOf("deploy-save", steps, { notices }), action: `runners-${sub}`, title: `runners-${sub}` } as unknown as Steps;
  if (dryRun(shown, mode, "nothing to change")) return;
  printSteps(shown, "nothing to change");
  if (!steps.length) return;
  if (planned && !planned.mine && !(await confirmInPerson(`${m.repo} isn't your own. Give it a runner on ${on}?`))) return;
  if (!(await confirm("Do this?", mode.assumeYes))) return;
  const release = runners.lock(HOME);
  if (!release) throw new Error("busy: another hashstack is changing runners. Try again in a moment.");
  try {
    if (sub === "add") {
      if (timers && !timer) runners.startTimer(spawnRunner, HOME, process.env.PATH ?? "", [locate("node") ?? process.execPath, realpathSync(process.argv[1]), "runners", "tick"]);
      try { await runners.add(p, machine, m); } catch (e) {
        if (timers && !runners.load(HOME).runners.length) runners.stopTimer(spawnRunner, HOME);
        throw e;
      }
      console.log(`${m.name} is online. Use it with runs-on: ${m.labels.length === 1 ? m.labels[0] : `[${m.labels.join(", ")}]`}`);
    } else if (sub === "remove") {
      runners.remove(p, machine, m);
      if (timer && !runners.load(HOME).runners.length) runners.stopTimer(spawnRunner, HOME);
      console.log(`removed ${m.name}`);
    } else if (sub === "sleep") {
      runners.sleep(p, machine, m);
      console.log(`${m.name} is asleep`);
    } else if (sub === "wake") {
      console.log(`${m.name} is online${(await runners.wake(p, machine, m)) ? ", registered again" : ""}`);
    } else {
      runners.keepOn(p, m, value === "on");
      console.log("saved");
    }
  } finally { release(); }
}

// ---------------------------------------------------------------- live sync (specs/live-sync.md)
const CODEX_TRUST = "Codex runs a new hook only after you trust it: open /hooks in Codex and trust hashstack's.";

/** What `hook install` (or `uninstall`) would write now. Install covers the agents found here; uninstall every agent's file. */
function hookPlan(install: boolean) {
  const node = locate("node") ?? process.execPath;
  const harnesses = install ? foundHarnesses(HOME, process.env) : [...HARNESSES];
  const changes = hookChanges(HOME, harnesses, install ? { install: true, command: (h) => hookCommand(HOOK_FILE, h, node) } : { install: false });
  const shown = (p: string) => tilde(HOME, p);
  const events = (h: Harness) => HOOK_TARGETS[h].events.map((e) => e.event);
  const writes = changes.filter((c) => c.after !== null);
  const kept = writes.filter((c) => c.before !== null).length;
  const steps = [
    ...(kept ? [say.hookBackup(kept, shown(HOOK_BACKUPS))] : []),
    ...writes.map((c) => (!install ? say.hookRemove(shown(c.path)) : c.before === null ? say.hookCreate(shown(c.path), events(c.harness)) : c.before.includes(HOOK_MARK) ? say.hookUpdate(shown(c.path)) : say.hookAdd(shown(c.path), events(c.harness)))),
  ];
  const missing = HARNESSES.filter((h) => !harnesses.includes(h));
  const notices = install ? [...(missing.length ? [`Not found here, so left out: ${missing.map((h) => WORDS.agent[h]).join(", ")}`] : []), ...(writes.some((c) => c.harness === "codex") ? [CODEX_TRUST] : [])] : [];
  return { changes, steps: stepsOf(install ? "hook-install" : "hook-uninstall", steps, { warnings: changes.flatMap((c) => (c.refused ? [`${shown(c.path)} left alone: ${c.refused}`] : [])), notices }) };
}

/** `hook install|uninstall`, or `hook <agent>`: what the agent's hook runs (src/hashstack-hook.ts). */
async function cmdHook(rest: string[], mode: Mode) {
  const sub = rest[0];
  if (isHarness(sub)) return runHook(sub);
  if (sub !== "install" && sub !== "uninstall") {
    console.error(`usage: hashstack hook install|uninstall [--dry-run [--json]] [--yes]   (agents run hashstack hook ${HARNESSES.join("|")})`);
    process.exitCode = 1;
    return;
  }
  const install = sub === "install";
  const { steps } = hookPlan(install);
  if (dryRun(steps, mode)) return;
  printSteps(steps);
  if (!steps.nothingToDo && !(await confirm(install ? "Add hashstack's hooks to these files?" : "Remove hashstack's hooks from these files?", mode.assumeYes))) return;
  // Under the lock: planned again on the files as they are now. Taking it also stamps live.json, the baseline sessions compare against.
  const release = acquireLock(HOME, `hook ${sub}`);
  try {
    const { changes } = hookPlan(install);
    const written = changes.filter((c) => c.after !== null);
    const backupDir = join(HOOK_BACKUPS, stampId(HOOK_BACKUPS));
    writeChanges(HOME, changes, backupDir);
    if (written.some((c) => c.before !== null)) console.log(`backup  ${backupDir}`);
    for (const c of written) console.log(`${install ? "added  " : "removed"} ${c.path}`);
    if (install && written.some((c) => c.harness === "codex")) console.log(`note    ${CODEX_TRUST}`);
  } finally {
    release();
  }
}

/** live.json, stamped under the writer lock; skipped when another hashstack holds it, since that one stamps when it finishes. */
function stamp() {
  let release: () => void;
  try { release = acquireLock(HOME, "stamp live.json"); } catch { return; }
  try {
    stampLive(PLACE, [CORE, OVERLAY_RULES, ...(Object.keys(RULE_FILES) as RuleAgent[]).map(rulesOf)]);
  } catch (err) {
    console.error(`couldn't update ${join(CONFIG_DIR, "live.json")}: ${(err as Error).message}`);
  } finally {
    release();
  }
}

const USAGE = `usage: hashstack <command> [--yes] [--dry-run [--json]]

  A command that writes (all but init) takes --dry-run: it shows the
  numbered steps and changes nothing; with --json, as one JSON object.

  init                     detect agents, set up hashstack's rules, choose categories
  init --done              mark first-run setup finished (the control panel's setup runs this)
  agents [--json]          coding agents: installed, signed in, rules set up
  agents install <a>       install claude, codex or agy with its official installer
  status [--json]          categories and what loads into every session (read-only)
  health [--json]          what needs you, each with its fix, then needs and checks: agents, rules, skills lockfile,
                           Claude plugin conflicts and costs (read-only; asks claude plugin list once)
  skills [--json] [--search text] [--sort tokens|name] [--scope global|<folder>]
         [--agent a] [--owner o] [--state s] [--duplicates] [--updates]
                           every skill any agent can see (read-only): --search matches
                           names and descriptions, --state disabled lists disabled skills
  skills show <id|ref> [--json]  any skill's description, tokens and SKILL.md, installed
                           or not (read-only; fetches an uninstalled one once)
  skill update <id>        update one skill: hashstack's to its tested version (--updates lists them),
                           yours through skills update, a plugin's through claude plugin update
  skill update --all       update every skill hashstack installed to its tested version
  projects [--json]        project folders whose skills are listed too
  projects add|remove <folder>
                           list a project folder's skills too, or stop listing them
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
  deploy <list|show|add|remove>   deploy targets + secret references (show --json)
  deploy builds [--json]   where an app can be built
  deploy app <list|show|add|remove>
                           which app goes where: build, method and server per environment
  deploy routes <app> [--env ENV] [--on TARGET] [--json]
                           which ways of building and deploying it work, and why others don't
  runners [list [--all] [--json]]
                           GitHub Actions runners, asked from GitHub now (--all: every repository you own)
  runners add <owner/repo> --on <machine> [--label L]... [--keep-on]
                           give a private repository a runner on a Windows deploy target;
                           it sleeps after 7 days without a job and wakes when one waits
  runners remove|sleep|wake <owner/repo> --on <machine>
  runners keep-on <owner/repo> --on <machine> on|off
                           never let it sleep, or let it again
  sync items [--json]      what this computer can sync, each with its hash (read-only)
  update                   pull hashstack, refresh rules, apply your categories, count skill updates
  update --check [--json]  is a newer hashstack out? asks git or npm; changes nothing
  rules show core|personal [--json]
                           hashstack's rules, or your personal rules, as plain text (read-only)
  rules refresh            refresh rule files after editing your personal rules
  rules setup [--backup]   write rule files for every agent, installed or not;
                           --backup backs up first
  backup [list [--json]]   back up agents' rule and settings files, or list backups
  restore <id>             put back a removed skill (a skill backup id) or
                           a rule-file backup (an id from backup list)
  disable | enable <id>    disable a skill without removing it, or enable it again
  remove <id>              remove a skill, keeping a backup
  plugin list [--json] | enable|disable|update <id>
                           Claude plugins, through claude plugin
  profile list|use|save|new|remove <name>   save and switch whole setups: rule files,
                           categories, disabled skills, plugins (new --empty: start blank)
  profile show <name> [--json]
                           what a profile holds, before you switch to it (read-only)
  profile split            your rule files become one profile, hashstack's rules another
  folder [list [--json]]   folders of your own that hold a profile's skills and rules
  folder add <path> --profile <name> [--agent claude|codex|gemini] [--follow]
             [--with own,apps,plugins|none]
                           put a profile there; this computer's own setup stays as it is
                           (--agent: the folder is that agent's own config folder;
                           --follow: later changes to the profile go there without asking;
                           --with: also your own skills, connected apps', Claude plugins')
  folder apply <path>      bring one up to date with its profile
  folder follow <path> on|off
                           keep one up to date after each command, or stop
  folder remove <path>     take out what hashstack put there
  hook install|uninstall   tell running agent sessions when your skills change (hook entries
                           in each agent's settings, backed up first); agents run hook <agent>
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
  try {
    await command(cmd, rest, yes, mode, arg, need);
  } finally {
    // Every write that changes skills, config or profiles takes the writer lock; rule files are the one write outside it.
    if (!mode.dryRun && (lockTaken() || rulesWritten)) {
      stamp();
      if (!process.exitCode && cmd !== "folder") followFolders();
    }
  }
  rl?.close();
}

async function command(cmd: string | undefined, rest: string[], yes: boolean, mode: Mode, arg: string | undefined, need: (what: string) => void) {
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
    case "health": cmdHealth(rest.includes("--json")); break;
    case "skills": cmdSkills(rest); break;
    case "skill":
      if (rest[0] === "update" && rest.includes("--all")) await cmdSkillUpdateAll(mode);
      else if (rest[0] === "update") await cmdSkillUpdate(rest.slice(1).find((a) => !a.startsWith("-")), mode);
      else need("update <id>");
      break;
    case "update": await cmdUpdate(rest, mode); break;
    case "rules":
      if (rest[0] === "refresh") await cmdRules("rules-refresh", false, false, mode);
      else if (rest[0] === "setup") await cmdRules("rules-setup", true, rest.includes("--backup"), mode);
      else if (rest[0] === "show") cmdRulesShow(rest.slice(1).find((a) => !a.startsWith("-")), rest.includes("--json"));
      else need("refresh|setup|show");
      break;
    case "backup":
      if (rest[0] === "list") {
        const all = backups(BACKUP_DIR);
        if (rest.includes("--json")) {
          console.log(JSON.stringify(all.map((b): BackupListed => ({ id: b.id, created: b.created, files: b.present })), null, 2));
          break;
        }
        if (!all.length) console.log("no backups yet");
        for (const b of all) console.log(`  ${b.id}  ${b.present.length} file${b.present.length === 1 ? "" : "s"}`);
      } else if (!dryRun(stepsOf("backup", backupStep(true)), mode)) ensureBackup(true);
      break;
    case "restore": await cmdRestore(arg, mode); break;
    case "profile":
      if (rest[0] === "split") await cmdProfileSplit(mode);
      else await cmdProfile(rest, mode);
      break;
    case "folder": await cmdFolder(rest, mode); break;
    case "secrets": cmdSecrets(); break;
    case "sync":
      if (rest[0] === "items") cmdSyncItems(rest);
      else need("items");
      break;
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
    case "runners":
      try { await cmdRunners(rest, mode); } catch (err) { console.error((err as Error).message); process.exitCode = 1; }
      break;
    case "connector": await cmdConnector(rest, yes); break;
    case "hook": await cmdHook(rest, mode); break;
    default:
      console.log(USAGE);
      if (cmd) process.exitCode = 1;
  }
}

main();
