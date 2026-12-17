/**
 * The only network requests hashstack makes itself: a SKILL.md at a pinned
 * commit from raw.githubusercontent.com, and for skills outside the curated
 * offers the GitHub tree at that commit. Every URL is checked against those
 * two shapes before a socket opens; no auth, no redirects, a time limit.
 * Tests point the base at a loopback server with HASHSTACK_FETCH_BASE,
 * which accepts loopback only. Shapes: specs/panel/data.md "Fetching".
 */
import { COMMIT, REPO, SKILL_PATH } from "./manifest.ts";

export type Fetched = { status: number; type: string; text: string };
/** The port describe.ts fetches through; tests pass a fake. */
export type Fetcher = (url: string) => Promise<Fetched>;

const RAW = "https://raw.githubusercontent.com/";
const TREES = "https://api.github.com/repos/";
const TIMEOUT_MS = 15_000;

export const rawUrl = (repo: string, commit: string, path: string) => `${RAW}${repo}/${commit}/${path}`;
export const treeUrl = (repo: string, commit: string) => `${TREES}${repo}/git/trees/${commit}?recursive=1`;

/** A repo whose owner and name are real segments, not `.` or `..`. */
const repoOk = (repo: string) => REPO.test(repo) && repo.split("/").every((s) => s !== "." && s !== "..");

/** Whether `url` is one of the two shapes hashstack may fetch. */
export function allowed(url: string): boolean {
  if (url.startsWith(RAW)) {
    const m = url.slice(RAW.length).match(/^([^/]+\/[^/]+)\/([^/]+)\/(.+)$/);
    return Boolean(m && repoOk(m[1]) && COMMIT.test(m[2]) && SKILL_PATH.test(m[3]));
  }
  if (url.startsWith(TREES)) {
    const m = url.slice(TREES.length).match(/^([^/]+\/[^/]+)\/git\/trees\/([^/?]+)\?recursive=1$/);
    return Boolean(m && repoOk(m[1]) && COMMIT.test(m[2]));
  }
  return false;
}

const LOOPBACK = new Set(["127.0.0.1", "[::1]"]);

/** The HASHSTACK_FETCH_BASE origin, refused unless it is plain http on a loopback address. */
export function loopbackBase(base: string): string {
  let u: URL | undefined;
  try { u = new URL(base); } catch {}
  if (!u || u.protocol !== "http:" || !LOOPBACK.has(u.hostname) || u.username || u.password || u.pathname !== "/" || u.search || u.hash) {
    throw new Error("HASHSTACK_FETCH_BASE must be http://127.0.0.1:<port> or http://[::1]:<port> (loopback only)");
  }
  return u.origin;
}

/** The real fetcher, or with HASHSTACK_FETCH_BASE set, one that sends the same paths to that loopback origin. */
export function fetcher(env: NodeJS.ProcessEnv = process.env): Fetcher {
  const base = env.HASHSTACK_FETCH_BASE ? loopbackBase(env.HASHSTACK_FETCH_BASE) : undefined;
  return async (url) => {
    if (!allowed(url)) throw new Error(`not a URL hashstack fetches: ${url}`);
    const target = base ? base + url.slice(url.indexOf("/", "https://".length)) : url;
    const res = await fetch(target, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "hashstack", accept: url.startsWith(TREES) ? "application/vnd.github+json" : "text/plain" },
    });
    return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() };
  };
}
