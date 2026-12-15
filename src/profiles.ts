// Backups of agents' rule and settings files, and profiles: named copies of
// the three rule files that can be swapped in place, each with the stack
// choices saved beside them (stack.json; specs/stack/data.md, "Stack
// profile"). Applying those choices is cli.ts's job; this module only stores them.
//
// Paths are a fixed allowlist relative to HOME, so a backup can never pick up
// sign-in tokens (.claude/.credentials.json, .codex/auth.json,
// .gemini/oauth_creds.json), chat history or caches.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseJson } from "./json-file.ts";
import { stackFields, type SavedChoice, type StackFields } from "./stack-config.ts";

export const RULE_FILES = { claude: ".claude/CLAUDE.md", codex: ".codex/AGENTS.md", gemini: ".gemini/GEMINI.md" } as const;
export type RuleAgent = keyof typeof RULE_FILES;

const BACKED_UP = [
  ".claude/CLAUDE.md", ".claude/settings.json", ".claude/keybindings.json", ".claude/skills", ".claude/commands", ".claude/agents",
  ".codex/AGENTS.md", ".codex/config.toml", ".codex/prompts", ".codex/skills",
  ".gemini/GEMINI.md", ".gemini/AGENTS.md", ".gemini/settings.json", ".gemini/commands",
];

export const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BACKUP_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

type Manifest = { id: string; created: string; present: string[]; absent: string[] };
const copy = (from: string, to: string) => {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, force: true, verbatimSymlinks: true });
};

// ---------------------------------------------------------------- backups
export function backup(home: string, dir: string): Manifest {
  let id = new Date().toISOString().replace(/[:.]/g, "-");
  while (existsSync(join(dir, id))) id = new Date(Date.now() + 1).toISOString().replace(/[:.]/g, "-");
  const present = BACKED_UP.filter((p) => existsSync(join(home, p)));
  for (const p of present) copy(join(home, p), join(dir, id, "files", p));
  const m: Manifest = { id, created: new Date().toISOString(), present, absent: BACKED_UP.filter((p) => !present.includes(p)) };
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "manifest.json"), JSON.stringify(m, null, 2) + "\n");
  return m;
}

export function backups(dir: string): Manifest[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((id) => BACKUP_ID.test(id) && existsSync(join(dir, id, "manifest.json")))
    .sort()
    .map((id) => parseJson(readFileSync(join(dir, id, "manifest.json"), "utf8"), join(dir, id, "manifest.json")));
}

/** Puts a backup back. Rule files absent at backup time are removed; folders are copied over, never emptied. */
export function restore(home: string, dir: string, id: string): void {
  if (!BACKUP_ID.test(id) || !existsSync(join(dir, id, "manifest.json"))) throw new Error(`no backup ${id}`);
  const m: Manifest = parseJson(readFileSync(join(dir, id, "manifest.json"), "utf8"), join(dir, id, "manifest.json"));
  for (const p of m.present) {
    if (!BACKED_UP.includes(p)) continue; // only paths this code would have written
    copy(join(dir, id, "files", p), join(home, p));
  }
  for (const p of m.absent) {
    const live = join(home, p);
    if (BACKED_UP.includes(p) && existsSync(live) && statSync(live).isFile()) rmSync(live);
  }
}

// ---------------------------------------------------------------- profiles
type Meta = { active: string | null };
const metaPath = (dir: string) => join(dir, "profiles.json");
const readMeta = (dir: string): Meta => (existsSync(metaPath(dir)) ? parseJson(readFileSync(metaPath(dir), "utf8"), metaPath(dir)) : { active: null });
const writeMeta = (dir: string, m: Meta) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(metaPath(dir), JSON.stringify(m, null, 2) + "\n");
};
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
    if (existsSync(live)) copy(live, kept);
    else rmSync(kept, { force: true });
  }
}

// ---------------------------------------------------------------- stack choices
export type StackProfile = StackFields<SavedChoice>;
const stackPath = (dir: string, name: string) => join(dir, name, "stack.json");

/** A stack profile's JSON, checked; `where` names it in errors. */
export function parseStack(json: unknown, where: string): StackProfile {
  if (typeof json !== "object" || json === null || Array.isArray(json) || (json as { version?: unknown }).version !== 1) throw new Error(`${where}: not a stack profile ("version": 1)`);
  return stackFields<SavedChoice>(json as Record<string, unknown>, where, true);
}

/** A profile's saved stack choices, or null when it holds rule files only. */
export function readStack(dir: string, name: string): StackProfile | null {
  const p = stackPath(dir, name);
  return existsSync(p) ? parseStack(parseJson(readFileSync(p, "utf8"), p), p) : null;
}

function writeStack(dir: string, name: string, stack: StackProfile) {
  const p = stackPath(dir, name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify({ version: 1, ...stack }, null, 2) + "\n");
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

/** Saves the current rule files and `stack` under a name, which becomes the active profile. */
export function saveProfile(home: string, dir: string, name: string, stack: StackProfile) {
  checkName(name);
  snapshot(home, dir, name);
  writeStack(dir, name, stack);
  writeMeta(dir, { active: name });
}

/** A new profile, holding the current rule files if `rules`, and `stack` unless it is null. It doesn't become active. */
export function newProfile(home: string, dir: string, name: string, from: { rules: boolean; stack: StackProfile | null }) {
  checkName(name);
  if (existsSync(join(dir, name))) throw new Error(`profile ${name} already exists`);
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
  const { active } = profiles(dir);
  const savedAs = active ?? freeName(dir, "my-setup");
  snapshot(home, dir, savedAs);
  if (savedAs !== name) writeStack(dir, savedAs, outgoing);
  for (const rel of Object.values(RULE_FILES)) {
    const kept = join(dir, name, rel);
    const live = join(home, rel);
    if (existsSync(kept)) copy(kept, live);
    else if (existsSync(live)) {
      rmSync(live);
      // An agent folder left empty would read as an installed agent.
      if (!readdirSync(dirname(live)).length) rmSync(dirname(live), { recursive: true });
    }
  }
  writeMeta(dir, { active: name });
  return savedAs;
}

export function removeProfile(dir: string, name: string) {
  checkName(name);
  if (!existsSync(join(dir, name))) throw new Error(`no profile ${name}`);
  if (profiles(dir).active === name) throw new Error(`${name} is the active profile; switch to another first`);
  rmSync(join(dir, name), { recursive: true });
}
