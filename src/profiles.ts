// Backups of agents' rule and settings files, and profiles: named copies of
// the three rule files that can be swapped in place, each with the stack
// choices saved beside them (stack.json; specs/done/stack/data.md, "Stack
// profile"). This module stores those choices, takes them from config
// (stackSnapshot) and turns them back into config (profileConfig); planning
// and applying the result is cli.ts's job, through apply.ts.
//
// Paths are a fixed allowlist relative to HOME, so a backup can never pick up
// sign-in tokens (.claude/.credentials.json, .codex/auth.json,
// .gemini/oauth_creds.json), chat history or caches.

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseJson, stampId, writeJson } from "./store.ts";
import { stackFields, type SavedChoice, type StackConfig, type StackFields } from "./stack-config.ts";
import type { Manifest } from "./manifest.ts";
import type { Choice } from "./contract.ts";
import { idOf, type PluginRecord } from "./inventory.ts";
import { RULE_FILES, type RuleAgent } from "./agents.ts";

const BACKED_UP = [
  ".claude/CLAUDE.md", ".claude/settings.json", ".claude/keybindings.json", ".claude/skills", ".claude/commands", ".claude/agents",
  ".codex/AGENTS.md", ".codex/config.toml", ".codex/prompts", ".codex/skills",
  ".gemini/GEMINI.md", ".gemini/AGENTS.md", ".gemini/settings.json", ".gemini/commands",
];
/** Backed up, so a person can copy it back by hand, but never put back: restore never writes Claude's settings (D10). */
export const NEVER_RESTORED = [".claude/settings.json"];

export const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const BACKUP_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

type BackupManifest = { id: string; created: string; present: string[]; absent: string[] };
/**
 * Clears what cpSync won't copy over: a link where `from` has anything, and
 * anything where `from` has a link (Claude's skills folder is mostly links).
 * A link is removed, never followed; what only `to` has stays.
 */
function makeWay(from: string, to: string) {
  const now = lstatSync(to, { throwIfNoEntry: false });
  if (!now) return;
  const then = lstatSync(from);
  if (then.isDirectory() && now.isDirectory()) for (const name of readdirSync(from)) makeWay(join(from, name), join(to, name));
  else if (!(then.isFile() && now.isFile())) rmSync(to, { recursive: true });
}
const copy = (from: string, to: string) => {
  makeWay(from, to);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, force: true, verbatimSymlinks: true });
};
/**
 * Keeps what a live file or folder holds. One that is itself a link (a
 * dotfiles setup) is followed: a copy of the link would hold nothing. Links
 * inside a folder stay links.
 */
const keep = (live: string, kept: string) => copy(realpathSync(live), kept);
/** Puts a kept file or folder back, into what the live path links to when that is of the same type, so the link stays. */
const putBack = (kept: string, live: string) => {
  const then = lstatSync(kept);
  const now = statSync(live, { throwIfNoEntry: false });
  const through = now && ((then.isFile() && now.isFile()) || (then.isDirectory() && now.isDirectory()));
  copy(kept, through ? realpathSync(live) : live);
};
/** Whether something was kept here. Older profiles and backups may hold a link that leads nowhere until it is put back. */
const held = (p: string) => lstatSync(p, { throwIfNoEntry: false }) !== undefined;

// ---------------------------------------------------------------- backups
/** The backed-up paths that exist now: what a backup would copy. */
export const backedUpFiles = (home: string): string[] => BACKED_UP.filter((p) => existsSync(join(home, p)));

export function backup(home: string, dir: string): BackupManifest {
  const id = stampId(dir);
  const present = backedUpFiles(home);
  for (const p of present) keep(join(home, p), join(dir, id, "files", p));
  const m: BackupManifest = { id, created: new Date().toISOString(), present, absent: BACKED_UP.filter((p) => !present.includes(p)) };
  writeJson(join(dir, id, "manifest.json"), m);
  return m;
}

export function backups(dir: string): BackupManifest[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((id) => BACKUP_ID.test(id) && existsSync(join(dir, id, "manifest.json")))
    .sort()
    .map((id) => parseJson(readFileSync(join(dir, id, "manifest.json"), "utf8"), join(dir, id, "manifest.json")));
}

/**
 * What putting a backup back does: the paths it copies back and the rule
 * files it removes (absent at backup time, files now), relative to HOME.
 * Folders are copied over: what only the live one has stays; NEVER_RESTORED is left alone.
 */
export function restorePlan(home: string, dir: string, id: string): { put: string[]; removed: string[] } {
  if (!BACKUP_ID.test(id) || !existsSync(join(dir, id, "manifest.json"))) throw new Error(`no backup ${id}`);
  const m: BackupManifest = parseJson(readFileSync(join(dir, id, "manifest.json"), "utf8"), join(dir, id, "manifest.json"));
  // Only paths this code would have written.
  const restorable = (p: string) => BACKED_UP.includes(p) && !NEVER_RESTORED.includes(p);
  return {
    put: m.present.filter(restorable),
    removed: m.absent.filter((p) => restorable(p) && existsSync(join(home, p)) && statSync(join(home, p)).isFile()),
  };
}

/** Puts a backup back, as restorePlan says. */
export function restore(home: string, dir: string, id: string): void {
  const { put, removed } = restorePlan(home, dir, id);
  for (const p of put) putBack(join(dir, id, "files", p), join(home, p));
  for (const p of removed) rmSync(join(home, p));
}

// ---------------------------------------------------------------- profiles
type Meta = { active: string | null };
const metaPath = (dir: string) => join(dir, "profiles.json");
const readMeta = (dir: string): Meta => (existsSync(metaPath(dir)) ? parseJson(readFileSync(metaPath(dir), "utf8"), metaPath(dir)) : { active: null });
const writeMeta = (dir: string, m: Meta) => writeJson(metaPath(dir), m);
const checkName = (name: string) => {
  if (!PROFILE_NAME.test(name)) throw new Error(`profile names are lowercase letters, digits and dashes: ${JSON.stringify(name)}`);
};

export function profiles(dir: string): { active: string | null; list: Array<{ name: string; agents: RuleAgent[] }> } {
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => PROFILE_NAME.test(n) && statSync(join(dir, n)).isDirectory()).sort() : [];
  const list = names.map((name) => ({ name, agents: (Object.keys(RULE_FILES) as RuleAgent[]).filter((a) => existsSync(join(dir, name, RULE_FILES[a]))) }));
  const { active } = readMeta(dir);
  return { active: active && names.includes(active) ? active : null, list };
}

/** Copies the live rule files into a profile; files that don't exist live are dropped from it. */
function snapshot(home: string, dir: string, name: string) {
  mkdirSync(join(dir, name), { recursive: true });
  for (const rel of Object.values(RULE_FILES)) {
    const live = join(home, rel);
    const kept = join(dir, name, rel);
    if (existsSync(live)) keep(live, kept);
    else rmSync(kept, { force: true });
  }
}

// ---------------------------------------------------------------- stack choices
export type StackProfile = StackFields<SavedChoice>;
const stackPath = (dir: string, name: string) => join(dir, name, "stack.json");

/** A stack profile's JSON, checked; `where` names it in errors. */
export function parseStack(json: unknown, where: string): StackProfile {
  const version = typeof json === "object" && json !== null && !Array.isArray(json) ? (json as { version?: unknown }).version : undefined;
  // Nothing older is read (specs/panel/words.md "On disk").
  if (typeof version === "number" && version < 2) throw new Error(`${where}: made by an older hashstack, save it again`);
  if (version !== 2) throw new Error(`${where}: not a stack profile ("version": 2)`);
  return stackFields<SavedChoice>(json as Record<string, unknown>, where, true);
}

/** A profile's saved stack choices, or null when it holds rule files only. */
export function readStack(dir: string, name: string): StackProfile | null {
  const p = stackPath(dir, name);
  return existsSync(p) ? parseStack(parseJson(readFileSync(p, "utf8"), p), p) : null;
}

function writeStack(dir: string, name: string, stack: StackProfile) {
  writeJson(stackPath(dir, name), { version: 2, ...stack });
}

/** The shipped example profiles (stack/profiles/<name>.json), by name. */
const examplesDir = (root: string) => join(root, "stack", "profiles");
export const exampleNames = (root: string): string[] =>
  existsSync(examplesDir(root)) ? readdirSync(examplesDir(root)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((n) => PROFILE_NAME.test(n)).sort() : [];
export function example(root: string, name: string): StackProfile | null {
  if (!exampleNames(root).includes(name)) return null;
  const p = join(examplesDir(root), `${name}.json`);
  return parseStack(JSON.parse(readFileSync(p, "utf8")), p);
}

/**
 * The stack choices a profile saves: config's (the desired state), each
 * preset with the picks it resolves to, and every installed Claude plugin's
 * switch, config's first, else its live state.
 */
export function stackSnapshot(cfg: StackConfig, manifest: Manifest, installed: PluginRecord[]): StackProfile {
  const categories: StackProfile["categories"] = {};
  for (const [id, c] of Object.entries(cfg.categories)) {
    categories[id] = c !== "off" && "preset" in c ? { preset: c.preset, picks: manifest.categories[id]?.presets[c.preset]?.picks ?? [] } : c;
  }
  const plugins: Record<string, boolean> = {};
  for (const r of installed) {
    const on = cfg.plugins[r.id] ?? r.enabled;
    if (typeof on === "boolean") plugins[r.id] = on;
  }
  return { categories, connected: cfg.connected, disabled: cfg.disabled, plugins };
}

/**
 * Config after switching to a profile's choices. Setup and project folders
 * stay. A preset that no longer exists becomes an own mix of its saved picks;
 * only plugins still installed are switched, with one warning per saved
 * plugin that isn't (D11), and installed ones the profile doesn't name are noted.
 */
export function profileConfig(cfg: StackConfig, prof: StackProfile, manifest: Manifest, installed: PluginRecord[]) {
  const warnings: string[] = [];
  const categories: Record<string, Choice> = {};
  for (const [id, c] of Object.entries(prof.categories)) {
    if (c === "off" || !("preset" in c)) categories[id] = c;
    else if (manifest.categories[id]?.presets[c.preset]) categories[id] = { preset: c.preset };
    else {
      categories[id] = { ownMix: "picks" in c ? c.picks : [] };
      warnings.push(`${id}: the preset ${c.preset} no longer exists, so its saved skills are kept as your own mix`);
    }
  }
  const plugins = Object.fromEntries(Object.entries(prof.plugins).filter(([id]) => installed.some((r) => r.id === id)));
  for (const id of Object.keys(prof.plugins)) if (!Object.hasOwn(plugins, id)) warnings.push(`${id} is saved in this profile but isn't installed in Claude, so it is skipped`);
  const later = installed.filter((r) => !(r.id in prof.plugins)).map((r) => r.id);
  const notices = later.length ? [`not in this profile, so left as they are: ${later.join(", ")}`] : [];
  // Skills disabled by hand that this switch lets go of, and any an earlier switch couldn't enable yet: apply enables them, and cli.ts's settleReleasing forgets each once it is gone.
  const releasing = [...cfg.releasing, ...cfg.disabled].filter((k, i, all) => !prof.disabled.some((x) => idOf(x) === idOf(k)) && all.findIndex((x) => idOf(x) === idOf(k)) === i);
  const next: StackConfig = { ...cfg, categories, connected: prof.connected, disabled: prof.disabled, releasing, plugins };
  return { next, warnings, notices };
}

/** Saves the current rule files and `stack` under a name, which becomes the active profile. */
export function saveProfile(home: string, dir: string, name: string, stack: StackProfile) {
  checkName(name);
  snapshot(home, dir, name);
  writeStack(dir, name, stack);
  writeMeta(dir, { active: name });
}

/** A new profile, holding the current rule files if `rules`, and `stack` unless it is null. It doesn't become active. */
export function newProfile(home: string, dir: string, name: string, from: { rules: boolean; stack: StackProfile | null }) {
  checkNew(dir, name);
  mkdirSync(join(dir, name), { recursive: true });
  if (from.rules) snapshot(home, dir, name);
  if (from.stack) writeStack(dir, name, from.stack);
}

/** A free name: `base`, else `base-2`, `base-3`… */
export function freeName(dir: string, base: string): string {
  let name = base;
  for (let i = 2; existsSync(join(dir, name)); i++) name = `${base}-${i}`;
  return name;
}

/** The profile a switch saves the current setup into: the active one, else a new "my-setup". */
export const outgoingName = (dir: string): string => profiles(dir).active ?? freeName(dir, "my-setup");

/**
 * Switches the live rule files to a profile, saving the current ones and
 * `outgoing` (the stack choices now) into the active profile first. Using the
 * active profile again doesn't overwrite its stack choices: re-applying them
 * is how an interrupted switch is finished. Returns where the current files
 * were saved.
 */
export function useProfile(home: string, dir: string, name: string, outgoing: StackProfile): string {
  checkName(name);
  if (!existsSync(join(dir, name))) throw new Error(`no profile ${name}`);
  const savedAs = outgoingName(dir);
  snapshot(home, dir, savedAs);
  if (savedAs !== name) writeStack(dir, savedAs, outgoing);
  for (const rel of Object.values(RULE_FILES)) {
    const kept = join(dir, name, rel);
    const live = join(home, rel);
    if (held(kept)) putBack(kept, live);
    else if (existsSync(live)) {
      rmSync(live);
      // An agent folder left empty would read as an installed agent.
      if (!readdirSync(dirname(live)).length) rmSync(dirname(live), { recursive: true });
    }
  }
  writeMeta(dir, { active: name });
  return savedAs;
}

/** Throws why a new profile can't take this name. */
export function checkNew(dir: string, name: string) {
  checkName(name);
  if (existsSync(join(dir, name))) throw new Error(`profile ${name} already exists`);
}

/** Throws why this profile can't be removed. */
export function checkRemove(dir: string, name: string) {
  checkName(name);
  if (!existsSync(join(dir, name))) throw new Error(`no profile ${name}`);
  if (profiles(dir).active === name) throw new Error(`${name} is the active profile; switch to another first`);
}

export function removeProfile(dir: string, name: string) {
  checkRemove(dir, name);
  rmSync(join(dir, name), { recursive: true });
}
