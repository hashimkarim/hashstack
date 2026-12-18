/**
 * The writer lock: one hashstack process at a time changes skills, config or
 * profiles, whether it was started from a terminal or the panel. A lock left
 * by a process that died is reported, never taken over silently; one that
 * names no holder yet is busy, since its holder may be writing it.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { configDir } from "./store.ts";

export const lockPath = (home: string) => join(configDir(home), "writer.lock");
type Holder = { pid: number; command: string; startedAt: string };

let taken = false;
/** Whether this process took the writer lock at some point: it may have changed skills, config or profiles (src/live.ts stamps then). */
export const lockTaken = () => taken;

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

/** Takes the lock for `command` and returns the function that releases it; throws if another process holds it. */
export function acquireLock(home: string, command: string): () => void {
  const path = lockPath(home);
  mkdirSync(configDir(home), { recursive: true });
  let fd: number;
  try {
    fd = openSync(path, "wx");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    let h: Partial<Holder> = {};
    try {
      h = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      // The holder writes its pid just after creating the file, so a lock without one is most likely being written now.
      throw new Error(`busy: another hashstack is starting to write (${path} names no holder yet). If no hashstack is running, delete ${path} and retry.`);
    }
    const who = `${h.command ?? "unknown command"} (pid ${h.pid ?? "?"}, since ${h.startedAt ?? "?"})`;
    if (typeof h.pid === "number" && alive(h.pid)) throw new Error(`busy: another hashstack is writing: ${who}`);
    throw new Error(`a hashstack writer lock was left behind by ${who}, which is no longer running. If no hashstack is running, delete ${path} and retry.`);
  }
  const me: Holder = { pid: process.pid, command, startedAt: new Date().toISOString() };
  writeSync(fd, JSON.stringify(me) + "\n");
  closeSync(fd);
  taken = true;
  return () => {
    try { if (JSON.parse(readFileSync(path, "utf8")).pid === me.pid) unlinkSync(path); } catch {}
  };
}
