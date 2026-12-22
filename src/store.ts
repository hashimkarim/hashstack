/**
 * hashstack's own files: where they live (`configDir`), reading and writing
 * them as JSON, and the timestamp ids backups are named by. A syntax error
 * names only the file: the parser's own message quotes the file's text, and
 * that can travel to the panel in a notice or an error.
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** `~/.config/hashstack`: config, the install record, disabled skills, backups, profiles and the writer lock. */
export const configDir = (home: string) => join(home, ".config", "hashstack");

/** Parses a JSON file hashstack reads; `where` names it in the error. */
export function parseJson(text: string, where: string): any {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${where}: not valid JSON`);
  }
}

/** Writes `text` through a `.part` file and a rename, so a crash never leaves half a file. */
export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.part`, text);
  renameSync(`${path}.part`, path);
}

/** JSON with every object's keys sorted, so one value hashes the same however its keys were ordered. */
export const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v) ?? "null";

/** Writes `value` as indented JSON with a final newline, atomically (writeText). */
export const writeJson = (path: string, value: unknown): void => writeText(path, JSON.stringify(value, null, 2) + "\n");

/** A timestamp id (`2026-12-15T10-00-00-000Z`, plus `suffix`) that no entry in `dir` has yet. */
export function stampId(dir: string, suffix = ""): string {
  const at = (ms: number) => `${new Date(ms).toISOString().replace(/[:.]/g, "-")}${suffix}`;
  let id = at(Date.now());
  while (existsSync(join(dir, id))) id = at(Date.now() + 1);
  return id;
}
