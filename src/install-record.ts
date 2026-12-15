/**
 * What hashstack itself installed (`~/.config/hashstack/installed.json`).
 * Global installs are the managed set, and the record keeps a skill's source,
 * pin and folder after a park takes the skill out of the skills CLI's
 * lockfile. Installs into one project (Try) are kept apart, by project, so
 * the same skill can be in HOME and in projects at once and apply, which
 * plans the global stack, never sees them.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SkillRef } from "./manifest.ts";
import type { Scope } from "./inventory.ts";

export type InstalledSkill = { repo: string; ref: string; dir: string; scope: Scope; installedAt: string };
type File = { version: 1; skills: Record<SkillRef, InstalledSkill>; projects?: Record<string, Record<SkillRef, InstalledSkill>> };

const recordPath = (home: string) => join(home, ".config", "hashstack", "installed.json");

function load(home: string): File {
  const p = recordPath(home);
  if (!existsSync(p)) return { version: 1, skills: {} };
  let f;
  try { f = JSON.parse(readFileSync(p, "utf8")); } catch { throw new Error(`${p}: not valid JSON`); } // the parser's message quotes the file
  if (f?.version !== 1 || typeof f.skills !== "object" || (f.projects !== undefined && typeof f.projects !== "object")) throw new Error(`${p}: not a version 1 install record`);
  return f;
}

function save(home: string, f: File) {
  const p = recordPath(home);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.part`, JSON.stringify(f, null, 2) + "\n");
  renameSync(`${p}.part`, p);
}

/** The entries for one scope, as stored (a fresh object for a project with none). */
const entries = (f: File, scope: Scope): Record<SkillRef, InstalledSkill> =>
  scope === "global" ? f.skills : ((f.projects ??= {})[scope.project] ??= {});

/** Every skill hashstack installed globally, by ref: the set apply manages. */
export const managed = (home: string): Record<SkillRef, InstalledSkill> => load(home).skills;

/** What hashstack installed in one scope, by ref. */
export const managedIn = (home: string, scope: Scope): Record<SkillRef, InstalledSkill> => ({ ...entries(load(home), scope) });

/** Records a skill under its own scope. */
export function record(home: string, ref: SkillRef, skill: InstalledSkill): void {
  const f = load(home);
  entries(f, skill.scope)[ref] = skill;
  save(home, f);
}

/** Drops a skill from its scope's record and returns what was recorded. */
export function forget(home: string, ref: SkillRef, scope: Scope = "global"): InstalledSkill | undefined {
  const f = load(home);
  const at = entries(f, scope);
  const had = at[ref];
  if (had) {
    delete at[ref];
    if (scope !== "global" && !Object.keys(at).length) delete f.projects![scope.project];
    if (f.projects && !Object.keys(f.projects).length) delete f.projects;
    save(home, f);
  }
  return had;
}
