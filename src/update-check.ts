/**
 * `update --check`: whether a newer hashstack exists. It asks external tools
 * through the Runner, git for a clone and npm for an installed package, so
 * hashstack itself opens no connection; it writes nothing, and runs only when
 * a person asks (D22). Shapes: specs/panel/data.md, "Read commands added in
 * slice 08".
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { UpdateCheck } from "./contract.ts";
import type { Runner } from "./run.ts";

/** How long one tool may take, in milliseconds. */
const LIMIT = 20_000;
const SHA = /^[0-9a-f]{40}$/;
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

/** Numeric x.y.z order; anything after the patch number is ignored. */
const parts = (v: string) => VERSION.exec(v)!.slice(1, 4).map(Number);
const newerThan = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
};

/**
 * A clone compares `origin`'s HEAD with its own: newer only when that commit
 * isn't in the local history yet, so a checkout ahead of origin is up to date.
 * A package compares npm's latest version with its own package.json.
 * Failures say which tool failed, never what it printed.
 */
export function checkForUpdate(root: string, run: Runner, env: NodeJS.ProcessEnv = process.env): UpdateCheck {
  if (existsSync(join(root, ".git"))) {
    // In the checkout as the working directory, never as an argument (the Runner uses a shell on Windows). No prompt for credentials: a check that would ask fails instead.
    const git = (...args: string[]) => run("git", args, { cwd: root, timeout: LIMIT, env: { ...env, GIT_TERMINAL_PROMPT: "0" } });
    const head = git("rev-parse", "HEAD");
    const have = head.stdout.trim();
    if (head.code !== 0 || !SHA.test(have)) return { install: "clone", have, latest: null, newer: false, why: "git couldn't read this checkout's commit" };
    const remote = git("ls-remote", "origin", "HEAD");
    const latest = remote.stdout.trim().split(/\s/)[0];
    if (remote.code !== 0 || !SHA.test(latest)) return { install: "clone", have, latest: null, newer: false, why: "git ls-remote origin HEAD failed (offline, or no origin)" };
    const known = latest === have || git("merge-base", "--is-ancestor", latest, "HEAD").code === 0;
    return { install: "clone", have, latest, newer: !known, why: null };
  }
  const have = String(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
  const r = run("npm", ["view", "hashstack", "version"], { timeout: LIMIT, env });
  const latest = r.stdout.trim();
  if (r.code !== 0 || !VERSION.test(latest) || !VERSION.test(have)) return { install: "package", have, latest: null, newer: false, why: "npm view hashstack version failed (offline, or npm isn't installed)" };
  return { install: "package", have, latest, newer: newerThan(latest, have), why: null };
}
