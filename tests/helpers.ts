// Test isolation. Every test that runs the CLI, the skills CLI or an agent
// does it under a temp HOME through isolatedEnv(), so nothing can reach the
// real profile, and through fakeBin() when it needs npx or claude.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnRunner, type Runner } from "../src/run.ts";

// Every temp folder a test process makes, and every child's, lands under one
// folder that goes when the process ends. The suite makes thousands per run.
const SHARED_TMP = tmpdir();
const RUN_TMP = mkdtempSync(join(SHARED_TMP, "hs-run-"));
for (const k of ["TMPDIR", "TEMP", "TMP"]) process.env[k] = RUN_TMP;
process.on("exit", () => {
  try { rmSync(RUN_TMP, { recursive: true, force: true, maxRetries: 3 }); }
  catch { /* a child still holds a file (Windows); never turn a pass into a failure */ }
});

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The command line under test: src/cli.ts, or the Rust binary HASHSTACK_TEST_BIN names (specs/rust-cli/README.md). */
export const RUST = process.env.HASHSTACK_TEST_BIN;
export const CLI = RUST ? join(ROOT, "tests", "rust-cli.mjs") : join(ROOT, "src", "cli.ts");
/** What Node runs as an agent's live-sync hook, and the command `hook install` writes for it. */
export const hookArgs = (agent: string) => (RUST ? [CLI, `hashstack-hook.${agent}`] : [join(ROOT, "src", "hashstack-hook.ts"), agent]);
export const hookCommand = (agent: string) => {
  const run = RUST ? `"${RUST.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" hashstack-hook\\.${agent}` : `".+" ".+hashstack-hook\\.ts" ${agent}`;
  return new RegExp(`^${run}${process.platform === "win32" ? "" : " 2>/dev/null \\|\\| true"}$`);
};
/** The command line of the package in `root`: what Node runs, and the environment that points it there. */
export const cliOf = (root: string): { cli: string; env: NodeJS.ProcessEnv } => (RUST ? { cli: CLI, env: { HASHSTACK_ROOT: root } } : { cli: join(root, "src", "cli.ts"), env: {} });

/**
 * The panel server, quiet and without a browser: startUi() in this process, or
 * the binary's own `ui`. Either inherits this process's environment as it is now.
 */
export async function startPanel(): Promise<{ server: { close(): unknown; address(): unknown }; url: string; token: string; port: number }> {
  if (!RUST) return (await import("../src/ui.ts")).startUi({ open: false, quiet: true });
  const child = spawn(process.execPath, [CLI, "ui", "--no-open", "--exit-with-stdin"], { stdio: ["pipe", "pipe", "inherit"] });
  const url = await new Promise<string>((done, fail) => {
    let out = "";
    child.stdout.on("data", (b) => { out += b; const m = out.match(/hashstack ui: (\S+)\n/); if (m) done(m[1]); });
    child.on("exit", (code) => fail(new Error(`the panel server exited early (${code}): ${out}`)));
  });
  const { port, hash } = new URL(url);
  return { server: { close: () => child.kill(), address: () => listening(Number(port)) }, url, token: hash.slice("#t=".length), port: Number(port) };
}
/** The one address a port listens on, from the kernel (Linux). */
function listening(port: number) {
  const rows = ["tcp", "tcp6"].flatMap((f) => readFileSync(`/proc/net/${f}`, "utf8").trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)));
  const found = rows.filter((r) => r[3] === "0A" && parseInt(r[1].split(":")[1], 16) === port).map((r) => r[1].split(":")[0]);
  assert.equal(found.length, 1, `listeners on ${port}`);
  return { address: Buffer.from(found[0], "hex").reverse().join(".") };
}
export const FIXTURES = join(ROOT, "tests", "fixtures");

// Variables that point a tool somewhere other than HOME. Each is set in a
// normal desktop session or by an agent, and each would let a test read or
// write the real profile: the skills CLI keeps its lock under
// $XDG_STATE_HOME, Claude Code honours CLAUDE_CONFIG_DIR, Codex CODEX_HOME.
const ESCAPES = ["XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "CLAUDE_CODE_PLUGIN_CACHE_DIR"];

const pathKey = (env: NodeJS.ProcessEnv) => Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";

/** The suite's network guard (tests/fixtures/net-guard.mjs): a non-loopback socket throws. */
export const NET_GUARD = pathToFileURL(join(FIXTURES, "net-guard.mjs")).href;
/** Where src/fetch.ts goes under test: loopback port 9, which fetch refuses to open, so an uncached read is always unavailable. */
export const NO_FETCH = "http://127.0.0.1:9";

/**
 * A complete environment for a child process whose home is `home`.
 * Node's homedir() reads HOME on Unix but USERPROFILE on Windows: both are set.
 * Every Node process under it loads the network guard, and src/fetch.ts
 * fetches from a dead loopback port (a test that serves SKILL.md sets its
 * own HASHSTACK_FETCH_BASE).
 * `path.only` replaces PATH (a bare PATH keeps real agents out of sight);
 * `path.prepend` puts folders in front of it.
 */
export function isolatedEnv(home: string, path: { only?: string; prepend?: string } = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: home, USERPROFILE: home,
    HASHSTACK_FETCH_BASE: NO_FETCH,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${NET_GUARD}`.trim(),
  };
  for (const k of ESCAPES) delete env[k];
  const key = pathKey(env);
  if (path.only !== undefined) env[key] = path.only;
  if (path.prepend) env[key] = path.prepend + delimiter + (env[key] ?? "");
  return env;
}

/** A fresh temp HOME, optionally a copy of tests/fixtures/stack/homes/<scenario>. */
export function tempHome(scenario?: string): string {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  if (scenario) cpSync(join(FIXTURES, "stack", "homes", scenario), home, { recursive: true });
  return home;
}

// One copy of this Node per Node version, shared by test runs. The CLI runs
// npx from beside its own Node (withOwnNodeFirst), so a fake npx can only win
// by sitting beside a copy of Node, never by being first on PATH.
function nodeCopy(): string {
  const dir = join(SHARED_TMP, `hashstack-test-node-${process.version}-${statSync(process.execPath).size}`);
  const node = join(dir, basename(process.execPath));
  if (!existsSync(node)) {
    mkdirSync(dir, { recursive: true });
    const part = `${node}.${process.pid}.part`;
    copyFileSync(process.execPath, part);
    renameSync(part, node); // atomic, so parallel test files never run a half-copied binary
  }
  return node;
}

/**
 * A folder holding a copy of this Node and the named fake programs
 * (tests/fixtures/bin/<name>.mjs), each run by that Node. Run the CLI with
 * `node`, and put `dir` first on PATH for programs the CLI finds by PATH
 * (claude). The fakes log every call to $HASHSTACK_FAKE_LOG.
 */
export function fakeBin(names: string[] = ["npx", "claude"]): { dir: string; node: string } {
  const dir = mkdtempSync(join(tmpdir(), "hs-bin-"));
  const node = join(dir, basename(process.execPath));
  // A hard link costs nothing; Node reports the linked path as its own.
  try { linkSync(nodeCopy(), node); } catch { copyFileSync(nodeCopy(), node); }
  for (const name of names) {
    const script = join(FIXTURES, "bin", `${name}.mjs`);
    if (process.platform === "win32") writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0${basename(node)}" "${script}" %*\r\n`);
    else writeFileSync(join(dir, name), `#!/bin/sh\nexec "$(dirname "$0")/${basename(node)}" "${script}" "$@"\n`, { mode: 0o755 });
  }
  return { dir, node };
}

/**
 * A Runner for in-process tests: the fake npx from fakeBin(), run under a
 * temp HOME. `log` collects every call (HASHSTACK_FAKE_LOG).
 */
export function fakeRunner(home: string, log = join(home, "fake.log")): Runner {
  const { dir } = fakeBin(["npx"]);
  const npx = join(dir, process.platform === "win32" ? "npx.cmd" : "npx");
  return (cmd, args, opts = {}) => spawnRunner(cmd === "npx" ? npx : cmd, args, { ...opts, env: { ...isolatedEnv(home), HASHSTACK_FAKE_LOG: log } });
}

/** Every path, link target and file under a folder, hashed: "writes nothing" means this stays equal. */
export function snapshot(dir: string): string {
  const h = createHash("sha256");
  const walk = (p: string, rel: string) => {
    const st = lstatSync(p);
    if (st.isSymbolicLink()) h.update(`L ${rel} ${readlinkSync(p)}\0`);
    else if (st.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), `${rel}/${n}`);
    else h.update(`F ${rel}\0`).update(readFileSync(p));
  };
  walk(dir, "");
  return h.digest("hex");
}
