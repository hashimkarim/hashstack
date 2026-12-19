/**
 * The stack read model: one command's view of the manifest, connectors,
 * config, install record, disabled store and disk, and everything derived from
 * it for printing and for `--json`: skill rows, the plan, category cards,
 * previews, compare and source listings. Read-only: nothing here writes or
 * runs a step. A command builds one read (`readState`) and derives from it;
 * a command that writes reads again afterwards. Shapes: specs/done/stack/data.md.
 */
import { join } from "node:path";
import { allSources, COMMIT, folderOf, isInstallable, managerOf, offerOf, refOf, splitRef, type Category, type Manifest, type Preset, type Requirement, type SkillRef, type Source } from "./manifest.ts";
import { loadConnectors, loadManifest, loadSummaries } from "./stack-files.ts";
import { load as loadConfig, notice as configNotice, projectDirs, type StackConfig } from "./stack-config.ts";
import { displayMode, picksOf, resolve, sameName, type Resolved } from "./selection.ts";
import { idOf, NO_PLUGINS, scan, tilde, tokensOf, type tokenBill, type PluginPort, type PluginRecord } from "./inventory.ts";
import type { CardSkill, CardSource, Compared, ConflictView, Fix, Intent, Layer, ListedRow, Op, SkillRow, SkillSwitch, SourceListing, StackView, Warning } from "./contract.ts";
import { toggleOf } from "./changes.ts";
import { managed, type InstalledSkill } from "./install-record.ts";
import { inPlace, disabledStatus, pluginDisableRefusal, readDisabledStore } from "./disable.ts";
import { plan, type Want } from "./plan.ts";
import { toSteps } from "./steps.ts";
import { findLockEntry, lockOf, lockSources, skillsRoot } from "./skills-cli.ts";
import { cached, cachedAvailable, inListing, isPickable } from "./upstream.ts";
import { cardState, findRef, listingOf, own, similarFor, sumTokens, summaryOf, tokensFor } from "./describe.ts";
import { locate, needs, pathOf } from "./needs.ts";
import { spawnRunner, type Runner } from "./run.ts";
import { WORDS } from "./words.ts";

/** Where hashstack runs: the user's home, the package root (for `stack/`), and the environment. */
export type Place = { home: string; root: string; env: NodeJS.ProcessEnv };
export type StackRead = ReturnType<typeof readState>;
export type StackPlan = ReturnType<typeof planOf>;

/**
 * Everything one command reads, once, for config `cfg`. `plugins` is Claude's
 * plugin port when the command asks it; `status` doesn't start `claude`, so
 * it plans no plugin steps and lists no plugin skills. The disk scan runs on
 * first use of `rows()`.
 */
export function readState(place: Place, cfg: StackConfig = loadConfig(place.home), plugins?: PluginPort) {
  const { home, root, env } = place;
  const manifest = loadManifest(root);
  const connectors = loadConnectors(root, manifest);
  const summaries = loadSummaries(root);
  const installRecord = managed(home);
  const records = plugins?.installed();
  const pluginsOn = records && Object.fromEntries(records.flatMap((r) => (typeof r.enabled === "boolean" ? [[r.id, r.enabled]] : [])));
  const resolved = resolve(manifest, cfg.categories, { plugins: pluginsOn, listed: listedIn(home, manifest, installRecord), connectors, connected: cfg.connected });
  const store = readDisabledStore(home);
  const projects = projectDirs(home, cfg);
  let rows: SkillRow[] | undefined;
  const read = {
    place, cfg, manifest, connectors, summaries, installRecord, records, pluginsOn, resolved, store, projects,
    /** Every skill any agent can see, in HOME and the configured project folders. */
    rows: (): SkillRow[] => (rows ??= scan(home, {
      projects: projects.dirs,
      installRecord: ownersRecord(place, installRecord),
      ...ownersOf(resolved.by),
      disabled: store.disabled.map((m) => m.key),
      plugins: plugins ?? NO_PLUGINS,
      pins: Object.fromEntries(Object.entries(pinsOf(read, Object.keys(installRecord))).map(([ref, o]) => [ref, o.pin])),
      tracked: lockSources(lockOf(home, "global", env)),
    })),
  };
  return read;
}

/**
 * Whether a show-all ref counts: its name is in the source's cached listing
 * at the pin. One hashstack already installed counts without the cache, since
 * its record vouches for it; reading never fetches.
 */
const listedIn = (home: string, manifest: Manifest, installRecord: Record<SkillRef, unknown>) => (ref: SkillRef): boolean =>
  Object.hasOwn(installRecord, ref) || inListing(home, manifest, ref);

/** Refuses a ref a person may not pick (isPickable), saying why. */
export function checkPick(home: string, manifest: Manifest, ref: string) {
  if (!offerOf(manifest.sources, ref)) throw new Error(`${ref} isn't offered (refs look like anthropic-skills:frontend-design)`);
  const { source } = splitRef(ref);
  if (!isPickable(home, manifest, ref)) throw new Error(`${ref} isn't offered, and isn't in ${source}'s listing at its pin (\`hashstack sources ${source} --all\` fetches it)`);
}

/** The manifest offer the global skills lockfile says the folder `dir` was installed from, and at which commit: what `stack manage` records. Throws, saying why, when it names none. */
export function offerInLock(place: Place, manifest: Manifest, dir: string): { ref: SkillRef; repo: string; commit: string } {
  const hit = findLockEntry(lockOf(place.home, "global", place.env), dir);
  const entry = hit?.entry as { source?: string; ref?: string; commit?: string } | undefined;
  const commit = [entry?.commit, entry?.ref].find((c) => typeof c === "string" && COMMIT.test(c));
  if (!hit || !commit) throw new Error(`the skills lockfile doesn't say which commit ${tilde(place.home, join(skillsRoot(place.home, "global"), dir))} came from, so hashstack can't manage it`);
  const refs = Object.entries(manifest.sources).flatMap(([sid, s]) => (s.kind === "skills-cli" && s.repo === entry?.source && s.offer.some((o) => o.name === hit.name) ? [refOf(sid, hit.name)] : []));
  if (refs.length !== 1) throw new Error(`${hit.name} from ${entry?.source} isn't a skill the manifest offers`);
  return { ref: refs[0], repo: entry!.source!, commit };
}

/** The install record as a scan sees it: of two picks that share a folder, only the one in place owns it. */
export const ownersRecord = (place: Place, all: Record<SkillRef, InstalledSkill> = managed(place.home)) => Object.fromEntries(Object.entries(all).filter(([ref, s]) => {
  if (Object.values(all).filter((o) => o.dir === s.dir).length < 2) return true;
  const here = inPlace(place.home, s.dir, place.env);
  return here === undefined || here === ref;
}));

/** A row's owner for the inventory: the first category that selects its ref, else the first connector. */
function ownersOf(by: Resolved["by"]) {
  const selected: Record<SkillRef, string> = {};
  const connected: Record<SkillRef, string> = {};
  for (const [ref, who] of Object.entries(by)) {
    const [category] = who.flatMap((w) => ("category" in w ? [w.category] : []));
    const [connector] = who.flatMap((w) => ("connector" in w ? [w.connector] : []));
    if (category) selected[ref] = category;
    if (connector) connected[ref] = connector;
  }
  return { selected, connected };
}

/**
 * The repo and commit each ref's source (manifest or connector) is pinned at
 * now, and the skill's name. A show-all pick has its source's pin like an
 * offer; a ref whose source is gone, or is manual, has none.
 */
export function pinsOf(read: Pick<StackRead, "manifest" | "connectors">, refs: SkillRef[]): Record<SkillRef, { repo: string; pin: string; name: string }> {
  const sources = allSources(read.manifest, read.connectors);
  const out: Record<SkillRef, { repo: string; pin: string; name: string }> = {};
  for (const ref of refs) {
    const hit = offerOf(sources, ref);
    if (hit) out[ref] = { repo: hit.source.repo, pin: hit.source.ref, name: hit.name };
  }
  return out;
}

// ---------------------------------------------------------------- the skill list

/** Why remove refuses a row: apply would install it again. Picks and connectors are global, so a project row is never refused. */
export function removeRefusal(row: SkillRow): string | null {
  const owner = row.where.scope === "global" ? row.owner : undefined;
  if (owner?.kind === "category") return `${owner.ref} is picked in ${owner.category}, so apply would install it again; disable it first (that takes it out of your own mix), then remove it`;
  if (owner?.kind === "connector") return `this skill comes with the connector ${owner.connector}, so apply would install it again; turn off ${owner.connector} first`;
  return null;
}

/**
 * What `skill update` would run for a row, when it would change something:
 * a hashstack skill with an update available is installed at the pin, your own
 * lock-tracked skill goes through `skills update`, and a plugin's skill
 * through `claude plugin update` once Claude has said the plugin's state.
 */
function updateOf(row: SkillRow, records: PluginRecord[]): "pin" | "unpinned" | "plugin" | null {
  if (row.updateAvailable) return "pin";
  if (row.tracked) return "unpinned";
  const plugin = row.owner.kind === "plugin" ? records.find((p) => p.id === (row.owner as { plugin: string }).plugin) : undefined;
  return plugin && plugin.enabled !== "unknown" ? "plugin" : null;
}

/** Why disable would refuse a row; set only for plugin skills. */
export const disableRefusal = (home: string, row: SkillRow, records: PluginRecord[]) => (row.owner.kind === "plugin" ? pluginDisableRefusal(home, row.owner.plugin, records) : null);

/** Where a row comes from, in words. */
function ownerLabel(read: StackRead, { owner }: SkillRow): string {
  switch (owner.kind) {
    case "category": return read.manifest.categories[owner.category].title;
    case "connector": return read.connectors[owner.connector].title;
    case "plugin": return WORDS.row.plugin(owner.plugin.split("@")[0]);
    default: return WORDS.owner[owner.kind];
  }
}

const indicators = (row: SkillRow): string[] => [
  ...(row.updateAvailable ? [WORDS.row.updateAvailable] : []),
  ...(row.installedTwice.length ? [WORDS.row.installedTwice] : []),
  ...(row.similar.length ? [WORDS.row.similar(row.similar[0].name, row.similar.length - 1)] : []),
];

/** A row as `skills --json` lists it: each path with its `~` form, its labels, and what its switch and each action would do, decided here so the panel doesn't re-derive it. */
export function listedRow(read: StackRead, row: SkillRow): ListedRow {
  const home = read.place.home;
  const records = read.records ?? [];
  const off = disableRefusal(home, row, records);
  const del = removeRefusal(row);
  const { scope, link } = row.where;
  const where = {
    ...row.where,
    scope: scope === "global" ? scope : { ...scope, projectDisplay: tilde(home, scope.project) },
    pathDisplay: tilde(home, row.where.path),
    ...(link === undefined ? {} : { linkDisplay: tilde(home, link) }),
  };
  const byHand = row.state === "disabled" && read.cfg.disabled.some((k) => idOf(k) === row.id);
  return {
    ...row, where, ...(off ? { disableRefused: off } : {}), ...(del ? { removeRefused: del } : {}),
    ownerLabel: ownerLabel(read, row), stateLabel: byHand ? WORDS.row.disabledByHand : WORDS.state[row.state], indicators: indicators(row),
    toggle: toggleOf(read, { id: row.id, ref: null, state: row.state }), update: updateOf(row, records),
  };
}

// ---------------------------------------------------------------- the plan and the category cards

/** How the needs check looks: a PATH lookup and the Runner version probes go through. By default the read's PATH and spawnRunner; tests pass fakes. */
export type NeedPorts = { locate?: (bin: string) => string | null; run?: Runner };

/** The sources in use: a pick's, a chosen preset's manual source, a connected app's. Only these raise a missing need or get a program installed. */
export const sourcesInUse = (read: Pick<StackRead, "resolved" | "cfg" | "connectors">): Set<string> => new Set([
  ...read.resolved.desired.map((d) => splitRef(d.ref).source),
  ...read.resolved.manual.map((m) => m.source),
  ...read.cfg.connected.filter((id) => Object.hasOwn(read.connectors, id)),
]);

/**
 * The install steps apply would run now (specs/requirement-installs.md):
 * one per requirement of a source in use that has a recipe whose package
 * manager is on PATH and whose need reads `notFound`. Never on `cantCheck`.
 * Only those requirements are checked, so a read starts no other probe.
 */
export function toolOps(read: StackRead, ports: NeedPorts = {}): Extract<Op, { op: "tool" }>[] {
  const { home, env } = read.place;
  const path = pathOf(env);
  const find = ports.locate ?? ((bin: string) => locate(bin, path));
  const sources = allSources(read.manifest, read.connectors);
  return [...sourcesInUse(read)].flatMap((source) => (sources[source]?.requires ?? []).flatMap((requirement) => {
    if (!isInstallable(requirement) || !find(managerOf(requirement.install))) return [];
    const [need] = needs({ [source]: { ...sources[source], requires: [requirement] } }, find, ports.run ?? spawnRunner, { path, home });
    return need.state === "notFound" ? [{ op: "tool" as const, source, requirement }] : [];
  }));
}

/** The desired stack against the disk. `manual`: what to print for manual sources whose selection changed. `ports`: how the needs check behind install steps looks. */
export function planOf(read: StackRead, manual: Want["manual"] = [], ports: NeedPorts = {}) {
  const { place, cfg, manifest, connectors, installRecord, resolved, store, projects, records } = read;
  const rows = read.rows();
  const entries = store.disabled.map((m) => ({ disabledId: m.disabledId, key: m.key, managed: m.managed, status: disabledStatus(place.home, m, place.env) }));
  const tools = toolOps(read, ports);
  const { ops, warnings } = plan({ skills: resolved.desired, disabled: cfg.disabled, released: cfg.releasing, plugins: cfg.plugins, manual, tools }, rows, entries, installRecord, records);
  const origins = new Map(store.disabled.map((m) => [m.disabledId, m.origin]));
  const old = configNotice(place.home);
  const notices = [...(old ? [old] : []), ...store.broken, ...projects.notices, ...resolved.ignored];
  return { read, manifest, connectors, cfg, resolved, ops, warnings, notices, origin: (id: string) => origins.get(id) };
}

/** What to print for manual sources whose selection changed: never run, only shown. */
export function manualChanges(read: Pick<StackRead, "manifest" | "connectors">, before: StackConfig, after: StackConfig): Want["manual"] {
  const { manifest, connectors } = read;
  // Manual sources of the chosen presets, and connected manual connectors, by name.
  const of = (cfg: StackConfig) => {
    const out = new Map<string, Source>();
    for (const m of resolve(manifest, cfg.categories).manual) out.set(m.source, manifest.sources[m.source]);
    for (const id of cfg.connected) if (Object.hasOwn(connectors, id)) out.set(id, connectors[id].source);
    return out;
  };
  const [was, now] = [of(before), of(after)];
  const out: Want["manual"] = [];
  for (const [source, s] of now) if (!was.has(source) && s.kind === "manual") out.push({ source, note: `${s.note} (${s.url})` });
  for (const [source, s] of was) if (!now.has(source) && s.kind === "manual") out.push({ source, note: `no longer selected; remove it the way you installed it (${s.url})` });
  return out;
}

/**
 * A source as the panel shows it: credit, licence and needs, and each offered
 * skill with where it stands, its own description, summary and tokens
 * (src/describe.ts, from disk and the cached listing only). Current picks
 * from it that aren't offered (show all) follow, `curated: false`, so they
 * can always be unticked. `category` is the card's, for each skill's switch; a
 * connected app's skills have none.
 */
export function cardSource(p: StackPlan, id: string, s: Source, picks: SkillRef[] = [], category?: string): CardSource {
  if (s.kind === "manual") return { id, kind: s.kind, url: s.url, note: s.note, credit: s.credit, licence: s.licence ?? null, requires: s.requires ?? [], listing: null };
  const extra = picks.map(splitRef).filter((r) => r.source === id && !s.offer.some((o) => o.name === r.name)).map((r) => ({ name: r.name }));
  const globalRows = p.read.rows().filter((r) => r.where.scope === "global");
  const skill = (o: { name: string; licence?: string; credit?: string }, curated: boolean): CardSkill => {
    const f = findRef(p.read, refOf(id, o.name));
    const dupes = globalRows.filter((r) => r.name === o.name);
    const rowId = f.row?.id ?? f.stored?.disabledId ?? null;
    const state = cardState(p.read, f);
    // The details view's switch; where it has none (two categories offer the skill, say), this category's own.
    const shared = category === undefined ? [] : toggleOf(p.read, { id: rowId, ref: f.ref, state: f.row?.state ?? (state === "disabled" ? "disabled" : "notInstalled") });
    const toggle: SkillSwitch[] = category === undefined || shared.length ? shared : [{ kind: "skill", category, ref: refOf(id, o.name), on: !picks.includes(refOf(id, o.name)) }];
    return {
      ref: refOf(id, o.name), name: o.name, dir: folderOf(o.name), licence: o.licence ?? s.licence, credit: o.credit ?? s.credit, state, curated,
      id: rowId, description: own(p.read, f).own, summary: summaryOf(p.read, f), tokens: tokensFor(p.read, f),
      updateAvailable: f.row?.updateAvailable ?? null,
      similar: similarFor(p.read, f),
      installedTwice: dupes.length > 1 ? dupes.map((r) => r.id) : [],
      toggle,
    };
  };
  return {
    id, kind: s.kind, repo: s.repo, ref: s.ref, licence: s.licence, credit: s.credit, requires: s.requires ?? [],
    skills: [...s.offer.map((o) => skill(o, true)), ...extra.map((o) => skill(o, false))],
    listing: listingOf(p.read, s) ? "cached" : "notCached",
  };
}

/** The sources a category offers: those its presets use, then its extra sources. */
export const sourcesOf = (c: Category) => new Set([...Object.values(c.presets).flatMap((x) => [...x.picks.map((r) => splitRef(r).source), ...(x.manual ?? [])]), ...(c.sources ?? [])]);

/** What a category's current choice is called: "Off", "Your own mix" or the preset's title. */
const modeTitle = (c: Category, mode: Resolved["modes"][string]) => (mode === "off" ? WORDS.mode.off : mode === "ownMix" ? WORDS.mode.ownMix : c.presets[mode.preset].title);

/**
 * `status --json`'s `layers`: always-on bytes grouped by who put them there,
 * base first: the core, the overlay, then each category, connector or "your
 * own skills" (plugin skills and unselected managed ones included), largest
 * first. A folder belongs to whoever owns its token-bill row.
 */
export function layers(p: Pick<StackPlan, "manifest" | "connectors">, bill: ReturnType<typeof tokenBill>, core: { bytes: number; overlayBytes: number }): Layer[] {
  const groups = new Map<string, Layer>();
  for (const { owner: o, bytes } of bill) {
    const at: Pick<Layer, "kind" | "name" | "label"> =
      o.kind === "category" ? { kind: "category", name: o.category, label: p.manifest.categories[o.category]?.title ?? o.category }
      : o.kind === "connector" ? { kind: "connector", name: o.connector, label: p.connectors[o.connector]?.title ?? o.connector }
      : { kind: "own", label: WORDS.layer.own };
    const key = `${at.kind}:${at.name ?? ""}`;
    const g = groups.get(key) ?? { ...at, bytes: 0, tokens: 0, skills: 0 };
    g.bytes += bytes;
    g.tokens = tokensOf(g.bytes);
    g.skills = (g.skills ?? 0) + 1;
    groups.set(key, g);
  }
  const base: Layer[] = [{ kind: "core", label: WORDS.layer.core, bytes: core.bytes, tokens: tokensOf(core.bytes), skills: null }];
  if (core.overlayBytes) base.push({ kind: "overlay", label: WORDS.layer.overlay, bytes: core.overlayBytes, tokens: tokensOf(core.overlayBytes), skills: null });
  return base.concat([...groups.values()].sort((a, b) => b.bytes - a.bytes));
}

/** What a preset's sources need, each label once. */
function requiresOf(manifest: Manifest, p: Preset): Requirement[] {
  const requires = new Map<string, Requirement>();
  for (const sid of [...p.picks.map((r) => splitRef(r).source), ...(p.manual ?? [])]) for (const r of manifest.sources[sid]?.requires ?? []) requires.set(r.label, r);
  return [...requires.values()];
}

/** A conflict warning paired with its one fix: disable the plugin, else keep refs[0] by disabling the other(s). */
function conflictView(read: StackRead, w: Warning): ConflictView {
  if (w.kind === "plugin" && w.plugin) {
    return { ...w, fix: { action: "changes-apply", body: { intents: [{ kind: "plugin", id: w.plugin, on: false }] }, label: WORDS.attention.pluginConflict.fix } };
  }
  const keep = w.refs[0];
  const intents: Intent[] = w.refs.slice(1).flatMap((ref) =>
    (read.resolved.by[ref] ?? [])
      .filter((s): s is { category: string } => "category" in s)
      .map((s): Intent => ({ kind: "skill", category: s.category, ref, on: false })),
  );
  const fix: Fix | null = keep && intents.length ? { action: "changes-apply", body: { intents }, label: WORDS.conflictFix.keep(keep) } : null;
  return { ...w, fix };
}

/** `status --json`'s `stack`, and `stack --json`: everything a category card shows. */
export function stackState(p: StackPlan): StackView {
  return {
    categories: Object.entries(p.manifest.categories).map(([id, c]) => {
      const picks = picksOf(p.cfg.categories[id], c);
      // Its sources, then any an own-mix pick reaches into.
      const ids = [...new Set([...sourcesOf(c), ...picks.map((r) => splitRef(r).source)])];
      const sources = ids.flatMap((sid) => (p.manifest.sources[sid] ? [cardSource(p, sid, p.manifest.sources[sid], picks, id)] : []));
      const offered = sources.flatMap((src) => ("skills" in src ? src.skills.map((sk) => ({ ref: sk.ref, name: sk.name, repo: src.repo, pin: src.ref })) : []));
      return {
        id,
        title: c.title,
        description: c.description,
        question: c.question,
        comingSoon: Boolean(c.comingSoon),
        choice: p.cfg.categories[id] ?? "off",
        mode: p.resolved.modes[id],
        modeTitle: modeTitle(c, p.resolved.modes[id]),
        picks,
        manual: p.resolved.manual.filter((m) => m.category === id).map((m) => m.source),
        presets: Object.entries(c.presets).map(([preset, x]) => ({
          id: preset, title: x.title, about: x.about, recommended: Boolean(x.recommended), picks: x.picks, manual: x.manual ?? [], check: x.check ?? null, requires: requiresOf(p.manifest, x),
          tokens: sumTokens(x.picks.map((ref) => tokensFor(p.read, findRef(p.read, ref)))),
        })),
        sources,
        listed: c.listed ?? [],
        pairs: sameName(offered).map(({ refs, label, why }) => ({
          refs, label, why,
          keep: Object.fromEntries(refs.map((ref) => [
            ref,
            {
              action: "changes-apply" as const,
              body: { intents: refs.filter((r) => r !== ref).map((r): Intent => ({ kind: "skill", category: id, ref: r, on: false })) },
              label: WORDS.ui.keepThisOne,
            },
          ])),
        })),
      };
    }),
    conflicts: p.resolved.warnings.map((w) => conflictView(p.read, w)),
    plan: toSteps("stack-apply", p),
    notices: p.notices,
  };
}

// ---------------------------------------------------------------- compare and sources

/**
 * A category's presets side by side. Each skill's tokens, and each preset's
 * sum, follow the one token rule (`tokensFor`); conflicts are what the
 * selection resolver would warn about with that preset next to your other
 * categories' picks.
 */
export function compareState(read: StackRead, cat: string, wanted: string[]): Compared {
  const { manifest, cfg, installRecord, pluginsOn, place } = read;
  const c = Object.hasOwn(manifest.categories, cat) ? manifest.categories[cat] : undefined;
  if (!c || c.comingSoon) throw new Error(`unknown category: ${cat}. Categories: ${Object.keys(manifest.categories).filter((k) => !manifest.categories[k].comingSoon).join(", ")}`);
  for (const id of wanted) if (!Object.hasOwn(c.presets, id)) throw new Error(`no preset ${id} in ${cat}: ${Object.keys(c.presets).join(", ")}`);
  const presets = Object.entries(c.presets).filter(([id]) => !wanted.length || wanted.includes(id)).map(([id, p]) => {
    const skills = p.picks.map((ref) => {
      const { source, name, offer } = offerOf(manifest.sources, ref)!; // a preset picks offers only
      return { ref, name, licence: offer?.licence ?? source.licence, credit: offer?.credit ?? source.credit, tokens: tokensFor(read, findRef(read, ref)) };
    });
    const hypothetical = resolve(manifest, { ...cfg.categories, [cat]: { preset: id } }, { plugins: pluginsOn, listed: listedIn(place.home, manifest, installRecord) });
    return {
      id, title: p.title, recommended: Boolean(p.recommended), skills, count: skills.length,
      tokens: sumTokens(skills.map((x) => x.tokens)),
      requires: requiresOf(manifest, p), manual: p.manual ?? [], check: p.check ?? null,
      conflicts: hypothetical.warnings.filter((w) => w.refs.some((r) => p.picks.includes(r))),
    };
  });
  return { category: cat, current: displayMode(cfg.categories[cat], c), presets, listed: c.listed ?? [] };
}

/**
 * Each skills-cli source's curated skills, or with `run` (`--all`) every
 * skill the pinned skills CLI finds in it at the pin, fetched once and
 * cached. A source that can't be listed says why, and keeps its curated skills.
 */
export function sourceListings(home: string, manifest: Manifest, ids: string[], run?: Runner): SourceListing[] {
  return ids.map((sid): SourceListing => {
    const s = manifest.sources[sid] as Extract<Source, { kind: "skills-cli" }>;
    const base = { id: sid, repo: s.repo, ref: s.ref };
    const offers = s.offer.map((o) => ({ name: o.name, dir: folderOf(o.name), description: "", curated: true }));
    try {
      const listed = run ? cachedAvailable(home, s.repo, s.ref, run) : cached(home, s.repo, s.ref);
      if (!listed) return { ...base, state: "curated", skills: offers };
      return { ...base, state: listed.length ? "cached" : "empty", skills: listed.map((l) => ({ ...l, dir: folderOf(l.name), curated: s.offer.some((o) => o.name === l.name) })) };
    } catch (e) {
      return { ...base, state: "failed", error: (e as Error).message, skills: offers };
    }
  });
}
