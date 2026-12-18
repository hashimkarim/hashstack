/**
 * `hashstack hook install` / `hook uninstall`: hashstack's own live-sync
 * entries in each agent's hook settings, and nothing else. Install appends;
 * uninstall removes exactly what install added. A file is rewritten in its
 * own indentation and final newline, and refused when it wouldn't come back
 * byte for byte. Contract: specs/live-sync.md.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { catalogFor, locateAgent } from "./agents.ts";
import type { Harness } from "./hashstack-hook.ts";
import { locate } from "./needs.ts";

/** Every hook command hashstack registers runs this file; it is how install and uninstall tell their entries from anyone else's. */
export const MARK = "hashstack-hook.";
/** The hook's name where an agent names hooks: Antigravity's file is keyed by it, Gemini's /hooks panel shows it. */
export const HOOK_NAME = "hashstack-live-sync";

type Target = { file: string; events: { event: string; matcher?: string }[]; timeout: number };
/** Where each agent reads user hooks, the events that fire on a prompt and after a tool (or before each model call), and its timeout unit. */
export const TARGETS: Record<Harness, Target> = {
  claude: { file: ".claude/settings.json", events: [{ event: "UserPromptSubmit" }, { event: "PostToolUse", matcher: "*" }], timeout: 10 },
  codex: { file: ".codex/hooks.json", events: [{ event: "UserPromptSubmit" }, { event: "PostToolUse", matcher: "*" }], timeout: 10 },
  gemini: { file: ".gemini/settings.json", events: [{ event: "BeforeAgent" }, { event: "AfterTool", matcher: "*" }], timeout: 10_000 },
  agy: { file: ".gemini/config/hooks.json", events: [{ event: "PreInvocation" }], timeout: 10 },
};
const ORDER: Harness[] = ["claude", "codex", "gemini", "agy"];
/** The folder or file that says an agent is set up here, besides its program on PATH. `~/.gemini` alone is shared by Gemini and Antigravity. */
const PRESENT: Record<Harness, string> = { claude: ".claude", codex: ".codex", gemini: ".gemini/settings.json", agy: ".gemini/antigravity-cli" };

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const ours = (h: unknown) => isObj(h) && typeof h.command === "string" && h.command.includes(MARK);

/** The agents found here, in a fixed order. */
export function found(home: string, env: NodeJS.ProcessEnv, find = locate): Harness[] {
  const cat = catalogFor(home, env);
  return ORDER.filter((h) => existsSync(join(home, PRESENT[h])) || locateAgent(cat[h], find) !== null);
}

/** The command every agent runs: `node` from PATH when there is one (a stable link), the hook file, the agent. A missing file fails quietly. */
export function hookCommand(hookFile: string, harness: Harness, node: string, platform = process.platform): string {
  if (/["$`\\]/.test(node + hookFile) && platform !== "win32") throw new Error(`can't put ${node} or ${hookFile} in a hook command: the path holds a quote, $, \` or \\`);
  const cmd = `"${node}" "${hookFile}" ${harness}`;
  return platform === "win32" ? cmd : `${cmd} 2>/dev/null || true`;
}

const handlerOf = (h: Harness, command: string): Json =>
  h === "gemini" ? { name: HOOK_NAME, type: "command", command, timeout: TARGETS[h].timeout } : { type: "command", command, timeout: TARGETS[h].timeout };

/** `json` with hashstack's entries for `h` added, or their command brought up to date in place. Throws when the file's shape isn't one to add to. */
export function withHooks(json: Json, h: Harness, command: (h: Harness) => string): Json {
  const next = structuredClone(json);
  if (h === "agy") {
    const want = { PreInvocation: [{ type: "command", command: command(h), timeout: TARGETS.agy.timeout }] };
    if (JSON.stringify(next[HOOK_NAME]) !== JSON.stringify(want)) next[HOOK_NAME] = want;
    return next;
  }
  if (next.hooks === undefined) next.hooks = {};
  if (!isObj(next.hooks)) throw new Error("its hooks setting isn't an object");
  const hooks = next.hooks;
  for (const { event, matcher } of TARGETS[h].events) {
    if (hooks[event] === undefined) hooks[event] = [];
    const list = hooks[event];
    if (!Array.isArray(list)) throw new Error(`its ${event} hooks aren't a list`);
    const mine = list.flatMap((g) => (isObj(g) && Array.isArray(g.hooks) ? g.hooks.filter(ours) : [])) as Json[];
    if (mine.length) for (const x of mine) x.command = command(h);
    else list.push({ ...(matcher ? { matcher } : {}), hooks: [handlerOf(h, command(h))] });
  }
  return next;
}

/** `json` without hashstack's entries. A group, event list or `hooks` object goes only when taking ours out emptied it. */
export function withoutHooks(json: Json, h: Harness): Json {
  const next = structuredClone(json);
  if (h === "agy") {
    delete next[HOOK_NAME];
    return next;
  }
  if (!isObj(next.hooks)) return next;
  const hooks = next.hooks;
  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue;
    const kept = list.flatMap((g) => {
      if (!isObj(g) || !Array.isArray(g.hooks) || !g.hooks.some(ours)) return [g];
      const left = g.hooks.filter((x) => !ours(x));
      return left.length ? [{ ...g, hooks: left }] : [];
    });
    if (kept.length === list.length && kept.every((g, i) => g === list[i])) continue;
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  if (Object.keys(hooks).length === 0 && Object.keys(json.hooks as Json).length !== 0) delete next.hooks;
  return next;
}

/** `value` as JSON in the style of `like`: its indentation and whether it ends with a newline. A new file gets two spaces and a newline. */
export function formatLike(like: string | null, value: unknown): string {
  const indent = like === null ? "  " : (/\n([ \t]+)\S/.exec(like)?.[1] ?? "  ");
  const end = like === null || like.endsWith("\n") ? "\n" : "";
  return JSON.stringify(value, null, indent) + end;
}

/** One agent's file: its text now and after (null: unchanged), or why it is left alone. */
export type HookChange = { harness: Harness; path: string; before: string | null; after: string | null; refused?: string };

/**
 * What install (or uninstall) would write for each agent, without writing.
 * Install covers the agents found; uninstall every file that holds an entry
 * of ours. A file that isn't JSON, or wouldn't re-serialise to its own
 * bytes, is refused, so nothing of yours is reformatted.
 */
export function hookChanges(home: string, harnesses: Harness[], how: { install: true; command: (h: Harness) => string } | { install: false }): HookChange[] {
  return harnesses.map((h) => {
    const path = join(home, TARGETS[h].file);
    const before = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (before === null && !how.install) return { harness: h, path, before, after: null };
    let json: Json;
    try {
      json = before === null ? {} : JSON.parse(before);
    } catch {
      return { harness: h, path, before, after: null, refused: "it isn't plain JSON" };
    }
    if (!isObj(json)) return { harness: h, path, before, after: null, refused: "it isn't a JSON object" };
    if (before !== null && formatLike(before, json) !== before) return { harness: h, path, before, after: null, refused: "rewriting it would reformat it" };
    try {
      const next = how.install ? withHooks(json, h, how.command) : withoutHooks(json, h);
      const after = formatLike(before, next);
      return { harness: h, path, before, after: after === before ? null : after };
    } catch (e) {
      return { harness: h, path, before, after: null, refused: (e as Error).message };
    }
  });
}

/**
 * Writes each change, after copying every file it changes to `backupDir`
 * (by its path from HOME). A file is replaced through a rename beside its
 * real path, so a linked settings file stays a link and keeps its mode.
 */
export function writeChanges(home: string, changes: HookChange[], backupDir: string): void {
  for (const c of changes) {
    if (c.after === null || c.before === null) continue;
    const to = join(backupDir, relative(home, c.path));
    mkdirSync(dirname(to), { recursive: true });
    cpSync(c.path, to);
  }
  for (const c of changes) {
    if (c.after === null) continue;
    const real = existsSync(c.path) ? realpathSync(c.path) : c.path;
    const mode = existsSync(real) ? statSync(real).mode & 0o777 : 0o644;
    mkdirSync(dirname(real), { recursive: true });
    writeFileSync(`${real}.part`, c.after, { mode });
    chmodSync(`${real}.part`, mode);
    renameSync(`${real}.part`, real);
  }
}
