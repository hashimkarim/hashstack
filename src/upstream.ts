/**
 * The upstream list cache: every skill the pinned skills CLI finds in a
 * source at its pinned commit (`add <url> -l`), kept in
 * `~/.cache/hashstack/upstream/<owner>__<repo>@<sha>.json`. The key is a
 * commit, so an entry never expires. Reading never fetches: only
 * `cachedAvailable` runs the CLI, and it writes the cache only when the
 * listing parsed. Shapes: specs/stack/data.md ("Upstream list").
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMIT, offerOf, REPO, SKILL_NAME, type Manifest, type SkillRef } from "./manifest.ts";
import type { Runner } from "./run.ts";
import { listAvailable, type Listed } from "./skills-cli.ts";

export type UpstreamSkill = Listed & { curated: boolean };

function cachePath(home: string, repo: string, ref: string): string {
  if (!REPO.test(repo) || !COMMIT.test(ref)) throw new Error(`not a pinned GitHub source: ${repo}@${ref}`);
  return join(home, ".cache", "hashstack", "upstream", `${repo.replace("/", "__")}@${ref}.json`);
}

/** The cached listing, or undefined when it was never fetched (or can't be read, which counts the same). */
export function cached(home: string, repo: string, ref: string): Listed[] | undefined {
  const p = cachePath(home, repo, ref);
  if (!existsSync(p)) return undefined;
  try {
    const v = JSON.parse(readFileSync(p, "utf8"));
    return Array.isArray(v) && v.every((x) => typeof x?.name === "string" && typeof x?.description === "string") ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The listing from the cache, or fetched once with the skills CLI and cached. A failed fetch throws and caches nothing. */
export function cachedAvailable(home: string, repo: string, ref: string, run: Runner): Listed[] {
  const have = cached(home, repo, ref);
  if (have) return have;
  const listed = listAvailable(repo, ref, run);
  const p = cachePath(home, repo, ref);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.part`, JSON.stringify(listed, null, 2) + "\n");
  renameSync(`${p}.part`, p);
  return listed;
}

/** A ref whose name is in its skills-cli source's cached listing at the pin: a show-all pick. Never fetches. */
export function inListing(home: string, manifest: Manifest, ref: SkillRef): boolean {
  const hit = offerOf(manifest.sources, ref);
  return hit !== undefined && SKILL_NAME.test(hit.name) && (cached(home, hit.source.repo, hit.source.ref)?.some((l) => l.name === hit.name) ?? false);
}

/** A ref a person may pick: offered, or in its source's cached listing. An install record doesn't vouch for a new pick. */
export const isPickable = (home: string, manifest: Manifest, ref: SkillRef): boolean => offerOf(manifest.sources, ref)?.offer !== undefined || inListing(home, manifest, ref);
