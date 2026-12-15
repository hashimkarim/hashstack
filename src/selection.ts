/**
 * Category choices → the skills wanted, how each category displays, and what
 * to warn about. Pure, with no Node imports: the panel's bundle imports
 * picksOf, displayMode and toggle for its drafts. Shapes: specs/stack/data.md.
 */
import { folderOf, refOf, SKILL_NAME, splitRef, type Connector, type Manifest, type Preset, type SkillRef } from "./manifest.ts";

/** What config.json stores per category. A category that isn't listed is "off". */
export type Choice = "off" | { preset: string } | { custom: SkillRef[] };
/** What the panel shows: a custom list equal to a preset's picks shows as that preset. */
export type Mode = "off" | "custom" | { preset: string };
export type Desired = { ref: SkillRef; repo: string; pin: string; name: string };
export type Warning = { kind: "conflict" | "plugin" | "same-name"; refs: SkillRef[]; why: string; plugin?: string };
/**
 * Who selects a ref: every category whose choice names it, then the connected
 * connectors that bring it. A category's pick that is ignored still names its
 * skill, so the explorer treats it as that category's pick.
 */
export type Selector = { category: string } | { connector: string };
export type Resolved = {
  /** Categories' picks first, then connected connectors' skills. */
  desired: Desired[];
  by: Record<SkillRef, Selector[]>;
  modes: Record<string, Mode>;
  /** Manual sources of the chosen presets: shown as "selected (manual)", never installed. */
  manual: { category: string; source: string }[];
  warnings: Warning[];
  /** Choices (and connected ids) that name something the manifest no longer has, and so count for nothing. */
  ignored: string[];
};
export type Context = {
  /** Claude plugins' enabled state; a plugin conflict warns only when its plugin is on. */
  plugins?: Record<string, boolean>;
  /** Show-all refs (slice 10): accepted in Custom only when the source's cached listing has them. */
  listed?: (ref: SkillRef) => boolean;
  /** Every connector, and the ids config connects: each connected `skills-cli` connector's offers are a fixed selection. */
  connectors?: Record<string, Connector>;
  connected?: string[];
};

/** What choosing within a category needs of it: its presets' picks, by preset id. The panel builds this from `status --json`. */
export type Presets = { presets: Record<string, Pick<Preset, "picks" | "manual">> };

export const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set([...a, ...b]).size === a.length;

/** The skills a choice selects, before validation. */
export function picksOf(choice: Choice | undefined, category: Presets): SkillRef[] {
  if (!choice || choice === "off") return [];
  if ("preset" in choice) return category.presets[choice.preset]?.picks ?? [];
  return choice.custom;
}

export function displayMode(choice: Choice | undefined, category: Presets): Mode {
  if (!choice || choice === "off") return "off";
  if ("preset" in choice) return category.presets[choice.preset] ? { preset: choice.preset } : "off";
  if (!choice.custom.length) return "off";
  const match = Object.entries(category.presets).find(([, p]) => !p.manual?.length && sameSet(p.picks, choice.custom));
  return match ? { preset: match[0] } : "custom";
}

/**
 * Any tick or untick makes the choice Custom, starting from what it picks
 * now. Ticking a skill unticks any pick that installs into the same folder:
 * the two act as a radio pair.
 */
export function toggle(choice: Choice | undefined, category: Presets, ref: SkillRef, on: boolean): Choice {
  const current = picksOf(choice, category);
  if (!on) return { custom: current.filter((r) => r !== ref) };
  const dir = folderOf(splitRef(ref).name);
  return { custom: [...current.filter((r) => r !== ref && folderOf(splitRef(r).name) !== dir), ref] };
}

export function resolve(manifest: Manifest, choices: Record<string, Choice>, ctx: Context = {}): Resolved {
  const desired = new Map<SkillRef, Desired>();
  const by: Record<SkillRef, Selector[]> = {};
  const select = (ref: SkillRef, who: Selector) => (by[ref] ??= []).push(who);
  const modes: Record<string, Mode> = {};
  const manual: Resolved["manual"] = [];
  const ignored: string[] = [];

  for (const [id, category] of Object.entries(manifest.categories)) {
    const choice = choices[id];
    modes[id] = displayMode(choice, category);
    if (choice && choice !== "off" && "preset" in choice && !category.presets[choice.preset]) ignored.push(`${id}: no preset ${choice.preset}`);
    if (choice && choice !== "off" && "preset" in choice) for (const source of category.presets[choice.preset]?.manual ?? []) manual.push({ category: id, source });
    for (const ref of picksOf(choice, category)) {
      select(ref, { category: id });
      const { source, name } = splitRef(ref);
      const s = manifest.sources[source];
      const offered = s?.kind === "skills-cli" && s.offer.some((o) => o.name === name);
      const listed = s?.kind === "skills-cli" && choice !== undefined && choice !== "off" && "custom" in choice && SKILL_NAME.test(name) && ctx.listed?.(ref) === true;
      if (!s || s.kind !== "skills-cli" || !(offered || listed)) { ignored.push(`${id}: ${ref} is not offered`); continue; }
      desired.set(ref, { ref, repo: s.repo, pin: s.ref, name });
    }
  }
  for (const id of Object.keys(choices)) if (!manifest.categories[id]) ignored.push(`${id}: no such category`);

  const picked = new Set(desired.keys());
  const warnings: Warning[] = [];
  for (const c of manifest.conflicts) {
    const hit = c.refs.filter((r) => picked.has(r));
    if (c.plugin) { if (hit.length && ctx.plugins?.[c.plugin] === true) warnings.push({ kind: "plugin", refs: hit, plugin: c.plugin, why: c.why }); }
    else if (hit.length >= 2) warnings.push({ kind: "conflict", refs: hit, why: c.why });
  }
  // A curated conflict already explains a same-name pair in its own words.
  const covered = (refs: SkillRef[]) => warnings.some((w) => w.kind === "conflict" && refs.every((r) => w.refs.includes(r)));
  warnings.push(...sameName([...desired.values()]).filter((w) => !covered(w.refs)));

  // Connector ids never reuse a source id, so their refs never meet a category's.
  const fixed: Desired[] = [];
  for (const id of ctx.connected ?? []) {
    const s = ctx.connectors && Object.hasOwn(ctx.connectors, id) ? ctx.connectors[id].source : undefined;
    if (!s) ignored.push(`connected: no connector ${id}; it is ignored`);
    else if (s.kind === "skills-cli") for (const o of s.offer) {
      fixed.push({ ref: refOf(id, o.name), repo: s.repo, pin: s.ref, name: o.name });
      select(refOf(id, o.name), { connector: id });
    }
  }
  return { desired: [...desired.values(), ...fixed], by, modes, manual, warnings, ignored };
}

/** Picks that would install into the same folder. Nothing is ever installed over another skill. */
export function sameName(desired: Desired[]): Warning[] {
  const byDir = new Map<string, SkillRef[]>();
  for (const d of desired) byDir.set(folderOf(d.name), [...(byDir.get(folderOf(d.name)) ?? []), d.ref]);
  return [...byDir].filter(([, refs]) => refs.length > 1).map(([dir, refs]) => ({ kind: "same-name", refs, why: `Both install into the folder ${dir}; only one can be installed.` }));
}
