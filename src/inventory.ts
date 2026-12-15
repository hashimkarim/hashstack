/**
 * What is on disk: every skill any agent can see, with its owner, readers,
 * token cost, duplicates and state. Read-only: no writes, no spawns, and the
 * park store is never scanned (parked skills arrive as keys). Shapes:
 * specs/stack/data.md.
 */
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import type { SkillRef } from "./manifest.ts";
import { CLI_ROOT, READERS, ROOTS, type AgentId, type Confidence, type ReaderRoot } from "./readers.ts";

export type Scope = "global" | { project: string };
/** What park.ts moves: a folder in a reader root, or a skill inside a Claude plugin. A row's id is idOf(its key). */
export type ParkKey =
  | { root: ReaderRoot; name: string }
  | { project: string; root: ReaderRoot; name: string }
  | { plugin: string; skill: string };
export type InstallRecordView = Record<SkillRef, { dir: string; scope: Scope; ref?: string }>;
/** Where a park in the store stands; park.ts parkStatus() says which. */
export type ParkStatus = "parked" | "unfinished" | "back" | "both" | "empty" | "swapping";
/**
 * A record from `claude plugin list --json` (tests/fixtures/stack/plugin-list.json).
 * `enabled` is "unknown" when it was read from installed_plugins.json because `claude` couldn't answer.
 */
export type PluginRecord = { id: string; version: string; enabled: boolean | "unknown"; installPath: string; readFromFolder?: string };
/** A skill inside a plugin. `path` is its folder; `unit` is what park moves: that folder, or only its SKILL.md when the folder is the plugin's root or a path its manifest declares. */
export type PluginSkill = { skill: string; path: string; unit: string };
/** Read-only view of Claude's installed plugins; plugins.ts implements it. */
export interface PluginPort {
  installed(): PluginRecord[];
}
export const NO_PLUGINS: PluginPort = { installed: () => [] };

export type Owner =
  | { kind: "category"; category: string; ref: SkillRef }
  | { kind: "connector"; connector: string }
  | { kind: "plugin"; plugin: string }
  | { kind: "managed-unselected"; ref: SkillRef }
  | { kind: "yours" };
export type SkillRow = {
  id: string;
  name: string; dir: string; description: string;
  bytes: number;
  tokens: number;
  where: { scope: Scope; root: ReaderRoot | "plugin"; path: string; link?: string };
  owner: Owner;
  readers: { agent: AgentId; confidence: Confidence }[];
  state: "active" | "parked" | "drifted" | "modified" | "missing";
  duplicates: string[];
  near: { id: string; score: number }[];
  /** A skill hashstack installed whose recorded commit isn't its source's pin now. */
  behind?: { have: string; pin: string };
  /** Your own skill whose skills-lockfile entry names a source, so `skills update` can move it (unpinned). */
  tracked?: { source: string };
};
export type ScanOptions = {
  /** Project folders to scan (config.projects); nothing is crawled. */
  projects?: string[];
  installRecord?: InstallRecordView;
  /** Refs some category selects now, mapped to that category. */
  selected?: Record<SkillRef, string>;
  /** Refs of connected connectors, mapped to the connector. */
  connected?: Record<SkillRef, string>;
  parked?: ParkKey[];
  plugins?: PluginPort;
  /** The commit each offered ref is pinned at now (manifest and connectors). */
  pins?: Record<SkillRef, string>;
  /** Folders in ~/.agents/skills whose global skills-lockfile entry names a source, mapped to it. */
  tracked?: Record<string, string>;
};

/** A skill's stable id, and its park id: holds no home path, so it is the same across temp HOMEs. */
export function idOf(key: ParkKey): string {
  return createHash("sha256").update(JSON.stringify(key, Object.keys(key).sort())).digest("hex").slice(0, 12);
}

/** The key that parks this row. */
export function keyOf(row: Pick<SkillRow, "where" | "owner" | "dir">): ParkKey {
  if (row.where.root === "plugin") return { plugin: row.owner.kind === "plugin" ? row.owner.plugin : "", skill: row.dir };
  const { scope, root } = row.where;
  return scope === "global" ? { root, name: row.dir } : { project: scope.project, root, name: row.dir };
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/; // skills checked out on Windows have CRLF

/** name and description from YAML frontmatter: plain, quoted or block (`>`, `|`) values. */
function frontmatter(text: string): { block: string; name?: string; description?: string } {
  const m = text.match(FRONTMATTER);
  if (!m) return { block: "" };
  const lines = m[1].split(/\r?\n/);
  const out: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^(name|description):\s*(.*)$/);
    if (!kv) continue;
    let value = kv[2].trim();
    if (/^[>|][+-]?$/.test(value)) {
      const body: string[] = [];
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || lines[i + 1] === "")) body.push(lines[++i].trim());
      value = body.join(value.startsWith("|") ? "\n" : " ").trim();
    } else if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    out[kv[1]] = value;
  }
  return { block: m[1], name: out.name, description: out.description };
}

type Entry = { scope: Scope; root: ReaderRoot | "plugin"; path: string; link?: string };
type Group = { file?: string; entries: Entry[]; plugin?: string; skill?: string };

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
const list = (dir: string) => { try { return readdirSync(dir).sort(); } catch { return []; } };

/**
 * The skills Claude loads from a plugin folder (`readFromFolder`, else
 * `installPath`): `skills/<name>/`, the manifest's `skills` paths (a skill
 * folder itself, or a folder of them), and a root SKILL.md when there are
 * neither. Nothing outside the plugin folder counts, even through a link.
 * A root skill is named by its frontmatter, else by the plugin, never by the
 * version folder, so its key holds across updates.
 */
export function skillDirs(record: Pick<PluginRecord, "id" | "installPath" | "readFromFolder">): PluginSkill[] {
  const folder = record.readFromFolder ?? record.installPath;
  let root: string;
  try { root = realpathSync(folder); } catch { return []; }
  let declared: string[] = [];
  try {
    const s = JSON.parse(readFileSync(join(folder, ".claude-plugin", "plugin.json"), "utf8")).skills;
    declared = (Array.isArray(s) ? s : [s]).filter((p): p is string => typeof p === "string");
  } catch {}
  const found = new Map<string, PluginSkill>(); // by real path: a folder declared twice is one skill
  const take = (path: string, own: boolean) => {
    if (!isFile(join(path, "SKILL.md"))) return;
    const real = realpathSync(path);
    const rel = relative(root, real);
    if (rel.startsWith("..") || isAbsolute(rel) || found.has(real)) return;
    const skill = rel === "" ? frontmatter(readFileSync(join(path, "SKILL.md"), "utf8")).name || record.id.split("@")[0] : basename(path);
    found.set(real, { skill, path, unit: own ? join(path, "SKILL.md") : path });
  };
  for (const dir of list(join(folder, "skills"))) take(join(folder, "skills", dir), false);
  for (const p of declared) {
    const dir = join(folder, p);
    if (isFile(join(dir, "SKILL.md"))) take(dir, true);
    else for (const sub of list(dir)) take(join(dir, sub), false);
  }
  if (!isDir(join(folder, "skills")) && !declared.length) take(folder, true);
  return [...found.values()];
}

const STRENGTH: Record<Confidence, number> = { probed: 3, documented: 2, unconfirmed: 1 };

function readersOf(entries: Entry[]): SkillRow["readers"] {
  const best = new Map<AgentId, Confidence>();
  for (const e of entries) {
    for (const [agent, reads] of Object.entries(READERS) as [AgentId, (typeof READERS)[AgentId]][]) {
      const c = e.root === "plugin" ? reads.plugins : (e.scope === "global" ? reads.user : reads.project)[e.root];
      if (c && (!best.has(agent) || STRENGTH[c] > STRENGTH[best.get(agent)!])) best.set(agent, c);
    }
  }
  return (Object.keys(READERS) as AgentId[]).filter((a) => best.has(a)).map((agent) => ({ agent, confidence: best.get(agent)! }));
}

export const sameScope = (a: Scope, b: Scope) => (a === "global" || b === "global" ? a === b : a.project === b.project);

/** Every skill any agent can see under `home`, plus thin rows for parked keys. */
export function scan(home: string, opts: ScanOptions = {}): SkillRow[] {
  const groups = new Map<string, Group>();
  const add = (identity: string, file: string | undefined, entry: Entry, plugin?: string, skill?: string) => {
    const g = groups.get(identity) ?? { file, entries: [], plugin, skill };
    g.entries.push(entry);
    groups.set(identity, g);
  };
  const pluginSkills = (record: Pick<PluginRecord, "id" | "installPath" | "readFromFolder">) => {
    for (const s of skillDirs(record)) add(realpathSync(s.path), join(s.path, "SKILL.md"), { scope: "global", root: "plugin", path: s.path }, record.id, s.skill);
  };
  const walk = (base: string, scope: Scope, roots: ReaderRoot[]) => {
    for (const root of roots) {
      const folder = join(base, ROOTS[root]);
      for (const dir of list(folder)) {
        const path = join(folder, dir);
        let real: string;
        try {
          real = realpathSync(path); // also when HOME or a root folder sits behind a link
        } catch {
          if (lstatSync(path).isSymbolicLink()) add(path, undefined, { scope, root, path, link: readlinkSync(path) }); // a dangling link
          continue;
        }
        const link = lstatSync(path).isSymbolicLink() ? real : undefined;
        const manifest = join(real, ".claude-plugin", "plugin.json");
        if (root === "claude" && scope === "global" && isFile(manifest)) {
          // A skills-dir plugin: Claude loads it as a plugin, not as one skill.
          let name = dir;
          try { name = JSON.parse(readFileSync(manifest, "utf8")).name || dir; } catch {}
          pluginSkills({ id: name, installPath: real });
          continue;
        }
        if (!isDir(real) || !isFile(join(real, "SKILL.md"))) continue;
        add(real, join(real, "SKILL.md"), { scope, root, path, ...(link ? { link } : {}) });
      }
    }
  };

  const keys = <T extends "user" | "project">(k: T) => [...new Set(Object.values(READERS).flatMap((r) => Object.keys(r[k])))] as ReaderRoot[];
  const userRoots = (Object.keys(ROOTS) as ReaderRoot[]).filter((r) => keys("user").includes(r));
  const projectRoots = (Object.keys(ROOTS) as ReaderRoot[]).filter((r) => keys("project").includes(r));
  walk(home, "global", userRoots);
  for (const project of opts.projects ?? []) walk(project, { project }, projectRoots);
  for (const p of (opts.plugins ?? NO_PLUGINS).installed()) if (p.enabled !== false) pluginSkills(p); // "unknown" may be loaded, so it is listed

  // The skills CLI installs a real folder in .agents; a link there, or a same-name folder elsewhere, is the user's own.
  const recordOf = (dir: string, where: Entry) =>
    where.root === CLI_ROOT && !where.link ? Object.entries(opts.installRecord ?? {}).find(([, rec]) => rec.dir === dir && sameScope(rec.scope, where.scope)) : undefined;
  const ownerOf = (dir: string, where: Entry, plugin?: string): Owner => {
    if (plugin) return { kind: "plugin", plugin };
    const hit = recordOf(dir, where);
    if (!hit) return { kind: "yours" };
    const ref = hit[0];
    const category = opts.selected?.[ref];
    const connector = opts.connected?.[ref];
    return category ? { kind: "category", category, ref } : connector ? { kind: "connector", connector } : { kind: "managed-unselected", ref };
  };
  /** behind for a managed skill whose pin moved; tracked for your own skill the global lockfile names a source for. */
  const updates = (row: SkillRow) => {
    const hit = recordOf(row.dir, row.where);
    const pin = hit && opts.pins?.[hit[0]];
    if (hit && pin && hit[1].ref && hit[1].ref !== pin) row.behind = { have: hit[1].ref, pin };
    const source = opts.tracked?.[row.dir];
    if (row.owner.kind === "yours" && row.where.root === CLI_ROOT && !row.where.link && row.where.scope === "global" && row.state !== "parked" && source) row.tracked = { source };
  };

  const rows: SkillRow[] = [];
  const byKey = new Map<string, SkillRow>(); // every entry's key, so a parked key matches a link to the skill too
  for (const g of groups.values()) {
    const where = g.entries.find((e) => !e.link) ?? g.entries[0];
    const dir = g.skill ?? basename(where.path);
    const fm = g.file ? frontmatter(readFileSync(g.file, "utf8")) : { block: "" };
    const bytes = Buffer.byteLength(fm.block, "utf8");
    const row: SkillRow = {
      id: "", name: fm.name || dir, dir, description: fm.description ?? "",
      bytes, tokens: Math.round(bytes / 4),
      where, owner: ownerOf(dir, where, g.plugin),
      readers: g.file ? readersOf(g.entries) : [],
      state: g.file ? "active" : "missing",
      duplicates: [], near: [],
    };
    row.id = idOf(keyOf(row));
    updates(row);
    rows.push(row);
    for (const e of g.entries) byKey.set(idOf(keyOf({ where: e, owner: row.owner, dir: g.skill ?? basename(e.path) })), row);
  }

  for (const key of opts.parked ?? []) {
    const id = idOf(key);
    const back = byKey.get(id);
    if (back) { back.state = "drifted"; continue; } // it came back (a plugin update, `skills update`); apply re-parks it
    const plugin = "plugin" in key;
    const dir = plugin ? key.skill : key.name;
    const scope: Scope = "project" in key ? { project: key.project } : "global";
    const path = plugin ? "" : join(scope === "global" ? home : scope.project, ROOTS[key.root], dir);
    const where: Entry = plugin ? { scope, root: "plugin", path } : { scope, root: key.root, path };
    const row: SkillRow = {
      id, name: dir, dir, description: "", bytes: 0, tokens: 0,
      where, owner: ownerOf(dir, where, plugin ? key.plugin : undefined),
      readers: [], state: "parked", duplicates: [], near: [],
    };
    updates(row);
    rows.push(row);
  }

  for (const r of rows) r.duplicates = rows.filter((o) => o !== r && o.name === r.name).map((o) => o.id);
  for (const [a, b, score] of nearPairs(rows)) {
    a.near.push({ id: b.id, score });
    b.near.push({ id: a.id, score });
  }
  return rows;
}

/** Word shingles: pairs of words, or single words for a one-word text. */
function shingles(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length < 2) return new Set(words);
  return new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`));
}

/** Jaccard similarity of description shingles at or above this flags a near-duplicate. */
const NEAR = 0.5;

/** Differently named rows whose descriptions say nearly the same thing. Advisory only. */
function nearPairs(rows: SkillRow[]): [SkillRow, SkillRow, number][] {
  const sets = rows.map((r) => shingles(r.description));
  const out: [SkillRow, SkillRow, number][] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (rows[i].name === rows[j].name || !sets[i].size || !sets[j].size) continue;
      let shared = 0;
      for (const s of sets[i]) if (sets[j].has(s)) shared++;
      const score = shared / (sets[i].size + sets[j].size - shared);
      if (score >= NEAR) out.push([rows[i], rows[j], Math.round(score * 100) / 100]);
    }
  }
  return out;
}

/**
 * What loads into every session: one entry per skill folder name, first in
 * scan order (Claude's folder before .agents), active rows only. Parked and
 * missing rows cost nothing.
 */
export function tokenBill(rows: SkillRow[]): { name: string; bytes: number }[] {
  const seen = new Set<string>();
  const bill: { name: string; bytes: number }[] = [];
  for (const r of rows) {
    if ((r.state !== "active" && r.state !== "drifted") || seen.has(r.dir)) continue;
    seen.add(r.dir);
    bill.push({ name: r.dir, bytes: r.bytes });
  }
  return bill.sort((a, b) => b.bytes - a.bytes);
}

/** `~/…` for paths under home, for display. */
export const tilde = (home: string, p: string) => (p === home || p.startsWith(home + "/") || p.startsWith(home + "\\") ? "~" + p.slice(home.length) : p);
