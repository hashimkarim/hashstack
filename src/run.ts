/**
 * The Runner port: how adapters start other programs. Production spawns
 * them; tests pass their own environment (a temp HOME) or a stand-in.
 */
import { spawnSync } from "node:child_process";
import { delimiter, dirname } from "node:path";

export type RunResult = { code: number; stdout: string; stderr: string };
/** `stream`: the child writes straight to this terminal, and stdout/stderr come back empty. `timeout`: milliseconds before the child is killed. */
export type RunOpts = { cwd?: string; env?: NodeJS.ProcessEnv; stream?: boolean; timeout?: number };
export type Runner = (cmd: string, args: string[], opts?: RunOpts) => RunResult;

// npx (and an npm-installed claude) are .cmd shims on Windows, which Node
// starts only through a shell. Every argument passed this way comes from the
// curated manifest or is checked by its adapter first (SKILL_NAME, commit and
// repo patterns), never raw input.
export const viaShell = process.platform === "win32";

/**
 * `env` with this Node's folder first on PATH: an app may run the CLI on a
 * newer Node than the system one, and npx would otherwise start the skills
 * CLI on the old one.
 */
export function withOwnNodeFirst(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  return { ...env, [key]: dirname(process.execPath) + delimiter + (env[key] ?? "") };
}

export const spawnRunner: Runner = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd, env: withOwnNodeFirst(opts.env), shell: viaShell, encoding: "utf8",
    stdio: opts.stream ? "inherit" : "pipe", timeout: opts.timeout,
  });
  if (r.error) return { code: 127, stdout: "", stderr: r.error.message };
  return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};
