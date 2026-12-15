/**
 * What hashstack itself installed (`~/.config/hashstack/installed.json`).
 * It is the managed set, and it keeps a skill's source, pin and folder after
 * a park takes the skill out of the skills CLI's lockfile.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SkillRef } from "./manifest.ts";
import type { Scope } from "./skills-cli.ts";

export type InstalledSkill = { repo: string; ref: string; dir: string; scope: Scope; installedAt: string };
type File = { version: 1; skills: Record<SkillRef, InstalledSkill> };

const recordPath = (home: string) => join(home, ".config", "hashstack", "installed.json");

function load(home: string): File {
  const p = recordPath(home);
  if (!existsSync(p)) return { version: 1, skills: {} };
  const f = JSON.parse(readFileSync(p, "utf8"));
  if (f?.version !== 1 || typeof f.skills !== "object") throw new Error(`${p}: not a version 1 install record`);
  return f;
}

function save(home: string, f: File) {
  const p = recordPath(home);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.part`, JSON.stringify(f, null, 2) + "\n");
  renameSync(`${p}.part`, p);
}

/** Every skill hashstack installed, by ref. */
export const managed = (home: string): Record<SkillRef, InstalledSkill> => load(home).skills;

export function record(home: string, ref: SkillRef, skill: InstalledSkill): void {
  const f = load(home);
  f.skills[ref] = skill;
  save(home, f);
}

/** Drops a skill from the managed set and returns what was recorded. */
export function forget(home: string, ref: SkillRef): InstalledSkill | undefined {
  const f = load(home);
  const had = f.skills[ref];
  if (had) {
    delete f.skills[ref];
    save(home, f);
  }
  return had;
}
