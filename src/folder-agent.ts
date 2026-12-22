/**
 * Custom folders laid out as an agent's own config folder (specs/folders, "An
 * agent's own layout"): skills/ and the agent's rule file straight in it,
 * beside whatever else is there. hashstack.json lists the files hashstack
 * wrote; anything not as listed is someone's own, and is backed up before it
 * is replaced.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { AGENTS, RULE_FILES, type RuleAgent } from "./agents.ts";
import { copiedIn, drop, essence, fetchSkills, filesIn, FORMAT, isObj, isRuleAgent, lstat, POINTER, sha256, skillFolders, type Contents, type FileEntry, type FolderSkill, type FolderState, type LeftOut, type WriteOpts } from "./folders.ts";
import { BACKUP_ID } from "./profiles.ts";
import type { Runner } from "./run.ts";
import { canonical, configDir, parseJson, stampId, writeJson } from "./store.ts";

type AgentRecord = {
  formatVersion: number; madeBy: "hashstack"; layout: "agent"; agent: RuleAgent; created: string; profile: string;
  skills: FolderSkill[]; copiedSkills?: unknown; rules: { agent: RuleAgent; file: string }[]; leftOut: LeftOut[]; files: FileEntry[]; backups: string[]; was?: FileEntry[];
};
const ruleFile = (agent: RuleAgent) => basename(RULE_FILES[agent]);
export const folderBackups = (home: string) => join(configDir(home), "backups", "folders");
const STAGING = ".hashstack-";

/** The part of the folder a listed file belongs to: `skills/<folder>` or the rule file. null for any path hashstack never writes. */
function pieceOf(path: unknown, agent: RuleAgent): string | null {
  if (path === ruleFile(agent)) return path as string;
  if (typeof path !== "string" || /[\\\0]/.test(path)) return null;
  const parts = path.split("/");
  return parts.length > 2 && parts[0] === "skills" && !parts.some((x) => x === "" || x === "." || x === "..") ? `skills/${parts[1]}` : null;
}

/** hashstack.json of an agent's folder, or null when there is none. Anything else is refused: what it lists is what gets removed. */
function readRecord(path: string, agent: RuleAgent): AgentRecord | null {
  const p = join(path, POINTER);
  const st = lstat(p);
  if (!st) return null;
  const j: unknown = st.isFile() ? parseJson(readFileSync(p, "utf8"), p) : null;
  if (!isObj(j) || j.madeBy !== "hashstack") throw new Error(`${p} isn't hashstack's, so this folder is left alone`);
  if (j.layout === undefined || (isRuleAgent(j.agent) && j.agent !== agent)) throw new Error(`${path} already holds a profile in another layout; take it out first with hashstack folder remove`);
  const files = (v: unknown) => Array.isArray(v) && v.every((f) => isObj(f) && typeof f.sha256 === "string" && pieceOf(f.path, agent) !== null);
  const ok = j.formatVersion === FORMAT && j.layout === "agent" && j.agent === agent && files(j.files) && (j.was === undefined || files(j.was))
    && Array.isArray(j.backups) && j.backups.every((b) => typeof b === "string" && BACKUP_ID.test(b)) && Array.isArray(j.rules) && j.rules.every(isObj);
  if (!ok) throw new Error(`${p}: not in a format this hashstack knows`);
  return j as AgentRecord;
}

/** Refuses a folder this layout can't be used in, before anything is asked. */
export function checkAgentFolder(home: string, path: string, agent: RuleAgent): void {
  for (const dir of [".agents", ...Object.values(AGENTS).map((a) => a.dir)]) {
    const own = join(home, dir);
    // One that isn't there yet is still that agent's own.
    if ((existsSync(own) ? realpathSync(own) : join(realpathSync(home), dir)) === path) throw new Error(`${path} is a folder hashstack already sets up; hashstack profile use changes what it holds`);
  }
  readRecord(path, agent);
  const skills = lstat(join(path, "skills"));
  if (skills && !skills.isDirectory()) throw new Error(`${join(path, "skills")} is a link or a file, so hashstack won't write skills there`);
  if (lstat(join(path, ruleFile(agent)))?.isDirectory()) throw new Error(`${join(path, ruleFile(agent))} is a folder, so hashstack can't write rules there`);
}

const piecesIn = (files: FileEntry[], agent: RuleAgent) => [...new Set(files.map((f) => pieceOf(f.path, agent)!))];
/** Whether what is at `piece` is exactly what hashstack wrote there: every file listed and unchanged, and no link. */
function untouched(path: string, piece: string, rec: AgentRecord | null): boolean {
  const listed = new Set([...(rec?.files ?? []), ...(rec?.was ?? [])].map((f) => `${f.path}\0${f.sha256}`));
  const at = join(path, piece);
  const st = lstatSync(at);
  if (st.isFile()) return listed.has(`${piece}\0${sha256(readFileSync(at))}`);
  if (!st.isDirectory()) return false;
  try { return filesIn(at).every((f) => listed.has(`${piece}/${f.path}\0${f.sha256}`)); } catch { return false; }
}

export function agentStateOf(path: string, agent: RuleAgent, want: Contents): FolderState {
  const rec = readRecord(path, agent);
  if (!rec) return "notWritten";
  const now = (f: FileEntry) => { const p = join(path, f.path); return lstat(p)?.isFile() ? sha256(readFileSync(p)) : null; };
  if (rec.was || !rec.files.every((f) => now(f) === f.sha256)) return "damaged";
  const hashes = new Map(rec.files.map((f) => [f.path, f.sha256]));
  const have = canonical({ profile: rec.profile, skills: rec.skills, ...(rec.copiedSkills ? { copiedSkills: rec.copiedSkills } : {}), leftOut: rec.leftOut, rules: rec.rules.map((r) => ({ ...r, sha256: hashes.get(r.file) })) });
  return have === essence(want) ? "upToDate" : "changed";
}

/** What an apply does to things already there. `gone` names what the profile no longer has; `theirs` is what gets a backup first, whether replaced or gone. */
export type Clearing = { gone: string[]; theirs: string[] };
export function clearing(path: string, agent: RuleAgent, want: Contents): Clearing {
  const rec = readRecord(path, agent);
  const next = [...skillFolders(want).map((f) => `skills/${f}`), ...want.rules.map((r) => r.file)];
  const there = (p: string) => lstat(join(path, p)) !== undefined;
  const replaced = next.filter(there).sort();
  const gone = piecesIn([...(rec?.files ?? []), ...(rec?.was ?? [])], agent).filter((p) => !next.includes(p) && there(p)).sort();
  return { gone, theirs: [...replaced, ...gone].filter((p) => !untouched(path, p, rec)) };
}
/** What `remove` takes out, what it leaves because it was changed, and the backups made for this folder. */
export function removing(path: string, agent: RuleAgent): { out: string[]; left: string[]; backups: string[] } {
  const rec = existsSync(path) ? readRecord(path, agent) : null;
  const have = piecesIn([...(rec?.files ?? []), ...(rec?.was ?? [])], agent).filter((p) => lstat(join(path, p))).sort();
  return { out: have.filter((p) => untouched(path, p, rec)), left: have.filter((p) => !untouched(path, p, rec)), backups: rec?.backups ?? [] };
}

/** Copies a part of the folder as it is, links as links, private to this user. */
function keep(from: string, to: string) {
  const st = lstatSync(from);
  if (st.isSymbolicLink()) return symlinkSync(readlinkSync(from), to);
  if (st.isDirectory()) {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    for (const n of readdirSync(from)) keep(join(from, n), join(to, n));
  } else if (st.isFile()) {
    writeFileSync(to, readFileSync(from), { mode: 0o600 });
    chmodSync(to, st.mode & 0o100 ? 0o700 : 0o600);
  } else throw new Error(`${from} isn't a file, a folder or a link; not replacing it`);
}
/** What an apply that was killed left behind. */
const clearStaging = (path: string) => { for (const n of readdirSync(path)) if (n.startsWith(STAGING) && BACKUP_ID.test(n.slice(STAGING.length))) rmSync(join(path, n), { recursive: true, force: true }); };

/** Writes `want` into an agent's folder. Returns the backup made of what was in the way, if any. */
export function writeAgentFolder(home: string, path: string, agent: RuleAgent, want: Contents, run: Runner, env: NodeJS.ProcessEnv, opts: WriteOpts = {}): string | null {
  const rec = readRecord(path, agent);
  const made = !existsSync(path);
  if (made) mkdirSync(path, { mode: 0o700 });
  clearStaging(path);
  const staging = join(path, `${STAGING}${stampId(path)}`);
  const next = join(staging, "new");
  let backup: string | null = null;
  let c: Clearing;
  let files: FileEntry[];
  const save = (more: Partial<AgentRecord>) => {
    const record = {
      formatVersion: FORMAT, madeBy: "hashstack", layout: "agent", agent, created: new Date().toISOString(), profile: want.profile,
      skills: want.skills, ...copiedIn(want), rules: want.rules.map((r) => ({ agent: r.agent, file: r.file })), leftOut: want.leftOut, files, backups: [...(rec?.backups ?? []), ...(backup ? [backup] : [])], ...more,
    };
    writeFileSync(join(staging, POINTER), JSON.stringify(record, null, 2) + "\n", { mode: 0o600 });
    renameSync(join(staging, POINTER), join(path, POINTER));
  };
  try {
    mkdirSync(next, { recursive: true, mode: 0o700 });
    const executable = fetchSkills(home, next, want, run, env, opts);
    for (const r of want.rules) writeFileSync(join(next, r.file), r.text, { mode: 0o600 });
    files = filesIn(next).map((f) => ({ ...f, executable: executable.has(f.path) }));
    // Looked at again here: the download took a while.
    c = clearing(path, agent, want);
    if (c.theirs.length) {
      const store = folderBackups(home);
      mkdirSync(store, { recursive: true, mode: 0o700 });
      backup = stampId(store);
      writeJson(join(store, backup, "folder.json"), { path });
      if (c.theirs.some((p) => p.startsWith("skills/"))) mkdirSync(join(store, backup, "skills"), { mode: 0o700 });
      for (const p of c.theirs) keep(join(path, p), join(store, backup, p));
    }
  } catch (e) {
    rmSync(staging, { recursive: true, force: true });
    if (backup) rmSync(join(folderBackups(home), backup), { recursive: true, force: true });
    if (made) drop(path);
    throw e;
  }
  save({ was: [...(rec?.files ?? []), ...(rec?.was ?? [])] });
  const old = join(staging, "old");
  mkdirSync(join(old, "skills"), { recursive: true });
  for (const p of c.gone) renameSync(join(path, p), join(old, p));
  if (skillFolders(want).length) mkdirSync(join(path, "skills"), { recursive: true, mode: 0o700 });
  for (const p of piecesIn(files, agent)) {
    if (lstat(join(path, p))) renameSync(join(path, p), join(old, p));
    renameSync(join(next, p), join(path, p));
  }
  save({});
  rmSync(staging, { recursive: true, force: true });
  drop(join(path, "skills"));
  return backup;
}

/** Takes out what is still as hashstack wrote it. Everything else in the folder stays. */
export function clearAgentFolder(path: string, agent: RuleAgent): void {
  if (!existsSync(path)) return;
  for (const p of removing(path, agent).out) rmSync(join(path, p), { recursive: true });
  clearStaging(path);
  if (lstat(join(path, POINTER))) rmSync(join(path, POINTER));
  drop(join(path, "skills"));
}
