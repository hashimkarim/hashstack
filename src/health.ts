/**
 * Health: what needs you, each item with at most one fix, and the standing
 * checks (specs/panel/data.md, "Health"). Pure over one stack read plus ports,
 * so tests inject fakes. Asked after first paint, never by `status`. It never
 * fetches, and it doesn't start `claude`: Claude plugin facts are slice 07c's.
 * Needs come from src/needs.ts: PATH lookups and the manifest's version probes.
 */
import { existsSync } from "node:fs";
import { AGENTS, detectAgents, rulesState, type RulesAgent } from "./agents.ts";
import type { ActionId, Attention, Fix, Health } from "./contract.ts";
import { idOf, tilde } from "./inventory.ts";
import { allSources, splitRef } from "./manifest.ts";
import { locate, needs, pathOf } from "./needs.ts";
import { spawnRunner, type Runner } from "./run.ts";
import { lockOf } from "./skills-cli.ts";
import { notice } from "./stack-config.ts";
import { planOf, type StackRead } from "./stack-state.ts";
import { WORDS } from "./words.ts";

/** The core file agents import, the personal rules file, the PATH lookup agent detection and needs use, and the Runner version probes go through. */
export type HealthDeps = { core: string; personalRules: string; locate?: (bin: string) => string | null; run?: Runner };

const W = WORDS.attention;
const action = (id: ActionId, body: Record<string, unknown>, label: string): Fix => ({ action: id, body, label });
const loaded = (state: string) => state === "enabled" || state === "reenabled";

export function health(read: StackRead, deps: HealthDeps): Health {
  const { home, root, env } = read.place;
  const rows = read.rows();
  const act: Attention[] = [];
  const info: Attention[] = [];

  // An apply that stopped part way: the plan has steps. A plugin update that
  // brought back a disabled skill also gives the plan a step, but that is
  // reenabledByPlugin's item, not an unfinished apply.
  const { ops } = planOf(read);
  const reenabled = rows.filter((r) => r.state === "reenabled");
  const back = new Set(reenabled.map((r) => r.id));
  if (ops.length && !ops.every((o) => o.op === "disable" && back.has(idOf(o.key)))) {
    act.push({ kind: "unfinishedApply", key: "unfinishedApply", title: W.unfinishedApply.title, detail: W.unfinishedApply.detail(ops.length), severity: "act", fix: action("stack-apply", {}, W.unfinishedApply.fix) });
  }

  // Each agent's rules, or null when it isn't on this computer.
  const path = pathOf(env);
  const find = deps.locate ?? ((bin: string) => locate(bin, path));
  const found = detectAgents(home, env, find);
  const agents = (Object.keys(AGENTS) as RulesAgent[]).map((name) => ({ name, rules: found[name] ? rulesState(name, { home, root, core: deps.core }) : null }));
  for (const { name, rules } of agents) {
    if (rules !== "notSetUp" && rules !== "missing") continue;
    const agent = WORDS.agent[name];
    act.push({ kind: "rulesNotSetUp", key: `rulesNotSetUp:${name}`, title: W.rulesNotSetUp.title(agent), detail: W.rulesNotSetUp.detail(agent), severity: "act", fix: action("rules-refresh", {}, W.rulesNotSetUp.fix) });
  }

  // Every source's needs; only a source in use (a pick, a preset's manual source, a connected app) raises an item.
  const needed = needs(allSources(read.manifest, read.connectors), find, deps.run ?? spawnRunner, { path, home });
  const inUse = new Set([...read.resolved.desired.map((d) => splitRef(d.ref).source), ...read.resolved.manual.map((m) => m.source)]);
  for (const n of needed) {
    if (n.state !== "notFound" || !inUse.has(n.source)) continue;
    // A program too old already says so in `why` (the same words as the detail).
    // Without a docs link there is nothing to press, so it is info.
    (n.docs ? act : info).push({ kind: "needMissing", key: `needMissing:${n.source}:${n.label}`, title: W.needMissing.title(n.label), detail: n.why ?? W.needMissing.detail(), severity: n.docs ? "act" : "info", fix: n.docs ? { docs: n.docs, label: W.needMissing.fix } : null });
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
  const twice = new Map<string, string[]>();
  for (const r of rows) if (loaded(r.state) && r.installedTwice.length) twice.set(r.name, [...(twice.get(r.name) ?? []), tilde(home, r.where.path)]);
  for (const [name, paths] of twice) {
    if (paths.length < 2) continue;
    info.push({ kind: "installedTwice", key: `installedTwice:${name}`, title: W.installedTwice.title(name), detail: W.installedTwice.detail(paths), severity: "info", fix: null });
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
    // Slice 07c asks Claude; until then the plugin facts are not checked.
    plugins: { state: "unavailable", reason: "Claude plugins aren't checked yet" },
    checks: [
      // Neither file is required: these two say where things are, and are never a problem.
      { label: "Skills lockfile", ok: true, detail: existsSync(lock) ? tilde(home, lock) : `none yet (${tilde(home, lock)})` },
      { label: WORDS.layer.overlay, ok: true, detail: personal ? tilde(home, deps.personalRules) : `none (optional; ${tilde(home, deps.personalRules)})` },
      ...agents.map(({ name, rules }) => ({ label: WORDS.agent[name], ok: rules === null || rules === "setUp" || rules === "projectLevel", detail: rules ? WORDS.rules[rules] : "Not found" })),
    ],
  };
}
