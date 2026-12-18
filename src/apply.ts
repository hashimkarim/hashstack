/**
 * Runs plan steps through the adapters, holding the writer lock. It stops at
 * the first failure and reports what is left; the desired state was saved
 * before, so planning and applying again finishes the job.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { forget, record } from "./install-record.ts";
import type { PluginPort } from "./inventory.ts";
import { folderOf, managerOf, type SkillRef, type Source } from "./manifest.ts";
import { acquireLock } from "./lock.ts";
import { disable, enable, swap } from "./disable.ts";
import type { DisableKey, Op } from "./contract.ts";
import { setEnabled } from "./plugins.ts";
import { locate, needs, pathOf } from "./needs.ts";
import { viaShell, type Runner } from "./run.ts";
import { install, skillsRoot, type Installed } from "./skills-cli.ts";
import { WORDS } from "./words.ts";

export type InstallOp = Extract<Op, { op: "install" }>;
export type ToolOp = Extract<Op, { op: "tool" }>;
export type Adapters = {
  /** Takes the writer lock and returns its release. */
  lock(command: string): () => void;
  enable(disabledId: string): void;
  disable(key: DisableKey): void;
  swap(disabledId: string, out: SkillRef): void;
  install(op: InstallOp): void;
  plugin(id: string, enabled: boolean): void;
  tool(op: ToolOp): void;
};
export type Result = { done: Op[]; failed?: { op: Op; error: string }; remaining: Op[] };

/** `stream` hears of each step as it starts. A dry run takes no lock and changes nothing. */
export function apply(ops: Op[], adapters: Adapters, opts: { dryRun?: boolean; stream?: (op: Op) => void } = {}): Result {
  if (opts.dryRun) return { done: [], remaining: [...ops] };
  const release = adapters.lock("stack apply");
  const done: Op[] = [];
  try {
    for (const [i, op] of ops.entries()) {
      opts.stream?.(op);
      try {
        if (op.op === "enable") adapters.enable(op.disabledId);
        else if (op.op === "disable") adapters.disable(op.key);
        else if (op.op === "swap") adapters.swap(op.disabledId, op.out);
        else if (op.op === "install") adapters.install(op);
        else if (op.op === "plugin") adapters.plugin(op.id, op.enabled);
        else if (op.op === "tool") adapters.tool(op);
        // A manual step is only printed.
      } catch (e) {
        return { done, failed: { op, error: (e as Error).message }, remaining: ops.slice(i + 1) };
      }
      done.push(op);
    }
    return { done, remaining: [] };
  } finally {
    release();
  }
}

/**
 * The real adapters. An install is recorded before the skills CLI runs, so a
 * process killed after the folder lands still owns it; the record then gets
 * the folder that actually appeared, and a failed install forgets the
 * skills that didn't land.
 */
export function adapters(home: string, env: NodeJS.ProcessEnv, run: Runner, plugins: PluginPort, opts: { stream?: boolean } = {}): Adapters {
  return {
    lock: (command) => acquireLock(home, command),
    enable: (disabledId) => { enable(home, disabledId, env, { plugins }); },
    disable: (key) => { disable(home, key, env, { plugins }); },
    swap: (disabledId, out) => { swap(home, disabledId, out, env, { plugins }); },
    install: (op) => {
      const at = new Date().toISOString();
      const entry = (dir: string) => ({ repo: op.repo, ref: op.ref, dir, scope: op.scope, installedAt: at });
      op.refs.forEach((ref, i) => record(home, ref, entry(folderOf(op.names[i]))));
      let landed: Installed[];
      try {
        landed = install(home, { repo: op.repo, ref: op.ref, names: op.names, scope: op.scope }, run, env, opts);
      } catch (e) {
        op.refs.forEach((ref, i) => { if (!existsSync(join(skillsRoot(home, op.scope), folderOf(op.names[i]), "SKILL.md"))) forget(home, ref, op.scope); });
        throw e;
      }
      for (const l of landed) record(home, op.refs[op.names.indexOf(l.name)], entry(l.dir));
    },
    plugin: (id, enabled) => { setEnabled(id, enabled, run); },
    tool: (op) => { installTool(home, env, run, op, opts); },
  };
}

/** The last lines a program wrote to stderr, for its failure. */
const tail = (text: string) => text.trim().split(/\r?\n/).slice(-5).join("\n");

/**
 * Installs a program by its recipe (specs/requirement-installs.md): the
 * package manager found on PATH, with structured arguments, then each
 * `then` with the installed program, then the need is checked again. The
 * install's output is captured, so a failure can say why; nothing is ever
 * retried with elevation.
 */
function installTool(home: string, env: NodeJS.ProcessEnv, run: Runner, op: ToolOp, opts: { stream?: boolean }) {
  const { install, check, docs } = op.requirement;
  const path = pathOf(env);
  const start = (program: string) => (viaShell ? `"${program}"` : program);
  const manager = managerOf(install);
  const exe = locate(manager, path);
  if (!exe) throw new Error(WORDS.tool.noManager(manager));
  const args = "npm" in install ? ["install", "-g", `${install.npm}@${install.version}`] : ["tool", "install", `${install.uv}==${install.version}`];
  const r = run(start(exe), args, { env });
  if (r.code !== 0) throw new Error(manager === "npm" && /\bEACCES\b/.test(r.stderr) ? WORDS.tool.npmAccess : WORDS.tool.failed(`${manager} ${args.join(" ")}`, r.code, tail(r.stderr)));
  const bin = check.bin[0];
  const program = locate(bin, path);
  if (!program) throw new Error(WORDS.tool.notOnPath(bin, docs));
  for (const then of "then" in install ? install.then ?? [] : []) {
    const t = run(start(program), then, { env, stream: opts.stream });
    if (t.code !== 0) throw new Error(WORDS.tool.failed(`${bin} ${then.join(" ")}`, t.code, tail(t.stderr)));
  }
  // needs() reads only a source's requirements.
  const [need] = needs({ [op.source]: { requires: [op.requirement] } as Source }, (b) => locate(b, path), run, { path, home });
  if (need.state !== "met") throw new Error(need.found ? (need.why ?? WORDS.need.cantCheck) : WORDS.tool.notOnPath(bin, docs));
}
