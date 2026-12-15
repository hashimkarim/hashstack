/**
 * Desired stack vs what is on disk → the steps that make them match. Pure:
 * no fs, no spawn. Rules: specs/done/stack/data.md ("Plan steps").
 * - Only skills hashstack installed, skills listed as parked, and skills
 *   already in the park store are parked (unless a profile switch releases
 *   them); a skill that is present but not
 *   managed is left alone, and nothing is installed over another skill.
 * - Unselecting always parks. Removal is never a step.
 * - Whether a skill is parked comes from the park store, not from a row's
 *   state: an interrupted move looks like drift, and park and unpark both
 *   finish one.
 */
import { folderOf, type SkillRef } from "./manifest.ts";
import type { Desired } from "./selection.ts";
import { CLI_ROOT } from "./readers.ts";
import { idOf, type InstallRecordView, type ParkKey, type ParkStatus, type PluginRecord, type Scope, type SkillRow } from "./inventory.ts";

export type Op =
  | { op: "unpark"; parkId: string }
  | { op: "park"; key: ParkKey }
  /** Two managed picks that share a folder: `out`, in place, takes the folder's park slot and the parked one comes back. */
  | { op: "swap"; parkId: string; out: SkillRef }
  /** `refs[i]` is the SkillRef of `names[i]`, so the install record is keyed without the manifest. */
  | { op: "install"; repo: string; ref: string; names: string[]; refs: SkillRef[]; scope: Scope }
  | { op: "plugin"; id: string; enabled: boolean }
  | { op: "manual"; source: string; note: string };

export type Want = {
  skills: Desired[];
  /** Parks made outside categories (config `parked`). */
  parked: ParkKey[];
  /** Keys the previous config parked by hand and this one doesn't (a profile switch): unparked unless something else parks them. */
  released?: ParkKey[];
  /** Plugins switched through hashstack (config `plugins`). */
  plugins: Record<string, boolean>;
  /** Steps to print for manual sources whose selection changed. */
  manual: { source: string; note: string }[];
};
/** A park in the store, with where it stands (park.ts parkStatus). */
export type Parked = { parkId: string; key: ParkKey; managed?: SkillRef; status: ParkStatus };

const ORDER: Op["op"][] = ["unpark", "park", "swap", "install", "plugin", "manual"];
const label = (key: ParkKey) => ("plugin" in key ? `${key.plugin} ${key.skill}` : "project" in key ? `${key.project} ${key.root}:${key.name}` : `${key.root}:${key.name}`);
/** A folder in a scope's skills-CLI root, as a park key. */
const cliKey = (scope: Scope, name: string): ParkKey => (scope === "global" ? { root: CLI_ROOT, name } : { project: scope.project, root: CLI_ROOT, name });
/** Where an install-record entry lives on disk, as a park key. */
export const recordKey = (rec: InstallRecordView[string]): ParkKey => cliKey(rec.scope, rec.dir);
/** The folder a skill fills on disk, as a park key: its recorded folder once installed, else the one the skills CLI's naming rule predicts. */
export const slotKey = (rec: InstallRecordView[string] | undefined, name: string): ParkKey => (rec ? recordKey(rec) : cliKey("global", folderOf(name)));
/** A row an agent reads now: not parked away, not a broken link. */
export const live = (row: SkillRow | undefined): row is SkillRow => row !== undefined && row.state !== "parked" && row.state !== "missing";

/**
 * `plugins`: Claude's installed plugins, or undefined when they weren't
 * asked for; then no plugin steps are planned.
 */
export function plan(want: Want, rows: SkillRow[], parked: Parked[], record: InstallRecordView, plugins?: PluginRecord[]): { ops: Op[]; warnings: string[] } {
  const ops: Op[] = [];
  const warnings = new Set<string>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const parks = new Map(parked.map((p) => [p.parkId, p]));
  const wanted = new Set<string>();
  const both = (p: Parked) => warnings.add(`${label(p.key)} is in place and parked, and the two copies differ (park ${p.parkId}). Compare them, remove the one you don't want, then apply again.`);
  const installs = new Map<string, InstallOp>();
  const claimed = new Set<string>();
  const parkedByHand = new Set(want.parked.map(idOf));
  // Managed skills nobody selects, by folder id: this plan parks them, so they don't block a pick for the same folder.
  const leaving = new Map<string, SkillRef[]>();
  for (const [ref, rec] of Object.entries(record)) if (!want.skills.some((d) => d.ref === ref)) leaving.set(idOf(recordKey(rec)), [...(leaving.get(idOf(recordKey(rec))) ?? []), ref]);
  // A leaving pick frees its folder only when nothing of it is live there, or this plan parks the live copy (see the park loop below).
  const freed = (id: string) => {
    if (!leaving.has(id)) return false;
    const p = parks.get(id);
    return !live(byId.get(id)) || !p || p.status === "unfinished" || p.status === "back";
  };
  // An interrupted swap is finished before anything else touches its folder, whatever is selected now: park and unpark refuse a slot mid-swap.
  const swapping = new Set<string>();
  for (const p of parked) {
    if (p.status !== "swapping" || !p.managed) continue;
    swapping.add(p.parkId);
    const out = Object.entries(record).find(([ref, rec]) => ref !== p.managed && idOf(recordKey(rec)) === p.parkId)?.[0] ?? p.managed;
    ops.push({ op: "swap", parkId: p.parkId, out });
    if (!want.skills.some((d) => d.ref === p.managed)) warnings.add(`${label(p.key)}: finishing an interrupted swap that brings back ${p.managed} (park ${p.parkId}); apply again afterwards to match your choices.`);
  }

  for (const d of want.skills) {
    const rec = record[d.ref];
    const dir = rec?.dir ?? folderOf(d.name);
    if (claimed.has(dir)) { warnings.add(`${d.ref} installs into the folder ${dir}, like another pick; only the first is installed.`); continue; }
    claimed.add(dir);
    const id = idOf(slotKey(rec, d.name));
    if (swapping.has(id)) continue;
    if (parkedByHand.has(id)) { warnings.add(`${d.ref} is selected, and also parked outside categories; it stays parked.`); continue; }
    const p = parks.get(id);
    if (rec) wanted.add(id);
    if (p && rec && (!p.managed || p.managed === d.ref)) {
      const out = leaving.get(id)?.[0];
      if (out && p.managed && (p.status === "both" || p.status === "swapping")) ops.push({ op: "swap", parkId: id, out });
      else if (p.status === "both") both(p);
      else if (p.status === "empty") warnings.add(`${d.ref} is parked as ${p.parkId}, but the park has no files.`);
      else ops.push({ op: "unpark", parkId: id });
      continue;
    }
    if (rec && live(byId.get(id))) continue;
    // A slot holding another managed pick's park doesn't block: the folder is free, and that pick can come back by a swap.
    if (p && !(p.managed && p.managed !== d.ref && leaving.get(id)?.includes(p.managed))) { warnings.add(`${d.ref}: the folder ${dir} belongs to the parked skill ${label(p.key)} (park ${p.parkId}); delete or unpark that first.`); continue; }
    // Nothing is installed over another skill, in any root: the skills CLI writes links into agents' folders too.
    const blocker = rows.find((r) => live(r) && r.where.scope === "global" && r.where.root !== "plugin" && r.dir === dir && !(rec && r.id === id) && !freed(r.id));
    if (blocker) {
      const unmanaged = blocker.where.root === CLI_ROOT && !blocker.where.link && blocker.owner.kind === "yours";
      warnings.add(unmanaged
        ? `${d.ref} is present, not managed (${blocker.where.path}): hashstack leaves it alone. \`hashstack stack adopt ${blocker.id}\` hands it to hashstack.`
        : `${d.ref}: ${blocker.where.path} already holds a skill named ${dir}; not installing over it.`);
      continue;
    }
    batch(installs, d, rec?.scope ?? "global");
  }

  // Everything that should be parked: managed skills nobody selects, parks made outside categories, and every park already in the store.
  const toPark = new Map<string, ParkKey>();
  for (const [ref, rec] of Object.entries(record)) if (!want.skills.some((d) => d.ref === ref)) toPark.set(idOf(recordKey(rec)), recordKey(rec));
  for (const key of want.parked) toPark.set(idOf(key), key);
  const released = new Set((want.released ?? []).map(idOf).filter((id) => !toPark.has(id) && !wanted.has(id) && parks.has(id) && !swapping.has(id)));
  for (const p of parked) if (!released.has(p.parkId)) toPark.set(p.parkId, p.key);
  for (const id of released) {
    const p = parks.get(id)!;
    if (p.status === "both") both(p);
    else if (p.status === "empty") warnings.add(`${label(p.key)} is parked as ${p.parkId}, but the park has no files.`);
    else ops.push({ op: "unpark", parkId: id });
  }
  for (const [id, key] of toPark) {
    if (wanted.has(id) || swapping.has(id)) continue;
    const p = parks.get(id);
    const row = byId.get(id);
    if (!p) { if (live(row)) ops.push({ op: "park", key }); continue; }
    if ("plugin" in key) { if (row?.state === "drifted") ops.push({ op: "park", key }); continue; } // a plugin update brought it back
    if (p.status === "unfinished" || p.status === "back") ops.push({ op: "park", key });
    else if (p.status === "both" && p.managed && leaving.get(id)?.some((r) => r !== p.managed)) {
      warnings.add(`${leaving.get(id)!.find((r) => r !== p.managed)} can't be parked: the folder's park slot holds the parked copy of ${p.managed} (park ${p.parkId}). \`hashstack delete ${p.parkId}\` deletes that copy, keeping a backup; then apply again.`);
    } else if (p.status === "both") both(p);
  }

  ops.push(...installs.values());

  if (plugins) {
    for (const [id, on] of Object.entries(want.plugins)) {
      const rec = plugins.find((p) => p.id === id);
      if (!rec) warnings.add(`${id} isn't an installed Claude plugin; its switch is skipped.`);
      else if (rec.enabled === "unknown") warnings.add(`\`claude plugin list\` didn't answer, so ${id} can't be switched ${on ? "on" : "off"} now.`);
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
 * Unlike plan() nothing is parked; a pick tried here before and still in
 * place is left as it is, a pick parked in the project is left parked, and
 * nothing is installed over what `held` says occupies the folder (any
 * entry in a root an agent reads in the project).
 */
export function planInto(project: string, picks: Desired[], record: InstallRecordView, parkedIds: Set<string>, held: (folder: string) => string | undefined, manual: Want["manual"] = []): { ops: Op[]; warnings: string[] } {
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
    if (parkedIds.has(idOf(cliKey(scope, folder)))) { warnings.push(`${d.ref} is parked in this project; unpark it from the skill list instead.`); continue; }
    if (there) { warnings.push(`${d.ref}: ${there} already holds a skill named ${folder}; not installing over it.`); continue; }
    batch(installs, d, scope);
  }
  return { ops: [...installs.values(), ...manual.map((m): Op => ({ op: "manual", ...m }))], warnings };
}

/** The kinds of step in the order a preview groups them. */
export const STEP_ORDER: Op["op"][] = ["unpark", "park", "swap", "install", "plugin", "manual"];

/** What a step acts on, without its verb: a preview lists these under the step's kind. `origin` names a park by where it came from. */
export function stepText(op: Op, origin: (parkId: string) => string | undefined = () => undefined): string {
  switch (op.op) {
    case "unpark": return origin(op.parkId) ?? op.parkId;
    case "park": return label(op.key);
    case "swap": return `${origin(op.parkId) ?? op.parkId}: park ${op.out}, bring back its parked partner`;
    case "install": return `${op.names.join(", ")} from ${op.repo}@${op.ref.slice(0, 12)}${op.scope === "global" ? "" : ` into ${op.scope.project}`}`;
    case "plugin": return `${op.id} ${op.enabled ? "on" : "off"}`;
    case "manual": return `${op.source}: ${op.note}`;
  }
}

/** One line per step, for previews and progress: the verb, then `stepText`. */
export const describe = (op: Op, origin?: (parkId: string) => string | undefined): string =>
  `${(op.op === "manual" ? "by hand" : op.op).padEnd(9)}${stepText(op, origin)}`;
