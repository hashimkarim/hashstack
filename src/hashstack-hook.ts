#!/usr/bin/env node
/**
 * `hashstack hook <claude|codex|gemini|agy>`: what an agent's hook runs on
 * every prompt and after every tool call (Antigravity: before every model
 * call). It compares `~/.config/hashstack/live.json` with what this session
 * last saw and, once per change, prints a short note in the agent's own
 * add-context JSON. Otherwise it prints nothing (Antigravity: `{}`). Any error
 * prints nothing and exits 0, so it never fails the agent's turn.
 *
 * It runs on the agent's critical path, so it imports only Node's standard
 * library (types aside), never the rest of hashstack. Contract and sources:
 * specs/live-sync.md.
 */
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import type { Live } from "./live.ts";

export const HARNESSES = ["claude", "codex", "gemini", "agy"] as const;
export type Harness = (typeof HARNESSES)[number];
export const isHarness = (v: unknown): v is Harness => HARNESSES.includes(v as Harness);

/** What a session last saw (its `<key>.json`): the revision, each skill it reads as `name\tpath`, the rules' hash, and the folder it started in. */
type Seen = { revision: string; skills: string[]; rules: string; cwd?: string };

const LISTED = 40;
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** A session lock older than this was left by a call that died. */
const STALE_LOCK_MS = 10_000;
const PROMPT_EVENT: Record<Harness, string> = { claude: "UserPromptSubmit", codex: "UserPromptSubmit", gemini: "BeforeAgent", agy: "PreInvocation" };

const seenDir = (home: string) => join(home, ".config", "hashstack", "hook-seen");

/** The session's state-file key: the agent, its session id, and Claude's subagent id, hashed. Null when the input names no session. */
function keyOf(h: Harness, input: Record<string, unknown>): string | null {
  const id = h === "agy" ? input.conversationId : input.session_id;
  if (typeof id !== "string" || id === "") return null;
  const agent = typeof input.agent_id === "string" ? input.agent_id : "";
  return createHash("sha256").update(`${h}\0${id}\0${agent}`).digest("hex").slice(0, 32);
}

const inside = (cwd: string, dir: string) => {
  const rel = relative(dir, cwd);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Creates `path` with `text` only if it doesn't exist: the one invocation that wins a race. */
function claim(path: string, text = ""): boolean {
  let fd: number;
  try {
    fd = openSync(path, "wx");
  } catch {
    return false;
  }
  try { writeSync(fd, text); } finally { closeSync(fd); }
  return true;
}

function writeAtomic(path: string, text: string) {
  const part = `${path}.${process.pid}.part`;
  const fd = openSync(part, "w");
  try { writeSync(fd, text); } finally { closeSync(fd); }
  renameSync(part, path);
}

/** Drops state files no session has written for 30 days. Run when a session starts, so the cost is once per session. */
function prune(dir: string, now: number) {
  for (const f of readdirSync(dir)) {
    try {
      const p = join(dir, f);
      if (now - statSync(p).mtimeMs > PRUNE_AFTER_MS) unlinkSync(p);
    } catch {}
  }
}

/** The note: what changed for this agent, in plain words. Never asks for a restart or to call a new skill now. */
export function noteOf(on: { name: string; path: string }[], off: string[], rules: string[] | null): string {
  const parts: string[] = [];
  if (on.length || off.length) {
    parts.push("Your hashstack skills changed.");
    if (on.length) {
      const listed = on.slice(0, LISTED).map((s) => `${s.name} (${s.path})`);
      if (on.length > LISTED) listed.push(`and ${on.length - LISTED} more (hashstack skills lists them)`);
      parts.push(`Now on: ${listed.join(", ")}.`);
    }
    if (off.length) parts.push(`Now off: ${off.join(", ")}.`);
    parts.push("Re-read a skill's SKILL.md before using it; ignore any skill listed earlier that is now off.");
  }
  if (rules) parts.push(`Your hashstack rules changed${parts.length ? " too" : ""}: re-read ${rules.join(", ")}.`);
  parts.push("You don't need a restart.");
  return parts.join(" ");
}

/** The note in the agent's native add-context output. */
function render(h: Harness, event: string, note: string): string {
  if (h === "agy") return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: note } }] });
  return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: note } });
}

/** What the hook prints for one call (`""`: nothing). Throws on unexpected errors; `main` turns those into silence. */
export function answer(h: Harness, input: Record<string, unknown>, home: string, now = Date.now()): string {
  const silent = h === "agy" ? "{}" : "";
  const key = keyOf(h, input);
  if (!key) return silent;
  let live: Live;
  try {
    live = JSON.parse(readFileSync(join(home, ".config", "hashstack", "live.json"), "utf8"));
  } catch {
    return silent;
  }
  if (typeof live?.revision !== "string" || !Array.isArray(live.skills)) return silent;

  const dir = seenDir(home);
  const file = join(dir, `${key}.json`);
  let seen: Seen | null = null;
  try { seen = JSON.parse(readFileSync(file, "utf8")); } catch {}
  const fresh = !seen || typeof seen.revision !== "string" || !Array.isArray(seen.skills);
  // Project skills count by the folder the session started in: an agent's cwd moves with each cd.
  const cwd = !fresh && typeof seen!.cwd === "string" ? seen!.cwd : typeof input.cwd === "string" ? input.cwd : "";
  const mine = live.skills.filter((s) => Array.isArray(s.agents) && s.agents.includes(h) && (!s.project || (cwd !== "" && inside(cwd, s.project))));
  const current: Seen = { revision: live.revision, skills: mine.map((s) => `${s.name}\t${s.path}`), rules: live.rules?.hash ?? "", ...(cwd ? { cwd } : {}) };

  if (fresh) {
    // A new session loaded the current skills already: record them, say nothing.
    mkdirSync(dir, { recursive: true });
    if (claim(file, JSON.stringify(current))) prune(dir, now);
    return silent;
  }
  if (seen!.revision === current.revision) return silent;
  // Parallel tool calls fire together: one call at a time compares and records, so the note is said once.
  const lock = join(dir, `${key}.lock`);
  if (!claim(lock)) {
    try { if (now - statSync(lock).mtimeMs > STALE_LOCK_MS) unlinkSync(lock); } catch {}
    if (!claim(lock)) return silent;
  }
  try {
    return under(h, input, file, live, mine, current) || silent;
  } finally {
    try { unlinkSync(lock); } catch {}
  }
}

/** Under the session's lock: what changed since the session's record (read again, as another call may have just written it), recorded. */
function under(h: Harness, input: Record<string, unknown>, file: string, live: Live, mine: Live["skills"], current: Seen): string {
  const seen: Seen = JSON.parse(readFileSync(file, "utf8"));
  if (seen.revision === current.revision) return "";
  const was = new Set(seen.skills);
  const is = new Set(current.skills);
  const on = mine.filter((s) => !was.has(`${s.name}\t${s.path}`));
  const onNames = new Set(on.map((s) => s.name));
  const off = [...new Set(seen.skills.filter((k) => !is.has(k)).map((k) => k.split("\t")[0]))].filter((n) => !onNames.has(n));
  const rules = seen.rules !== current.rules ? (live.rules?.files ?? []) : null;
  writeAtomic(file, JSON.stringify(current));
  if (!on.length && !off.length && !rules) return "";
  const event = typeof input.hook_event_name === "string" && input.hook_event_name ? input.hook_event_name : PROMPT_EVENT[h];
  return render(h, event, noteOf(on, off, rules));
}

/** Reads the agent's stdin JSON and prints the answer; never throws, never writes to stderr, always exits 0. */
export function main(h: string | undefined): void {
  process.exitCode = 0;
  process.stdout.on("error", () => {});
  try {
    if (!isHarness(h)) return;
    const input = JSON.parse(readFileSync(0, "utf8"));
    if (typeof input !== "object" || input === null) return;
    const out = answer(h, input, homedir());
    if (out) process.stdout.write(out + "\n");
  } catch {}
}

const runDirectly = (() => {
  try { return process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
})();
if (runDirectly) main(process.argv[2]);
