/**
 * Park, unpark, delete with a backup, and restore. A parked skill's folder
 * (or link) moves to ~/.config/hashstack/parked/, where no agent reads, with
 * everything needed to put it back offline. Rules and shapes:
 * specs/stack/data.md ("Park store"). Never follows a link it doesn't own,
 * never calls `skills remove`. A skill inside a Claude plugin parks as that
 * skill's folder only (or its SKILL.md, see skillDirs); the rest of the plugin,
 * and Claude's own records, are never touched.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { forget, managedIn, record, type InstalledSkill } from "./install-record.ts";
import { PLUGIN, type SkillRef } from "./manifest.ts";
import { idOf, NO_PLUGINS, skillDirs, type ParkKey, type ParkStatus, type PluginPort, type PluginRecord, type Scope } from "./inventory.ts";
import { ROOTS, type ReaderRoot } from "./readers.ts";
import { findLockEntry, lockOf, putLockEntry, readLockEntry, takeLockEntry } from "./skills-cli.ts";

export const READER_ROOTS = Object.keys(ROOTS) as ReaderRoot[];
/** The root the skills CLI keeps real folders in. Its lockfile tracks only those. */
const CANONICAL: ReaderRoot = "agents";

type FolderKey = Exclude<ParkKey, { plugin: string }>;
type PluginKey = Extract<ParkKey, { plugin: string }>;

export type ParkMeta = {
  parkId: string;
  key: ParkKey;
  origin: string;
  entry: "folder" | "link" | "file";
  links: { path: string; target: string }[];
  managed?: SkillRef;
  lockEntry?: { lock: "global" | "project"; name: string; entry: unknown; index: number };
  plugin?: { id: string; version: string; installPath: string };
  folderHash: string;
  parkedAt: string;
};
/** A deleted skill: its park, moved under backups/skills/, plus its install record. */
export type BackupMeta = ParkMeta & { backupId: string; deletedAt: string; record?: InstalledSkill };
/** What park reaches outside its store: `rename` (replaceable, so tests can simulate a cross-device move) and Claude's plugin records. */
export type Io = { rename?: (from: string, to: string) => void; plugins?: PluginPort };
/** A plugin read from its marketplace folder: moving a skill out of the cache wouldn't hide it (probes.md). */
export const NOT_PARKABLE = "park not supported for this plugin; turn the plugin off instead";

export const PARK_ID = /^[0-9a-f]{12}$/;
export const SKILL_BACKUP_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{12}$/;
const FOLDER = /^(?!\.\.?$)[^/\\\0]{1,255}$/;

export const parkStore = (home: string) => join(home, ".config", "hashstack", "parked");
export const skillBackups = (home: string) => join(home, ".config", "hashstack", "backups", "skills");
export const rootDir = (base: string, root: ReaderRoot) => join(base, ...ROOTS[root].split("/"));

/**
 * A skill address typed by hand: `<root>:<name>` for a skill
 * folder or link in a global root, e.g. `agents:write-docs` or `claude:mine`.
 */
export function parseAddress(id: string): FolderKey {
  const i = id.indexOf(":");
  const root = id.slice(0, i) as ReaderRoot;
  const name = id.slice(i + 1);
  if (i < 0 || !READER_ROOTS.includes(root) || !FOLDER.test(name)) throw new Error(`not a skill id: ${JSON.stringify(id)} (expected <${READER_ROOTS.join("|")}>:<folder>)`);
  return { root, name };
}

const lexists = (p: string) => lstatSync(p, { throwIfNoEntry: false }) !== undefined;
const isLink = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

function checkKey(key: FolderKey): FolderKey {
  if (!READER_ROOTS.includes(key.root) || !FOLDER.test(key.name)) throw new Error(`not a skill address: ${JSON.stringify(key)}`);
  if ("project" in key && (!isAbsolute(key.project) || !lstatSync(key.project, { throwIfNoEntry: false })?.isDirectory())) throw new Error(`not a project folder: ${key.project}`);
  return key;
}

/** `~/…` for a path under home, else the path. */
const labelOf = (home: string, p: string) => (inside(home, p) ? `~/${relative(home, p).split(sep).join("/")}` : p);
const pathOf = (home: string, label: string) => (label.startsWith("~/") ? join(home, ...label.slice(2).split("/")) : label);

/** Where a key lives on disk. */
function locate(home: string, key: FolderKey) {
  const base = "project" in key ? key.project : home;
  const dir = rootDir(base, key.root);
  const origin = join(dir, key.name);
  const scope: Scope = "project" in key ? { project: key.project } : "global";
  const label = "project" in key ? origin : labelOf(home, origin);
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

const readMeta = <T = ParkMeta>(p: string): T | null => {
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { throw new Error(`${p}: not valid JSON`); } // the parser's message quotes the file
};
const writeMeta = (p: string, m: unknown) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(m, null, 2) + "\n");
};
/** Where a park keeps its files: `files/<the moved folder, link or file>`. */
const storedOf = (dir: string, meta: ParkMeta) => join(dir, "files", "plugin" in meta.key ? basename(meta.origin) : meta.key.name);
/** A swap in progress keeps the incoming park beside the outgoing one until it is finished. */
const incomingOf = (slot: string) => join(slot, "incoming.json");
const notMidSwap = (slot: string) => {
  if (existsSync(incomingOf(slot))) throw new Error(`a swap of two skills in ${slot} is unfinished; \`hashstack stack apply\` finishes it`);
};
/**
 * Which recorded skill a folder in a skills-CLI root is. Two picks that share
 * a folder can both be recorded; the lockfile entry's source says which one
 * is in place.
 */
function ownerOf(home: string, k: FolderKey, scope: Scope, hit: { entry: unknown } | undefined): SkillRef | undefined {
  if (k.root !== CANONICAL) return undefined;
  const mine = Object.entries(managedIn(home, scope)).filter(([, s]) => s.dir === k.name);
  const source = (hit?.entry as { source?: unknown } | undefined)?.source;
  return (mine.length > 1 ? mine.find(([, s]) => s.repo === source) : mine[0])?.[0];
}
/** Of the global records that share folder `dir`, the one in place; undefined when the lockfile can't tell. */
export function inPlace(home: string, dir: string, env: NodeJS.ProcessEnv): SkillRef | undefined {
  let hit: { entry: unknown } | undefined;
  try { hit = findLockEntry(lockOf(home, "global", env), dir); } catch { return undefined; }
  return ownerOf(home, { root: CANONICAL, name: dir }, "global", hit);
}
const occupied = (origin: string, copy: string) => new Error(`${origin} is taken, and the parked copy is at ${copy}. Compare the two, remove the one you don't want, then retry.`);
/**
 * The skill is in place and parked at once (an interrupted move, or a
 * reinstall while parked). Identical copies are one skill, so the parked one
 * is dropped and the operation carries on; different copies are refused.
 */
function settleTwoCopies(origin: string, stored: string) {
  if (!lexists(origin) || !lexists(stored)) return;
  if (treeHash(origin) !== treeHash(stored)) throw occupied(origin, stored);
  rmSync(stored, { recursive: true });
}

/**
 * Parks a skill. Every step is checked before the first move, and running it
 * again finishes an interrupted park; parking a parked skill changes nothing.
 */
export function park(home: string, key: ParkKey, env: NodeJS.ProcessEnv, io: Io = {}): { meta: ParkMeta; changed: boolean } {
  if ("plugin" in key) return parkPluginSkill(home, key, io);
  const k = checkKey(key);
  const at = locate(home, k);
  const parkId = idOf(k);
  const metaPath = join(parkStore(home), parkId, "meta.json");
  const stored = join(parkStore(home), parkId, "files", k.name);
  checkStore(home, at.base);
  noLinkedParents(at.base, at.dir);

  notMidSwap(dirname(metaPath));
  let meta = readMeta(metaPath);
  let changed = false;
  if (!meta) {
    if (!lexists(at.origin)) throw new Error(`nothing to park at ${at.label}`);
    const st = lstatSync(at.origin);
    if (!st.isSymbolicLink() && !st.isDirectory()) throw new Error(`${at.label} isn't a skill folder`);
    // A folder, or a link whose target is there, must hold SKILL.md: a whole synced root isn't one skill. A dangling link parks as itself.
    if ((st.isDirectory() || existsSync(at.origin)) && !existsSync(join(at.origin, "SKILL.md"))) throw new Error(`${at.label} isn't a skill folder (no SKILL.md in it)`);
    const entry = st.isSymbolicLink() ? "link" : "folder";
    // Only the CLI's own folder has a lockfile entry; this reads and checks it before anything moves.
    const lock = entry === "folder" && k.root === CANONICAL ? lockOf(home, at.scope, env) : null;
    const hit = lock ? findLockEntry(lock, k.name) : undefined;
    const owner = ownerOf(home, k, at.scope, hit);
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
  settleTwoCopies(at.origin, stored);
  const here = lexists(at.origin);
  const there = lexists(stored);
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
  const at = locate(home, checkKey(meta.key as FolderKey));
  noLinkedParents(at.base, at.dir);
  if (lexists(at.origin) && lexists(stored) && treeHash(at.origin) !== treeHash(stored)) throw occupied(at.origin, stored);
  for (const l of meta.links) {
    if (lexists(l.path) && !(isLink(l.path) && readlinkSync(l.path) === l.target)) throw new Error(`${l.path} is taken; it was a link to ${l.target}. Move it aside, then retry.`);
  }
  if (meta.lockEntry) {
    const have = readLockEntry(lockOf(home, at.scope, env), meta.lockEntry.name);
    if (have !== undefined && JSON.stringify(have) !== JSON.stringify(meta.lockEntry.entry)) throw new Error(`the skills lockfile has a different entry for ${meta.lockEntry.name} now; not replacing it`);
  }
  return at;
}

/**
 * Puts a parked skill back, offline: its folder or link, other agents' links,
 * and its lockfile entry. A plugin skill goes into the plugin's current
 * version; `dropped` says that version already had it again, so the parked
 * copy was let go instead.
 */
export function unpark(home: string, parkId: string, env: NodeJS.ProcessEnv, io: Io = {}): ParkMeta & { dropped?: true } {
  if (!PARK_ID.test(parkId)) throw new Error(`not a park id: ${JSON.stringify(parkId)}`);
  const dir = join(parkStore(home), parkId);
  const meta = readMeta(join(dir, "meta.json"));
  if (!meta) throw new Error(`nothing is parked as ${parkId}`);
  notMidSwap(dir);
  if ("plugin" in meta.key) return unparkPluginSkill(home, meta, dir, io);
  const stored = storedOf(dir, meta);
  const at = checkUnpark(home, meta, stored, env);
  settleTwoCopies(at.origin, stored);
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
  let meta = readMeta(join(from, "meta.json"));
  if (!meta) throw new Error(`nothing is parked as ${parkId}`);
  notMidSwap(from);
  // A plugin update may have brought the skill back since it was parked: park it again, so the live copy goes too.
  // A folder that is in place again is parked again too: an identical copy is one skill, a different one is refused (settleTwoCopies).
  // Not when another recorded skill is in place: two picks that share a folder, the slot holding the one that isn't.
  const key = meta.key;
  if (typeof id === "string" && "plugin" in key && (io.plugins ?? NO_PLUGINS).installed().some((p) => p.id === key.plugin)) meta = park(home, key, env, io).meta;
  else if (typeof id === "string" && !("plugin" in key) && lexists(locate(home, key).origin)) {
    const partner = meta.managed && !("project" in key) && key.root === CANONICAL ? inPlace(home, key.name, env) : undefined;
    if (!partner || partner === meta.managed) meta = park(home, key, env, io).meta;
  }
  if (!lexists(storedOf(from, meta))) throw new Error(`park ${parkId} is incomplete; run park again first`);
  checkStore(home, home);
  let backupId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${parkId}`;
  while (existsSync(join(skillBackups(home), backupId))) backupId = `${new Date(Date.now() + 1).toISOString().replace(/[:.]/g, "-")}-${parkId}`;
  const scope: Scope = "project" in key ? { project: key.project } : "global";
  const rec = meta.managed ? managedIn(home, scope)[meta.managed] : undefined;
  const backup: BackupMeta = { ...meta, backupId, deletedAt: new Date().toISOString(), ...(rec ? { record: rec } : {}) };
  writeMeta(join(from, "meta.json"), backup);
  move(from, join(skillBackups(home), backupId), io);
  if (meta.managed) forget(home, meta.managed, scope);
  return backup;
}

/**
 * Two managed skills that install into one folder trade places, offline: the
 * one in place (`out`) is parked into the folder's park slot, and the one
 * parked there comes back, links and lockfile entries included. A folder has
 * one slot, so the incoming park is written beside the outgoing one
 * (`incoming.json`) and moves in last; every step checks before it moves, so
 * running it again after an interruption finishes the job.
 */
export function swap(home: string, parkId: string, out: SkillRef, env: NodeJS.ProcessEnv, io: Io = {}): ParkMeta {
  if (!PARK_ID.test(parkId)) throw new Error(`not a park id: ${JSON.stringify(parkId)}`);
  const slot = join(parkStore(home), parkId);
  const back = readMeta(join(slot, "meta.json"));
  if (!back || "plugin" in back.key || back.key.root !== CANONICAL || !back.managed) throw new Error(`park ${parkId} isn't a parked skill hashstack installed`);
  const k = checkKey(back.key);
  const at = locate(home, k);
  checkStore(home, at.base);
  noLinkedParents(at.base, at.dir);
  const lock = lockOf(home, at.scope, env);
  const stored = storedOf(slot, back);
  const aside = join(slot, "outgoing", k.name);

  let next = readMeta<ParkMeta & { moved?: true }>(incomingOf(slot));
  if (!next) {
    const rec = managedIn(home, at.scope)[out];
    if (!rec || rec.dir !== k.name || out === back.managed) throw new Error(`${out} isn't the skill hashstack installed in ${at.label}`);
    if (!lexists(at.origin) || isLink(at.origin)) throw new Error(`nothing to swap out at ${at.label}`);
    const hit = findLockEntry(lock, k.name);
    next = {
      parkId, key: k, origin: at.label, entry: "folder", links: linksTo(at.base, at.origin), managed: out,
      ...(hit ? { lockEntry: { lock: lock.kind, ...hit } } : {}),
      folderHash: treeHash(at.origin), parkedAt: new Date().toISOString(),
    };
    writeMeta(incomingOf(slot), next);
  }
  if (!next.moved) {
    // The parked copy steps aside, the one in place takes its files/ folder, then its links and lockfile entry go.
    if (lexists(stored) && !lexists(aside)) move(stored, aside, io);
    if (!lexists(stored)) move(at.origin, stored, io);
    for (const l of next.links) if (isLink(l.path) && readlinkSync(l.path) === l.target) unlinkSync(l.path);
    if (next.lockEntry) takeLockEntry(lock, next.lockEntry.name);
    next = { ...next, moved: true };
    writeMeta(incomingOf(slot), next);
  }
  if (lexists(aside)) {
    if (lexists(at.origin)) throw occupied(at.origin, aside);
    move(aside, at.origin, io);
  }
  for (const l of back.links) {
    if (lexists(l.path)) continue;
    mkdirSync(dirname(l.path), { recursive: true });
    symlinkSync(l.target, l.path);
  }
  if (back.lockEntry) putLockEntry(lock, back.lockEntry.name, back.lockEntry.entry, back.lockEntry.index);
  const { moved: _moved, ...meta } = next;
  writeMeta(join(slot, "meta.json"), meta); // the slot now holds the outgoing skill; the marker goes last
  rmSync(join(slot, "outgoing"), { recursive: true, force: true });
  rmSync(incomingOf(slot));
  return back;
}

/**
 * Puts a deleted skill back where it was, through the park store, and records
 * it as installed again. A plugin skill goes where unpark puts it; `dropped`
 * as for unpark.
 */
export function restore(home: string, backupId: string, env: NodeJS.ProcessEnv, io: Io = {}): BackupMeta & { dropped?: true } {
  if (!SKILL_BACKUP_ID.test(backupId)) throw new Error(`not a skill backup id: ${JSON.stringify(backupId)}`);
  const from = join(skillBackups(home), backupId);
  const meta = readMeta<BackupMeta>(join(from, "meta.json"));
  if (!meta) throw new Error(`no skill backup ${backupId}`);
  const to = join(parkStore(home), meta.parkId);
  if (existsSync(to)) throw new Error(`${meta.origin} is parked again (${meta.parkId}); unpark or delete that first`);
  if (!("plugin" in meta.key)) checkUnpark(home, meta, storedOf(from, meta), env); // a plugin skill is checked by unpark; if that refuses, it stays parked
  move(from, to, io);
  const back = unpark(home, meta.parkId, env, io);
  if (meta.managed && meta.record) record(home, meta.managed, meta.record);
  return { ...meta, origin: back.origin, ...(back.dropped ? { dropped: true as const } : {}) };
}

// ---------------------------------------------------------------- skills inside Claude plugins

/** Why a skill in this plugin can't be parked, or null. Claude must have said where it reads the plugin from. */
export function pluginParkRefusal(home: string, plugin: string, records: PluginRecord[]): string | null {
  const rec = records.find((p) => p.id === plugin);
  if (!rec) return `${plugin} isn't an installed Claude plugin (claude plugin list)`;
  if (rec.readFromFolder) return NOT_PARKABLE;
  if (rec.enabled === "unknown") return `\`claude plugin list\` didn't answer, so hashstack can't tell where Claude reads ${plugin} from; parking a plugin skill needs \`claude\` on your PATH`;
  if (inside(join(home, ".claude", "plugins", "marketplaces"), rec.installPath)) return NOT_PARKABLE;
  return null;
}

/** The plugin's current record, if a skill in it can be parked. */
function parkablePlugin(home: string, key: PluginKey, io: Io): PluginRecord {
  if (!PLUGIN.test(key.plugin) || !FOLDER.test(key.skill)) throw new Error(`not a skill address: ${JSON.stringify(key)}`);
  const records = (io.plugins ?? NO_PLUGINS).installed();
  const why = pluginParkRefusal(home, key.plugin, records);
  if (why) throw new Error(why);
  return records.find((p) => p.id === key.plugin)!;
}

/**
 * Parks one skill of a plugin: its folder (or SKILL.md) moves; the plugin's
 * other files stay. When an update has brought a parked skill back (drift),
 * parking it again replaces the stored copy with the current version's.
 */
function parkPluginSkill(home: string, key: PluginKey, io: Io): { meta: ParkMeta; changed: boolean } {
  const rec = parkablePlugin(home, key, io);
  checkStore(home, home);
  const parkId = idOf(key);
  const dir = join(parkStore(home), parkId);
  const old = readMeta(join(dir, "meta.json"));
  const found = skillDirs(rec).find((s) => s.skill === key.skill);
  if (!found) {
    if (old && lexists(storedOf(dir, old))) return { meta: old, changed: false };
    throw new Error(`${key.plugin} ${rec.version} has no skill ${key.skill}`);
  }
  noLinkedParents(rec.installPath, dirname(found.unit));
  const st = lstatSync(found.unit);
  const meta: ParkMeta = {
    parkId, key: { plugin: key.plugin, skill: key.skill }, origin: labelOf(home, found.unit),
    entry: st.isSymbolicLink() ? "link" : st.isDirectory() ? "folder" : "file",
    links: [],
    plugin: { id: rec.id, version: rec.version, installPath: rec.installPath },
    folderHash: treeHash(found.unit),
    parkedAt: new Date().toISOString(),
  };
  // The record is written first, so an interrupted re-park finishes when run again.
  writeMeta(join(dir, "meta.json"), meta);
  rmSync(join(dir, "files"), { recursive: true, force: true }); // drift: an older version's copy, replaced by this one
  try {
    move(found.unit, storedOf(dir, meta), io);
  } catch (e) {
    if (!old) rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return { meta, changed: true };
}

/**
 * Puts a plugin skill back into the plugin's current version, at the same
 * place inside it. The old version folder may be gone (Claude sweeps it), so
 * that folder is never the target. A version that differs from the parked one
 * and lacks the skill means upstream moved or removed it: the park stays.
 */
function unparkPluginSkill(home: string, meta: ParkMeta, dir: string, io: Io): ParkMeta & { dropped?: true } {
  const key = meta.key as PluginKey;
  const was = meta.plugin!;
  const stored = storedOf(dir, meta);
  if (!lexists(stored)) throw new Error(`parked ${meta.parkId} has no files`);
  const rec = (io.plugins ?? NO_PLUGINS).installed().find((p) => p.id === key.plugin);
  if (!rec) throw new Error(`${key.plugin} isn't installed any more; the parked copy stays at ${stored}`);
  const target = join(rec.installPath, relative(was.installPath, pathOf(home, meta.origin)));
  const rel = relative(rec.installPath, target);
  if (rel === "" || !inside(rec.installPath, target)) throw new Error(`parked ${meta.parkId} doesn't point inside ${key.plugin}`);
  if (lexists(target)) {
    rmSync(dir, { recursive: true }); // the current version has the skill again; an older copy has nothing to add
    return { ...meta, origin: labelOf(home, target), dropped: true };
  }
  if (rec.version !== was.version || !lstatSync(dirname(target), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`${key.skill} moved or removed upstream: ${key.plugin} ${rec.version} doesn't have it. The parked copy stays at ${stored}.`);
  }
  noLinkedParents(rec.installPath, dirname(target));
  move(stored, target, io);
  rmSync(dir, { recursive: true });
  return { ...meta, origin: labelOf(home, target) };
}

const isParkKey = (k: unknown): k is ParkKey => {
  if (typeof k !== "object" || k === null) return false;
  const o = k as Record<string, unknown>;
  if ("plugin" in o) return typeof o.plugin === "string" && PLUGIN.test(o.plugin) && typeof o.skill === "string" && FOLDER.test(o.skill);
  return READER_ROOTS.includes(o.root as ReaderRoot) && typeof o.name === "string" && FOLDER.test(o.name) && (o.project === undefined || (typeof o.project === "string" && isAbsolute(o.project)));
};

/** Every park, and each park whose meta.json can't be read, reported rather than thrown so read-only commands keep working. */
export function readParkStore(home: string): { parked: ParkMeta[]; broken: string[] } {
  const parked: ParkMeta[] = [];
  const broken: string[] = [];
  for (const id of (existsSync(parkStore(home)) ? readdirSync(parkStore(home)) : []).filter((id) => PARK_ID.test(id))) {
    const p = join(parkStore(home), id, "meta.json");
    try {
      const m = readMeta(p);
      if (!m) continue;
      if (m.parkId !== id || !isParkKey(m.key)) throw new Error("not a park record");
      parked.push(m);
    } catch (e) {
      broken.push(`${p} can't be read (${(e as Error).message}); that park is ignored until it is fixed or removed`);
    }
  }
  return { parked, broken };
}

export const listParked = (home: string): ParkMeta[] => readParkStore(home).parked;

/**
 * Where a park stands. "parked": done. "unfinished": moved, but a link or the
 * lockfile entry is still there. "back": in place again with no parked copy
 * left, or an identical one (an interrupted move either way). "both": two
 * different copies. "empty": no copy anywhere. Plugin skills report
 * "parked": the inventory sees one that came back, and park re-parks it.
 */
export function parkStatus(home: string, meta: ParkMeta, env: NodeJS.ProcessEnv): ParkStatus {
  if ("plugin" in meta.key) return "parked";
  if (existsSync(incomingOf(join(parkStore(home), meta.parkId)))) return "swapping";
  const at = locate(home, meta.key);
  const stored = storedOf(join(parkStore(home), meta.parkId), meta);
  const here = lexists(at.origin);
  const there = lexists(stored);
  if (here) return there && treeHash(at.origin) !== treeHash(stored) ? "both" : "back";
  if (!there) return "empty";
  if (meta.links.some((l) => isLink(l.path) && readlinkSync(l.path) === l.target)) return "unfinished";
  if (!meta.lockEntry) return "parked";
  try {
    return readLockEntry(lockOf(home, at.scope, env), meta.lockEntry.name) === undefined ? "parked" : "unfinished";
  } catch {
    return "unfinished"; // park itself reports what is wrong with the lockfile
  }
}

export const listSkillBackups = (home: string): BackupMeta[] =>
  (existsSync(skillBackups(home)) ? readdirSync(skillBackups(home)) : []).filter((id) => SKILL_BACKUP_ID.test(id)).sort().flatMap((id) => readMeta<BackupMeta>(join(skillBackups(home), id, "meta.json")) ?? []);
