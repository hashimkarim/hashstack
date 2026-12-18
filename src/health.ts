/**
 * Health: what needs you, each item with at most one fix, and the standing
 * checks (specs/panel/data.md, "Health"). Pure over one stack read plus ports,
 * so tests inject fakes. Asked after first paint, never by `status`. It never
 * fetches; Claude's plugin facts come from the read's plugin port, the one
 * `claude plugin list --json` a health run makes. Needs come from src/needs.ts:
 * PATH lookups and the manifest's version probes.
 */
import { existsSync } from "node:fs";
import { AGENTS, detectAgents, rulesState, type RulesAgent } from "./agents.ts";
import type { ActionId, Attention, ConflictView, Fix, Health, Intent } from "./contract.ts";
import { findRef } from "./describe.ts";
import { idOf, tilde, tokenBill, tokensOf } from "./inventory.ts";
import { allSources, isInstallable, managerOf, splitRef, type SkillRef } from "./manifest.ts";
import { locate, needs, pathOf } from "./needs.ts";
import { disabledByHand, live } from "./plan.ts";
import { spawnRunner, type Runner } from "./run.ts";
import { lockOf } from "./skills-cli.ts";
import { notice } from "./stack-config.ts";
import { planOf, sourcesInUse, type StackRead } from "./stack-state.ts";
import { WORDS } from "./words.ts";

/** The core file agents import, the personal rules file, the PATH lookup agent detection and needs use, and the Runner version probes go through. */
export type HealthDeps = { core: string; personalRules: string; locate?: (bin: string) => string | null; run?: Runner };

const W = WORDS.attention;
const action = (id: ActionId, body: Record<string, unknown>, label: string): Fix => ({ action: id, body, label });
const loaded = (state: string) => state === "enabled" || state === "reenabled";
const changes = (intent: Intent, label: string) => action("changes-apply", { intents: [intent] }, label);

/** The choice that brings a ref: its first category's title, else its connector's. */
function choiceOf(read: StackRead, ref: SkillRef): string {
  const [who] = read.resolved.by[ref] ?? [];
  if (who && "category" in who) return read.manifest.categories[who.category]?.title ?? who.category;
  if (who && "connector" in who) return read.connectors[who.connector]?.title ?? who.connector;
  return splitRef(ref).source;
}

/**
 * Claude's plugin facts from the read's plugin records: unavailable when
 * `claude` didn't answer (the records came from installed_plugins.json, state
 * unknown) or the read didn't ask. A conflict is the resolver's plugin warning
 * narrowed to skills that are loaded; its fix disables the plugin.
 */
function pluginFacts(read: StackRead): Health["plugins"] {
  const records = read.records;
  if (!records || records.some((r) => r.enabled === "unknown")) return { state: "unavailable", reason: WORDS.health.pluginsUnavailable };
  const rows = read.rows();
  const conflicts: ConflictView[] = read.resolved.warnings.flatMap((w) => {
    const refs = w.kind === "plugin" && w.plugin ? w.refs.filter((ref) => live(findRef(read, ref).row)) : [];
    return refs.length ? [{ kind: w.kind, refs, plugin: w.plugin, why: w.why, label: w.label, fix: changes({ kind: "plugin", id: w.plugin!, on: false }, W.pluginConflict.fix) }] : [];
  });
  // Each enabled plugin's loaded skills, billed on their own: a skill the plugin shares a name with is loaded twice, so it costs twice.
  const cost = records.filter((p) => p.enabled === true).map((p) => {
    const bill = tokenBill(rows.filter((r) => r.owner.kind === "plugin" && r.owner.plugin === p.id));
    const bytes = bill.reduce((n, b) => n + b.bytes, 0);
    return { plugin: p.id, skills: bill.length, bytes, tokens: tokensOf(bytes) };
  });
  const reenabled = rows.filter((r) => r.state === "reenabled" && r.owner.kind === "plugin").map((r) => r.id);
  return { state: "ok", conflicts, cost, reenabled };
}

export function health(read: StackRead, deps: HealthDeps): Health {
  const { home, root, env } = read.place;
  const rows = read.rows();
  const act: Attention[] = [];
  const info: Attention[] = [];

  const plugins = pluginFacts(read);
  const conflicts = plugins.state === "ok" ? plugins.conflicts : [];
  for (const c of conflicts) {
    const names = c.refs.map((ref) => splitRef(ref).name);
    act.push({ kind: "pluginConflict", key: `pluginConflict:${c.plugin}`, title: W.pluginConflict.title(names.join(", ")), detail: W.pluginConflict.detail(c.plugin!, choiceOf(read, c.refs[0])), severity: "act", fix: c.fix });
  }

  // The PATH lookup and Runner agent detection, needs and install steps share.
  const path = pathOf(env);
  const find = deps.locate ?? ((bin: string) => locate(bin, path));
  const run = deps.run ?? spawnRunner;

  // An apply that stopped part way: the plan has steps. A plugin update that
  // brought back a disabled skill also gives the plan a step, but that is
  // reenabledByPlugin's item, not an unfinished apply; a program to install
  // is its needMissing item's.
  const ops = planOf(read, [], { locate: find, run }).ops.filter((o) => o.op !== "tool");
  const reenabled = rows.filter((r) => r.state === "reenabled");
  const back = new Set(reenabled.map((r) => r.id));
  if (ops.length && !ops.every((o) => o.op === "disable" && back.has(idOf(o.key)))) {
    act.push({ kind: "unfinishedApply", key: "unfinishedApply", title: W.unfinishedApply.title, detail: W.unfinishedApply.detail(ops.length), severity: "act", fix: action("stack-apply", {}, W.unfinishedApply.fix) });
  }

  // Each agent's rules, or null when it isn't on this computer.
  const found = detectAgents(home, env, find);
  const agents = (Object.keys(AGENTS) as RulesAgent[]).map((name) => ({ name, rules: found[name] ? rulesState(name, { home, root, core: deps.core }) : null }));
  for (const { name, rules } of agents) {
    if (rules !== "notSetUp" && rules !== "missing") continue;
    const agent = WORDS.agent[name];
    act.push({ kind: "rulesNotSetUp", key: `rulesNotSetUp:${name}`, title: W.rulesNotSetUp.title(agent), detail: W.rulesNotSetUp.detail(agent), severity: "act", fix: action("rules-refresh", {}, W.rulesNotSetUp.fix) });
  }

  // Every source's needs; only a source in use (a pick, a preset's manual source, a connected app) raises an item.
  const sources = allSources(read.manifest, read.connectors);
  const needed = needs(sources, find, run, { path, home });
  const inUse = sourcesInUse(read);
  for (const n of needed) {
    if (n.state !== "notFound" || !inUse.has(n.source)) continue;
    // A program too old already says so in `why` (the same words as the detail).
    const detail = n.why ?? W.needMissing.detail();
    // A recipe whose package manager is on PATH: apply installs it (planOf's tool step).
    const r = sources[n.source].requires?.find((x) => x.label === n.label);
    const manager = r && isInstallable(r) ? managerOf(r.install) : undefined;
    if (manager && find(manager)) {
      act.push({ kind: "needMissing", key: `needMissing:${n.source}:${n.label}`, title: W.needMissing.title(n.label), detail, severity: "act", fix: action("stack-apply", {}, W.needMissing.install) });
      continue;
    }
    // Without a docs link there is nothing to press, so it is info.
    const why = manager ? `${detail} ${W.needMissing.needsManager(manager)}` : detail;
    (n.docs ? act : info).push({ kind: "needMissing", key: `needMissing:${n.source}:${n.label}`, title: W.needMissing.title(n.label), detail: why, severity: n.docs ? "act" : "info", fix: n.docs ? { docs: n.docs, label: W.needMissing.fix } : null });
  }

  const old = notice(home);
  if (old) info.push({ kind: "configNotice", key: "configNotice", title: W.configNotice.title, detail: W.configNotice.detail(old), severity: "info", fix: null });

  for (const r of reenabled) {
    info.push({ kind: "reenabledByPlugin", key: `reenabledByPlugin:${r.id}`, title: W.reenabledByPlugin.title(r.name), detail: W.reenabledByPlugin.detail, severity: "info", fix: action("stack-apply", {}, W.reenabledByPlugin.fix) });
  }

  // Global rows only: `skill update --all` leaves a project's copy at the commit it was tried at (B08-5).
  const updates = rows.filter((r) => r.updateAvailable && r.where.scope === "global").length;
  if (updates) info.push({ kind: "updateAvailable", key: "updateAvailable", title: W.updateAvailable.title(updates), detail: W.updateAvailable.detail, severity: "info", fix: action("skill-update-all", {}, W.updateAvailable.fix) });

  for (const r of rows.filter((x) => x.state === "missing")) {
    info.push({ kind: "brokenLink", key: `brokenLink:${r.id}`, title: W.brokenLink.title(r.name), detail: W.brokenLink.detail(tilde(home, r.where.path)), severity: "info", fix: action("skill-remove", { id: r.id }, W.brokenLink.fix) });
  }

  // Copies an agent loads: a disabled copy of the same name isn't loaded twice.
  // A plugin conflict already says its skill is loaded twice, with the fix.
  const conflicted = new Set(conflicts.flatMap((c) => c.refs.map((ref) => splitRef(ref).name)));
  const twice = new Map<string, string[]>();
  for (const r of rows) if (loaded(r.state) && r.installedTwice.length) twice.set(r.name, [...(twice.get(r.name) ?? []), tilde(home, r.where.path)]);
  for (const [name, paths] of twice) {
    if (paths.length < 2 || conflicted.has(name)) continue;
    info.push({ kind: "installedTwice", key: `installedTwice:${name}`, title: W.installedTwice.title(name), detail: W.installedTwice.detail(paths), severity: "info", fix: null });
  }

  // Two picks for one folder are one hand-disabled folder: one item, named for the first.
  const byHand = new Set<string>();
  for (const { skill, id } of disabledByHand(read.resolved.desired, read.cfg.disabled, read.installRecord)) {
    if (byHand.has(id)) continue;
    byHand.add(id);
    info.push({ kind: "disabledByHand", key: `disabledByHand:${id}`, title: W.disabledByHand.title(skill.name), detail: W.disabledByHand.detail(choiceOf(read, skill.ref)), severity: "info", fix: changes({ kind: "disk", id, on: true }, W.disabledByHand.fix) });
  }

  // A chosen preset whose check names a commit its source isn't pinned at now (CI's check-pins keeps the shipped manifest clear of these).
  for (const [category, choice] of Object.entries(read.cfg.categories)) {
    if (choice === "off" || !("preset" in choice)) continue;
    const c = read.manifest.categories[category];
    const preset = c?.presets[choice.preset];
    for (const [source, commit] of Object.entries(preset?.check?.commits ?? {})) {
      const s = read.manifest.sources[source];
      if (s?.kind !== "skills-cli" || s.ref === commit) continue;
      info.push({ kind: "testedVersionMoved", key: `testedVersionMoved:${category}:${choice.preset}:${source}`, title: W.testedVersionMoved.title(preset!.title), detail: W.testedVersionMoved.detail(c.title, source), severity: "info", fix: null });
    }
  }

  const lock = lockOf(home, "global", env).path;
  const personal = existsSync(deps.personalRules);
  return {
    checkedAt: new Date().toISOString(),
    attention: [...act, ...info],
    needs: needed,
    plugins,
    checks: [
      // Neither file is required: these two say where things are, and are never a problem.
      { label: "Skills lockfile", ok: true, detail: existsSync(lock) ? tilde(home, lock) : `none yet (${tilde(home, lock)})` },
      { label: WORDS.layer.overlay, ok: true, detail: personal ? tilde(home, deps.personalRules) : `none (optional; ${tilde(home, deps.personalRules)})` },
      ...agents.map(({ name, rules }) => ({ label: WORDS.agent[name], ok: rules === null || rules === "setUp" || rules === "projectLevel", detail: rules ? WORDS.rules[rules] : "Not found" })),
    ],
  };
}
