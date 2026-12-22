/**
 * Custom folders: a profile's skills and rules put in a folder a person
 * chose, for a program that loads them from there. Nothing else changes: not
 * the active profile, not an agent's folder. The format and its promises:
 * specs/folders/README.md.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { MARK_BEGIN, MARK_END, RULE_FILES, type RuleAgent } from "./agents.ts";
import { copiesJson, copyOfSkill, INCLUDES, isInclude, writeCopies, type Copied, type Found, type Include } from "./folder-copies.ts";
import { frontmatter, idOf, skillDirs, type PluginRecord } from "./inventory.ts";
import { allSources, folderOf, splitRef, type Connector, type Manifest } from "./manifest.ts";
import { slotKey } from "./plan.ts";
import { BACKUP_ID, profileConfig, PROFILE_NAME, type StackProfile } from "./profiles.ts";
import type { Runner } from "./run.ts";
import { resolve } from "./selection.ts";
import { install, skillsRoot } from "./skills-cli.ts";
import { EMPTY } from "./stack-config.ts";
import { canonical, configDir, parseJson, stampId, writeJson } from "./store.ts";

export const FORMAT = 1;
export const POINTER = "hashstack.json";
const VERSIONS = "versions";
const MANIFEST = "manifest.json";

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
export const lstat = (p: string) => lstatSync(p, { throwIfNoEntry: false });

// ---------------------------------------------------------------- the list of folders
/** `agent`: laid out as that agent's own config folder (folder-agent.ts), not in versions. `follow`: kept up to date after each command that changes something. `with`: what a person added to the profile's picks. */
export type Folder = { path: string; profile: string; agent?: RuleAgent; follow?: true; with?: Include[] };
export const isRuleAgent = (v: unknown): v is RuleAgent => typeof v === "string" && Object.hasOwn(RULE_FILES, v);
const listPath = (home: string) => join(configDir(home), "folders.json");

export function readFolders(home: string): Folder[] {
  const p = listPath(home);
  if (!existsSync(p)) return [];
  const json: unknown = parseJson(readFileSync(p, "utf8"), p);
  const ok = isObj(json) && json.version === 1 && Array.isArray(json.folders)
    && json.folders.every((f) => isObj(f) && typeof f.path === "string" && isAbsolute(f.path) && typeof f.profile === "string" && PROFILE_NAME.test(f.profile) && (f.agent === undefined || isRuleAgent(f.agent)) && (f.follow === undefined || f.follow === true) && (f.with === undefined || (Array.isArray(f.with) && f.with.every(isInclude))));
  if (!ok) throw new Error(`${p}: not a list of folders ("version": 1)`);
  return (json.folders as Folder[]).map((f) => ({ path: f.path, profile: f.profile, ...(f.agent && { agent: f.agent }), ...(f.follow && { follow: f.follow }), ...(f.with?.length && { with: INCLUDES.filter((i) => f.with!.includes(i)) }) }));
}
export const saveFolders = (home: string, folders: Folder[]) => writeJson(listPath(home), { version: 1, folders });

/**
 * The only way a folder's path is accepted: absolute, at most 1024
 * characters, and a folder now or a new name in one. Its real path is
 * returned. Only a drive's root and hashstack's own folder are refused (F5).
 */
export function checkFolder(home: string, dir: string): string {
  const bad = (why: string): never => { throw new Error(`can't use ${JSON.stringify(dir.slice(0, 200))}: ${why}`); };
  if (!isAbsolute(dir) || dir.includes("\0") || dir.length > 1024) bad("an absolute path of at most 1024 characters is needed");
  let real: string;
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) bad("it isn't a folder");
    real = realpathSync(dir);
  } else {
    if (lstat(dir)) bad("it is a link that leads nowhere");
    if (!statSync(dirname(dir), { throwIfNoEntry: false })?.isDirectory()) bad("the folder it would be in doesn't exist");
    real = join(realpathSync(dirname(dir)), basename(dir));
  }
  if (dirname(real) === real) bad("it is the root of a drive");
  const own = configDir(existsSync(home) ? realpathSync(home) : home);
  const rel = relative(own, real);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) bad("it is inside hashstack's own folder");
  return real;
}

// ---------------------------------------------------------------- what a profile puts there
export type LeftOut = { kind: "skill" | "manual" | "program" | "connector" | "plugin" | "import"; name: string; reason: string };
export type FolderSkill = { ref: string; name: string; folder: string; repo: string; commit: string };
export type FileEntry = { path: string; sha256: string; bytes: number; executable: boolean };
export type Rule = { agent: RuleAgent; file: string; text: string };
export type Contents = { profile: string; skills: FolderSkill[]; copied: Copied[]; rules: Rule[]; leftOut: LeftOut[]; warnings: string[]; personal: boolean };
/** What contentsOf reads: the profile's folder, its saved choices, and this hashstack's rules and your own. With `agent`, only that agent's rule file, straight in the folder. */
export type Sources = { manifest: Manifest; connectors: Record<string, Connector>; dir: string; stack: StackProfile | null; core: string; personal: string | null; personalImport: string; listed: (ref: string) => boolean; agent?: RuleAgent; include: Include[]; own: () => OwnSkill[]; plugins: () => PluginRecord[] };
/** A skill of your own in this computer's skill folders. `off`: disabled there now. */
export type OwnSkill = Found & { id: string; off: boolean };

/** A line that is one import and nothing else (`@path`, spaces escaped), as its path. */
function importIn(line: string): string | null {
  const t = line.trim();
  return t.length > 1 && t.startsWith("@") && !/[ \t]/.test(t.replaceAll("\\ ", "")) ? t.slice(1) : null;
}
const isCoreImport = (path: string) => path.length > "/core/AGENTS.md".length && path.endsWith("/core/AGENTS.md");
const block = (core: string, personal: string | null) => `${MARK_BEGIN}\n${core}${personal !== null ? `\n${personal}` : ""}\n${MARK_END}`;

/**
 * A rule file written out in full (F7). Claude's file imports: hashstack's
 * rules and your personal rules become their text, any other import is left out
 * and named. The other agents' files hold hashstack's block, brought up to date.
 */
export function writtenOut(agent: RuleAgent, text: string, s: Pick<Sources, "core" | "personal" | "personalImport">): { text: string; imports: string[]; personal: boolean } {
  let personal = false;
  if (agent !== "claude") {
    const [start, end] = [text.indexOf(MARK_BEGIN), text.indexOf(MARK_END)];
    if (start === -1 || end < start) return { text, imports: [], personal };
    return { text: text.slice(0, start) + block(s.core, s.personal) + text.slice(end + MARK_END.length), imports: [], personal: s.personal !== null };
  }
  const imports: string[] = [];
  const done = new Set<string>();
  const once = (what: string, body: string) => { if (done.has(what)) return []; done.add(what); return [body.replace(/\n$/, "")]; };
  const lines = (body: string, top: boolean): string[] => {
    let fence = false;
    return body.split(/\r?\n/).flatMap((line) => {
      if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence;
      const path = fence ? null : importIn(line);
      if (path === null) return [line];
      if (isCoreImport(path)) return once("core", s.core);
      if (top && `@${path}` === s.personalImport) {
        if (s.personal === null) return [];
        personal = true;
        return once("personal", lines(s.personal, false).join("\n"));
      }
      imports.push(path);
      return [];
    });
  };
  return { text: lines(text, true).join("\n"), imports, personal };
}

/** Your own skills a folder of this profile could hold: every one the profile doesn't have disabled. */
export function ownIn(s: Pick<Sources, "stack" | "own">): OwnSkill[] {
  const byHand = new Set((s.stack?.disabled ?? []).map(idOf));
  return s.own().filter((o) => !byHand.has(o.id));
}

/** Everything a profile puts in a folder, and what it leaves out, without fetching anything. */
export function contentsOf(profile: string, s: Sources): Contents {
  const leftOut: LeftOut[] = [];
  const skills: FolderSkill[] = [];
  const copied: Copied[] = [];
  const claimed = new Map<string, string>();
  const byHand = new Set((s.stack?.disabled ?? []).map(idOf));
  const warnings: string[] = [];
  if (s.stack) {
    const { next, warnings: gone } = profileConfig(EMPTY, { ...s.stack, plugins: {} }, s.manifest, []);
    warnings.push(...gone);
    const r = resolve(s.manifest, next.categories, { listed: s.listed, ...(s.include.includes("apps") && { connectors: s.connectors, connected: s.stack.connected }) });
    warnings.push(...r.ignored, ...r.warnings.filter((w) => w.kind === "conflict").map((w) => `${w.refs.join(" + ")}: ${w.why}`));
    for (const d of r.desired) {
      const folder = folderOf(d.name);
      if (byHand.has(idOf(slotKey(undefined, d.name)))) leftOut.push({ kind: "skill", name: d.ref, reason: "disabled by hand in this profile" });
      else if (claimed.has(folder)) leftOut.push({ kind: "skill", name: d.ref, reason: `uses the same folder as ${claimed.get(folder)}` });
      else {
        claimed.set(folder, d.ref);
        skills.push({ ref: d.ref, name: d.name, folder, repo: d.repo, commit: d.pin });
      }
    }
    for (const m of r.manual) leftOut.push({ kind: "manual", name: m.source, reason: "set up by hand, so hashstack can't install it" });
    const sources = allSources(s.manifest, s.connectors);
    for (const id of new Set(skills.map((x) => splitRef(x.ref).source))) for (const q of sources[id]?.requires ?? []) leftOut.push({ kind: "program", name: q.label, reason: `${id} needs it on the computer that runs the skill` });
    for (const id of s.stack.connected) {
      if (!s.include.includes("apps")) leftOut.push({ kind: "connector", name: id, reason: "connected apps aren't included" });
      else if (Object.hasOwn(s.connectors, id) && s.connectors[id].source.kind === "manual") leftOut.push({ kind: "connector", name: id, reason: "it has no skills to install" });
    }
  }
  const copy = (f: Found, kind: "skill" | "plugin") => {
    const c = copyOfSkill(f, claimed);
    if (typeof c === "string") leftOut.push({ kind, name: kind === "plugin" ? `${f.from}: ${f.name}` : f.name, reason: c });
    else copied.push(c);
  };
  if (s.include.includes("own")) for (const o of ownIn(s)) {
    if (o.off) leftOut.push({ kind: "skill", name: o.name, reason: "disabled on this computer now" });
    else copy(o, "skill");
  }
  for (const [id, on] of Object.entries(s.stack?.plugins ?? {})) {
    if (!on) continue;
    const has = s.include.includes("plugins") ? s.plugins().find((p) => p.id === id) : undefined;
    const reason = !s.include.includes("plugins") ? "Claude plugins aren't included" : has ? "only its skills are included, not its hooks, commands, agents or servers" : "it isn't installed on this computer";
    leftOut.push({ kind: "plugin", name: id, reason });
    if (has) for (const k of skillDirs(has).sort((a, b) => (a.skill < b.skill ? -1 : 1))) {
      if (!byHand.has(idOf({ plugin: id, skill: k.skill }))) copy({ name: k.skill, from: id, path: k.path, description: frontmatter(readFileSync(join(k.path, "SKILL.md"), "utf8")).description ?? "" }, "plugin");
    }
  }
  const rules: Rule[] = [];
  let personal = false;
  for (const agent of s.agent ? [s.agent] : (Object.keys(RULE_FILES) as RuleAgent[])) {
    const kept = join(s.dir, RULE_FILES[agent]);
    if (!existsSync(kept)) continue;
    const w = writtenOut(agent, readFileSync(kept, "utf8"), s);
    personal ||= w.personal;
    const file = basename(RULE_FILES[agent]);
    for (const path of w.imports) leftOut.push({ kind: "import", name: path, reason: `${file} imports it, and it is outside this folder` });
    rules.push({ agent, file: s.agent ? file : `rules/${file}`, text: w.text });
  }
  return { profile, skills, copied, rules, leftOut, warnings, personal };
}

// ---------------------------------------------------------------- what is there now
type Pointer = { current: string; previous: string | null; manifestSha256: string };

/** hashstack.json, or null when there is none. Anyone else's is refused, never replaced. */
function readPointer(path: string): Pointer | null {
  const p = join(path, POINTER);
  const st = lstat(p);
  if (!st) return null;
  const j: unknown = st.isFile() ? parseJson(readFileSync(p, "utf8"), p) : null;
  const id = (v: unknown): v is string => typeof v === "string" && BACKUP_ID.test(v);
  if (!isObj(j) || j.madeBy !== "hashstack") throw new Error(`${p} isn't hashstack's, so this folder is left alone`);
  if (j.layout !== undefined) throw new Error(`${path} already holds a profile in another layout; take it out first with hashstack folder remove`);
  if (j.formatVersion !== FORMAT || !id(j.current) || !(j.previous === null || id(j.previous)) || typeof j.manifestSha256 !== "string") throw new Error(`${p}: not in a format this hashstack knows`);
  return { current: j.current, previous: j.previous, manifestSha256: j.manifestSha256 };
}

/** What is in versions/, every name hashstack's own; anything else there stops the command. */
function readVersions(path: string): string[] {
  const p = join(path, VERSIONS);
  const st = lstat(p);
  if (!st) return [];
  if (!st.isDirectory()) throw new Error(`${p} isn't a folder hashstack made, so this folder is left alone`);
  const names = readdirSync(p);
  const other = names.find((n) => !BACKUP_ID.test(n.replace(/\.part$/, "")));
  if (other !== undefined) throw new Error(`${p} holds ${other}, which isn't hashstack's, so this folder is left alone`);
  return names;
}

/** Every file under `dir`, sorted by path; a link or anything else that isn't a file is an error. The execute bit isn't read: some drives give it to every file. */
export function filesIn(dir: string): Omit<FileEntry, "executable">[] {
  const out: Omit<FileEntry, "executable">[] = [];
  const walk = (at: string, rel: string) => {
    for (const name of readdirSync(at)) {
      const [p, r] = [join(at, name), rel ? `${rel}/${name}` : name];
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p, r);
      else if (st.isFile()) out.push({ path: r, sha256: sha256(readFileSync(p)), bytes: st.size });
      else throw new Error(`${p} is a link or something else that isn't a plain file`);
    }
  };
  walk(dir, "");
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The section for copied skills, only when there are any. */
export const copiedIn = (c: Contents) => (c.copied.length ? { copiedSkills: copiesJson(c.copied) } : {});
export const skillFolders = (c: Contents) => [...c.skills, ...c.copied].map((s) => s.folder);

/** What decides whether a version is still what the profile says: everything but the id and the time. */
export const essence = (c: Contents) => canonical({ profile: c.profile, skills: c.skills, ...copiedIn(c), leftOut: c.leftOut, rules: c.rules.map((r) => ({ agent: r.agent, file: r.file, sha256: sha256(r.text) })) });

export type FolderState = "upToDate" | "changed" | "damaged" | "notWritten";
/** How a folder stands against `want`. Reads and hashes every file of its current version. */
export function stateOf(path: string, want: Contents): FolderState {
  const p = readPointer(path);
  readVersions(path);
  if (!p) return "notWritten";
  const dir = join(path, VERSIONS, p.current);
  try {
    const raw = readFileSync(join(dir, MANIFEST));
    if (sha256(raw) !== p.manifestSha256) return "damaged";
    const m = JSON.parse(raw.toString("utf8"));
    if (canonical(filesIn(dir).filter((f) => f.path !== MANIFEST)) !== canonical((m.files as FileEntry[]).map(({ path, sha256, bytes }) => ({ path, sha256, bytes })))) return "damaged";
    const hashes = new Map((m.files as FileEntry[]).map((f) => [f.path, f.sha256]));
    const have = canonical({ profile: m.profile, skills: m.skills, ...(m.copiedSkills && { copiedSkills: m.copiedSkills }), leftOut: m.leftOut, rules: m.rules.map((r: { agent: string; file: string }) => ({ ...r, sha256: hashes.get(r.file) })) });
    return have === essence(want) ? "upToDate" : "changed";
  } catch {
    return "damaged";
  }
}

/** Whether the folder holds things hashstack didn't put there. */
export const holdsOthers = (path: string) => existsSync(path) && readdirSync(path).some((n) => n !== POINTER && n !== VERSIONS);

// ---------------------------------------------------------------- writing
/** One download per repo and commit, in the order the profile picks them. */
export function batches(skills: FolderSkill[]): { repo: string; commit: string; skills: FolderSkill[] }[] {
  const by = new Map<string, { repo: string; commit: string; skills: FolderSkill[] }>();
  for (const s of skills) {
    const key = `${s.repo}\0${s.commit}`;
    if (!by.has(key)) by.set(key, { repo: s.repo, commit: s.commit, skills: [] });
    by.get(key)!.skills.push(s);
  }
  return [...by.values()];
}

/**
 * The environment for installing into the throwaway home `scratch`. Every
 * variable that names an agent's folder goes, or the skills CLI would write to
 * the real one. npm's cache and gh's sign-in stay where they are.
 */
export function scratchEnv(env: NodeJS.ProcessEnv, home: string, scratch: string): NodeJS.ProcessEnv {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !/^XDG_|_HOME$|_CONFIG_DIR$/i.test(k)));
  const set = (k: string, v: string) => { for (const have of Object.keys(out)) if (have.toUpperCase() === k.toUpperCase()) delete out[have]; out[k] = v; };
  set("HOME", scratch);
  set("USERPROFILE", scratch);
  const gh = env.GH_CONFIG_DIR || (process.platform === "win32" ? "" : join(env.XDG_CONFIG_HOME || join(home, ".config"), "gh"));
  if (gh) set("GH_CONFIG_DIR", gh);
  if (process.platform !== "win32" && !env.npm_config_cache) set("npm_config_cache", join(home, ".npm"));
  return out;
}

/**
 * Puts every skill of `want` in `<to>/skills/`: the pinned ones through an
 * install in a throwaway home, the others copied from this computer.
 * Returns the paths, from `to`, of the files meant to be executable.
 */
export function fetchSkills(home: string, to: string, want: Contents, run: Runner, env: NodeJS.ProcessEnv, opts: WriteOpts): Set<string> {
  const skills = want.skills;
  if (skillFolders(want).length) mkdirSync(join(to, "skills"), { mode: 0o700 });
  const executable = new Set(writeCopies(to, want.copied));
  if (!skills.length) return executable;
  const scratch = mkdtempSync(join(tmpdir(), "hashstack-folder-"));
  try {
    // One agent, so the skills CLI doesn't link into every agent it knows.
    mkdirSync(join(scratch, ".claude"));
    const inside = scratchEnv(env, home, scratch);
    for (const b of batches(skills)) {
      opts.onBatch?.(b);
      const landed = install(scratch, { repo: b.repo, ref: b.commit, names: b.skills.map((s) => s.name), scope: "global" }, run, inside, { stream: opts.stream });
      for (const s of b.skills) copyTree(join(skillsRoot(scratch, "global"), landed.find((l) => l.name === s.name)!.dir), join(to, "skills", s.folder), (f) => executable.add(relative(to, f).split(sep).join("/")));
    }
    return executable;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
export type WriteOpts = { stream?: boolean; onBatch?: (b: ReturnType<typeof batches>[number]) => void };

/** Copies plain files and folders only, private to this user; the owner's execute bit stays, and `ran` hears of each file that has it. */
function copyTree(from: string, to: string, ran: (to: string) => void) {
  const st = lstatSync(from);
  if (st.isDirectory()) {
    mkdirSync(to, { mode: 0o700 });
    for (const n of readdirSync(from)) copyTree(join(from, n), join(to, n), ran);
  } else if (st.isFile()) {
    writeFileSync(to, readFileSync(from), { mode: 0o600 });
    const executable = process.platform !== "win32" && (st.mode & 0o100) !== 0;
    chmodSync(to, executable ? 0o700 : 0o600);
    if (executable) ran(to);
  } else throw new Error(`${from} is a link or something else that isn't a plain file; not copying it`);
}
export const drop = (dir: string) => { try { rmdirSync(dir); } catch { /* it holds something, or is gone */ } };

/**
 * Writes `want` as a new version, then makes it the current one. Until that
 * last rename the folder still names the version it had, whatever fails.
 */
export function writeFolder(home: string, path: string, want: Contents, run: Runner, env: NodeJS.ProcessEnv, opts: WriteOpts = {}): string {
  const was = readPointer(path);
  const versions = join(path, VERSIONS);
  readVersions(path);
  const made = [path, versions].filter((d) => !existsSync(d));
  let part: string | undefined;
  try {
    for (const d of made) mkdirSync(d, { mode: 0o700 });
    const id = stampId(versions);
    part = join(versions, `${id}.part`);
    mkdirSync(part, { mode: 0o700 });
    const executable = fetchSkills(home, part, want, run, env, opts);
    if (want.rules.length) mkdirSync(join(part, "rules"), { mode: 0o700 });
    for (const r of want.rules) writeFileSync(join(part, r.file), r.text, { mode: 0o600 });
    const manifest = JSON.stringify({
      formatVersion: FORMAT, id, created: new Date().toISOString(), profile: want.profile,
      skills: want.skills, ...copiedIn(want), rules: want.rules.map(({ agent, file }) => ({ agent, file })), leftOut: want.leftOut, files: filesIn(part).map((f): FileEntry => ({ ...f, executable: executable.has(f.path) })),
    }, null, 2) + "\n";
    writeFileSync(join(part, MANIFEST), manifest, { mode: 0o600 });
    renameSync(part, join(versions, id));
    part = undefined;
    // Beside the versions, where a leftover from a crash is cleared next time.
    const next = join(versions, `${id}.part`);
    writeFileSync(next, JSON.stringify({ formatVersion: FORMAT, madeBy: "hashstack", current: id, previous: was?.current ?? null, manifestSha256: sha256(manifest) }, null, 2) + "\n", { mode: 0o600 });
    renameSync(next, join(path, POINTER));
    for (const n of readVersions(path)) if (n !== id && n !== was?.current) rmSync(join(versions, n), { recursive: true, force: true });
    return id;
  } catch (e) {
    if (part) rmSync(part, { recursive: true, force: true });
    for (const d of made.reverse()) drop(d);
    throw e;
  }
}

/** Takes out what hashstack put in a folder. The folder and everything else in it stay. */
export function clearFolder(path: string): void {
  if (!existsSync(path)) return;
  const [p, names] = [readPointer(path), readVersions(path)];
  if (p) rmSync(join(path, POINTER));
  for (const n of names) rmSync(join(path, VERSIONS, n), { recursive: true, force: true });
  drop(join(path, VERSIONS));
}
/** Refuses a folder hashstack can't write in or clear, before anything is asked. */
export function checkOurs(path: string): void { readPointer(path); readVersions(path); }
