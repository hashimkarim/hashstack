/**
 * Park, unpark, delete with a backup, and restore. A parked skill's folder
 * (or link) moves to ~/.config/hashstack/parked/, where no agent reads, with
 * everything needed to put it back offline. Rules and shapes:
 * specs/stack/data.md ("Park store"). Never follows a link it doesn't own,
 * never calls `skills remove`.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { forget, managed, record, type InstalledSkill } from "./install-record.ts";
import type { SkillRef } from "./manifest.ts";
import { findLockEntry, lockOf, putLockEntry, readLockEntry, takeLockEntry, type Scope } from "./skills-cli.ts";

// Skill folders, relative to HOME or to a project. Slice 04's src/readers.ts
// owns this table (ROOTS, same shape); built in parallel, this copy is replaced
// by an import when the two slices meet.
const ROOTS = { agents: ".agents/skills", claude: ".claude/skills", codex: ".codex/skills", gemini: ".gemini/skills", cursor: ".cursor/skills" } as const;
export type ReaderRoot = keyof typeof ROOTS;
export const READER_ROOTS = Object.keys(ROOTS) as ReaderRoot[];
/** The root the skills CLI keeps real folders in. Its lockfile tracks only those. */
const CANONICAL: ReaderRoot = "agents";

export type ParkKey =
  | { root: ReaderRoot; name: string }
  | { project: string; root: ReaderRoot; name: string }
  | { plugin: string; skill: string };
type FolderKey = Exclude<ParkKey, { plugin: string }>;

export type ParkMeta = {
  parkId: string;
  key: ParkKey;
  origin: string;
  entry: "folder" | "link";
  links: { path: string; target: string }[];
  managed?: SkillRef;
  lockEntry?: { lock: "global" | "project"; name: string; entry: unknown; index: number };
  folderHash: string;
  parkedAt: string;
};
/** A deleted skill: its park, moved under backups/skills/, plus its install record. */
export type BackupMeta = ParkMeta & { backupId: string; deletedAt: string; record?: InstalledSkill };
/** `rename` is replaceable so tests can simulate a cross-device move. */
export type Io = { rename?: (from: string, to: string) => void };

export const PARK_ID = /^[0-9a-f]{12}$/;
export const SKILL_BACKUP_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{12}$/;
const FOLDER = /^(?!\.\.?$)[^/\\\0]{1,255}$/;

export const parkStore = (home: string) => join(home, ".config", "hashstack", "parked");
export const skillBackups = (home: string) => join(home, ".config", "hashstack", "backups", "skills");
export const rootDir = (base: string, root: ReaderRoot) => join(base, ...ROOTS[root].split("/"));

const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
  : JSON.stringify(v);
/** Stable across temp HOMEs: the key holds no home path. */
export const parkIdOf = (key: ParkKey) => createHash("sha256").update(canonical(key)).digest("hex").slice(0, 12);

/**
 * The CLI's skill address, until slice 04's ids: `<root>:<name>` for a skill
 * folder or link in a global root, e.g. `agents:write-docs` or `claude:mine`.
 */
export function keyOf(id: string): FolderKey {
  const i = id.indexOf(":");
  const root = id.slice(0, i) as ReaderRoot;
  const name = id.slice(i + 1);
  if (i < 0 || !READER_ROOTS.includes(root) || !FOLDER.test(name)) throw new Error(`not a skill id: ${JSON.stringify(id)} (expected <${READER_ROOTS.join("|")}>:<folder>)`);
  return { root, name };
}

const lexists = (p: string) => lstatSync(p, { throwIfNoEntry: false }) !== undefined;
const isLink = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

function checkKey(key: ParkKey): FolderKey {
  if ("plugin" in key) throw new Error("parking a skill inside a Claude plugin isn't supported yet");
  if (!READER_ROOTS.includes(key.root) || !FOLDER.test(key.name)) throw new Error(`not a skill address: ${JSON.stringify(key)}`);
  if ("project" in key && (!isAbsolute(key.project) || !lstatSync(key.project, { throwIfNoEntry: false })?.isDirectory())) throw new Error(`not a project folder: ${key.project}`);
  return key;
}

/** Where a key lives on disk. */
function locate(home: string, key: FolderKey) {
  const base = "project" in key ? key.project : home;
  const dir = rootDir(base, key.root);
  const origin = join(dir, key.name);
  const scope: Scope = "project" in key ? { project: key.project } : "global";
  const label = "project" in key ? origin : `~/${relative(home, origin).split(sep).join("/")}`;
  return { base, dir, origin, scope, label };
}

/** No folder between `base` and `to` may be a link: hashstack doesn't move files it reaches through someone else's link. */
function noLinkedParents(base: string, to: string) {
  const rel = relative(base, to);
  let p = base;
  for (const part of rel.split(sep)) {
    p = join(p, part);
    if (isLink(p)) throw new Error(`${p} is a link; hashstack won't move files inside a folder it reaches through a link`);
  }
}

/** The park store and backups sit outside every reader root, and none of their folders is a link. */
const inside = (dir: string, p: string) => { const r = relative(dir, p); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); };
function checkStore(home: string, base: string) {
  for (const store of [parkStore(home), skillBackups(home)]) {
    noLinkedParents(home, store);
    for (const b of new Set([home, base])) for (const root of READER_ROOTS) {
      const dir = rootDir(b, root);
      if (inside(dir, store) || inside(store, dir)) throw new Error(`${store} overlaps the skill root ${dir}`);
    }
  }
}

/** A hash of a folder or link that never follows links: paths, types, link targets and file contents. */
export function treeHash(p: string): string {
  const h = createHash("sha256");
  const walk = (at: string, rel: string) => {
    const st = lstatSync(at);
    if (st.isSymbolicLink()) h.update(`L ${rel} ${readlinkSync(at)}\0`);
    else if (st.isDirectory()) {
      h.update(`D ${rel}\0`);
      for (const name of readdirSync(at).sort()) walk(join(at, name), rel ? `${rel}/${name}` : name);
    } else h.update(`F ${rel} ${st.size}\0`).update(readFileSync(at));
  };
  walk(p, "");
  return h.digest("hex");
}

/** rename, or across devices: copy without following links, verify, then remove. One complete copy always exists. */
function move(from: string, to: string, io: Io) {
  mkdirSync(dirname(to), { recursive: true });
  try {
    (io.rename ?? renameSync)(from, to);
    return;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
  }
  const part = `${to}.part`;
  rmSync(part, { recursive: true, force: true });
  const link = isLink(from);
  if (link) symlinkSync(readlinkSync(from), part);
  else cpSync(from, part, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  if (treeHash(part) !== treeHash(from)) {
    rmSync(part, { recursive: true, force: true });
    throw new Error(`the copy of ${from} didn't match; nothing was removed`);
  }
  renameSync(part, to);
  if (link) unlinkSync(from);
  else rmSync(from, { recursive: true });
}

/** Links in any skill root of the same scope that point at `origin`. Real folders and other links are left alone. */
function linksTo(base: string, origin: string): { path: string; target: string }[] {
  const real = realpathSync(origin);
  const out: { path: string; target: string }[] = [];
  for (const root of READER_ROOTS) {
    const dir = rootDir(base, root);
    if (!existsSync(dir) || isLink(dir)) continue;
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (path === origin || !isLink(path)) continue;
      const target = readlinkSync(path);
      const to = resolve(dir, target);
      if (to === origin || (existsSync(to) && realpathSync(to) === real)) out.push({ path, target });
    }
  }
  return out;
}

const readMeta = <T = ParkMeta>(p: string): T | null => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const writeMeta = (p: string, m: unknown) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(m, null, 2) + "\n");
};
const sameScope = (a: Scope, b: Scope) => (a === "global" ? b === "global" : b !== "global" && a.project === b.project);
const occupied = (origin: string, copy: string) => new Error(`${origin} is taken, and the parked copy is at ${copy}. Compare the two, remove the one you don't want, then retry.`);

/**
 * Parks a skill. Every step is checked before the first move, and running it
 * again finishes an interrupted park; parking a parked skill changes nothing.
 */
export function park(home: string, key: ParkKey, env: NodeJS.ProcessEnv, io: Io = {}): { meta: ParkMeta; changed: boolean } {
  const k = checkKey(key);
  const at = locate(home, k);
  const parkId = parkIdOf(k);
  const metaPath = join(parkStore(home), parkId, "meta.json");
  const stored = join(parkStore(home), parkId, "files", k.name);
  checkStore(home, at.base);
  noLinkedParents(at.base, at.dir);

  let meta = readMeta(metaPath);
  let changed = false;
  if (!meta) {
    if (!lexists(at.origin)) throw new Error(`nothing to park at ${at.label}`);
    const st = lstatSync(at.origin);
    if (!st.isSymbolicLink() && !st.isDirectory()) throw new Error(`${at.label} isn't a skill folder`);
    const entry = st.isSymbolicLink() ? "link" : "folder";
    // Only the CLI's own folder has a lockfile entry; this reads and checks it before anything moves.
    const lock = entry === "folder" && k.root === CANONICAL ? lockOf(home, at.scope, env) : null;
    const hit = lock ? findLockEntry(lock, k.name) : undefined;
    const owner = k.root === CANONICAL ? Object.entries(managed(home)).find(([, s]) => s.dir === k.name && sameScope(s.scope, at.scope))?.[0] : undefined;
    meta = {
      parkId, key: k, origin: at.label, entry,
      links: entry === "folder" ? linksTo(at.base, at.origin) : [],
      ...(owner ? { managed: owner } : {}),
      ...(lock && hit ? { lockEntry: { lock: lock.kind, ...hit } } : {}),
      folderHash: treeHash(at.origin),
      parkedAt: new Date().toISOString(),
    };
    writeMeta(metaPath, meta);
    changed = true;
  }
  const here = lexists(at.origin);
  const there = lexists(stored);
  if (here && there) throw occupied(at.origin, stored);
  if (!here && !there) throw new Error(`parked ${parkId} has no files, and ${at.label} is gone`);
  if (here) {
    try {
      move(at.origin, stored, io);
    } catch (e) {
      if (changed) rmSync(dirname(metaPath), { recursive: true, force: true }); // a park that never moved isn't listed as parked
      throw e;
    }
    changed = true;
  }
  for (const l of meta.links) {
    if (isLink(l.path) && readlinkSync(l.path) === l.target) { unlinkSync(l.path); changed = true; }
  }
  if (meta.lockEntry && takeLockEntry(lockOf(home, at.scope, env), meta.lockEntry.name)) changed = true;
  return { meta, changed };
}

/** Everything unpark needs is free: the origin, every link path, and the lockfile entry's name. */
function checkUnpark(home: string, meta: ParkMeta, stored: string, env: NodeJS.ProcessEnv) {
  const at = locate(home, checkKey(meta.key));
  noLinkedParents(at.base, at.dir);
  if (lexists(at.origin) && lexists(stored)) throw occupied(at.origin, stored);
  for (const l of meta.links) {
    if (lexists(l.path) && !(isLink(l.path) && readlinkSync(l.path) === l.target)) throw new Error(`${l.path} is taken; it was a link to ${l.target}. Move it aside, then retry.`);
  }
  if (meta.lockEntry) {
    const have = readLockEntry(lockOf(home, at.scope, env), meta.lockEntry.name);
    if (have !== undefined && JSON.stringify(have) !== JSON.stringify(meta.lockEntry.entry)) throw new Error(`the skills lockfile has a different entry for ${meta.lockEntry.name} now; not replacing it`);
  }
  return at;
}

/** Puts a parked skill back, offline: its folder or link, other agents' links, and its lockfile entry. */
export function unpark(home: string, parkId: string, env: NodeJS.ProcessEnv, io: Io = {}): ParkMeta {
  if (!PARK_ID.test(parkId)) throw new Error(`not a park id: ${JSON.stringify(parkId)}`);
  const dir = join(parkStore(home), parkId);
  const meta = readMeta(join(dir, "meta.json"));
  if (!meta) throw new Error(`nothing is parked as ${parkId}`);
  const stored = join(dir, "files", (meta.key as FolderKey).name);
  const at = checkUnpark(home, meta, stored, env);
  if (lexists(stored)) move(stored, at.origin, io);
  else if (!lexists(at.origin)) throw new Error(`parked ${parkId} has no files, and ${at.label} is gone`);
  for (const l of meta.links) {
    if (lexists(l.path)) continue;
    mkdirSync(dirname(l.path), { recursive: true });
    symlinkSync(l.target, l.path);
  }
  if (meta.lockEntry) putLockEntry(lockOf(home, at.scope, env), meta.lockEntry.name, meta.lockEntry.entry, meta.lockEntry.index);
  rmSync(dir, { recursive: true }); // the record goes last, so an interrupted unpark can be run again
  return meta;
}

/**
 * Deletes a skill, given its key (parked first) or the id of a park: the
 * park moves whole into backups/skills/, and hashstack forgets installing it.
 */
export function remove(home: string, id: ParkKey | string, env: NodeJS.ProcessEnv, io: Io = {}): BackupMeta {
  const parkId = typeof id === "string" ? id : park(home, id, env, io).meta.parkId;
  if (!PARK_ID.test(parkId)) throw new Error(`not a park id: ${JSON.stringify(parkId)}`);
  const from = join(parkStore(home), parkId);
  const meta = readMeta(join(from, "meta.json"));
  if (!meta) throw new Error(`nothing is parked as ${parkId}`);
  if (!lexists(join(from, "files", (meta.key as FolderKey).name))) throw new Error(`park ${parkId} is incomplete; run park again first`);
  checkStore(home, home);
  let backupId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${parkId}`;
  while (existsSync(join(skillBackups(home), backupId))) backupId = `${new Date(Date.now() + 1).toISOString().replace(/[:.]/g, "-")}-${parkId}`;
  const rec = meta.managed ? managed(home)[meta.managed] : undefined;
  const backup: BackupMeta = { ...meta, backupId, deletedAt: new Date().toISOString(), ...(rec ? { record: rec } : {}) };
  writeMeta(join(from, "meta.json"), backup);
  move(from, join(skillBackups(home), backupId), io);
  if (meta.managed) forget(home, meta.managed);
  return backup;
}

/** Puts a deleted skill back where it was, through the park store, and records it as installed again. */
export function restore(home: string, backupId: string, env: NodeJS.ProcessEnv, io: Io = {}): BackupMeta {
  if (!SKILL_BACKUP_ID.test(backupId)) throw new Error(`not a skill backup id: ${JSON.stringify(backupId)}`);
  const from = join(skillBackups(home), backupId);
  const meta = readMeta<BackupMeta>(join(from, "meta.json"));
  if (!meta) throw new Error(`no skill backup ${backupId}`);
  const to = join(parkStore(home), meta.parkId);
  if (existsSync(to)) throw new Error(`${meta.origin} is parked again (${meta.parkId}); unpark or delete that first`);
  checkUnpark(home, meta, join(from, "files", (meta.key as FolderKey).name), env);
  move(from, to, io);
  unpark(home, meta.parkId, env, io);
  if (meta.managed && meta.record) record(home, meta.managed, meta.record);
  return meta;
}

export const listParked = (home: string): ParkMeta[] =>
  (existsSync(parkStore(home)) ? readdirSync(parkStore(home)) : []).filter((id) => PARK_ID.test(id)).flatMap((id) => readMeta(join(parkStore(home), id, "meta.json")) ?? []);

export const listSkillBackups = (home: string): BackupMeta[] =>
  (existsSync(skillBackups(home)) ? readdirSync(skillBackups(home)) : []).filter((id) => SKILL_BACKUP_ID.test(id)).sort().flatMap((id) => readMeta<BackupMeta>(join(skillBackups(home), id, "meta.json")) ?? []);
