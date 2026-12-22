/**
 * Skills a custom folder gets as copies of what is on this computer, because
 * nothing pins them: your own skills, and those inside Claude plugins
 * (specs/folders, "Asking for more"). Only with a person's yes.
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { folderOf } from "./manifest.ts";
import { canonical } from "./store.ts";
import { createHash } from "node:crypto";

/** What a person may add to a folder: their own skills, connected apps' skills, Claude plugins' skills. In this order everywhere. */
export const INCLUDES = ["own", "apps", "plugins"] as const;
export type Include = (typeof INCLUDES)[number];
export const isInclude = (v: unknown): v is Include => (INCLUDES as readonly unknown[]).includes(v);

/** `from`: "own", or the plugin's id. `sha256` covers every file's path, size and content. */
export type Copied = { name: string; folder: string; from: string; sha256: string; path: string; files: string[] };
/** A skill's folder on this computer. */
export type Found = { name: string; from: string; path: string; description: string };

const MAX_FILES = 2000;
const MAX_BYTES = 32 * 1024 * 1024;
/** Never copied: what a tool made, and files that usually hold secrets. */
const skipped = (name: string) => [".git", "node_modules", "__pycache__", ".DS_Store", ".env"].includes(name) || name.startsWith(".env.");
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** The files a copy takes, sorted. Throws with the reason a skill can't be copied. */
function listing(root: string): { path: string; sha256: string; bytes: number }[] {
  const out: { path: string; sha256: string; bytes: number }[] = [];
  let bytes = 0;
  const walk = (at: string, rel: string) => {
    for (const name of readdirSync(at)) {
      if (skipped(name)) continue;
      const [p, r] = [join(at, name), rel ? `${rel}/${name}` : name];
      const st = lstatSync(p);
      if (st.isDirectory()) { walk(p, r); continue; }
      if (!st.isFile()) throw new Error(`${r} in it is a link or something else that isn't a plain file`);
      bytes += st.size;
      if (out.length === MAX_FILES || bytes > MAX_BYTES) throw new Error("it has more than 2,000 files or 32 MiB");
      out.push({ path: r, sha256: sha256(readFileSync(p)), bytes: st.size });
    }
  };
  walk(root, "");
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** What copying `s` takes, or why it can't be. `claimed` holds the folders already in use, and gets this one. */
export function copyOfSkill(s: Found, claimed: Map<string, string>): Copied | string {
  const folder = folderOf(s.name);
  if (/^\.*$/.test(folder) || folder.length > 64) return "its name can't be used for a folder";
  if (claimed.has(folder)) return `uses the same folder as ${claimed.get(folder)}`;
  if (!s.description.trim()) return "its SKILL.md has no description, so an agent couldn't tell when to use it";
  try {
    const path = realpathSync(s.path);
    const files = listing(path);
    claimed.set(folder, s.name);
    return { name: s.name, folder, from: s.from, sha256: sha256(canonical(files)), path, files: files.map((f) => f.path) };
  } catch (e) {
    return (e as Error).message;
  }
}

/** Writes the copies to `<to>/skills/`, private to this user. Returns the paths, from `to`, of the executable ones. */
export function writeCopies(to: string, copied: Copied[]): string[] {
  const executable: string[] = [];
  for (const c of copied) for (const f of c.files) {
    const [from, rel] = [join(c.path, f), `skills/${c.folder}/${f}`];
    const st = lstatSync(from);
    if (!st.isFile()) throw new Error(`${from} changed while it was being copied; try again`);
    mkdirSync(dirname(join(to, rel)), { recursive: true, mode: 0o700 });
    const runs = process.platform !== "win32" && (st.mode & 0o100) !== 0;
    writeFileSync(join(to, rel), readFileSync(from), { mode: 0o600 });
    chmodSync(join(to, rel), runs ? 0o700 : 0o600);
    if (runs) executable.push(rel);
  }
  return executable;
}
/** How the copies are listed in hashstack.json or manifest.json. */
export const copiesJson = (copied: Copied[]) => copied.map(({ name, folder, from, sha256 }) => ({ name, folder, from, sha256 }));
