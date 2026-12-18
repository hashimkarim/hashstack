/**
 * The revision stamp running agent sessions compare against:
 * `~/.config/hashstack/live.json`. `snapshotOf` is a pure function of one
 * stack read and the rule files' text; `stampLive` is its one writer, called
 * once at the end of a writing command (src/cli.ts `main`). The hook that
 * reads it is src/hashstack-hook.ts. Contract: specs/live-sync.md.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentName, DisableKey } from "./contract.ts";
import { listSkillBackups } from "./disable.ts";
import { live } from "./plan.ts";
import { readState, type Place, type StackRead } from "./stack-state.ts";
import { configDir, writeJson } from "./store.ts";

export type LiveSkill = { name: string; path: string; agents: AgentName[]; project?: string };
export type Live = {
  version: 1;
  revision: string;
  skills: LiveSkill[];
  off: { name: string; origin: string }[];
  rules: { hash: string; files: string[] };
};

export const livePath = (home: string) => join(configDir(home), "live.json");

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const nameOf = (key: DisableKey) => ("skill" in key ? key.skill : key.name);

/** What every session should know now: the enabled skills, what is off, and the rules' hash. `rules` are the rule files that exist, with their text. */
export function snapshotOf(read: Pick<StackRead, "rows" | "store">, removed: { key: DisableKey; origin: string }[], rules: { path: string; text: string }[]): Live {
  const skills = read.rows().filter(live).map((r): LiveSkill => ({
    name: r.name,
    path: join(r.where.path, "SKILL.md"),
    agents: r.readers.map((x) => x.agent),
    ...(r.where.scope === "global" ? {} : { project: r.where.scope.project }),
  }));
  const off = [...read.store.disabled, ...removed].map((m) => ({ name: nameOf(m.key), origin: m.origin }));
  const body = { skills, off, rules: { hash: sha(rules.map((f) => `${f.path}\0${f.text}`).join("\0")).slice(0, 16), files: rules.map((f) => f.path) } };
  return { version: 1, revision: sha(JSON.stringify(body)).slice(0, 16), ...body };
}

/**
 * Writes live.json when what it would say changed. The read never asks
 * `claude plugin list`, so every command stamps the same disk the same way.
 * `ruleFiles` are every rule file hashstack writes or imports; missing ones are skipped.
 */
export function stampLive(place: Place, ruleFiles: string[]): void {
  const rules = ruleFiles.filter((p) => existsSync(p)).map((path) => ({ path, text: readFileSync(path, "utf8") }));
  const next = snapshotOf(readState(place), listSkillBackups(place.home), rules);
  const path = livePath(place.home);
  try {
    if (JSON.parse(readFileSync(path, "utf8")).revision === next.revision) return;
  } catch {}
  writeJson(path, next);
}
