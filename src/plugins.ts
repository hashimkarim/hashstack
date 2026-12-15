/**
 * Claude plugins, through Claude's own CLI: lists installed plugins and
 * switches one on or off with `claude plugin enable|disable`. Claude Code owns
 * plugin folders; this module never writes ~/.claude/settings.json,
 * installed_plugins.json or a marketplace. Where skills sit inside a plugin
 * is skillDirs() in inventory.ts, which lists them. Probe results:
 * specs/done/stack/assets/probes.md ("Claude plugins").
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginRecord } from "./inventory.ts";
import { PLUGIN } from "./manifest.ts";
import type { Runner } from "./run.ts";

/** Claude's own record of installed plugins: read as a fallback, never written. */
export const installedFile = (home: string) => join(home, ".claude", "plugins", "installed_plugins.json");

const str = (v: unknown): v is string => typeof v === "string" && v !== "";

/** `claude plugin list --json`, or null when `claude` isn't on PATH, fails, or doesn't print a list. */
function fromClaude(run: Runner): PluginRecord[] | null {
  const r = run("claude", ["plugin", "list", "--json"]);
  if (r.code !== 0) return null;
  let list: unknown;
  try { list = JSON.parse(r.stdout); } catch { return null; }
  if (!Array.isArray(list)) return null;
  return list.flatMap((p) =>
    p && str(p.id) && PLUGIN.test(p.id) && str(p.version) && str(p.installPath) && typeof p.enabled === "boolean"
      ? [{ id: p.id, version: p.version, enabled: p.enabled, installPath: p.installPath, ...(str(p.readFromFolder) ? { readFromFolder: p.readFromFolder } : {}) }]
      : []);
}

/** installed_plugins.json (`version: 2`): it says what is installed, not what is on, and nothing about `readFromFolder`. */
function fromFile(home: string): PluginRecord[] {
  let file: { version?: unknown; plugins?: Record<string, unknown> };
  try { file = JSON.parse(readFileSync(installedFile(home), "utf8")); } catch { return []; }
  if (file?.version !== 2 || !file.plugins || typeof file.plugins !== "object") return [];
  return Object.entries(file.plugins).flatMap(([id, entries]) =>
    PLUGIN.test(id) && Array.isArray(entries)
      ? entries.flatMap((e) => (e && str(e.version) && str(e.installPath) ? [{ id, version: e.version, enabled: "unknown" as const, installPath: e.installPath }] : []))
      : []);
}

/** One record per plugin: Claude lists a plugin once per scope, and the scopes share one cache folder. An enabled record wins. */
function onePerId(records: PluginRecord[]): PluginRecord[] {
  const byId = new Map<string, PluginRecord>();
  for (const r of records) {
    const had = byId.get(r.id);
    if (!had || (had.enabled !== true && r.enabled === true)) byId.set(r.id, r);
  }
  return [...byId.values()];
}

/**
 * Claude's installed plugins. Nothing when Claude has no installed_plugins.json
 * (then `claude` isn't started at all); otherwise `claude plugin list --json`,
 * or the file with `enabled: "unknown"` when `claude` can't answer.
 */
export function installed(home: string, run: Runner): PluginRecord[] {
  if (!existsSync(installedFile(home))) return [];
  return onePerId(fromClaude(run) ?? fromFile(home));
}

/** Claude's subcommand that turns a plugin on or off. */
export const switchVerb = (on: boolean) => (on ? "enable" : "disable");

/**
 * Turns a plugin on or off with `claude plugin enable|disable <id>`, the
 * switch Claude supports. Reads the state before (nothing runs when it is
 * already so) and after (the change must show).
 */
export function setEnabled(id: string, on: boolean, run: Runner): { changed: boolean } {
  if (!PLUGIN.test(id)) throw new Error(`not a plugin id: ${JSON.stringify(id)} (expected <plugin>@<marketplace>)`);
  const verb = switchVerb(on);
  const state = () => {
    const list = fromClaude(run);
    if (!list) throw new Error("`claude plugin list --json` didn't answer. Plugins are switched only through Claude's own CLI, so `claude` must be on your PATH.");
    const p = onePerId(list).find((x) => x.id === id);
    if (!p) throw new Error(`${id} isn't an installed Claude plugin (claude plugin list)`);
    return p.enabled;
  };
  if (state() === on) return { changed: false };
  const r = run("claude", ["plugin", verb, id]);
  if (r.code !== 0) throw new Error(`claude plugin ${verb} ${id} failed: ${(r.stderr || r.stdout).trim()}`);
  if (state() !== on) throw new Error(`claude plugin ${verb} ${id} succeeded, but the plugin is still ${on ? "off" : "on"}`);
  return { changed: true };
}

/**
 * `claude plugin update <id>`, Claude's own update. No `-y`: a command the
 * marketplace declares is for a person to accept, so without a terminal
 * Claude refuses and says why. The caller checks for skills it brought back.
 */
export function update(id: string, run: Runner, opts: { stream?: boolean } = {}): void {
  if (!PLUGIN.test(id)) throw new Error(`not a plugin id: ${JSON.stringify(id)} (expected <plugin>@<marketplace>)`);
  const r = run("claude", ["plugin", "update", id], { stream: opts.stream });
  if (r.code !== 0) throw new Error(`claude plugin update ${id} failed${(r.stderr || r.stdout).trim() ? `: ${(r.stderr || r.stdout).trim()}` : ""}`);
}
