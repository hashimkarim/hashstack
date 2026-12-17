/**
 * Desired stack vs what is on disk → the steps that make them match. Pure:
 * no fs, no spawn. Rules: specs/done/stack/data.md ("Plan steps").
 * - Only skills hashstack installed, skills disabled by hand, and skills
 *   already in the disabled store are disabled (unless a profile switch releases
 *   them); a skill installed outside hashstack is left alone, and nothing is
 *   installed over another skill.
 * - Leaving a choice always disables. Removal is never a step.
 * - Whether a skill is disabled comes from the disabled store, not from a row's
 *   state: an interrupted move looks re-enabled, and disable and enable both
 *   finish one.
 */
import { folderOf, type SkillRef } from "./manifest.ts";
import type { Desired } from "./selection.ts";
import { CLI_ROOT } from "./readers.ts";
import { idOf, type InstallRecordView, type DisabledStatus, type PluginRecord } from "./inventory.ts";
import type { Op, DisableKey, Scope, SkillRow } from "./contract.ts";

export type Want = {
  skills: Desired[];
  /** Skills disabled by hand, outside categories (config `disabled`). */
  disabled: DisableKey[];
  /** Keys the previous config disabled by hand and this one doesn't (a profile switch): enabled unless something else disables them. */
  released?: DisableKey[];
  /** Plugins switched through hashstack (config `plugins`). */
  plugins: Record<string, boolean>;
  /** Steps to print for manual sources whose selection changed. */
  manual: { source: string; note: string }[];
};
/** An entry in the disabled store, with where it stands (disable.ts disabledStatus). */
export type DisabledEntry = { disabledId: string; key: DisableKey; managed?: SkillRef; status: DisabledStatus };

const ORDER: Op["op"][] = ["enable", "disable", "swap", "install", "plugin", "manual"];
const label = (key: DisableKey) => ("plugin" in key ? `${key.plugin} ${key.skill}` : "project" in key ? `${key.project} ${key.root}:${key.name}` : `${key.root}:${key.name}`);
/** A folder in a scope's skills-CLI root, as a disable key. */
const cliKey = (scope: Scope, name: string): DisableKey => (scope === "global" ? { root: CLI_ROOT, name } : { project: scope.project, root: CLI_ROOT, name });
/** Where an install-record entry lives on disk, as a disable key. */
export const recordKey = (rec: InstallRecordView[string]): DisableKey => cliKey(rec.scope, rec.dir);
/** The folder a skill fills on disk, as a disable key: its recorded folder once installed, else the one the skills CLI's naming rule predicts. */
export const slotKey = (rec: InstallRecordView[string] | undefined, name: string): DisableKey => (rec ? recordKey(rec) : cliKey("global", folderOf(name)));
/** A row an agent reads now: not disabled, not a broken link. */
export const live = (row: SkillRow | undefined): row is SkillRow => row !== undefined && row.state !== "disabled" && row.state !== "missing";

/**
 * `plugins`: Claude's installed plugins, or undefined when they weren't
 * asked for; then no plugin steps are planned.
 */
export function plan(want: Want, rows: SkillRow[], disabled: DisabledEntry[], record: InstallRecordView, plugins?: PluginRecord[]): { ops: Op[]; warnings: string[] } {
  const ops: Op[] = [];
  const warnings = new Set<string>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const entries = new Map(disabled.map((p) => [p.disabledId, p]));
  const wanted = new Set<string>();
  const both = (p: DisabledEntry) => warnings.add(`${label(p.key)} is in place and disabled, and the two copies differ (disabled id ${p.disabledId}). Compare them, remove the one you don't want, then apply again.`);
  const installs = new Map<string, InstallOp>();
  const claimed = new Set<string>();
  const disabledByHand = new Set(want.disabled.map(idOf));
  // Managed skills nobody selects, by folder id: this plan disables them, so they don't block a pick for the same folder.
  const leaving = new Map<string, SkillRef[]>();
  for (const [ref, rec] of Object.entries(record)) if (!want.skills.some((d) => d.ref === ref)) leaving.set(idOf(recordKey(rec)), [...(leaving.get(idOf(recordKey(rec))) ?? []), ref]);
  // A leaving pick frees its folder only when nothing of it is live there, or this plan disables the live copy (see the disable loop below).
  const freed = (id: string) => {
    if (!leaving.has(id)) return false;
    const p = entries.get(id);
    return !live(byId.get(id)) || !p || p.status === "unfinished" || p.status === "back";
  };
  // An interrupted swap is finished before anything else touches its folder, whatever is selected now: disable and enable refuse a slot mid-swap.
  const swapping = new Set<string>();
  for (const p of disabled) {
    if (p.status !== "swapping" || !p.managed) continue;
    swapping.add(p.disabledId);
    const out = Object.entries(record).find(([ref, rec]) => ref !== p.managed && idOf(recordKey(rec)) === p.disabledId)?.[0] ?? p.managed;
    ops.push({ op: "swap", disabledId: p.disabledId, out });
    if (!want.skills.some((d) => d.ref === p.managed)) warnings.add(`${label(p.key)}: finishing an interrupted swap that brings back ${p.managed} (disabled id ${p.disabledId}); apply again afterwards to match your choices.`);
  }

  for (const d of want.skills) {
    const rec = record[d.ref];
    const dir = rec?.dir ?? folderOf(d.name);
    if (claimed.has(dir)) { warnings.add(`${d.ref} installs into the folder ${dir}, like another pick; only the first is installed.`); continue; }
    claimed.add(dir);
    const id = idOf(slotKey(rec, d.name));
    if (swapping.has(id)) continue;
    if (disabledByHand.has(id)) { warnings.add(`${d.ref} is selected, and also disabled outside categories; it stays disabled.`); continue; }
    const p = entries.get(id);
    if (rec) wanted.add(id);
    if (p && rec && (!p.managed || p.managed === d.ref)) {
      const out = leaving.get(id)?.[0];
      if (out && p.managed && (p.status === "both" || p.status === "swapping")) ops.push({ op: "swap", disabledId: id, out });
      else if (p.status === "both") both(p);
      else if (p.status === "empty") warnings.add(`${d.ref} is disabled as ${p.disabledId}, but the entry has no files.`);
      else ops.push({ op: "enable", disabledId: id });
      continue;
    }
    if (rec && live(byId.get(id))) continue;
    // A slot holding another managed pick's disabled copy doesn't block: the folder is free, and that pick can come back by a swap.
    if (p && !(p.managed && p.managed !== d.ref && leaving.get(id)?.includes(p.managed))) { warnings.add(`${d.ref}: the folder ${dir} belongs to the disabled skill ${label(p.key)} (disabled id ${p.disabledId}); remove or enable that first.`); continue; }
    // Nothing is installed over another skill, in any root: the skills CLI writes links into agents' folders too.
    const blocker = rows.find((r) => live(r) && r.where.scope === "global" && r.where.root !== "plugin" && r.dir === dir && !(rec && r.id === id) && !freed(r.id));
    if (blocker) {
      const outside = blocker.where.root === CLI_ROOT && !blocker.where.link && blocker.owner.kind === "yours";
      warnings.add(outside
        ? `${d.ref} is installed outside hashstack (${blocker.where.path}): hashstack leaves it alone. \`hashstack stack manage ${blocker.id}\` lets hashstack look after it.`
        : `${d.ref}: ${blocker.where.path} already holds a skill named ${dir}; not installing over it.`);
      continue;
    }
    batch(installs, d, rec?.scope ?? "global");
  }

  // Everything that should be disabled: managed skills nobody selects, skills disabled by hand, and everything already in the disabled store.
  const toDisable = new Map<string, DisableKey>();
  for (const [ref, rec] of Object.entries(record)) if (!want.skills.some((d) => d.ref === ref)) toDisable.set(idOf(recordKey(rec)), recordKey(rec));
  for (const key of want.disabled) toDisable.set(idOf(key), key);
  const released = new Set((want.released ?? []).map(idOf).filter((id) => !toDisable.has(id) && !wanted.has(id) && entries.has(id) && !swapping.has(id)));
  for (const p of disabled) if (!released.has(p.disabledId)) toDisable.set(p.disabledId, p.key);
  for (const id of released) {
    const p = entries.get(id)!;
    if (p.status === "both") both(p);
    else if (p.status === "empty") warnings.add(`${label(p.key)} is disabled as ${p.disabledId}, but the entry has no files.`);
    else ops.push({ op: "enable", disabledId: id });
  }
  for (const [id, key] of toDisable) {
    if (wanted.has(id) || swapping.has(id)) continue;
    const p = entries.get(id);
    const row = byId.get(id);
    if (!p) { if (live(row)) ops.push({ op: "disable", key }); continue; }
    if ("plugin" in key) { if (row?.state === "reenabled") ops.push({ op: "disable", key }); continue; } // a plugin update brought it back
    if (p.status === "unfinished" || p.status === "back") ops.push({ op: "disable", key });
    else if (p.status === "both" && p.managed && leaving.get(id)?.some((r) => r !== p.managed)) {
      warnings.add(`${leaving.get(id)!.find((r) => r !== p.managed)} can't be disabled: the folder's disabled slot holds the disabled copy of ${p.managed} (disabled id ${p.disabledId}). \`hashstack remove ${p.disabledId}\` removes that copy, keeping a backup; then apply again.`);
    } else if (p.status === "both") both(p);
  }

  ops.push(...installs.values());

  if (plugins) {
    for (const [id, on] of Object.entries(want.plugins)) {
      const rec = plugins.find((p) => p.id === id);
      if (!rec) warnings.add(`${id} isn't an installed Claude plugin; its switch is skipped.`);
      else if (rec.enabled === "unknown") warnings.add(`\`claude plugin list\` didn't answer, so ${id} can't be ${on ? "enabled" : "disabled"} now.`);
      else if (rec.enabled !== on) ops.push({ op: "plugin", id, enabled: on });
    }
  }

  for (const m of want.manual) ops.push({ op: "manual", ...m });
  ops.sort((a, b) => ORDER.indexOf(a.op) - ORDER.indexOf(b.op));
  return { ops, warnings: [...warnings] };
}

type InstallOp = Extract<Op, { op: "install" }>;
/** Adds a skill to its install step: one `npx` per repo, pin and scope. */
function batch(installs: Map<string, InstallOp>, d: Desired, scope: Scope) {
  const key = `${d.repo}\0${d.pin}\0${scope === "global" ? "" : scope.project}`;
  const op = installs.get(key) ?? { op: "install", repo: d.repo, ref: d.pin, names: [], refs: [], scope };
  op.names.push(d.name);
  op.refs.push(d.ref);
  installs.set(key, op);
}

/**
 * Try: picks installed into one project only, beside whatever is there.
 * Unlike plan() nothing is disabled; a pick tried here before and still in
 * place is left as it is, a pick disabled in the project is left disabled, and
 * nothing is installed over what `held` says occupies the folder (any
 * entry in a root an agent reads in the project).
 */
export function planInto(project: string, picks: Desired[], record: InstallRecordView, disabledIds: Set<string>, held: (folder: string) => string | undefined, manual: Want["manual"] = []): { ops: Op[]; warnings: string[] } {
  const scope: Scope = { project };
  const warnings: string[] = [];
  const claimed = new Set<string>();
  const installs = new Map<string, InstallOp>();
  for (const d of picks) {
    const folder = folderOf(d.name);
    if (claimed.has(folder)) { warnings.push(`${d.ref} installs into the folder ${folder}, like another pick; only the first is installed.`); continue; }
    claimed.add(folder);
    const there = held(folder);
    if (record[d.ref]?.dir === folder && there) continue; // tried here before and still in place
    if (disabledIds.has(idOf(cliKey(scope, folder)))) { warnings.push(`${d.ref} is disabled in this project; enable it from the skill list instead.`); continue; }
    if (there) { warnings.push(`${d.ref}: ${there} already holds a skill named ${folder}; not installing over it.`); continue; }
    batch(installs, d, scope);
  }
  return { ops: [...installs.values(), ...manual.map((m): Op => ({ op: "manual", ...m }))], warnings };
}

/** The kinds of step in the order a preview groups them. */
export const STEP_ORDER: Op["op"][] = ["enable", "disable", "swap", "install", "plugin", "manual"];

/** What a step acts on, without its verb: a preview lists these under the step's kind. `origin` names a disabled entry by where it came from. */
export function stepText(op: Op, origin: (disabledId: string) => string | undefined = () => undefined): string {
  switch (op.op) {
    case "enable": return origin(op.disabledId) ?? op.disabledId;
    case "disable": return label(op.key);
    case "swap": return `${origin(op.disabledId) ?? op.disabledId}: disable ${op.out}, bring back its disabled partner`;
    case "install": return `${op.names.join(", ")} from ${op.repo}@${op.ref.slice(0, 12)}${op.scope === "global" ? "" : ` into ${op.scope.project}`}`;
    case "plugin": return `${op.enabled ? "enable" : "disable"} ${op.id}`;
    case "manual": return `${op.source}: ${op.note}`;
  }
}

/** One line per step, for previews and progress: the verb, then `stepText`. */
export const describe = (op: Op, origin?: (disabledId: string) => string | undefined): string =>
  `${(op.op === "manual" ? "by hand" : op.op).padEnd(9)}${stepText(op, origin)}`;
