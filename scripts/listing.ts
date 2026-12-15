/**
 * What the pinned skills CLI can install from a repo at a commit: its
 * `add <url> -l` output, run under a throwaway HOME, or a recording of it
 * (tests/fixtures/stack/upstream/<owner>_<repo>@<sha>.list.txt).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnRunner } from "../src/run.ts";
import { parseListing, rawListing as liveListing, type Listed } from "../src/skills-cli.ts";

export const recordingName = (repo: string, ref: string) => `${repo.replace("/", "_")}@${ref}.list.txt`;

/** The raw `-l` output, from a recording in `recorded` when given, else live. */
export function rawListing(repo: string, ref: string, recorded?: string): string {
  if (recorded) {
    const file = join(recorded, recordingName(repo, ref));
    if (!existsSync(file)) throw new Error(`no recording ${file}`);
    return readFileSync(file, "utf8");
  }
  const home = mkdtempSync(join(tmpdir(), "hs-list-"));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
    for (const k of ["XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete env[k];
    return liveListing(repo, ref, spawnRunner, { cwd: home, env, timeout: 5 * 60_000 });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export const listing = (repo: string, ref: string, recorded?: string): Listed[] => parseListing(rawListing(repo, ref, recorded));
