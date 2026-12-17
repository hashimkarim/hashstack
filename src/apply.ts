/**
 * Runs plan steps through the adapters, holding the writer lock. It stops at
 * the first failure and reports what is left; the desired state was saved
 * before, so planning and applying again finishes the job.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { forget, record } from "./install-record.ts";
import type { PluginPort } from "./inventory.ts";
import { folderOf, type SkillRef } from "./manifest.ts";
import { acquireLock } from "./lock.ts";
import { disable, enable, swap } from "./disable.ts";
import type { DisableKey, Op } from "./contract.ts";
import { setEnabled } from "./plugins.ts";
import type { Runner } from "./run.ts";
import { install, skillsRoot, type Installed } from "./skills-cli.ts";

export type InstallOp = Extract<Op, { op: "install" }>;
export type Adapters = {
  /** Takes the writer lock and returns its release. */
  lock(command: string): () => void;
  enable(disabledId: string): void;
  disable(key: DisableKey): void;
  swap(disabledId: string, out: SkillRef): void;
  install(op: InstallOp): void;
  plugin(id: string, enabled: boolean): void;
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
  };
}
