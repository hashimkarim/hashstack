/**
 * The skills CLI (vercel-labs/skills), pinned. Every `npx skills` call and
 * every reading of its output lives here.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { parseJson } from "./store.ts";
import { COMMIT, folderOf, REPO, SKILL_NAME } from "./manifest.ts";
import { frontmatter } from "./inventory.ts";
import type { Scope } from "./contract.ts";
import { CLI_ROOT, ROOTS } from "./readers.ts";
import type { Runner, RunOpts } from "./run.ts";

// Pinned like the skills themselves. Unpinned, npm quietly picks an older
// release on an older Node (22.18 got 1.5.18, which can't clone a pinned
// commit). 1.11.0 needs Node 22.20, hence the CLI's floor.
export const SKILLS_CLI = "skills@1.11.0";

/**
 * Host-agent marker env vars `skills@1.11.0` (`@vercel/detect-agent`) reads to
 * narrow `skills add` to a single calling agent. Stripped when hashstack spawns
 * the skills CLI, so running hashstack inside one agent (Claude Code, Codex,
 * Antigravity, Cursor, …) still installs/links into every agent on this machine.
 */
export const AGENT_HOST_ENV = [
  "AI_AGENT",
  "ANTIGRAVITY_AGENT",
  "AUGMENT_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE",
  "CLAUDE_CODE_IS_COWORK",
  "CODEX_CI",
  "CODEX_SANDBOX",
  "CODEX_THREAD_ID",
  "COPILOT_ALLOW_ALL",
  "COPILOT_GITHUB_TOKEN",
  "COPILOT_MODEL",
  "CURSOR_AGENT",
  "CURSOR_EXTENSION_HOST_ROLE",
  "CURSOR_TRACE_ID",
  "GEMINI_CLI",
  "OPENCODE",
  "OPENCODE_CLIENT",
  "REPL_ID",
] as const;

/** A copy of `env` with every host-agent marker removed. */
export function withoutHostAgent(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const key of AGENT_HOST_ENV) delete out[key];
  return out;
}

/** What `add` takes to install from an exact commit. */
export const treeUrl = (repo: string, ref: string) => `https://github.com/${repo}/tree/${ref}`;

export type Listed = { name: string; description: string };

/**
 * The skills in `add <url> -l` output (`--json` can't be combined with `-l`).
 * Names sit four spaces in from the box rule, descriptions six. The CLI's own
 * "Found N skills" line is checked, so a format change fails loudly instead
 * of returning a short list.
 */
export function parseListing(text: string): Listed[] {
  const lines = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split(/\r?\n/);
  const out: Listed[] = [];
  for (const line of lines) {
    const name = /^│ {4}(\S.*?)\s*$/.exec(line);
    const desc = /^│ {6}(\S.*?)\s*$/.exec(line);
    if (name) out.push({ name: name[1], description: "" });
    else if (desc && out.length) out[out.length - 1].description += (out[out.length - 1].description ? " " : "") + desc[1];
  }
  const found = /Found (\d+) skills?/.exec(lines.join("\n"));
  if (!found) throw new Error("skills listing: no \"Found N skills\" line; has the output format changed?");
  if (Number(found[1]) !== out.length) throw new Error(`skills listing: the CLI found ${found[1]} skills but ${out.length} were parsed`);
  return out;
}

// ---------------------------------------------------------------- install

export type InstallSpec = { repo: string; ref: string; names: string[]; scope: Scope };
/** A skill as it landed: its frontmatter name and the folder that appeared. */
export type Installed = { name: string; dir: string };

/** The folder the skills CLI installs real skill folders into (other agents get links). */
export const skillsRoot = (home: string, scope: Scope) => join(scope === "global" ? home : scope.project, ROOTS[CLI_ROOT]);

const folders = (root: string) => (existsSync(root) ? readdirSync(root) : []);

/** Checked before anything is spawned: these values reach a shell on Windows. */
function checkSource(repo: string, ref: string, names: string[]) {
  if (!REPO.test(repo)) throw new Error(`not a GitHub repo: ${JSON.stringify(repo)}`);
  if (!COMMIT.test(ref)) throw new Error(`not a 40-hex commit: ${JSON.stringify(ref)}`);
  for (const n of names) if (!SKILL_NAME.test(n)) throw new Error(`refusing skill name ${JSON.stringify(n)}: not a name the skills CLI accepts`);
}

/**
 * Installs exact skills at a pin, `-g` for the user or `-p` with the project
 * as the working directory. The CLI sanitises names into folders, so the
 * folder is learned from the disk, never assumed; a skill that didn't land,
 * or a folder nobody asked for, fails loudly.
 */
export function install(home: string, spec: InstallSpec, run: Runner, env: NodeJS.ProcessEnv, opts: { stream?: boolean } = {}): Installed[] {
  const { repo, ref, names, scope } = spec;
  if (!names.length) throw new Error("install needs skill names: an unfiltered add pulls the whole repo");
  checkSource(repo, ref, names);
  const project = scope === "global" ? null : scope.project;
  if (project !== null && (!isAbsolute(project) || !statSync(project, { throwIfNoEntry: false })?.isDirectory())) throw new Error(`not a project folder: ${project}`);
  const root = skillsRoot(home, scope);
  const before = new Set(folders(root));
  const args = ["-y", SKILLS_CLI, "add", treeUrl(repo, ref), project ? "-p" : "-g", ...names.flatMap((n) => ["-s", n]), ...(project ? ["--no-gitignore"] : []), "-y"];
  const r = run("npx", args, { cwd: project ?? undefined, env: withoutHostAgent(env), stream: opts.stream });
  if (r.code !== 0) throw new Error(`skills add exited ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ""}`);

  const fresh = folders(root).filter((d) => !before.has(d));
  const lock = lockOf(home, scope, env);
  const out: Installed[] = [];
  const missing: string[] = [];
  for (const name of names) {
    // The CLI's own folder rule first, then a new folder whose SKILL.md names it. A folder that was
    // already there counts only if the lockfile now says this repo and commit installed it (a reinstall).
    const predicted = folderOf(name);
    const locked = readLockEntry(lock, name) as { source?: string; ref?: string } | undefined;
    const reinstalled = before.has(predicted) && locked?.source === repo && locked.ref === ref;
    const byName = fresh.filter((d) => { const f = join(root, d, "SKILL.md"); return existsSync(f) && frontmatter(readFileSync(f, "utf8")).name === name; });
    const dir = existsSync(join(root, predicted, "SKILL.md")) && (fresh.includes(predicted) || reinstalled) ? predicted : byName.length === 1 ? byName[0] : undefined;
    if (dir) out.push({ name, dir });
    else missing.push(name);
  }
  if (missing.length) throw new Error(`missing after install (renamed upstream?): ${missing.join(", ")}`);
  const extra = fresh.filter((d) => !out.some((o) => o.dir === d));
  if (extra.length) throw new Error(`unexpected folders appeared in ${root}: ${extra.join(", ")}`);
  return out;
}

/** Every skill the CLI would install from a repo at a commit (`add <url> -l`). */
export const listAvailable = (repo: string, ref: string, run: Runner): Listed[] => parseListing(rawListing(repo, ref, run));

/** The CLI's own `add <url> -l` output, unparsed: the maintainer scripts record it as a fixture. */
export function rawListing(repo: string, ref: string, run: Runner, opts?: RunOpts): string {
  checkSource(repo, ref, []);
  const r = run("npx", ["-y", SKILLS_CLI, "add", treeUrl(repo, ref), "-l"], opts);
  if (r.code !== 0) throw new Error(`skills add -l exited ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ""}`);
  return r.stdout;
}

/**
 * `update -g <name> -y` for one skill of the user's own: the CLI moves it to
 * whatever its lockfile entry's `ref` names, so it is unpinned by hashstack.
 * Exactly one name, always: a bare `update -g` updates every tracked skill.
 * hashstack's own skills never come here; they reinstall at the pin.
 */
export function updateTracked(name: string, run: Runner, opts: { stream?: boolean; env?: NodeJS.ProcessEnv } = {}): void {
  if (!SKILL_NAME.test(name)) throw new Error(`refusing skill name ${JSON.stringify(name)}: not a name the skills CLI accepts`);
  const r = run("npx", ["-y", SKILLS_CLI, "update", "-g", name, "-y"], { env: withoutHostAgent(opts.env ?? process.env), stream: opts.stream });
  if (r.code !== 0) throw new Error(`skills update exited ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ""}`);
}

// ---------------------------------------------------------------- lockfiles

/**
 * One of the skills CLI's lockfiles. Only the functions below read or write
 * them, and only in the format the probes recorded: without its entry, `skills
 * update` leaves a disabled skill disabled; `skills remove` is never called,
 * because it deletes same-name folders in other agents' roots.
 */
export type Lock = { kind: "global" | "project"; path: string };
/** An entry exactly as the lockfile held it, and its position among the lock's skills. */
export type LockHit = { name: string; entry: unknown; index: number };

const SHAPE = {
  global: { version: 3, keys: ["source", "sourceType", "sourceUrl", "ref", "commit", "skillPath", "skillFolderHash", "installedAt", "updatedAt"] },
  project: { version: 2, keys: ["source", "sourceType", "ref", "commit", "skillPath", "computedHash"] },
} as const;
const REQUIRED = ["source", "sourceType", "skillPath"];

/** The global lock sits under $XDG_STATE_HOME/skills/ when that is set, as the real CLI does. */
export function lockOf(home: string, scope: Scope, env: NodeJS.ProcessEnv): Lock {
  if (scope !== "global") return { kind: "project", path: join(scope.project, "skills-lock.json") };
  return { kind: "global", path: env.XDG_STATE_HOME ? join(env.XDG_STATE_HOME, "skills", ".skill-lock.json") : join(home, ".agents", ".skill-lock.json") };
}

type LockFile = { json: { version: unknown; skills: Record<string, unknown> } & Record<string, unknown>; text: string };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function readLock(lock: Lock): LockFile | null {
  if (!existsSync(lock.path)) return null;
  const text = readFileSync(lock.path, "utf8");
  const json: unknown = parseJson(text, lock.path);
  const want = SHAPE[lock.kind].version;
  if (!isObj(json) || json.version !== want || !isObj(json.skills)) {
    throw new Error(`${lock.path}: expected a version ${want} skills lockfile, found ${isObj(json) ? `version ${JSON.stringify(json.version)}` : "something else"}; hashstack won't edit a format it hasn't seen`);
  }
  return { json: json as LockFile["json"], text };
}

function checkEntry(lock: Lock, name: string, entry: unknown) {
  const keys: readonly string[] = SHAPE[lock.kind].keys;
  const ok = isObj(entry) && REQUIRED.every((k) => typeof entry[k] === "string") && Object.keys(entry).every((k) => keys.includes(k));
  if (!ok) throw new Error(`${lock.path}: the entry for ${name} isn't in the recorded format; hashstack won't edit it`);
}

function writeLock(lock: Lock, file: LockFile | null, skills: [string, unknown][]) {
  const json = file?.json ?? { version: SHAPE[lock.kind].version, skills: {} };
  // Keep the file's own indent and final newline, so a disable and enable round-trip it byte for byte.
  const indent = file ? (/^\{\r?\n([ \t]+)"/.exec(file.text)?.[1] ?? 2) : 2;
  const text = JSON.stringify({ ...json, skills: Object.fromEntries(skills) }, null, indent) + (!file || file.text.endsWith("\n") ? "\n" : "");
  mkdirSync(dirname(lock.path), { recursive: true });
  writeFileSync(`${lock.path}.hashstack-part`, text);
  renameSync(`${lock.path}.hashstack-part`, lock.path);
}

/** The entry for the skill installed into folder `dir`, checked against the recorded format. Refuses if two names share the folder. */
export function findLockEntry(lock: Lock, dir: string): LockHit | undefined {
  const file = readLock(lock);
  if (!file) return undefined;
  const entries = Object.entries(file.json.skills);
  const hits = entries.flatMap(([name, entry], index) => (folderOf(name) === dir ? [{ name, entry, index }] : []));
  if (hits.length > 1) throw new Error(`${lock.path}: ${hits.map((h) => h.name).join(" and ")} both install into ${dir}`);
  if (hits[0]) checkEntry(lock, hits[0].name, hits[0].entry);
  return hits[0];
}

/**
 * Each folder whose lockfile entry names a source, mapped to that source, for
 * listing. A lockfile in a format hashstack hasn't seen lists nothing rather
 * than breaking read-only commands; disable reports it when it matters.
 */
export function lockSources(lock: Lock): Record<string, string> {
  let file: LockFile | null;
  try { file = readLock(lock); } catch { return {}; }
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(file?.json.skills ?? {})) if (isObj(entry) && typeof entry.source === "string" && entry.source) out[folderOf(name)] = entry.source;
  return out;
}

/**
 * Where each skill's SKILL.md sits in its repo (`skillPath`), from the
 * project lockfile a pinned `skills add -p` wrote: the curated offer
 * `path`. Every entry must come from `repo` at `ref`, so a lockfile from
 * another source or commit is refused, never half-read.
 */
export function skillPaths(projectLock: string, repo: string, ref: string): Record<string, string> {
  const lock: Lock = { kind: "project", path: projectLock };
  const file = readLock(lock);
  if (!file) throw new Error(`${projectLock}: no such lockfile`);
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(file.json.skills)) {
    checkEntry(lock, name, entry);
    const e = entry as Record<string, string>;
    if (e.source !== repo || e.ref !== ref) throw new Error(`${projectLock}: ${name} came from ${e.source}@${e.ref}, not ${repo}@${ref}`);
    out[name] = e.skillPath;
  }
  return out;
}

/** The entry for `name`, if the lock has one. */
export function readLockEntry(lock: Lock, name: string): unknown {
  return readLock(lock)?.json.skills[name];
}

/** Takes `name`'s entry out of the lockfile and returns it as it was; undefined if it wasn't there. */
export function takeLockEntry(lock: Lock, name: string): LockHit | undefined {
  const file = readLock(lock);
  if (!file || !Object.hasOwn(file.json.skills, name)) return undefined;
  const entries = Object.entries(file.json.skills);
  const index = entries.findIndex(([n]) => n === name);
  checkEntry(lock, name, entries[index][1]);
  writeLock(lock, file, entries.filter(([n]) => n !== name));
  return { name, entry: entries[index][1], index };
}

/** Puts an entry back verbatim at its old position. A different entry under the same name is refused. */
export function putLockEntry(lock: Lock, name: string, entry: unknown, index: number): void {
  checkEntry(lock, name, entry);
  const file = readLock(lock);
  const entries = Object.entries(file?.json.skills ?? {});
  const have = entries.find(([n]) => n === name);
  if (have) {
    if (JSON.stringify(have[1]) === JSON.stringify(entry)) return;
    throw new Error(`${lock.path}: ${name} has a different entry now; not replacing it`);
  }
  entries.splice(Math.min(index, entries.length), 0, [name, entry]);
  writeLock(lock, file, entries);
}
