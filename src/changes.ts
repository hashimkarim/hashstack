/**
 * Intents: the one way the config changes. The panel and gpui collect
 * intents in the Unsaved-changes drawer; every CLI command that changes a
 * choice, a switch, a connector or a plugin builds them too. `intend`
 * resolves a batch against one read into the next config, so the CLI saves
 * once and plans once. Shapes: specs/panel/data.md ("Changes").
 *
 * Reads only through `read` (and a source's cached listing for Enable all);
 * writes nothing.
 */
import { folderOf, offerOf, PLUGIN, refOf, SKILL_NAME, splitRef, type SkillRef } from "./manifest.ts";
import type { Changes, Choice, Intent, Kept, SkillRow, SkillSwitch } from "./contract.ts";
import { picksOf, toggle } from "./selection.ts";
import type { StackConfig } from "./stack-config.ts";
import { checkPick, sourcesOf, type StackRead } from "./stack-state.ts";
import { idOf, keyOf, tilde } from "./inventory.ts";
import { live } from "./plan.ts";
import { pluginDisableRefusal } from "./disable.ts";
import { cached } from "./upstream.ts";
import { WORDS } from "./words.ts";

export const MAX_INTENTS = 500;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isName = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= 200;
const keys = (o: Record<string, unknown>, want: string[]) => Object.keys(o).length === want.length && want.every((k) => Object.hasOwn(o, k));
const SHAPES: Record<Intent["kind"], string[]> = {
  choose: ["kind", "category", "to"],
  skill: ["kind", "category", "ref", "on"],
  source: ["kind", "category", "source", "on"],
  connector: ["kind", "id", "on"],
  plugin: ["kind", "id", "on"],
  disk: ["kind", "id", "on"],
};

/** One intent's JSON shape, or why it isn't one. Names are only checked to be short strings: their meaning is `intend`'s. */
function shapeOf(v: unknown): string | null {
  if (!isObj(v) || typeof v.kind !== "string" || !Object.hasOwn(SHAPES, v.kind)) return `kind must be one of ${Object.keys(SHAPES).join(", ")}`;
  if (!keys(v, SHAPES[v.kind as Intent["kind"]])) return `a ${v.kind} intent has exactly ${SHAPES[v.kind as Intent["kind"]].join(", ")}`;
  for (const k of ["category", "ref", "source", "id"]) if (k in v && !isName(v[k])) return `${k} must be a name`;
  if (v.kind === "choose") return v.to === "off" || v.to === "ownMix" || (isObj(v.to) && keys(v.to, ["preset"]) && isName(v.to.preset)) ? null : `to must be "off", "ownMix" or {"preset": …}`;
  return typeof v.on === "boolean" ? null : "on must be true or false";
}

/** A `Changes` document's intents; throws on the first shape error. The CLI and the server both check with this, and only this. */
export function changesOf(json: unknown): Intent[] {
  if (!isObj(json) || json.version !== 1 || !Array.isArray(json.intents) || !keys(json, ["version", "intents"])) throw new Error(`changes must be {"version": 1, "intents": […]}`);
  if (json.intents.length > MAX_INTENTS) throw new Error(`changes hold at most ${MAX_INTENTS} intents`);
  json.intents.forEach((v, i) => {
    const why = shapeOf(v);
    if (why) throw new Error(`intent ${i + 1}: ${why}`);
  });
  return (json as Changes).intents;
}

export type Intended = { cfg: StackConfig; kept: Kept[]; refused: { intent: Intent; why: string }[] };

/**
 * Applies `intents` in order to a copy of `cfg`, checking each against
 * `read` (the stack as it is now): every meaning check is here. Any refused
 * intent refuses the batch; the caller writes nothing then.
 */
export function intend(cfg: StackConfig, read: StackRead, intents: Intent[]): Intended {
  const next = structuredClone(cfg);
  const kept: Kept[] = [];
  const refused: Intended["refused"] = [];
  for (const intent of intents) {
    const why = one(next, read, intent, kept);
    if (why) refused.push({ intent, why });
  }
  return { cfg: next, kept, refused };
}

/** Applies one intent to `next`, or says why not. */
function one(next: StackConfig, read: StackRead, intent: Intent, kept: Kept[]): string | null {
  const { manifest, connectors } = read;
  const home = read.place.home;
  if (intent.kind === "connector") {
    if (!Object.hasOwn(connectors, intent.id)) return `unknown connector: ${intent.id}. Available: ${Object.keys(connectors).join(", ")}`;
    next.connected = intent.on ? [...new Set([...next.connected, intent.id])] : next.connected.filter((n) => n !== intent.id);
    return null;
  }
  if (intent.kind === "plugin") {
    if (!PLUGIN.test(intent.id)) return `not a plugin id: ${JSON.stringify(intent.id)} (expected <plugin>@<marketplace>)`;
    const rec = read.records?.find((p) => p.id === intent.id);
    if (!rec) return `${intent.id} isn't an installed Claude plugin (claude plugin list)`;
    if (rec.enabled === "unknown") return `\`claude plugin list\` didn't answer, so ${intent.id} can't be switched; plugins switch only through Claude's own CLI`;
    next.plugins = { ...next.plugins, [intent.id]: intent.on };
    return null;
  }
  if (intent.kind === "disk") return disk(next, read, intent.id, intent.on);

  const c = Object.hasOwn(manifest.categories, intent.category) ? manifest.categories[intent.category] : undefined;
  if (!c) return `unknown category: ${intent.category}. Categories: ${Object.keys(manifest.categories).join(", ")}`;
  if (c.comingSoon) return `${intent.category} is not released yet: ${c.description}`;
  const was = next.categories[intent.category] ?? "off";
  let now: Choice;
  /** The refs this intent switches on, for the same-folder pairs it resolves. */
  let asked: SkillRef[] = [];
  if (intent.kind === "choose") {
    const to = intent.to;
    if (typeof to === "object" && !Object.hasOwn(c.presets, to.preset)) return `${intent.category} has no preset ${to.preset}. Presets: ${[...Object.keys(c.presets), "off"].join(", ")}`;
    now = to === "off" ? "off" : to === "ownMix" ? { ownMix: picksOf(was, c) } : { preset: to.preset };
  } else if (intent.kind === "skill") {
    // A skill switched off may be anything chosen now; one switched on must be offered or in its source's listing.
    if (intent.on || !picksOf(was, c).includes(intent.ref)) {
      try { checkPick(home, manifest, intent.ref); } catch (e) { return (e as Error).message; }
    }
    now = toggle(was, c, intent.ref, intent.on);
    asked = [intent.ref];
  } else {
    const s = Object.hasOwn(manifest.sources, intent.source) ? manifest.sources[intent.source] : undefined;
    if (!s || !sourcesOf(c).has(intent.source)) return `${c.title} has no source ${intent.source}. Sources: ${[...sourcesOf(c)].join(", ")}`;
    if (s.kind === "manual") return `${intent.source} is set up by hand, so it has no skills to ${intent.on ? "enable" : "disable"}`;
    // Enable all: every offer, then everything in the source's cached listing; same-folder pairs resolve as single switches do.
    const listed = (cached(home, s.repo, s.ref) ?? []).map((l) => l.name).filter((n) => SKILL_NAME.test(n) && !s.offer.some((o) => o.name === n));
    const refs = intent.on ? [...s.offer.map((o) => o.name), ...listed].map((n) => refOf(intent.source, n)) : picksOf(was, c).filter((r) => splitRef(r).source === intent.source);
    now = refs.reduce<Choice>((ch, ref) => toggle(ch, c, ref, intent.on), was);
    asked = refs;
  }
  next.categories = { ...next.categories, [intent.category]: now };
  if (intent.kind !== "choose" && intent.on) kept.push(...pairsOf([...picksOf(was, c), ...asked], picksOf(now, c), read));
  return null;
}

/** Each skill an Enable switched off because a pick now on installs into the same folder. */
function pairsOf(candidates: SkillRef[], after: SkillRef[], read: StackRead): Kept[] {
  const name = (ref: SkillRef) => offerOf(read.manifest.sources, ref)?.name ?? splitRef(ref).name;
  const out: Kept[] = [];
  for (const dropped of new Set(candidates)) {
    if (after.includes(dropped)) continue;
    const dir = folderOf(name(dropped));
    const keep = after.find((r) => folderOf(name(r)) === dir);
    if (keep) out.push({ kept: keep, dropped, why: `Both install into the folder ${dir}; only one can be installed.` });
  }
  return out;
}

/** Whether a category or a connected app chooses `ref` in `cfg`. */
const chosen = (cfg: StackConfig, read: StackRead, ref: SkillRef) =>
  Object.entries(read.manifest.categories).some(([id, c]) => picksOf(cfg.categories[id], c).includes(ref)) ||
  cfg.connected.some((id) => Object.hasOwn(read.connectors, id) && splitRef(ref).source === id);

/** A hand disable of the skill whose row (or disabled) id is `id`, or its release. */
function disk(next: StackConfig, read: StackRead, id: string, on: boolean): string | null {
  const entry = read.store.disabled.find((m) => m.disabledId === id);
  if (on) {
    const byHand = next.disabled.some((k) => idOf(k) === id);
    // Already enabled: a batch that failed later on is sent again whole.
    if (!entry && !byHand) return live(read.rows().find((r) => r.id === id)) ? null : `nothing is disabled as ${id}`;
    const ref = entry?.managed;
    if (ref && !("plugin" in entry.key) && !("project" in entry.key) && read.installRecord[ref] && !chosen(next, read, ref)) {
      return `no category chooses ${ref}, so apply would disable it again; enable it in a category instead (hashstack stack enable <category> ${ref})`;
    }
    next.disabled = next.disabled.filter((k) => idOf(k) !== id);
    if (entry && !next.releasing.some((k) => idOf(k) === id)) next.releasing = [...next.releasing, entry.key];
    return null;
  }
  const row = read.rows().find((r) => r.id === id);
  if (!live(row)) {
    if (!entry) return `no skill with id ${id} (hashstack skills lists them)`;
  } else if (row.where.scope === "global" && row.owner.kind === "category") {
    // A hand disable wins over a choice, with a warning; but a category's pick that a connected app brings too is switched off in the app.
    const [connector] = (read.resolved.by[row.owner.ref] ?? []).flatMap((w) => ("connector" in w ? [w.connector] : []));
    if (connector) return `this skill comes with the connector ${connector} too, so taking it out of the category wouldn't disable it; turn off ${connector} first`;
  } else if (row.owner.kind === "plugin") {
    const why = pluginDisableRefusal(read.place.home, row.owner.plugin, read.records ?? []);
    if (why) return why;
  }
  const key = live(row) ? keyOf(row) : entry!.key;
  next.disabled = [...next.disabled.filter((k) => idOf(k) !== id), key];
  next.releasing = next.releasing.filter((k) => idOf(k) !== id);
  return null;
}

/**
 * What `disable <id>` and `enable <id>` send. A global skill a category
 * chooses is switched in every category that chooses it, so it is disabled
 * (unless a connected app brings it too: then `intend` refuses its disk
 * intent). A disabled skill hashstack installed that no one chooses, offered
 * by exactly one category, is enabled there. Everything else is a disk intent.
 */
export function intentsFor(read: StackRead, id: string, on: boolean): SkillSwitch[] {
  const { manifest, cfg } = read;
  const picking = (ref: SkillRef) => Object.keys(manifest.categories).filter((c) => picksOf(cfg.categories[c], manifest.categories[c]).includes(ref));
  const diskIntent: SkillSwitch = { kind: "disk", id, on };
  if (!on) {
    const row = read.rows().find((r) => r.id === id);
    if (!live(row) || row.where.scope !== "global" || row.owner.kind !== "category") return [diskIntent];
    const ref = row.owner.ref;
    if ((read.resolved.by[ref] ?? []).some((w) => "connector" in w)) return [diskIntent];
    return picking(ref).map((category) => ({ kind: "skill", category, ref, on }));
  }
  const entry = read.store.disabled.find((m) => m.disabledId === id);
  const ref = entry && !("plugin" in entry.key) && !("project" in entry.key) ? entry.managed : undefined;
  if (!ref || read.resolved.by[ref]) return [diskIntent];
  const category = offeredIn(read, ref);
  if (!category) return [diskIntent];
  // Enabling it in its category also forgets a hand disable, which would otherwise win over the choice.
  const skill: SkillSwitch = { kind: "skill", category, ref, on };
  return cfg.disabled.some((k) => idOf(k) === id) ? [skill, diskIntent] : [skill];
}

/** The one released category whose sources hold `ref`, if exactly one does. */
function offeredIn(read: StackRead, ref: SkillRef): string | undefined {
  const offering = Object.entries(read.manifest.categories).filter(([, c]) => !c.comingSoon && sourcesOf(c).has(splitRef(ref).source));
  return offering.length === 1 ? offering[0][0] : undefined;
}

/**
 * A skill's switch. `toggle` is what its Enable or Disable adds: for a skill
 * on disk or disabled, what `enable|disable <id>` sends; for one not
 * installed, a switch in the one category that offers it. Empty when there is
 * no switch, or when `intend` would refuse it: then `refused` is its reason.
 */
export function switchOf(read: StackRead, s: { id: string | null; ref: SkillRef | null; state: SkillRow["state"] | "notInstalled" }): { toggle: SkillSwitch[]; refused?: string } {
  if (s.state === "missing") return { toggle: [] };
  const category = s.ref && offeredIn(read, s.ref);
  const intents: SkillSwitch[] = s.id
    ? intentsFor(read, s.id, s.state === "disabled")
    : s.ref && category
      ? [{ kind: "skill", category, ref: s.ref, on: !picksOf(read.cfg.categories[category], read.manifest.categories[category]).includes(s.ref) }]
      : [];
  const [refusal] = intend(read.cfg, read, intents).refused;
  return refusal ? { toggle: [], refused: refusal.why } : { toggle: intents };
}

/** One plain label per intent, in order: the drawer and the CLI show these, so no client composes prose. */
export function labelsOf(read: StackRead, intents: Intent[]): { label: string }[] {
  const { manifest, connectors } = read;
  const verb = (on: boolean) => (on ? WORDS.verb.enable : WORDS.verb.disable);
  const title = (category: string) => (Object.hasOwn(manifest.categories, category) ? manifest.categories[category].title : category);
  const skill = (id: string) => {
    const row = read.rows().find((r) => r.id === id);
    const entry = read.store.disabled.find((m) => m.disabledId === id);
    return entry?.origin ?? (row ? tilde(read.place.home, row.where.path) : id);
  };
  return intents.map((i) => {
    switch (i.kind) {
      case "choose": {
        const c = Object.hasOwn(manifest.categories, i.category) ? manifest.categories[i.category] : undefined;
        const to = i.to === "off" ? WORDS.mode.off : i.to === "ownMix" ? WORDS.mode.ownMix : c && Object.hasOwn(c.presets, i.to.preset) ? c.presets[i.to.preset].title : i.to.preset;
        return { label: `${title(i.category)}: ${to}` };
      }
      case "skill": return { label: `${verb(i.on)} ${i.ref} in ${title(i.category)}` };
      case "source": return { label: `${i.on ? WORDS.verb.enableAll : WORDS.verb.disableAll} from ${i.source} in ${title(i.category)}` };
      case "connector": return { label: `${i.on ? WORDS.verb.turnOn : WORDS.verb.turnOff} ${Object.hasOwn(connectors, i.id) ? connectors[i.id].title : i.id}` };
      case "plugin": return { label: `${verb(i.on)} the Claude plugin ${i.id}` };
      case "disk": return { label: `${verb(i.on)} ${skill(i.id)}` };
    }
  });
}

/** What committing a batch needs: the CLI passes the real config file, read, plan and run; a test counts them. */
export type Io<P> = { load(): StackConfig; read(cfg: StackConfig): StackRead; save(cfg: StackConfig): void; plan(cfg: StackConfig, before: StackConfig): P; run(plan: P): void };

/**
 * A batch under the writer lock (the caller holds it): one read of config as
 * it is now, one write of the next config (none if nothing changed), then
 * one plan, run. The config is saved before the plan runs, so a run cut
 * short is finished by `stack apply`. A refused batch writes nothing.
 */
export function commit<P>(intents: Intent[], io: Io<P>): Intended {
  const was = io.load();
  const r = intend(was, io.read(was), intents);
  if (r.refused.length) return r;
  if (JSON.stringify(r.cfg) !== JSON.stringify(was)) io.save(r.cfg);
  io.run(io.plan(r.cfg, was));
  return r;
}
