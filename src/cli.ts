#!/usr/bin/env node
/**
 * hashstack — a curated agent stack you can keep or customize.
 *
 * Zero dependencies; runs directly on Node >= 22.20 (native type stripping; the pinned skills CLI needs 22.20).
 * Commands: init, status, skills, skill update, stack, sources, compare, try,
 * connectors, connect, disconnect, deploy, doctor, update, rewire, secrets,
 * park, unpark, delete, plugin, projects.
 * Nothing is changed without confirmation; status, skills, compare and doctor are read-only.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { catalog, type AgentSpec } from "./agents.ts";
import { backup, backups, example, exampleNames, freeName, newProfile, profiles, PROFILE_NAME, readStack, removeProfile, restore, RULE_FILES, saveProfile, useProfile, type StackProfile } from "./profiles.ts";
import { idOf, keyOf, NO_PLUGINS, sameScope, scan, tilde, tokenBill, type ParkKey, type PluginPort, type PluginRecord, type SkillRow } from "./inventory.ts";
import { CLI_ROOT, READERS, ROOTS, type AgentId, type ReaderRoot } from "./readers.ts";
import { displayMode, picksOf, resolve as resolveStack, sameName, toggle, type Choice, type Resolved } from "./selection.ts";
import { allSources, COMMIT, folderOf, offerOf, refOf, splitRef, type Category, type Manifest, type Requirement, type SkillRef, type Source } from "./manifest.ts";
import { loadConnectors, loadManifest } from "./stack-files.ts";
import { findLockEntry, install, lockOf, lockSources, skillsRoot, updateTracked } from "./skills-cli.ts";
import { checkProjectDir, load as loadStack, notice as configNotice, projectDirs, save as saveStack, type StackConfig } from "./stack-config.ts";
import { describe, live, plan, recordKey, slotKey, type Op, type Want } from "./plan.ts";
import { adapters, apply } from "./apply.ts";
import { managed, managedIn, record } from "./install-record.ts";
import { cached, cachedAvailable, inListing, isPickable, type UpstreamSkill } from "./upstream.ts";
import { spawnRunner } from "./run.ts";
import { installed as installedPlugins, setEnabled, switchVerb, update as updatePlugin } from "./plugins.ts";
import { acquireLock } from "./lock.ts";
import { inPlace, listParked, listSkillBackups, NOT_PARKABLE, park, PARK_ID, pluginParkRefusal, parkStatus, parkStore, parseAddress, readParkStore, remove, restore as restoreSkill, SKILL_BACKUP_ID, skillBackups, unpark } from "./park.ts";
import { cmdDeploy, load as loadProfiles, LOOKS_SECRET, NAME as DEPLOY_NAME, REF_KINDS, SECRET_KEY } from "./deploy.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = homedir();
const CONFIG_DIR = join(HOME, ".config", "hashstack");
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

const AGENTS: Record<string, { home: string; bin: string; rules: string | null }> = {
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

// ---------------------------------------------------------------- rule shims
/** Core text plus the user's overlay rules, embedded for agents without imports. */
function embeddedBlock(): string {
  let text = read(SHIPPED_CORE);
  if (existsSync(OVERLAY_RULES)) text += `\n${read(OVERLAY_RULES)}`;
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

function checkoutWiredIn(rules: string): string | null {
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

/** `all`: also write rule files for agents that aren't installed yet, so they start wired. */
async function wireRules(assumeYes: boolean, all = false, freshBackup = false) {
  if (freshBackup) ensureBackup(true);
  const detected = { ...detectAgents(), ...(all ? { claude: true, codex: true, gemini: true } : {}) };
  // One owner per set of rule files. An installed copy (npm, the desktop app)
  // defers to a checkout that is already wired in, rather than adding its own
  // core beside it or refreshing blocks with an older core.
  const claudeRules = AGENTS.claude.rules!;
  const owner = CORE !== SHIPPED_CORE && existsSync(claudeRules) ? checkoutWiredIn(read(claudeRules)) : null;
  if (owner) {
    console.log(`ok      your rule files are wired to the hashstack checkout at ${owner}; run rewire from there`);
    return;
  }
  if (CORE !== SHIPPED_CORE && (!existsSync(CORE) || read(CORE) !== read(SHIPPED_CORE))) {
    mkdirSync(dirname(CORE), { recursive: true });
    writeFileSync(CORE, read(SHIPPED_CORE));
    console.log(`copied  core to ${CORE}`);
  }

  if (detected.claude) {
    const f = AGENTS.claude.rules!;
    const existing = existsSync(f) ? read(f) : "";
    // A checkout takes over from an installed copy's core instead of importing both.
    const installedCore = importOf(join(CONFIG_DIR, "core", "AGENTS.md"));
    const kept = CORE === SHIPPED_CORE ? existing.split("\n").filter((l) => l !== installedCore).join("\n").replace(/^\n+/, "") : existing;
    const imports = [importOf(CORE), ...(existsSync(OVERLAY_RULES) ? [importOf(OVERLAY_RULES)] : [])];
    const missing = imports.filter((l) => !kept.includes(l));
    if (missing.length === 0 && kept === existing) console.log(`ok      ${f} already imports the core`);
    else if (await confirm(`Point ${f} at the hashstack core?`, assumeYes)) {
      ensureBackup();
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, missing.length ? `${missing.join("\n")}\n\n${kept}` : kept);
      console.log(`wired   ${f}`);
    }
  }

  for (const name of ["codex", "gemini"] as const) {
    if (!detected[name]) continue;
    const f = AGENTS[name].rules!;
    const existing = existsSync(f) ? read(f) : "";
    const block = embeddedBlock();
    if (existing.includes(MARK_BEGIN)) {
      const updated = replaceBlock(existing, block);
      if (updated === existing) console.log(`ok      ${f}`);
      else if (await confirm(`Refresh hashstack block in ${f}?`, assumeYes)) {
        ensureBackup();
        writeFileSync(f, updated);
        console.log(`updated ${f}`);
      }
    } else if (await confirm(`Prepend hashstack core block to ${f}?`, assumeYes)) {
      ensureBackup();
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, `${block}\n${existing}`);
      console.log(`wired   ${f}`);
    }
  }

  if (detected.cursor) console.log("note    Cursor reads project-level rules; add AGENTS.md per project.");
}

// ---------------------------------------------------------------- skills on disk
/**
 * Claude's plugins, as `claude plugin list --json` reports them, asked once per
 * run (parking a skill doesn't change them). Only `skills` and the park
 * commands ask; `status` doesn't count plugin skills.
 */
let pluginRecords: PluginRecord[] | undefined;
const claudePlugins: PluginPort = { installed: () => (pluginRecords ??= installedPlugins(HOME, spawnRunner)) };
/** The install record as a scan sees it: of two picks that share a folder, only the one in place owns it. */
const ownersRecord = (all = managed(HOME)) => Object.fromEntries(Object.entries(all).filter(([ref, s]) => {
  if (Object.values(all).filter((o) => o.dir === s.dir).length < 2) return true;
  const here = inPlace(HOME, s.dir, process.env);
  return here === undefined || here === ref;
}));
const skillRows = (plugins: PluginPort = NO_PLUGINS) => {
  const cfg = loadStack(HOME);
  const { selected, connected } = ownersOf(selectionOf(cfg).resolved.by);
  const pins = Object.fromEntries(Object.entries(pinsOf(Object.keys(managed(HOME)))).map(([ref, o]) => [ref, o.pin]));
  const tracked = lockSources(lockOf(HOME, "global", process.env));
  return scan(HOME, { plugins, parked: listParked(HOME).map((m) => m.key), projects: projectDirs(HOME, cfg).dirs, installRecord: ownersRecord(), selected, connected, pins, tracked });
};

/**
 * The repo and commit each ref's source (manifest or connector) is pinned at
 * now, and the skill's name. A show-all pick has its source's pin like an
 * offer; a ref whose source is gone, or is manual, has none.
 */
function pinsOf(refs: SkillRef[]): Record<SkillRef, { repo: string; pin: string; name: string }> {
  const manifest = loadManifest(ROOT);
  const sources = allSources(manifest, loadConnectors(ROOT, manifest));
  const out: Record<SkillRef, { repo: string; pin: string; name: string }> = {};
  for (const ref of refs) {
    const hit = offerOf(sources, ref);
    if (hit) out[ref] = { repo: hit.source.repo, pin: hit.source.ref, name: hit.name };
  }
  return out;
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

const rulesState = (name: string): string => {
  const f = AGENTS[name].rules;
  if (!f) return "project-level";
  if (!existsSync(f)) return "missing";
  const t = read(f);
  // An import of another hashstack checkout's core counts: that checkout owns the wiring.
  return t.includes(importOf(CORE)) || t.includes(MARK_BEGIN) || checkoutWiredIn(t) ? "wired" : "not wired";
};

/** Everything `status` knows, as data. The control panel and the gpui app read only this. */
function state() {
  const cfg = loadStack(HOME);
  const detected = detectAgents();
  const agents = Object.keys(AGENTS).map((name) => ({ name, found: detected[name], rules: detected[name] ? rulesState(name) : null }));
  const p = stackPlan(cfg);
  return {
    // First run is derived, not only recorded: a machine already set up by
    // hand or by the CLI never sees the setup wizard.
    setup: { done: cfg.setupDone || Object.values(cfg.categories).some((c) => c !== "off") || cfg.connected.length > 0 || agents.some((a) => a.rules === "wired") },
    agents,
    rules: {
      files: Object.entries(RULE_FILES).map(([agent, rel]) => ({ agent, path: `~/${rel}`, exists: existsSync(join(HOME, rel)), own: hasOwnRules(join(HOME, rel)) })),
      profiles: profileList(),
      backups: backups(BACKUP_DIR).map((b) => ({ id: b.id, files: b.present.length })),
    },
    core: { bytes: read(SHIPPED_CORE).length, overlayBytes: existsSync(OVERLAY_RULES) ? read(OVERLAY_RULES).length : 0, overlay: OVERLAY_RULES },
    skills: tokenBill(skillRows()),
    stack: stackState(p),
    home: HOME,
    projects: projectDirs(HOME, cfg).dirs,
    deleted: listSkillBackups(HOME).map((b) => ({ id: b.backupId, origin: b.origin, deletedAt: b.deletedAt })),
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
  };
}

// ---------------------------------------------------------------- commands
function cmdStatus() {
  const cfg = loadStack(HOME);
  const detected = detectAgents();
  const p = stackPlan(cfg);
  console.log("agents :", Object.keys(detected).filter((k) => detected[k]).join(", ") || "none detected");
  console.log("connected:", cfg.connected.join(", ") || "none");
  console.log("\ncategories:");
  for (const c of stackState(p).categories) console.log(`  ${c.id.padEnd(10)} ${modeLabel(p, c).padEnd(28)} ${c.title}`);
  for (const n of p.notices) console.log(`note: ${n}`);
  const rows = tokenBill(skillRows());
  const total = rows.reduce((s, r) => s + r.bytes, 0);
  console.log(`\ncontext bill: ~${total} bytes (~${Math.floor(total / 4)} tokens) of always-on skill descriptions`);
  for (const r of rows.slice(0, 5)) console.log(`  ${String(r.bytes).padStart(6)}  ${r.name}`);
  if (rows.length > 5) console.log(`  ...and ${rows.length - 5} more (hashstack doctor shows all)`);
}

const OWNERS: SkillRow["owner"]["kind"][] = ["category", "connector", "plugin", "managed-unselected", "yours"];

/** Every skill any agent can see, in HOME and the configured project folders (read-only). */
function cmdSkills(rest: string[]) {
  if (rest[0] === "show") return cmdSkillShow(rest[1], rest.includes("--json"));
  const flag = (f: string) => { const i = rest.indexOf(f); return i < 0 ? undefined : rest[i + 1] ?? ""; };
  const agent = flag("--agent");
  const owner = flag("--owner");
  if ((agent !== undefined && !(agent in READERS)) || (owner !== undefined && !OWNERS.includes(owner as SkillRow["owner"]["kind"]))) {
    console.error(`usage: hashstack skills [--json] [--agent ${Object.keys(READERS).join("|")}] [--owner ${OWNERS.join("|")}] [--parked] [--dupes] [--behind]`);
    process.exitCode = 1;
    return;
  }
  const records = claudePlugins.installed();
  const refusal = (r: SkillRow) => (r.owner.kind === "plugin" ? pluginParkRefusal(HOME, r.owner.plugin, records) : null);
  // What each action would do, decided here once so the panel doesn't re-derive it.
  const listed = (r: SkillRow) => {
    const park = refusal(r);
    const del = deleteRefusal(r);
    return { ...r, ...(park ? { parkRefused: park } : {}), ...(del ? { deleteRefused: del } : {}), update: updateOf(r, records) };
  };
  const rows = skillRows(claudePlugins).filter((r) =>
    (agent === undefined || r.readers.some((x) => x.agent === (agent as AgentId))) &&
    (owner === undefined || r.owner.kind === owner) &&
    (!rest.includes("--parked") || r.state === "parked") &&
    (!rest.includes("--dupes") || r.duplicates.length > 0 || r.near.length > 0) &&
    (!rest.includes("--behind") || r.behind !== undefined));
  if (rest.includes("--json")) return console.log(JSON.stringify(rows.map(listed), null, 2));
  if (!rows.length) return console.log("no skills found");
  for (const r of rows) {
    const version = r.owner.kind === "plugin" ? records.find((p) => p.id === (r.owner as { plugin: string }).plugin)?.version : undefined;
    const owned = r.owner.kind === "category" ? `category ${r.owner.category}` : r.owner.kind === "plugin" ? `plugin ${r.owner.plugin}${version ? ` ${version}` : ""}` : r.owner.kind === "connector" ? `connector ${r.owner.connector}` : r.owner.kind;
    const flags = [r.state === "active" ? "" : r.state, r.duplicates.length ? "duplicate" : "", r.near.length ? "near-duplicate" : "", r.behind ? "update available" : ""].filter(Boolean).join(", ");
    console.log(`${String(r.tokens).padStart(6)}  ${r.name}${flags ? `  [${flags}]` : ""}`);
    console.log(`        ${owned} · ${tilde(HOME, r.where.path)}${r.where.link ? ` -> ${tilde(HOME, r.where.link)}` : ""}`);
    console.log(`        read by: ${r.readers.map((x) => (x.confidence === "documented" ? x.agent : `${x.agent} (${x.confidence})`)).join(", ") || "no agent"}`);
    if (r.behind) console.log(`        installed at ${r.behind.have.slice(0, 12)}, pinned at ${r.behind.pin.slice(0, 12)} (hashstack skill update ${r.id})`);
    else if (r.tracked) console.log(`        from ${r.tracked.source}, not pinned by hashstack (hashstack skill update ${r.id} runs skills update)`);
    const why = refusal(r);
    if (why && r.owner.kind === "plugin") console.log(`        ${why}${why === NOT_PARKABLE ? ` (hashstack plugin off ${r.owner.plugin})` : ""}`);
  }
}

/** Why delete refuses a row: apply would install it again. Picks and connectors are global, so a project row is never refused. */
function deleteRefusal(row: SkillRow): string | null {
  const owner = row.where.scope === "global" ? row.owner : undefined;
  if (owner?.kind === "category") return `${owner.ref} is picked in ${owner.category}, so apply would install it again; park it first (that unticks it), then delete it`;
  if (owner?.kind === "connector") return `this skill comes with the connector ${owner.connector}, so apply would install it again; disconnect ${owner.connector} first`;
  return null;
}

/**
 * What `skill update` would run for a row, when it would change something:
 * a hashstack skill behind its pin is installed at the pin, your own
 * lock-tracked skill goes through `skills update`, and a plugin's skill
 * through `claude plugin update` once Claude has said the plugin's state.
 */
function updateOf(row: SkillRow, records: PluginRecord[]): "pin" | "unpinned" | "plugin" | null {
  if (row.behind) return "pin";
  if (row.tracked) return "unpinned";
  const plugin = row.owner.kind === "plugin" ? records.find((p) => p.id === (row.owner as { plugin: string }).plugin) : undefined;
  return plugin && plugin.enabled !== "unknown" ? "plugin" : null;
}

/** The most of a SKILL.md that `skills show` prints, and the panel's reader shows. */
const SHOW_LIMIT = 256 * 1024;

/** `skills show <id>`: one live skill's SKILL.md, looked up by id in a fresh scan, read up to SHOW_LIMIT bytes. */
function cmdSkillShow(id: string | undefined, json: boolean) {
  try {
    if (!id || !PARK_ID.test(id)) throw new Error("usage: hashstack skills show <id>   (an id from hashstack skills)");
    const row = skillRows(claudePlugins).find((r) => r.id === id);
    if (!row) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
    if (row.state === "parked") throw new Error(`${row.name} is parked; unpark it to read it`);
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
    if (json) return console.log(JSON.stringify({ id, text, bytes, truncated }));
    process.stdout.write(text);
    if (truncated) console.error(`\n(cut at ${SHOW_LIMIT / 1024} KB of ${bytes} bytes)`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

function cmdConnectors() {
  const cfg = loadStack(HOME);
  console.log("Connectors: optional apps that plug into your agents. Off unless you connect them.\n");
  for (const [name, c] of Object.entries(connectors())) {
    const state = cfg.connected.includes(name) ? "CONNECTED" : "off";
    console.log(`  ${name.padEnd(18)} ${state.padEnd(10)} ${c.title}`);
    console.log(`  ${"".padEnd(18)} ${"".padEnd(10)} ${c.description}`);
  }
  console.log("\nhashstack connect <name>   ·   hashstack disconnect <name>");
}

/** connect and disconnect: a connector's skills are a fixed selection, installed and parked through the same plan. */
async function cmdConnect(name: string | undefined, on: boolean, mode: Mode) {
  const all = connectors();
  if (!name || !Object.hasOwn(all, name)) {
    console.error(`unknown connector: ${name ?? ""}. Available: ${Object.keys(all).join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const connected = (cfg: StackConfig) => (on ? [...new Set([...cfg.connected, name])] : cfg.connected.filter((n) => n !== name));
  await changeStack(`${on ? "connect" : "disconnect"} ${name}`, (cfg) => ({ ...cfg, connected: connected(cfg) }), mode);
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
  await wireRules(assumeYes);

  // Each yes sets that category to its recommended preset; one preview and apply covers them all.
  const categories: Record<string, Choice> = {};
  for (const [id, c] of Object.entries(loadManifest(ROOT).categories)) {
    const [preset, p] = Object.entries(c.presets).find(([, x]) => x.recommended) ?? Object.entries(c.presets)[0] ?? [];
    if (c.comingSoon || !preset || !p) continue;
    if (await confirm(`\n${c.question}\n  -> set ${c.title} to "${p.title}"?`, assumeYes)) categories[id] = { preset };
  }
  await changeStack("init", (now) => ({ ...now, categories: { ...now.categories, ...categories } }), { assumeYes, dryRun: false, json: false });

  const names = Object.keys(connectors());
  if (names.length) console.log(`\nOptional connectors (not installed): ${names.join(", ")} — see \`hashstack connectors\`.`);

  console.log(`\nDone. Personal rules go in ${OVERLAY_RULES} — updates never touch it;`);
  console.log("run `hashstack rewire` after editing it so embedded copies refresh.");
  console.log("`hashstack status` shows your context bill; keep it lean.");
}

function cmdDoctor() {
  console.log("read-only checks:\n");
  const detected = detectAgents();
  for (const [name, spec] of Object.entries(AGENTS)) {
    console.log(`  agent ${name.padEnd(7)} ${detected[name] ? "found" : "not found"}`);
    if (detected[name] && spec.rules && existsSync(spec.rules)) {
      const t = read(spec.rules);
      const wired = t.includes(importOf(CORE)) || t.includes(MARK_BEGIN);
      console.log(`        rules   ${wired ? "wired" : "NOT wired (run hashstack init)"}`);
    }
  }
  const lock = lockOf(HOME, "global", process.env).path;
  console.log(`  skills lockfile ${existsSync(lock) ? "present" : "absent"} (${lock})`);
  console.log(`  overlay         ${existsSync(OVERLAY_RULES) ? OVERLAY_RULES : "none (optional)"}`);
  for (const r of tokenBill(skillRows())) console.log(`  ${String(r.bytes).padStart(6)}  ${r.name}`);
}

async function cmdUpdate(assumeYes: boolean) {
  if (existsSync(join(ROOT, ".git")) && (await confirm(`git pull hashstack at ${ROOT}?`, assumeYes))) {
    spawnSync("git", ["-C", ROOT, "pull", "--ff-only"], { stdio: "inherit" });
  }
  await wireRules(assumeYes); // refresh embedded core+overlay blocks
  // Installs stay at the manifest's pinned refs: versions move only when the
  // curated manifest moves, never by an unpinned `skills update`.
  const cfg = loadStack(HOME);
  if (Object.values(cfg.categories).some((c) => c !== "off") || cfg.connected.length) await cmdStack(["apply"], assumeYes);
  // A count only: a skill moves to a new pin when you ask (hashstack skill update <id>).
  const behind = skillRows().filter((r) => r.behind).length;
  if (behind) console.log(`${behind} skill${behind === 1 ? " is" : "s are"} behind the manifest's pin: hashstack skills --behind lists them, hashstack skill update <id> updates one`);
  console.log("overlay untouched:", OVERLAY);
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
async function cmdRestore(id: string | undefined, assumeYes: boolean) {
  if (id && SKILL_BACKUP_ID.test(id)) return cmdSkill("restore", id, assumeYes);
  if (!id) {
    console.error("usage: hashstack restore <id>   (hashstack backup list shows ids)");
    process.exitCode = 1;
    return;
  }
  if (!backups(BACKUP_DIR).some((b) => b.id === id)) {
    console.error(`no backup ${id}; hashstack backup list shows them`);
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

// ---------------------------------------------------------------- parked and deleted skills
/** Parked skills and skill backups, with the ids the commands take. */
function listSkillStore() {
  const parked = listParked(HOME);
  const deleted = listSkillBackups(HOME);
  console.log(parked.length ? "parked (hashstack unpark <id>):" : `nothing parked (${parkStore(HOME)})`);
  for (const m of parked) console.log(`  ${m.parkId}  ${m.origin}${m.entry === "link" ? "  (link)" : ""}`);
  if (deleted.length) console.log("\ndeleted, with a backup (hashstack restore <id>):");
  for (const b of deleted) console.log(`  ${b.backupId}  ${b.origin}`);
}

/** The row a `hashstack skills` id, or a `<root>:<folder>` address, names now, from a fresh scan. */
function rowOf(id: string) {
  const want = PARK_ID.test(id) ? id : idOf(parseAddress(id));
  return skillRows(claudePlugins).find((r) => r.id === want);
}

/** A skill named by its `hashstack skills` id (which is also its park id) or by `<root>:<folder>`. */
function keyFor(id: string): ParkKey {
  if (!PARK_ID.test(id)) return parseAddress(id);
  const row = rowOf(id);
  if (!row) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
  return keyOf(row);
}

/**
 * Ticks one skill in a category, or unticks it in every category that picks
 * it, through the same preview, confirm and apply as `stack pick`. Ticking
 * also forgets an explicit park of it (`parkId`), which would otherwise win
 * over the pick.
 */
async function pickOne(category: string, ref: SkillRef, on: boolean, command: string, assumeYes: boolean, parkId?: string) {
  const manifest = loadManifest(ROOT);
  const picking = (cfg: StackConfig) => Object.keys(manifest.categories).filter((id) => picksOf(cfg.categories[id], manifest.categories[id]).includes(ref));
  const title = (id: string) => manifest.categories[id].title;
  if (on) console.log(`note     unparking ${ref} ticks it again in ${title(category)}`);
  else for (const id of picking(loadStack(HOME))) console.log(`note     ${ref} is picked in ${title(id)}: parking it unticks it there, so ${title(id)} becomes Custom`);
  await changeStack(command, (cfg) => {
    const categories = { ...cfg.categories };
    for (const id of on ? [category] : picking(cfg)) categories[id] = toggle(cfg.categories[id] ?? "off", manifest.categories[id], ref, on);
    return { ...cfg, parked: cfg.parked.filter((k) => idOf(k) !== parkId), categories };
  }, { assumeYes, dryRun: false, json: false });
}
const parkedId = (id: string) => (PARK_ID.test(id) ? id : idOf(parseAddress(id)));

/** park takes a `hashstack skills` id or `<root>:<folder>` (e.g. agents:write-docs); unpark and delete also take a park id, restore a skill backup id. */
async function cmdSkill(cmd: "park" | "unpark" | "delete" | "restore", id: string | undefined, assumeYes: boolean) {
  if (!id) {
    console.log(`usage: hashstack ${cmd} <id>   (an id from hashstack skills, or <root>:<folder> such as agents:write-docs${cmd === "park" ? "" : ", or an id listed below"})\n`);
    listSkillStore();
    if (cmd !== "park") process.exitCode = 1;
    return;
  }
  try {
    // Explorer actions agree with apply: a category's pick is unticked or ticked rather than parked behind its back.
    // Picks and connectors are global; a project row is only ever parked or deleted itself.
    if (cmd === "park" || cmd === "delete") {
      const row = rowOf(id);
      const owner = row?.where.scope === "global" ? row.owner : undefined;
      const refused = cmd === "delete" && row ? deleteRefusal(row) : null;
      if (refused) throw new Error(refused);
      if (cmd === "park" && owner?.kind === "category") {
        const [connector] = (selectionOf(loadStack(HOME)).resolved.by[owner.ref] ?? []).flatMap((w) => ("connector" in w ? [w.connector] : []));
        if (connector) throw new Error(`this skill comes with the connector ${connector} too, so unticking it wouldn't park it; disconnect ${connector} first`);
        return await pickOne(owner.category, owner.ref, false, `park ${id}`, assumeYes);
      }
    }
    // Picks are global: only a global folder park can tick one. A project's or a plugin's park just unparks.
    const slot = cmd === "unpark" ? listParked(HOME).find((m) => m.parkId === parkedId(id)) : undefined;
    const ref = slot && !("plugin" in slot.key) && !("project" in slot.key) ? slot.managed : undefined;
    let unpicked = false;
    if (ref) {
      unpicked = !selectionOf(loadStack(HOME)).resolved.by[ref];
      const manifest = loadManifest(ROOT);
      const offering = Object.entries(manifest.categories).filter(([, c]) => !c.comingSoon && sourcesOf(c).has(splitRef(ref).source));
      if (unpicked && offering.length === 1) return await pickOne(offering[0][0], ref, true, `unpark ${id}`, assumeYes, parkedId(id));
    }
    const prompt = {
      park: () => (keyFor(id), `Park ${id}? Its folder moves to ${parkStore(HOME)}; agents stop loading it from their next session.`),
      unpark: () => `Put parked skill ${parkedId(id)} back where it was?`,
      delete: () => `Delete ${id}? It is kept as a backup in ${skillBackups(HOME)} first.`,
      restore: () => `Put deleted skill ${id} back where it was?`,
    }[cmd]();
    if (!(await confirm(prompt, assumeYes))) return;
    const release = acquireLock(HOME, `${cmd} ${id}`);
    try {
      // An explicit park is kept in config, so the next `stack apply` doesn't undo it.
      const remember = (parkId: string, key?: ParkKey) => {
        const cfg = loadStack(HOME);
        cfg.parked = [...cfg.parked.filter((k) => idOf(k) !== parkId), ...(key ? [key] : [])];
        saveStack(HOME, cfg);
      };
      if (cmd === "park") {
        const { meta, changed } = park(HOME, keyFor(id), process.env, { plugins: claudePlugins });
        remember(meta.parkId, meta.key);
        console.log(changed ? `parked  ${meta.origin} as ${meta.parkId}${meta.links.length ? `, with ${meta.links.length} link${meta.links.length === 1 ? "" : "s"}` : ""}${meta.lockEntry ? "; its skills lockfile entry is kept with it" : ""}` : `ok      ${meta.origin} is already parked (${meta.parkId})`);
      } else if (cmd === "unpark") {
        const meta = unpark(HOME, parkedId(id), process.env, { plugins: claudePlugins });
        remember(meta.parkId);
        console.log(meta.dropped ? `ok      ${meta.origin} is back in ${meta.plugin?.id}'s current version; dropped the parked copy` : `unparked ${meta.origin}`);
        if (unpicked) console.log(`note     no category picks ${ref}, so the next stack apply parks it again; tick it in a category to keep it`);
      } else if (cmd === "delete") {
        const b = remove(HOME, PARK_ID.test(id) && listParked(HOME).some((m) => m.parkId === id) ? id : keyFor(id), process.env, { plugins: claudePlugins });
        remember(b.parkId);
        console.log(`deleted ${b.origin}; backup ${b.backupId} (hashstack restore ${b.backupId})`);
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
 * source's pin (never `skills update`, which can't be held to a pin); a parked
 * one is unparked, updated and parked again. Your own lock-tracked skill runs
 * the unpinned `skills update`; a plugin skill runs `claude plugin update`.
 */
async function cmdSkillUpdate(id: string | undefined, assumeYes: boolean) {
  try {
    if (!id) throw new Error("usage: hashstack skill update <id>   (an id from hashstack skills)");
    const row = rowOf(id);
    if (!row) throw new Error(`no skill with id ${id} (hashstack skills lists them)`);
    if (row.owner.kind === "plugin") return await updatePluginOf(row.owner.plugin, assumeYes);
    if (row.where.scope !== "global") throw new Error(`${row.name} is in a project folder; hashstack updates only global skills, and a project install (Try) stays at the commit it was tried at`);
    // A parked folder's own record names its skill; two picks that share the folder are both recorded.
    // Only a global park: the install record's managed set is global, and a project's park names a project record.
    const slot = row.state === "parked" ? listParked(HOME).find((m) => m.parkId === row.id) : undefined;
    const parkedRef = slot && !("plugin" in slot.key) && !("project" in slot.key) ? slot.managed : undefined;
    if (parkedRef && managed(HOME)[parkedRef]?.scope === "global") return await updateManaged(row, parkedRef, assumeYes);
    const hit = row.where.root === CLI_ROOT && !row.where.link ? Object.entries(ownersRecord()).find(([, s]) => s.dir === row.dir && sameScope(s.scope, row.where.scope)) : undefined;
    if (hit) return await updateManaged(row, hit[0], assumeYes);
    if (row.state === "parked") throw new Error(`${row.name} is parked; unpark it to update it`);
    if (!row.tracked) throw new Error(`${row.name}: upstream unknown. No skills lockfile entry names where it came from, so there's nothing to update it from`);
    const name = findLockEntry(lockOf(HOME, "global", process.env), row.dir)?.name;
    if (!name) throw new Error(`${row.name} has no skills lockfile entry any more`);
    if (!(await confirm(`Update ${name} from ${row.tracked.source} with skills update? It's your own skill, so hashstack doesn't pin it: it moves to whatever its skills lockfile entry names. Edits you made to its folder are lost.`, assumeYes))) return;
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

/** A skill hashstack installed, to its source's pin now. A failed install leaves the record at the old commit, so it still shows as behind. */
async function updateManaged(row: SkillRow, ref: SkillRef, assumeYes: boolean) {
  const offer = pinsOf([ref])[ref];
  if (!offer) throw new Error(`${ref}'s source isn't in the manifest any more, so there's no pin to update it to`);
  const was = managed(HOME)[ref];
  if (was.ref === offer.pin && was.repo === offer.repo) return console.log(`ok      ${ref} is at its pin (${offer.pin.slice(0, 12)})`);
  const parked = row.state === "parked";
  const prompt = `Update ${ref} from ${was.ref.slice(0, 12)} to the manifest's pin ${offer.pin.slice(0, 12)}? Its folder is replaced, so edits you made to it are lost.${parked ? " It's parked: the parked copy is updated and stays parked." : ""}`;
  if (!(await confirm(prompt, assumeYes))) return;
  const release = acquireLock(HOME, `skill update ${row.id}`);
  try {
    if (parked) unpark(HOME, row.id, process.env, { plugins: claudePlugins });
    let failed: unknown;
    try {
      const [landed] = install(HOME, { repo: offer.repo, ref: offer.pin, names: [offer.name], scope: was.scope }, spawnRunner, process.env, { stream: true });
      record(HOME, ref, { ...was, repo: offer.repo, ref: offer.pin, dir: landed.dir, installedAt: new Date().toISOString() });
    } catch (e) {
      failed = e;
    }
    // Updated or not, a parked skill stays parked. A failed install's error is the one reported.
    if (parked) {
      try {
        park(HOME, recordKey(managed(HOME)[ref]), process.env, { plugins: claudePlugins });
      } catch (e) {
        if (!failed) throw e;
        console.error(`and parking it again failed: ${(e as Error).message}`);
      }
    }
    if (failed) throw failed;
  } finally {
    release();
  }
  console.log(`updated ${ref} to ${offer.pin.slice(0, 12)}${parked ? "; it stays parked" : ""}`);
}

/** `claude plugin update`, then the drift check: skills of it that were parked and came back are parked again. */
async function updatePluginOf(plugin: string, assumeYes: boolean) {
  const before = claudePlugins.installed().find((p) => p.id === plugin);
  if (!before) throw new Error(`${plugin} isn't an installed Claude plugin (claude plugin list)`);
  if (!(await confirm(`Update the Claude plugin ${plugin} (now ${before.version})? hashstack runs \`claude plugin update ${plugin}\`; skills of it you parked stay parked.`, assumeYes))) return;
  const release = acquireLock(HOME, `skill update ${plugin}`);
  try {
    updatePlugin(plugin, spawnRunner, { stream: true });
    pluginRecords = undefined; // the update wrote a new version folder
    const after = claudePlugins.installed().find((p) => p.id === plugin);
    for (const r of skillRows(claudePlugins).filter((x) => x.state === "drifted" && x.owner.kind === "plugin" && x.owner.plugin === plugin)) {
      park(HOME, keyOf(r), process.env, { plugins: claudePlugins });
      console.log(`parked  ${r.name} again: the update brought it back`);
    }
    console.log(after && after.version !== before.version ? `updated ${plugin} ${before.version} -> ${after.version}` : `ok      ${plugin} is at ${before.version}`);
  } finally {
    release();
  }
}

/** `plugin list`: every installed plugin, on or off; `plugin on|off <id>`: Claude's own switch, `claude plugin enable|disable`, checked before and after. */
async function cmdPlugin(rest: string[], assumeYes: boolean) {
  const [verb, id] = rest.filter((a) => !a.startsWith("-"));
  if (verb === "list") {
    const records = claudePlugins.installed();
    const listed = records.map((r) => { const why = pluginParkRefusal(HOME, r.id, records); return { id: r.id, version: r.version, enabled: r.enabled, ...(why ? { parkRefused: why } : {}) }; });
    if (rest.includes("--json")) return console.log(JSON.stringify(listed, null, 2));
    if (!listed.length) return console.log("no Claude plugins installed");
    for (const p of listed) console.log(`  ${p.id}  ${p.version}  ${p.enabled === true ? "on" : p.enabled === false ? "off" : "unknown"}`);
    return;
  }
  if ((verb !== "on" && verb !== "off") || !id) {
    console.error("usage: hashstack plugin list [--json] | on|off <plugin>@<marketplace>");
    process.exitCode = 1;
    return;
  }
  try {
    if (!(await confirm(`Turn the Claude plugin ${id} ${verb}? hashstack runs \`claude plugin ${switchVerb(verb === "on")} ${id}\`.`, assumeYes))) return;
    const release = acquireLock(HOME, `plugin ${verb} ${id}`);
    try {
      const { changed } = setEnabled(id, verb === "on", spawnRunner);
      const cfg = loadStack(HOME);
      saveStack(HOME, { ...cfg, plugins: { ...cfg.plugins, [id]: verb === "on" } }); // stack apply keeps it so
      console.log(changed ? `plugin  ${id} is ${verb}` : `ok      ${id} is already ${verb}`);
    } finally {
      release();
    }
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

/** `projects`: the project folders whose skills are listed too; `projects add <folder>` adds one, checked by checkProjectDir. */
async function cmdProjects(rest: string[], assumeYes: boolean) {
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
    if (loadStack(HOME).projects.includes(real)) return console.log(`ok      ${real} is already listed`);
    if (!(await confirm(`List the skills in ${real} too?`, assumeYes))) return;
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
/**
 * Config resolved against the manifest and the connectors: what is desired,
 * and who selects each ref. `plugins` is Claude's switches, when asked.
 */
function selectionOf(cfg: StackConfig, installRecord = managed(HOME), plugins?: Record<string, boolean>) {
  const manifest = loadManifest(ROOT);
  const all = loadConnectors(ROOT, manifest);
  const resolved = resolveStack(manifest, cfg.categories, { plugins, listed: listedIn(manifest, installRecord), connectors: all, connected: cfg.connected });
  return { manifest, connectors: all, resolved };
}

/** A row's owner for the inventory: the first category that selects its ref, else the first connector. */
function ownersOf(by: Resolved["by"]) {
  const selected: Record<SkillRef, string> = {};
  const connected: Record<SkillRef, string> = {};
  for (const [ref, who] of Object.entries(by)) {
    const [category] = who.flatMap((w) => ("category" in w ? [w.category] : []));
    const [connector] = who.flatMap((w) => ("connector" in w ? [w.connector] : []));
    if (category) selected[ref] = category;
    if (connector) connected[ref] = connector;
  }
  return { selected, connected };
}

/**
 * The desired stack against the disk. `plugins` is asked only by the stack
 * commands: `status` doesn't start `claude`, so it plans no plugin steps.
 */
function stackPlan(cfg: StackConfig, opts: { plugins?: PluginPort; manual?: Want["manual"] } = {}) {
  const records = opts.plugins?.installed();
  const pluginsOn = records && Object.fromEntries(records.flatMap((r) => (typeof r.enabled === "boolean" ? [[r.id, r.enabled]] : [])));
  const installRecord = managed(HOME);
  const { manifest, connectors: all, resolved } = selectionOf(cfg, installRecord, pluginsOn);
  const { selected, connected } = ownersOf(resolved.by);
  const store = readParkStore(HOME);
  const projects = projectDirs(HOME, cfg);
  const rows = scan(HOME, { projects: projects.dirs, installRecord: ownersRecord(installRecord), selected, connected, parked: store.parked.map((m) => m.key), plugins: opts.plugins ?? NO_PLUGINS });
  const parked = store.parked.map((m) => ({ parkId: m.parkId, key: m.key, managed: m.managed, status: parkStatus(HOME, m, process.env) }));
  const { ops, warnings } = plan({ skills: resolved.desired, parked: cfg.parked, released: cfg.releasing, plugins: cfg.plugins, manual: opts.manual ?? [] }, rows, parked, installRecord, records);
  const origins = new Map(store.parked.map((m) => [m.parkId, m.origin]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const parkedBy = new Map(store.parked.map((m) => [m.parkId, m.managed]));
  /** Where one card skill stands on disk, for the panel's checklist. Of two picks that share a folder, the park says which one is parked. */
  const skillState = (ref: SkillRef, name: string): SkillState => {
    const rec = installRecord[ref];
    const id = idOf(slotKey(rec, name));
    const row = byId.get(id);
    if (rec) {
      const by = parkedBy.get(id);
      if (parkedBy.has(id) && (by === ref || (by === undefined && !live(row)))) return "parked";
      return live(row) ? "installed" : "absent";
    }
    return live(row) && row.owner.kind === "yours" ? "unmanaged" : "absent";
  };
  const old = configNotice(HOME);
  const notices = [...(old ? [old] : []), ...store.broken, ...projects.notices, ...resolved.ignored];
  return { manifest, connectors: all, cfg, resolved, ops, warnings, notices, origin: (id: string) => origins.get(id), skillState };
}

/**
 * Whether a show-all ref counts: its name is in the source's cached listing
 * at the pin. One hashstack already installed counts without the cache, since
 * its record vouches for it; reading never fetches.
 */
const listedIn = (manifest: Manifest, installRecord: Record<SkillRef, unknown>) => (ref: SkillRef): boolean => Object.hasOwn(installRecord, ref) || inListing(HOME, manifest, ref);

/** Refuses a ref a person may not pick (isPickable), saying why. */
function checkPick(manifest: Manifest, ref: string) {
  if (!offerOf(manifest.sources, ref)) throw new Error(`${ref} isn't offered (refs look like anthropic-skills:frontend-design)`);
  const { source } = splitRef(ref);
  if (!isPickable(HOME, manifest, ref)) throw new Error(`${ref} isn't offered, and isn't in ${source}'s listing at its pin (\`hashstack sources ${source} --all\` fetches it)`);
}
type StackPlan = ReturnType<typeof stackPlan>;
type SkillState = "installed" | "parked" | "unmanaged" | "absent";

/**
 * A source as the panel shows it: credit, licence and needs, and each offered
 * skill with where it stands. Current picks from it that aren't offered (show
 * all) follow, `curated: false`, so they can always be unticked.
 */
function cardSource(p: StackPlan, id: string, s: Source, picks: SkillRef[] = []) {
  if (s.kind === "manual") return { id, kind: s.kind, url: s.url, note: s.note, credit: s.credit, licence: s.licence ?? null, requires: s.requires ?? [] };
  const extra = picks.map(splitRef).filter((r) => r.source === id && !s.offer.some((o) => o.name === r.name)).map((r) => ({ name: r.name }));
  const skill = (o: { name: string; licence?: string; credit?: string }, curated: boolean) =>
    ({ ref: refOf(id, o.name), name: o.name, dir: folderOf(o.name), licence: o.licence ?? s.licence, credit: o.credit ?? s.credit, state: p.skillState(refOf(id, o.name), o.name), curated });
  return {
    id, kind: s.kind, repo: s.repo, ref: s.ref, licence: s.licence, credit: s.credit, requires: s.requires ?? [],
    skills: [...s.offer.map((o) => skill(o, true)), ...extra.map((o) => skill(o, false))],
  };
}

/** The sources a category offers: those its presets use, then its extra sources. */
const sourcesOf = (c: Category) => new Set([...Object.values(c.presets).flatMap((x) => [...x.picks.map((r) => splitRef(r).source), ...(x.manual ?? [])]), ...(c.sources ?? [])]);

/** `status --json`'s `stack`, and `stack --json`: everything a category card shows. Shapes: specs/stack/data.md. */
function stackState(p: StackPlan) {
  return {
    categories: Object.entries(p.manifest.categories).map(([id, c]) => {
      const picks = picksOf(p.cfg.categories[id], c);
      // Its sources, then any a Custom pick reaches into.
      const ids = [...new Set([...sourcesOf(c), ...picks.map((r) => splitRef(r).source)])];
      const sources = ids.flatMap((sid) => (p.manifest.sources[sid] ? [cardSource(p, sid, p.manifest.sources[sid], picks)] : []));
      const offered = sources.flatMap((src) => ("skills" in src ? src.skills.map((sk) => ({ ref: sk.ref, name: sk.name, repo: src.repo, pin: src.ref })) : []));
      return {
        id,
        title: c.title,
        description: c.description,
        question: c.question,
        comingSoon: Boolean(c.comingSoon),
        choice: p.cfg.categories[id] ?? "off",
        mode: p.resolved.modes[id],
        picks,
        manual: p.resolved.manual.filter((m) => m.category === id).map((m) => m.source),
        presets: Object.entries(c.presets).map(([preset, x]) => ({ id: preset, title: x.title, recommended: Boolean(x.recommended), picks: x.picks, manual: x.manual ?? [], check: x.check ?? null })),
        sources,
        listed: c.listed ?? [],
        pairs: sameName(offered).map(({ refs, why }) => ({ refs, why })),
      };
    }),
    conflicts: p.resolved.warnings,
    plan: preview(p),
    notices: p.notices,
  };
}

/** The steps as data: what `--dry-run --json` prints and the panel's Apply confirm shows. */
const preview = (p: StackPlan) => ({ ops: p.ops, lines: p.ops.map((op) => describe(op, p.origin)), warnings: [...p.resolved.warnings.map((w) => `${w.refs.join(" + ")}: ${w.why}`), ...p.warnings], notices: p.notices });

function printPlan(p: StackPlan) {
  for (const w of p.resolved.warnings) console.log(`warning  ${w.refs.join(" + ")}: ${w.why}`);
  for (const w of p.warnings) console.log(`warning  ${w}`);
  for (const n of p.notices) console.log(`note     ${n}`);
  if (!p.ops.length) return console.log("the disk matches your choices; nothing to do");
  console.log(`${p.ops.length} step${p.ops.length === 1 ? "" : "s"}:`);
  for (const op of p.ops) console.log(`  ${describe(op, p.origin)}`);
}

/** "off", "Custom", "coming soon", or the preset's title. */
const modeLabel = (p: StackPlan, c: ReturnType<typeof stackState>["categories"][number]) =>
  c.comingSoon ? "coming soon" : c.mode === "off" ? "off" : c.mode === "custom" ? "Custom" : p.manifest.categories[c.id].presets[c.mode.preset].title;

function cmdStackShow(json: boolean) {
  const p = stackPlan(loadStack(HOME), { plugins: claudePlugins });
  if (json) return console.log(JSON.stringify(stackState(p), null, 2));
  for (const c of stackState(p).categories) {
    console.log(`  ${c.id.padEnd(10)} ${modeLabel(p, c)}${c.mode === "custom" ? `: ${c.picks.join(", ")}` : ""}${c.manual.length ? `  (+ by hand: ${c.manual.join(", ")})` : ""}`);
  }
  console.log("");
  printPlan(p);
}

/** What to print for manual sources whose selection changed: never run, only shown. */
function manualChanges(before: StackConfig, after: StackConfig): Want["manual"] {
  const manifest = loadManifest(ROOT);
  const all = loadConnectors(ROOT, manifest);
  // Manual sources of the chosen presets, and connected manual connectors, by name.
  const of = (cfg: StackConfig) => {
    const out = new Map<string, Source>();
    for (const m of resolveStack(manifest, cfg.categories).manual) out.set(m.source, manifest.sources[m.source]);
    for (const id of cfg.connected) if (Object.hasOwn(all, id)) out.set(id, all[id].source);
    return out;
  };
  const [was, now] = [of(before), of(after)];
  const out: Want["manual"] = [];
  for (const [source, s] of now) if (!was.has(source) && s.kind === "manual") out.push({ source, note: `${s.note} (${s.url})` });
  for (const [source, s] of was) if (!now.has(source) && s.kind === "manual") out.push({ source, note: `no longer selected; remove it the way you installed it (${s.url})` });
  return out;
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
    r = apply(p.ops, { ...stackAdapters(), lock: () => () => {} }, { stream: (op) => console.log(describe(op, p.origin)) });
    settleReleasing();
  } finally {
    release();
  }
  if (!r.failed) return console.log(`applied  ${r.done.length} step${r.done.length === 1 ? "" : "s"}`);
  console.error(`failed   ${describe(r.failed.op, p.origin)}: ${r.failed.error}`);
  if (r.remaining.length) console.error(`not done:\n${r.remaining.map((op) => `  ${describe(op, p.origin)}`).join("\n")}`);
  console.error(`your choices are saved; \`${opts.rerun ?? "hashstack stack apply"}\` finishes the job once the problem is fixed`);
  process.exitCode = 1;
}

/** Under the writer lock: forgets each released hand park that is unparked now (gone from the park store) or parked by hand again. */
function settleReleasing() {
  const cfg = loadStack(HOME);
  if (!cfg.releasing.length) return;
  const stored = new Set(listParked(HOME).map((m) => m.parkId));
  const releasing = cfg.releasing.filter((k) => stored.has(idOf(k)) && !cfg.parked.some((x) => idOf(x) === idOf(k)));
  if (releasing.length !== cfg.releasing.length) saveStack(HOME, { ...cfg, releasing });
}

type Mode = { assumeYes: boolean; dryRun: boolean; json: boolean };

/**
 * set and pick: preview, ask, save the choice, then apply. Declined, or a dry
 * run, and nothing changes. `change` makes the next config from the current
 * one; it runs again under the writer lock, on config as it is then, and the
 * steps are planned again there, so a change saved meanwhile isn't lost.
 */
async function changeStack(command: string, change: (cfg: StackConfig) => StackConfig, mode: Mode) {
  const before = loadStack(HOME);
  const next = change(before);
  const p = stackPlan(next, { plugins: claudePlugins, manual: manualChanges(before, next) });
  if (mode.json) return console.log(JSON.stringify(preview(p), null, 2));
  printPlan(p);
  if (mode.dryRun) return console.log("dry run: nothing saved or changed");
  const assumeYes = mode.assumeYes;
  const changed = JSON.stringify(next) !== JSON.stringify(before);
  if (!changed && !p.ops.length) return;
  if (!(await confirm(changed ? "Save this choice and apply it?" : "Apply?", assumeYes))) return;
  const release = acquireLock(HOME, command);
  try {
    const was = loadStack(HOME);
    const now = change(was);
    if (JSON.stringify(now) !== JSON.stringify(was)) saveStack(HOME, now);
    const q = stackPlan(now, { plugins: claudePlugins, manual: manualChanges(was, now) });
    if (q.ops.length) runSteps(q, { held: true });
  } finally {
    release();
  }
}

async function cmdStackApply(dryRun: boolean, assumeYes: boolean, json: boolean) {
  const p = stackPlan(loadStack(HOME), { plugins: claudePlugins });
  if (json) return console.log(JSON.stringify(preview(p), null, 2));
  printPlan(p);
  if (!p.ops.length) return;
  if (dryRun) return console.log(`dry run: ${apply(p.ops, stackAdapters(), { dryRun: true }).remaining.length} steps not run`);
  if (await confirm("Apply?", assumeYes)) runSteps(p);
}

/** A skill that is present but not managed becomes hashstack's: its skills lockfile entry says which offer it is. */
async function cmdStackAdopt(id: string | undefined, assumeYes: boolean) {
  if (!id) throw new Error("usage: hashstack stack adopt <id>   (an id from hashstack skills, or agents:<folder>)");
  const key = keyFor(id);
  if ("plugin" in key || "project" in key || key.root !== CLI_ROOT) throw new Error(`only a skill in ~/${ROOTS[CLI_ROOT]}, where the skills CLI installs, can be adopted`);
  const path = join(skillsRoot(HOME, "global"), key.name);
  if (!existsSync(join(path, "SKILL.md"))) throw new Error(`no skill folder at ${tilde(HOME, path)}`);
  const owner = Object.entries(managed(HOME)).find(([, s]) => s.dir === key.name);
  if (owner) return console.log(`ok      ${tilde(HOME, path)} is already managed as ${owner[0]}`);
  const hit = findLockEntry(lockOf(HOME, "global", process.env), key.name);
  const entry = hit?.entry as { source?: string; ref?: string; commit?: string } | undefined;
  const commit = [entry?.commit, entry?.ref].find((c) => typeof c === "string" && COMMIT.test(c));
  if (!hit || !commit) throw new Error(`the skills lockfile doesn't say which commit ${tilde(HOME, path)} came from, so hashstack can't adopt it`);
  const manifest = loadManifest(ROOT);
  const refs = Object.entries(manifest.sources).flatMap(([sid, s]) => (s.kind === "skills-cli" && s.repo === entry?.source && s.offer.some((o) => o.name === hit.name) ? [refOf(sid, hit.name)] : []));
  if (refs.length !== 1) throw new Error(`${hit.name} from ${entry?.source} isn't a skill the manifest offers`);
  if (!(await confirm(`Adopt ${tilde(HOME, path)} as ${refs[0]}? hashstack will manage it: when no category selects it, apply parks it.`, assumeYes))) return;
  const release = acquireLock(HOME, `stack adopt ${id}`);
  try {
    record(HOME, refs[0], { repo: entry!.source!, ref: commit, dir: key.name, scope: "global", installedAt: new Date().toISOString() });
  } finally {
    release();
  }
  console.log(`adopted ${tilde(HOME, path)} as ${refs[0]}`);
}

const STACK_USAGE = "usage: hashstack stack [--json] | set <category> <preset|off> | pick <category> <skill>… --add [<skill>… --drop] | apply   [--dry-run [--json]] [--yes]\n       hashstack stack adopt <id> [--yes]";

async function cmdStack(rest: string[], assumeYes: boolean) {
  const [sub, ...args] = rest.filter((a) => !a.startsWith("-"));
  try {
    if (!sub) return cmdStackShow(rest.includes("--json"));
    const mode: Mode = { assumeYes, dryRun: rest.includes("--dry-run"), json: rest.includes("--dry-run") && rest.includes("--json") };
    if (sub === "apply") return await cmdStackApply(mode.dryRun, assumeYes, mode.json);
    if (sub === "adopt") return await cmdStackAdopt(args[0], assumeYes);
    if (sub !== "set" && sub !== "pick") throw new Error(STACK_USAGE);
    const manifest = loadManifest(ROOT);
    const [cat, ...values] = args;
    const category = manifest.categories[cat];
    if (!category) throw new Error(`unknown category: ${cat ?? ""}. Categories: ${Object.keys(manifest.categories).join(", ")}`);
    if (category.comingSoon) throw new Error(`${cat} is not released yet: ${category.description}`);
    const cfg = loadStack(HOME);
    let choice: (was: Choice) => Choice;
    if (sub === "set") {
      const [value] = values;
      if (values.length !== 1 || (value !== "off" && !Object.hasOwn(category.presets, value))) throw new Error(`usage: hashstack stack set ${cat} <${[...Object.keys(category.presets), "off"].join("|")}>`);
      choice = () => (value === "off" ? "off" : { preset: value });
    } else {
      // Each flag takes the skills named before it: `a b --add c --drop`.
      const add: string[] = [];
      const drop: string[] = [];
      let pending: string[] = [];
      for (const a of rest.slice(rest.indexOf(cat) + 1)) {
        if (a === "--add" || a === "--drop") { (a === "--add" ? add : drop).push(...pending); pending = []; }
        else if (!a.startsWith("-")) pending.push(a);
      }
      if (pending.length || !(add.length || drop.length)) throw new Error(`usage: hashstack stack pick ${cat} <source:skill>… --add [<source:skill>… --drop]`);
      // An add must be offered or in the source's cached listing; a drop may be anything picked now.
      const current = picksOf(cfg.categories[cat], category);
      for (const ref of add) checkPick(manifest, ref);
      for (const ref of drop) if (!current.includes(ref)) checkPick(manifest, ref);
      // Drops first, then adds, so an added skill's same-folder partner is unticked last.
      choice = (was) => add.reduce<Choice>((c, ref) => toggle(c, category, ref, true), drop.reduce<Choice>((c, ref) => toggle(c, category, ref, false), was));
    }
    await changeStack(`stack ${sub} ${cat}`, (now) => ({ ...now, categories: { ...now.categories, [cat]: choice(now.categories[cat] ?? "off") } }), mode);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------- everything upstream, compare, try
type SourceListing = { id: string; repo: string; ref: string; state: "curated" | "cached" | "failed" | "empty"; error?: string; skills: UpstreamSkill[] };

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
  const listings = (id ? [id] : ids).map((sid): SourceListing => {
    const s = manifest.sources[sid] as Extract<Source, { kind: "skills-cli" }>;
    const base = { id: sid, repo: s.repo, ref: s.ref };
    const offers = s.offer.map((o) => ({ name: o.name, dir: folderOf(o.name), description: "", curated: true }));
    try {
      const listed = all ? cachedAvailable(HOME, s.repo, s.ref, spawnRunner) : cached(HOME, s.repo, s.ref);
      if (!listed) return { ...base, state: "curated", skills: offers };
      return { ...base, state: listed.length ? "cached" : "empty", skills: listed.map((l) => ({ ...l, dir: folderOf(l.name), curated: s.offer.some((o) => o.name === l.name) })) };
    } catch (e) {
      return { ...base, state: "failed", error: (e as Error).message, skills: offers };
    }
  });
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

/**
 * A category's presets side by side. A skill's cost is known only when it is
 * on disk (an inventory row); conflicts are what the selection resolver
 * would warn about with that preset next to your other categories' picks.
 */
function compareState(cat: string, wanted: string[]) {
  const manifest = loadManifest(ROOT);
  const c = Object.hasOwn(manifest.categories, cat) ? manifest.categories[cat] : undefined;
  if (!c || c.comingSoon) throw new Error(`unknown category: ${cat}. Categories: ${Object.keys(manifest.categories).filter((k) => !manifest.categories[k].comingSoon).join(", ")}`);
  for (const id of wanted) if (!Object.hasOwn(c.presets, id)) throw new Error(`no preset ${id} in ${cat}: ${Object.keys(c.presets).join(", ")}`);
  const cfg = loadStack(HOME);
  const installRecord = managed(HOME);
  const rows = skillRows();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pluginsOn = Object.fromEntries(claudePlugins.installed().flatMap((r) => (typeof r.enabled === "boolean" ? [[r.id, r.enabled]] : [])));
  const tokensOf = (ref: SkillRef, name: string): number | null => {
    const rec = installRecord[ref];
    const row = byId.get(idOf(slotKey(rec, name)));
    // The folder's live copy may be a same-folder partner's, with this pick parked; an unrecorded one counts only under the pick's own name.
    const owner = row && "ref" in row.owner ? row.owner.ref : undefined;
    return live(row) && (rec || row.name === name) && (owner === undefined || owner === ref) ? row.tokens : null;
  };
  const presets = Object.entries(c.presets).filter(([id]) => !wanted.length || wanted.includes(id)).map(([id, p]) => {
    const skills = p.picks.map((ref) => {
      const { source, name, offer } = offerOf(manifest.sources, ref)!; // a preset picks offers only
      return { ref, name, licence: offer?.licence ?? source.licence, credit: offer?.credit ?? source.credit, tokens: tokensOf(ref, name) };
    });
    const requires = new Map<string, Requirement>();
    for (const sid of [...p.picks.map((r) => splitRef(r).source), ...(p.manual ?? [])]) for (const r of manifest.sources[sid]?.requires ?? []) requires.set(r.label, r);
    const hypothetical = resolveStack(manifest, { ...cfg.categories, [cat]: { preset: id } }, { plugins: pluginsOn, listed: listedIn(manifest, installRecord) });
    return {
      id, title: p.title, recommended: Boolean(p.recommended), skills, count: skills.length,
      tokens: { known: skills.reduce((n, x) => n + (x.tokens ?? 0), 0), unknown: skills.filter((x) => x.tokens === null).length },
      requires: [...requires.values()], manual: p.manual ?? [], check: p.check ?? null,
      conflicts: hypothetical.warnings.filter((w) => w.refs.some((r) => p.picks.includes(r))),
    };
  });
  return { category: cat, current: displayMode(cfg.categories[cat], c), presets, listed: c.listed ?? [] };
}

/** `compare <category> [presets…] [--json]`, read-only. */
function cmdCompare(rest: string[]) {
  const [cat, ...wanted] = rest.filter((a) => !a.startsWith("-"));
  try {
    if (!cat) throw new Error("usage: hashstack compare <category> [presets…] [--json]");
    const cmp = compareState(cat, wanted);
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
    for (const l of cmp.listed) console.log(`listed, not installable: ${l.title}: ${l.note} (${l.url})`);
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
    if (!preset) for (const ref of picks) checkPick(manifest, ref);

    const scope = { project };
    const record = managedIn(HOME, scope);
    const parkedIds = new Set(listParked(HOME).map((m) => m.parkId));
    const roots = [...new Set(Object.values(READERS).flatMap((r) => Object.keys(r.project)))] as ReaderRoot[];
    const warnings: string[] = [];
    const claimed = new Set<string>();
    const installs = new Map<string, Extract<Op, { op: "install" }>>();
    for (const ref of picks) {
      const { source, name } = splitRef(ref);
      const s = manifest.sources[source] as Extract<Source, { kind: "skills-cli" }>;
      const folder = folderOf(name);
      if (claimed.has(folder)) { warnings.push(`${ref} installs into the folder ${folder}, like another pick; only the first is installed.`); continue; }
      claimed.add(folder);
      const held = roots.map((r) => join(project, ROOTS[r], folder)).find((p) => existsSync(p));
      if (record[ref]?.dir === folder && held) continue; // tried here before and still in place
      if (parkedIds.has(idOf({ project, root: "agents", name: folder }))) { warnings.push(`${ref} is parked in this project; unpark it from the skill list instead.`); continue; }
      if (held) { warnings.push(`${ref}: ${held} already holds a skill named ${folder}; not installing over it.`); continue; }
      const batch = `${s.repo}\0${s.ref}`;
      const op = installs.get(batch) ?? { op: "install", repo: s.repo, ref: s.ref, names: [], refs: [], scope };
      op.names.push(name);
      op.refs.push(ref);
      installs.set(batch, op);
    }
    const ops: Op[] = [...installs.values()];
    for (const m of preset?.manual ?? []) {
      const s = manifest.sources[m];
      if (s?.kind === "manual") ops.push({ op: "manual", source: m, note: `${s.note} (${s.url})` });
    }
    const origin = () => undefined;
    const lines = ops.map((op) => describe(op, origin));
    if (mode.json) return console.log(JSON.stringify({ ops, lines, warnings, notices: [] }, null, 2));
    for (const w of warnings) console.log(`warning  ${w}`);
    if (!ops.length) return console.log(`nothing to install into ${project}`);
    console.log(`${plural(ops.length, "step")}, into ${project} only:`);
    for (const l of lines) console.log(`  ${l}`);
    if (mode.dryRun) return console.log("dry run: nothing saved or changed");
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
async function cmdProfileSplit(assumeYes: boolean) {
  if (!(await confirm("Save your rule files as a profile and give hashstack's rules a profile of their own?", assumeYes))) return;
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
  const stack = stackSnapshot();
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
  await wireRules(true, true);
  saveProfile(HOME, PROFILES_DIR, ours, stack);
  console.log(`\nprofiles: your rules are in "${mine}", hashstack's in "${ours}" (active).`);
  console.log(`switch back any time: hashstack profile use ${mine}`);
}

/** Saved profiles, and the shipped examples not created yet (`profile use` creates one on first use). */
function profileList() {
  const p = profiles(PROFILES_DIR);
  return { ...p, examples: exampleNames(ROOT).filter((n) => !p.list.some((x) => x.name === n)) };
}

/**
 * The stack choices a profile saves: config's (the desired state), each
 * preset with the picks it resolves to, and every installed Claude plugin's
 * switch, config's first, else its live state.
 */
function stackSnapshot(): StackProfile {
  const cfg = loadStack(HOME);
  const manifest = loadManifest(ROOT);
  const categories: StackProfile["categories"] = {};
  for (const [id, c] of Object.entries(cfg.categories)) {
    categories[id] = c !== "off" && "preset" in c ? { preset: c.preset, picks: manifest.categories[id]?.presets[c.preset]?.picks ?? [] } : c;
  }
  const plugins: Record<string, boolean> = {};
  for (const r of claudePlugins.installed()) {
    const on = cfg.plugins[r.id] ?? r.enabled;
    if (typeof on === "boolean") plugins[r.id] = on;
  }
  return { categories, connected: cfg.connected, parked: cfg.parked, plugins, showAll: cfg.showAll };
}

/**
 * Config after switching to a profile's choices. Setup and project folders
 * stay. A preset that no longer exists becomes Custom with its saved picks;
 * only plugins still installed are switched, and the others are named.
 */
function profileConfig(cfg: StackConfig, prof: StackProfile) {
  const manifest = loadManifest(ROOT);
  const warnings: string[] = [];
  const categories: Record<string, Choice> = {};
  for (const [id, c] of Object.entries(prof.categories)) {
    if (c === "off" || !("preset" in c)) categories[id] = c;
    else if (manifest.categories[id]?.presets[c.preset]) categories[id] = { preset: c.preset };
    else {
      categories[id] = { custom: "picks" in c ? c.picks : [] };
      warnings.push(`${id}: the preset ${c.preset} no longer exists, so its saved skills are kept as Custom`);
    }
  }
  const installed = claudePlugins.installed();
  const plugins = Object.fromEntries(Object.entries(prof.plugins).filter(([id]) => installed.some((r) => r.id === id)));
  const later = installed.filter((r) => !(r.id in prof.plugins)).map((r) => r.id);
  const notices = later.length ? [`not in this profile, so left as they are: ${later.join(", ")}`] : [];
  // Hand parks this switch lets go of, and any an earlier switch couldn't unpark yet: apply unparks them, and settleReleasing forgets each once it is gone.
  const releasing = [...cfg.releasing, ...cfg.parked].filter((k, i, all) => !prof.parked.some((x) => idOf(x) === idOf(k)) && all.findIndex((x) => idOf(x) === idOf(k)) === i);
  const next: StackConfig = { ...cfg, categories, connected: prof.connected, parked: prof.parked, releasing, plugins, showAll: prof.showAll };
  return { next, warnings, notices };
}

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
  const target = prof && profileConfig(before, prof);
  const planFor = (was: StackConfig, t: NonNullable<typeof target>) => stackPlan(t.next, { plugins: claudePlugins, manual: manualChanges(was, t.next) });
  const p = target && planFor(before, target);
  if (mode.json) {
    const v = p ? preview(p) : { ops: [], lines: [], warnings: [], notices: ["this profile holds rule files only; your skills stay as they are"] };
    return console.log(JSON.stringify({ ...v, warnings: [...(target?.warnings ?? []), ...v.warnings], notices: [...(target?.notices ?? []), ...v.notices] }, null, 2));
  }
  console.log(`rules    switch the rule files to ${name}`);
  for (const w of target?.warnings ?? []) console.log(`warning  ${w}`);
  for (const n of target?.notices ?? []) console.log(`note     ${n}`);
  if (p) printPlan(p);
  else console.log("this profile holds rule files only; your skills stay as they are");
  if (mode.dryRun) return console.log("dry run: nothing saved or changed");
  const release = acquireLock(HOME, `profile use ${name}`);
  try {
    ensureBackup();
    if (shipped) newProfile(HOME, PROFILES_DIR, name, { rules: false, stack: shipped });
    // Config as it is now, under the lock: a change saved since the preview is the one switched from.
    const was = loadStack(HOME);
    const t = prof && profileConfig(was, prof);
    const savedAs = useProfile(HOME, PROFILES_DIR, name, stackSnapshot());
    if (t) saveStack(HOME, t.next);
    if (shipped) {
      await wireRules(true, true);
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

async function cmdProfile(rest: string[], assumeYes: boolean) {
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
    const dryRun = rest.includes("--dry-run");
    if (sub === "use") return await cmdProfileUse(name, { assumeYes, dryRun, json: dryRun && rest.includes("--json") });
    if (sub !== "save" && sub !== "new" && sub !== "remove") return fail("usage: hashstack profile list|use|save|new|remove <name>");
    const release = acquireLock(HOME, `profile ${sub} ${name}`);
    try {
      if (sub === "save") {
        saveProfile(HOME, PROFILES_DIR, name, stackSnapshot());
        console.log(`saved current rule files and stack as "${name}" (active)`);
      } else if (sub === "new") {
        const empty = rest.includes("--empty");
        newProfile(HOME, PROFILES_DIR, name, empty ? { rules: false, stack: null } : { rules: true, stack: stackSnapshot() });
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

async function cmdAgentInstall(id: string | undefined, assumeYes: boolean) {
  const spec = id && Object.hasOwn(CATALOG, id) ? CATALOG[id] : undefined;
  if (!spec?.install) {
    const ids = Object.keys(CATALOG).filter((k) => CATALOG[k].install);
    console.error(`usage: hashstack agents install <${ids.join("|")}>`);
    process.exitCode = 1;
    return;
  }
  const before = locateAgent(spec);
  if (before) {
    console.log(`ok      ${spec.label} is already installed at ${before}`);
    return;
  }
  const win = process.platform === "win32";
  const command = win ? spec.install.windows : spec.install.unix;
  if (!(await confirm(`Run the official ${spec.label} installer: \`${command}\`?`, assumeYes))) return;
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
  if (rest[0] === "install") return cmdAgentInstall(rest.find((a, i) => i > 0 && !a.startsWith("-")), assumeYes);
  const list = await agentsState();
  if (rest.includes("--json")) return console.log(JSON.stringify(list, null, 2));
  for (const a of list) {
    const status = !a.installed ? "not installed" : a.signedIn === true ? "signed in" : a.signedIn === false ? "not signed in" : "installed";
    console.log(`  ${a.id.padEnd(9)} ${status.padEnd(14)} ${a.label}${a.rules ? `  (rules ${a.rules})` : ""}`);
  }
  console.log("\nhashstack agents install <claude|codex|agy>   ·   more agents: their own install guides (agents --json lists links)");
}

// ---------------------------------------------------------------- main
const DEPLOY_POINTER =
  "- Deploy targets and secret references: read ~/.config/hashstack/deploy/DEPLOY.md when deploying; it never holds secret values.";

async function deploy(args: string[], assumeYes: boolean) {
  process.exitCode = cmdDeploy(args, DEPLOY_DIR, DEPLOY_PROFILES, DEPLOY_DOC);
  if (process.exitCode !== 0 || args[0] !== "add") return;
  const overlay = existsSync(OVERLAY_RULES) ? read(OVERLAY_RULES) : "";
  if (overlay.includes("deploy/DEPLOY.md")) return;
  if (await confirm(`Add one line to your overlay so agents know where deploy targets live?`, assumeYes)) {
    mkdirSync(OVERLAY, { recursive: true });
    writeFileSync(OVERLAY_RULES, `${overlay}${overlay && !overlay.endsWith("\n") ? "\n" : ""}${DEPLOY_POINTER}\n`);
    await wireRules(assumeYes);
  }
}

const USAGE = `usage: hashstack <command> [--yes]

  init                     detect agents, wire core rules, pick categories
  init --done              mark first-run setup finished (the control panel's setup runs this)
  agents [--json]          coding agents: installed, signed in, rules wired
  agents install <a>       install claude, codex or agy with its official installer
  status [--json] | doctor categories, context bill, health (read-only)
  skills [--json] [--agent a] [--owner o] [--parked] [--dupes] [--behind]
                           every skill any agent can see (read-only)
  skills show <id> [--json]  print one skill's SKILL.md (read-only)
  skill update <id>        update one skill: hashstack's to the manifest's pin (--behind lists them),
                           yours through skills update, a plugin's through claude plugin update
  projects [add <folder>]  project folders whose skills are listed too
  stack [--json]           categories: each one's preset, Custom picks or off
  stack set <c> <preset|off> | stack pick <c> <skill>… --add [<skill>… --drop]
                           choose, preview, then make the disk match
  stack apply              make the disk match your choices
  stack adopt <id>         let hashstack manage a skill found on disk
                           --dry-run [--json] on stack set|pick|apply, try, connect, disconnect
                           and profile use: show the steps only
  sources [<id>] [--all] [--json]
                           each source's curated skills; --all: every skill at its pin
  compare <c> [presets…] [--json]
                           a category's presets side by side (read-only)
  try <c> <preset|skill…> --project <dir> [--dry-run [--json]]
                           install into one project only; the global setup is untouched
  connectors               optional apps that plug into your agents
  connect | disconnect <c> install a connector's skills, or park them
  deploy <list|show|add|remove>   deploy targets + secret references
  update                   pull hashstack, rewire rules, apply your categories, count skills behind their pin
  rewire [--all] [--backup] refresh rule files after editing your overlay;
                           --all also writes them for agents not installed yet
  backup [list]            back up agents' rule and settings files, or list backups
  restore <id>             put back a rule-file backup or a deleted skill (whichever the id names)
  park | unpark <id>       turn a skill off without deleting it, or back on
  park                     with no id: list parked and deleted skills with their ids
  delete <id>              delete a skill, keeping a backup
  plugin list [--json] | on|off <id>  Claude plugins; turn one on or off, through claude plugin
  profile list|use|save|new|remove <name>   save and switch whole setups: rule files,
                           categories, parked skills, plugins (new --empty: start blank)
  profile split            your rule files become one profile, hashstack's rules another
  ui [--port N] [--no-open] local control panel in your browser
    [--exit-with-stdin]    stop when stdin closes (for a window that owns it)
  secrets                  where secrets go`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const yes = rest.includes("--yes") || rest.includes("-y");
  const arg = rest.find((a) => !a.startsWith("-"));
  const need = (what: string) => {
    console.error(`usage: hashstack ${cmd} <${what}>`);
    process.exitCode = 1;
  };
  switch (cmd) {
    case "init":
      if (rest.includes("--done")) {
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
    case "doctor": cmdDoctor(); break;
    case "skills": cmdSkills(rest); break;
    case "skill":
      if (rest[0] === "update") await cmdSkillUpdate(rest.slice(1).find((a) => !a.startsWith("-")), yes);
      else need("update <id>");
      break;
    case "update": await cmdUpdate(yes); break;
    case "rewire": await wireRules(yes, rest.includes("--all"), rest.includes("--backup")); break;
    case "backup":
      if (rest[0] === "list") {
        const all = backups(BACKUP_DIR);
        if (!all.length) console.log("no backups yet");
        for (const b of all) console.log(`  ${b.id}  ${b.present.length} file${b.present.length === 1 ? "" : "s"}`);
      } else ensureBackup(true);
      break;
    case "restore": await cmdRestore(arg, yes); break;
    case "profile":
      if (rest[0] === "split") await cmdProfileSplit(yes);
      else await cmdProfile(rest, yes);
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
    case "park":
    case "unpark":
    case "delete": await cmdSkill(cmd, arg, yes); break;
    case "plugin": await cmdPlugin(rest, yes); break;
    case "projects": await cmdProjects(rest, yes); break;
    case "stack": await cmdStack(rest, yes); break;
    case "sources": cmdSources(rest); break;
    case "compare": cmdCompare(rest); break;
    case "try": {
      const dryRun = rest.includes("--dry-run");
      await cmdTry(rest, { assumeYes: yes, dryRun, json: dryRun && rest.includes("--json") });
      break;
    }
    case "connectors": cmdConnectors(); break;
    case "deploy": await deploy(rest, yes); break;
    case "connect":
    case "disconnect": {
      const dryRun = rest.includes("--dry-run");
      arg ? await cmdConnect(arg, cmd === "connect", { assumeYes: yes, dryRun, json: dryRun && rest.includes("--json") }) : need("connector");
      break;
    }
    default:
      console.log(USAGE);
      if (cmd) process.exitCode = 1;
  }
  rl?.close();
}

main();
