/**
 * The desired stack (`~/.config/hashstack/config.json`, `version: 2`): each
 * category's choice, connected connectors, extra parks, plugin switches,
 * project folders and whether setup is done. It is written before anything
 * is applied, so a failed or interrupted apply is finished by applying
 * again. Shapes: specs/stack/data.md ("Config v2").
 *
 * This module owns the whole file. One without `version: 2` reads as empty
 * (there is no migration), and a save writes exactly these fields.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { PLUGIN, type SkillRef } from "./manifest.ts";
import type { Choice } from "./selection.ts";
import type { ParkKey } from "./inventory.ts";

export type StackConfig = {
  setupDone: boolean;
  /** Connector ids: each one's skills are a fixed selection. */
  connected: string[];
  categories: Record<string, Choice>;
  showAll: Record<string, boolean>;
  /** Parks made outside categories. */
  parked: ParkKey[];
  /** Hand parks a profile switch let go of and apply hasn't unparked yet (its unpark failed or was blocked). */
  releasing: ParkKey[];
  /** Only the plugins switched through hashstack. */
  plugins: Record<string, boolean>;
  projects: string[];
};

export const configPath = (home: string) => join(home, ".config", "hashstack", "config.json");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v !== "";

function raw(home: string): Record<string, unknown> {
  const p = configPath(home);
  if (!existsSync(p)) return {};
  let json: unknown;
  try { json = JSON.parse(readFileSync(p, "utf8")); } catch { throw new Error(`${p}: not valid JSON`); } // the parser's message quotes the file
  if (!isObj(json)) throw new Error(`${p}: not a JSON object`);
  return json;
}

const isChoice = (v: unknown): v is Choice =>
  v === "off" || (isObj(v) && Object.keys(v).length === 1 && (isStr(v.preset) || (Array.isArray(v.custom) && v.custom.every(isStr))));
const isKey = (v: unknown): v is ParkKey =>
  isObj(v) && (isStr(v.plugin) ? isStr(v.skill) : isStr(v.root) && isStr(v.name) && (v.project === undefined || isStr(v.project)));

export const EMPTY: StackConfig = { setupDone: false, connected: [], categories: {}, showAll: {}, parked: [], releasing: [], plugins: {}, projects: [] };

/** One line for `status` when the file is there but isn't `version: 2`, so it counts for nothing. */
export function notice(home: string): string | null {
  const r = raw(home);
  return existsSync(configPath(home)) && r.version !== 2
    ? `${configPath(home)} is from an older hashstack (no "version": 2), so it reads as empty; choose again and it is rewritten`
    : null;
}

/** The fields config and a stack profile share. */
export type StackFields<C = Choice> = Pick<StackConfig, "connected" | "showAll" | "parked" | "plugins"> & { categories: Record<string, C> };
/** A preset as a stack profile saves it: with the picks it resolved to, so a preset that disappears can become Custom. */
export type SavedChoice = Choice | { preset: string; picks: SkillRef[] };

const isSaved = (v: unknown): v is SavedChoice =>
  isChoice(v) || (isObj(v) && Object.keys(v).length === 2 && isStr(v.preset) && Array.isArray(v.picks) && v.picks.every(isStr));

/** Checks the shared fields of `r`, read from the file `where`; `saved` accepts a stack profile's presets with their picks. */
export function stackFields<C extends SavedChoice = Choice>(r: Record<string, unknown>, where: string, saved = false): StackFields<C> {
  const bad = (field: string, want: string): never => { throw new Error(`${where}: ${field} must be ${want}`); };
  const record = <T>(field: string, ok: (v: unknown) => v is T, want: string): Record<string, T> => {
    const v = r[field] ?? {};
    if (!isObj(v)) return bad(field, "an object");
    for (const [k, x] of Object.entries(v)) if (!ok(x)) bad(`${field}.${k}`, want);
    return v as Record<string, T>;
  };
  const list = <T>(field: string, ok: (v: unknown) => v is T, want: string): T[] => {
    const v = r[field] ?? [];
    if (!Array.isArray(v) || !v.every(ok)) return bad(field, `a list of ${want}`);
    return v;
  };
  const plugins = record("plugins", (v): v is boolean => typeof v === "boolean", "true or false");
  for (const id of Object.keys(plugins)) if (!PLUGIN.test(id)) bad(`plugins.${id}`, "keyed by <plugin>@<marketplace>");
  return {
    connected: list("connected", isStr, "connector names"),
    categories: record("categories", (saved ? isSaved : isChoice) as (v: unknown) => v is C, `"off", {"preset": …} or {"custom": […]}`),
    showAll: record("showAll", (v): v is boolean => typeof v === "boolean", "true or false"),
    parked: list("parked", isKey, "park keys"),
    plugins,
  };
}

export function load(home: string): StackConfig {
  const r = raw(home);
  if (r.version !== 2) return structuredClone(EMPTY);
  const where = configPath(home);
  if (r.setupDone !== undefined && typeof r.setupDone !== "boolean") throw new Error(`${where}: setupDone must be true or false`);
  if (r.projects !== undefined && !(Array.isArray(r.projects) && r.projects.every(isStr))) throw new Error(`${where}: projects must be a list of folder paths`);
  if (r.releasing !== undefined && !(Array.isArray(r.releasing) && r.releasing.every(isKey))) throw new Error(`${where}: releasing must be a list of park keys`);
  return { setupDone: r.setupDone === true, ...stackFields(r, where), releasing: (r.releasing as ParkKey[] | undefined) ?? [], projects: (r.projects as string[] | undefined) ?? [] };
}

/** Writes `version: 2` and exactly these fields (`releasing` only when it lists something); anything else in the file is dropped. */
export function save(home: string, cfg: StackConfig): void {
  const p = configPath(home);
  const { releasing, ...rest } = cfg;
  const next = { version: 2, ...rest, ...(releasing?.length ? { releasing } : {}) };
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.part`, JSON.stringify(next, null, 2) + "\n");
  renameSync(`${p}.part`, p);
}

/** Folders in HOME that agents or hashstack own: a project can't be one of them or inside one. */
const OWNED = [".claude", ".codex", ".gemini", ".cursor", ".agents", join(".config", "hashstack")];

/**
 * The only way a project path is accepted: an absolute path of at most 1024
 * characters to an existing folder, which isn't a filesystem root, HOME (its
 * skill folders are the global ones), or inside an agent's config folder or
 * hashstack's own. The checks run on the real path, which is returned; it
 * reaches the skills CLI only as its working directory.
 */
export function checkProjectDir(home: string, dir: string): string {
  if (typeof dir !== "string" || !isAbsolute(dir) || dir.includes("\0") || dir.length > 1024) throw new Error(`not a project folder: ${JSON.stringify(typeof dir === "string" ? dir.slice(0, 200) : dir)} (an absolute path of at most 1024 characters is needed)`);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`not a project folder: ${dir} isn't a folder`);
  const real = realpathSync(dir);
  if (dirname(real) === real) throw new Error(`not a project folder: ${dir} is a filesystem root`);
  const h = realpathSync(home);
  if (real === h) throw new Error(`not a project folder: ${dir} is your home folder`);
  for (const owned of OWNED) {
    const rel = relative(join(h, owned), real);
    if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) throw new Error(`not a project folder: ${dir} is inside ~/${owned.split(sep).join("/")}, a folder your agents or hashstack keep for themselves`);
  }
  return real;
}

/** The configured project folders that pass checkProjectDir, and a notice for each that doesn't. */
export function projectDirs(home: string, cfg: StackConfig): { dirs: string[]; notices: string[] } {
  const dirs: string[] = [];
  const notices: string[] = [];
  for (const p of cfg.projects) {
    try { dirs.push(checkProjectDir(home, p)); } catch (e) { notices.push(`${(e as Error).message}; skipped`); }
  }
  return { dirs, notices };
}
