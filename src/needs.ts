/**
 * Needs met: whether each source's requirements hold on this computer
 * (specs/panel/data.md, "Needs"), from the PATH it is given and the
 * manifest's own version probes. The one PATH owner: agent detection
 * (src/agents.ts) looks programs up through `locate()` here too.
 *
 * Only PATH is read. A requirement that names an env var or a secret is
 * "by-hand": its label and docs are shown, its value never looked at. A
 * probe starts only the program `locate()` found, with the manifest's args.
 */
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join, relative, resolve } from "node:path";
import type { NeedResult } from "./contract.ts";
import { isInstallable, managerOf, type Requirement, type Source } from "./manifest.ts";
import { viaShell, type Runner } from "./run.ts";
import { lowerArticle, WORDS } from "./words.ts";

/** How long a version probe may run before it counts as no answer. */
const PROBE_TIMEOUT_MS = 5000;
/** The first `x.y[.z]` a probe prints. */
const VERSION = /(\d+)\.(\d+)(?:\.(\d+))?/;

/** The PATH in an environment, whatever its key's case (Windows writes `Path`). */
export function pathOf(env: NodeJS.ProcessEnv): string {
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  return (key && env[key]) || "";
}

const isWindows = process.platform === "win32";
// On Windows a program is found by extension; npm's extensionless sh script next to a .cmd can't run there.
const EXTENSIONS = isWindows ? [".exe", ".cmd", ".bat", ".com"] : [""];

function isProgram(p: string): boolean {
  try {
    if (!statSync(p).isFile()) return false;
    if (!isWindows) accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The program's path on `path` (by default this process's PATH), or null. Starts nothing. */
export function locate(bin: string, path = pathOf(process.env)): string | null {
  for (const raw of path.split(delimiter)) {
    const dir = raw.replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const ext of EXTENSIONS) if (isProgram(join(dir, bin + ext))) return join(dir, bin + ext);
  }
  return null;
}

/** Other names a program goes by on a platform: Python's Windows installer puts `python` on PATH, not `python3`. */
export function namesOf(bin: string, platform: NodeJS.Platform = process.platform): string[] {
  return platform === "win32" && bin === "python3" ? [bin, "python"] : [bin];
}

/**
 * Whether PATH looks like a desktop default, which may miss tools a terminal
 * finds: no entry is inside the home folder (B05a3-2).
 */
export function looksLikeDesktopPath(path: string, home: string): boolean {
  const h = resolve(home);
  return !path.split(delimiter).some((entry) => {
    if (!entry) return false;
    const rel = relative(h, resolve(entry));
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });
}

/** Compares `x[.y[.z]]` versions part by part as numbers: below zero when `a` is older. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** What a check finds, before its sentence. */
type Checked = Omit<NeedResult, "installs" | "line">;

/**
 * Every requirement of every source, in source order. `locate` finds a
 * program on PATH; `run` starts a version probe; `at` is the PATH `locate`
 * walks and the home folder, for the desktop-PATH check.
 */
export function needs(sources: Record<string, Source>, locate: (bin: string) => string | null, run: Runner, at: { path: string; home: string }): NeedResult[] {
  const desktop = looksLikeDesktopPath(at.path, at.home);
  const probes = new Map<string, string | null>();
  /** The version a probe printed, or null: it failed, timed out or printed none. Each distinct probe runs once. */
  const probe = (path: string, args: string[]): string | null => {
    const key = [path, ...args].join("\0");
    if (!probes.has(key)) {
      const r = run(viaShell ? `"${path}"` : path, args, { timeout: PROBE_TIMEOUT_MS });
      const m = r.code === 0 ? VERSION.exec(`${r.stdout}\n${r.stderr}`) : null;
      probes.set(key, m ? m[0] : null);
    }
    return probes.get(key)!;
  };
  const find = (bin: string) => {
    for (const name of namesOf(bin)) {
      const path = locate(name);
      if (path) return { bin: name, path };
    }
    return null;
  };

  const check = (source: string, r: Requirement): Checked => {
    const base = { source, label: r.label, docs: r.docs ?? null };
    const cantCheck = (why: string = WORDS.need.cantCheck, found?: NeedResult["found"]): Checked => ({ ...base, state: "cantCheck", ...(found && { found }), why });
    if (r.check === undefined || r.check === "by-hand") return cantCheck();
    const located = r.check.bin.map(find);
    if (located.some((l) => l === null)) return desktop ? cantCheck(WORDS.need.desktopPath) : { ...base, state: "notFound" };
    const first = located[0]!;
    const v = r.check.version;
    if (!v) return { ...base, state: "met", found: first };
    const version = probe(first.path, v.args);
    if (version === null) return cantCheck(WORDS.need.cantCheck, first);
    const found = { ...first, version };
    // Too old: a terminal's PATH may find a newer copy a desktop PATH misses (B05a3-2).
    if (compareVersions(version, v.min) < 0) return desktop ? cantCheck(WORDS.need.desktopPath, found) : { ...base, state: "notFound", found, why: WORDS.attention.needMissing.detail({ version, min: v.min }) };
    return { ...base, state: "met", found };
  };

  /** The check, whether apply installs it, and the sentence that says both. */
  const result = (source: string, r: Requirement): NeedResult => {
    const n = check(source, r);
    const manager = n.state === "notFound" && isInstallable(r) ? managerOf(r.install) : undefined;
    const installs = manager !== undefined && locate(manager) !== null;
    const label = lowerArticle(r.label);
    const L = WORDS.needLine;
    const line =
      n.state === "met" ? L.met(label)
      : installs ? L.installs(label)
      : n.state === "cantCheck" ? (n.why === WORDS.need.desktopPath ? L.desktopPath(label) : L.cantCheck(label))
      : `${n.found?.version ? L.tooOld(label, n.found.version) : L.notFound(label)}${manager ? `. ${WORDS.attention.needMissing.needsManager(manager)}` : ""}`;
    return { ...n, installs, line };
  };

  return Object.entries(sources).flatMap(([id, s]) => (s.requires ?? []).map((r) => result(id, r)));
}
