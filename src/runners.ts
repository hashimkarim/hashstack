/**
 * Self-hosted GitHub Actions runners, one per repository (specs/runners/README.md):
 * set up on a Windows machine a deploy profile names, stopped after a week
 * without jobs, started again when one waits. GitHub is asked through `gh`,
 * the machine through ssh and scp; what is online is never stored.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Profiles } from "./deploy.ts";
import { withOwnNodeFirst, type Runner } from "./run.ts";
import { configDir, parseJson } from "./store.ts";

/** One runner hashstack looks after. `asleep`: hashstack stopped it then. `since`: added or last woken. */
export type Managed = {
  repo: string; machine: string; name: string; labels: string[]; branch: string;
  since: string; asleep?: string; keepOn?: true;
};
/** `repos`: others known to have runners hashstack didn't add. `checked`: when the awake ones were last looked at. */
export type Saved = { version: 1; runners: Managed[]; repos: string[]; checked?: string };
export type Machine = { name: string; host: string; user?: string; port?: number; key?: string };
export type GitHubRunner = { id: number; name: string; os: string; status: string; busy: boolean; labels: string[] };
type Repo = { name: string; owner: string; private: boolean; branch: string };
/** `files`: the shipped hook.ps1 and runner.ps1. `now` is injected so tests can move time. */
export type Port = { home: string; run: Runner; files: { hook: string; runner: string }; now: () => Date; wait: (ms: number) => Promise<void> };

export const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_][A-Za-z0-9._-]*$/;
export const LABEL = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const KIND = "windows-runner";
/** The labels GitHub gives every Windows runner; compared without case, as GitHub does. */
const OWN_LABELS = ["self-hosted", "windows", "x64"];
/** Folders of hashstack's own beside the runners. */
const TAKEN = ["hooks", "cache"];
const DAY = 86_400_000;
export const IDLE_DAYS = 7;
const CHECK_EVERY = 60 * 60_000;

// ---------------------------------------------------------------- what is stored
const dirOf = (home: string) => join(configDir(home), "runners");
const fileOf = (home: string) => join(dirOf(home), "runners.json");
export function load(home: string): Saved {
  const path = fileOf(home);
  return existsSync(path) ? parseJson(readFileSync(path, "utf8"), path) : { version: 1, runners: [], repos: [] };
}
export function save(home: string, s: Saved) {
  const path = fileOf(home), part = `${path}.${process.pid}.part`;
  mkdirSync(dirOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(part, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
  chmodSync(part, 0o600);
  renameSync(part, path);
}
export const find = (s: Saved, repo: string, machine: string) => s.runners.find((r) => same(r.repo, repo) && r.machine === machine);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const folderOf = (repo: string) => repo.split("/")[1];

/**
 * One process at a time changes runners. Its own lock, not the writer lock: a
 * wake takes seconds over ssh, and the timer must not make other commands
 * wait. A lock whose process is gone is taken over, since the timer can be
 * cut off by a shutdown.
 */
export function lock(home: string): (() => void) | null {
  const path = join(dirOf(home), "lock");
  mkdirSync(dirOf(home), { recursive: true, mode: 0o700 });
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(path, String(process.pid), { flag: "wx" });
      return () => rmSync(path, { force: true });
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    let pid = 0;
    try { pid = Number(readFileSync(path, "utf8")); } catch {}
    if (!pid) return null; // being written just now
    try { process.kill(pid, 0); return null; } catch (e) { if ((e as NodeJS.ErrnoException).code === "EPERM") return null; }
    rmSync(path, { force: true });
  }
  return null;
}

/** The machine a deploy profile describes; throws with what is missing. */
export function machineOf(profiles: Profiles, name: string): Machine {
  const p = Object.hasOwn(profiles, name) ? profiles[name] : undefined;
  const able = Object.keys(profiles).filter((n) => profiles[n].kind === KIND).sort();
  if (!p) throw new Error(`no deploy target named ${name}. ${able.length ? `Windows runner machines: ${able.join(", ")}` : `Add one with hashstack deploy add ${name} --kind ${KIND} --host H --user U`}`);
  if (p.kind !== KIND) throw new Error(`${name} isn't of kind ${KIND}, the only kind runners can be added to so far`);
  if (!p.host) throw new Error(`${name} has no host: hashstack deploy add ${name} --host H --user U`);
  for (const v of [p.host, p.user]) if (v?.startsWith("-")) throw new Error(`${name}'s host or user can't start with a dash`);
  const key = p.secrets.SSH_KEY?.replace(/^file:/, "").replace(/^~(?=\/)/, homedir());
  return { name, host: p.host, ...(p.user ? { user: p.user } : {}), ...(p.port ? { port: p.port } : {}), ...(p.secrets.SSH_KEY?.startsWith("file:") ? { key } : {}) };
}

// ---------------------------------------------------------------- GitHub
const said = (r: { stdout: string; stderr: string }) => (r.stderr || r.stdout).trim().split("\n")[0];
function api(p: Port, path: string, method = "GET"): unknown {
  const r = p.run("gh", ["api", ...(method === "GET" ? [] : ["-X", method]), path], { timeout: 30_000 });
  if (r.code === 127) throw new Error("GitHub's own command line, gh, isn't installed: https://cli.github.com");
  if (r.code !== 0) throw new Error(`GitHub didn't answer for ${path}: ${said(r) || `gh exited with ${r.code}`}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
export function repoOf(p: Port, repo: string): Repo {
  const r = api(p, `repos/${repo}`) as { full_name: string; private: boolean; default_branch: string; owner: { login: string } };
  return { name: r.full_name, owner: r.owner.login, private: r.private, branch: r.default_branch };
}
export const viewer = (p: Port) => (api(p, "user") as { login: string }).login;
const runnersIn = (answer: unknown): GitHubRunner[] =>
  (answer as { runners: (Omit<GitHubRunner, "labels"> & { labels: { name: string }[] })[] }).runners.map((r) => ({ id: r.id, name: r.name, os: r.os, status: r.status, busy: r.busy, labels: r.labels.map((l) => l.name) }));
const runnersPath = (repo: string) => `repos/${repo}/actions/runners?per_page=100`;
export const runnersOf = (p: Port, repo: string) => runnersIn(api(p, runnersPath(repo)));
const token = (p: Port, repo: string) => (api(p, `repos/${repo}/actions/runners/registration-token`, "POST") as { token: string }).token;
function forget(p: Port, repo: string, name: string) {
  const id = runnersOf(p, repo).find((r) => r.name === name)?.id;
  if (id !== undefined) api(p, `repos/${repo}/actions/runners/${id}`, "DELETE");
}

/** Every repository you own that has a runner. Eight at a time: there is no one question for them all. */
export async function reposWithRunners(p: Port): Promise<string[]> {
  const r = p.run("gh", ["repo", "list", "--limit", "1000", "--no-archived", "--json", "nameWithOwner"], { timeout: 60_000 });
  if (r.code !== 0) throw new Error(`GitHub didn't list your repositories: ${said(r)}`);
  const names = (JSON.parse(r.stdout) as { nameWithOwner: string }[]).map((x) => x.nameWithOwner), found: string[] = [], failed: string[] = [];
  let next = 0;
  const one = (path: string) => new Promise<unknown>((done, fail) =>
    execFile("gh", ["api", path], { env: withOwnNodeFirst(), timeout: 30_000 }, (e, out) => { try { e ? fail(e) : done(JSON.parse(out)); } catch (x) { fail(x); } }));
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < names.length) {
      const name = names[next++];
      try { if (runnersIn(await one(runnersPath(name))).length) found.push(name); } catch { failed.push(name); }
    }
  }));
  if (failed.length) throw new Error(`GitHub didn't answer for ${failed.length} of ${names.length} repositories, so this would be incomplete: ${failed.sort().slice(0, 5).join(", ")}`);
  return found.sort();
}

/** The jobs waiting in `repo` that a hashstack runner may take, as their labels (R4, R9). */
export function waiting(p: Port, repo: string, branch: string): string[][] {
  const jobs: string[][] = [];
  // A run that has started can still hold jobs that wait.
  for (const status of ["queued", "in_progress"]) {
    const { workflow_runs: runs } = api(p, `repos/${repo}/actions/runs?status=${status}&per_page=50`) as { workflow_runs: { id: number; event: string; head_branch: string | null }[] };
    for (const r of runs) {
      if (!["push", "workflow_dispatch", "schedule"].includes(r.event) || !(r.head_branch === branch || r.head_branch?.startsWith("v"))) continue;
      const a = api(p, `repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`) as { jobs: { status: string; labels: string[] }[] };
      jobs.push(...a.jobs.filter((j) => j.status === "queued" && j.labels.length).map((j) => j.labels));
    }
  }
  return jobs;
}
export const takes = (m: Managed, job: string[]) => job.every((l) => [...OWN_LABELS, ...m.labels.map((x) => x.toLowerCase())].includes(l.toLowerCase()));

// ---------------------------------------------------------------- the machine
type Request = { do: "install" | "register" | "start" | "stop" | "remove" | "status" } & Record<string, unknown>;
/**
 * Where ssh and scp connect, and with which options. When your own ssh config
 * has the profile's name for the same host and user, that name is used, so
 * its key, jump host and saved host key apply; the host key is always checked.
 */
function reach(p: Port, m: Machine): { to: string; how: (port: string) => string[] } {
  const always = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"];
  const own = new Map(p.run("ssh", ["-G", m.name], { timeout: 10_000 }).stdout.split("\n").map((l) => [l.split(" ")[0], l.slice(l.indexOf(" ") + 1).trim()]));
  if (own.get("hostname") === m.host && (!m.user || own.get("user") === m.user) && (!m.port || own.get("port") === String(m.port))) return { to: m.name, how: () => always };
  return { to: `${m.user ? `${m.user}@` : ""}${m.host}`, how: (port) => [...always, ...(m.key ? ["-i", m.key] : []), ...(m.port ? [port, String(m.port)] : [])] };
}
/** Runs runner.ps1 there with one request file, which it deletes as soon as it has read it. */
function ask(p: Port, m: Machine, request: Request): unknown {
  const dir = mkdtempSync(join(tmpdir(), "hs-runner-")), name = `hs-${randomBytes(8).toString("hex")}`;
  const { to, how } = reach(p, m);
  try {
    const files = [join(dir, `${name}.ps1`), join(dir, `${name}.json`)];
    writeFileSync(files[0], p.files.runner);
    writeFileSync(files[1], JSON.stringify(request), { mode: 0o600 });
    const sent = p.run("scp", [...how("-P"), ...files, `${to}:`], { timeout: 60_000 });
    if (sent.code !== 0) throw new Error(`${m.name} can't be reached: ${said(sent) || "scp failed"}`);
    // Whether that shell is cmd or PowerShell, this is one plain command.
    const r = p.run("ssh", [...how("-p"), to, `powershell -NoProfile -ExecutionPolicy Bypass -File ${name}.ps1 -Request ${name}.json`], { timeout: 300_000 });
    p.run("ssh", [...how("-p"), to, `powershell -NoProfile -Command Remove-Item ${name}.*`], { timeout: 30_000 });
    if (r.code !== 0) throw new Error(`${m.name}: ${said(r) || "the connection was lost"}`);
    return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const named = (m: Managed) => ({ repo: m.repo, folder: folderOf(m.repo), name: m.name, labels: m.labels });
const hookFor = (p: Port, m: Managed) => p.files.hook.replace("@REPO@", m.repo).replace("@BRANCH@", m.branch.replace(/'/g, "''"));
async function online(p: Port, m: Managed) {
  for (let i = 0; i < 20; i++) {
    if (runnersOf(p, m.repo).find((r) => r.name === m.name)?.status === "online") return;
    await p.wait(3000);
  }
  throw new Error(`${m.name} is set up on ${m.machine}, but GitHub doesn't show it online yet`);
}

// ---------------------------------------------------------------- the changes
/** Why `add` can't go on, checked before anything is asked. Gives what it will write down. */
export function planAdd(p: Port, s: Saved, repo: string, machine: Machine, labels: string[], keepOn: boolean): { runner: Managed; mine: boolean } {
  if (!REPO.test(repo)) throw new Error("name the repository as owner/name");
  const bad = labels.find((l) => !LABEL.test(l));
  if (bad !== undefined) throw new Error("labels are letters, digits, dots, dashes and underscores");
  const r = repoOf(p, repo);
  if (!r.private) throw new Error(`${r.name} is public. A stranger's pull request could run code on ${machine.name}, so runners are for private repositories only.`);
  if (find(s, r.name, machine.name)) throw new Error(`${r.name} already has a runner on ${machine.name}`);
  const folder = folderOf(r.name), clash = s.runners.find((x) => x.machine === machine.name && same(folderOf(x.repo), folder));
  if (clash || TAKEN.includes(folder.toLowerCase())) throw new Error(`${machine.name} already has a folder named ${folder}${clash ? `, for ${clash.repo}` : ""}`);
  const name = `${machine.name}-${folder}`;
  if (runnersOf(p, r.name).some((x) => same(x.name, name))) throw new Error(`${r.name} already has a runner named ${name} that hashstack didn't add`);
  return { runner: { repo: r.name, machine: machine.name, name, labels, branch: r.branch, since: p.now().toISOString(), ...(keepOn ? { keepOn: true as const } : {}) }, mine: same(r.owner, viewer(p)) };
}
export async function add(p: Port, machine: Machine, m: Managed) {
  const all = api(p, `repos/${m.repo}/actions/runners/downloads`) as { os: string; architecture: string; download_url: string; sha256_checksum?: string }[];
  const zip = all.find((d) => d.os === "win" && d.architecture === "x64");
  if (!zip?.sha256_checksum) throw new Error("GitHub didn't name a Windows runner with its checksum");
  try {
    ask(p, machine, { do: "install", ...named(m), hook: hookFor(p, m), token: token(p, m.repo), download: zip.download_url, sha256: zip.sha256_checksum });
  } catch (e) {
    // The machine cleans up after itself; GitHub may already have the registration.
    try { forget(p, m.repo, m.name); } catch {}
    throw e;
  }
  save(p.home, { ...load(p.home), runners: [...load(p.home).runners, m] });
  await online(p, m);
}
const update = (p: Port, m: Managed, change: (m: Managed) => Managed | null) => {
  const s = load(p.home);
  save(p.home, { ...s, runners: s.runners.flatMap((r) => (same(r.repo, m.repo) && r.machine === m.machine ? change(r) ?? [] : [r])) });
};
export function remove(p: Port, machine: Machine, m: Managed) {
  ask(p, machine, { do: "remove", ...named(m) });
  forget(p, m.repo, m.name);
  update(p, m, () => null);
}
export function sleep(p: Port, machine: Machine, m: Managed) {
  ask(p, machine, { do: "stop", ...named(m) });
  update(p, m, (r) => ({ ...r, asleep: p.now().toISOString() }));
}
/** Starts it, registering it again when GitHub no longer has it. Gives whether it had to. */
export async function wake(p: Port, machine: Machine, m: Managed): Promise<boolean> {
  const r = repoOf(p, m.repo);
  if (!r.private) throw new Error(`${m.repo} is public now, so its runner stays off`);
  const known = r.branch === m.branch && runnersOf(p, m.repo).some((x) => x.name === m.name);
  const now = { ...m, branch: r.branch };
  ask(p, machine, known ? { do: "start", ...named(now) } : { do: "register", ...named(now), hook: hookFor(p, now), token: token(p, m.repo) });
  update(p, m, ({ asleep: _, ...rest }) => ({ ...rest, branch: r.branch, since: p.now().toISOString() }));
  await online(p, m);
  return !known;
}
export const keepOn = (p: Port, m: Managed, on: boolean) => update(p, m, ({ keepOn: _, ...r }) => ({ ...r, ...(on ? { keepOn: true as const } : {}) }));

/** What the timer runs: wakes what a waiting job needs, and once an hour puts to sleep what is idle. One runner's trouble never stops the others. */
export async function tick(p: Port, profiles: Profiles, log: (line: string) => void): Promise<string[]> {
  const s = load(p.home), problems: string[] = [];
  const attempt = async (what: string, f: () => Promise<void> | void) => { try { await f(); } catch (e) { problems.push(`${what}: ${(e as Error).message}`); } };
  const jobs = new Map<string, string[][]>();
  for (const m of s.runners.filter((r) => r.asleep)) {
    await attempt(m.name, async () => {
      if (!jobs.has(m.repo)) jobs.set(m.repo, waiting(p, m.repo, m.branch));
      const left = jobs.get(m.repo)!, i = left.findIndex((j) => takes(m, j));
      if (i < 0) return;
      left.splice(i, 1);
      const again = await wake(p, machineOf(profiles, m.machine), m);
      log(`woke ${m.name}: a job was waiting${again ? "; registered it again" : ""}`);
    });
  }
  if (s.checked && p.now().getTime() - Date.parse(s.checked) < CHECK_EVERY) return problems;
  const awake = s.runners.filter((r) => !r.asleep);
  for (const name of new Set(awake.map((r) => r.machine))) {
    const here = awake.filter((r) => r.machine === name);
    await attempt(name, async () => {
      const machine = machineOf(profiles, name);
      const states = ask(p, machine, { do: "status", folders: here.map((m) => folderOf(m.repo)) }) as { folder: string; there: boolean; running: boolean; busy: boolean; lastJob: string }[];
      for (const m of here) {
        await attempt(m.name, async () => {
          const st = states.find((x) => x.folder === folderOf(m.repo));
          if (!st || st.busy) return;
          if (!repoOf(p, m.repo).private) { sleep(p, machine, m); throw new Error(`${m.repo} is public now, so its runner was turned off`); }
          const used = Math.max(Date.parse(m.since), st.lastJob ? Date.parse(st.lastJob) : 0);
          if (!m.keepOn && p.now().getTime() - used >= IDLE_DAYS * DAY) { sleep(p, machine, m); log(`put ${m.name} to sleep: no job for ${IDLE_DAYS} days`); return; }
          if (!st.there) throw new Error(`its folder on ${name} is gone; remove it and add it again`);
          if (!runnersOf(p, m.repo).some((x) => x.name === m.name)) { await wake(p, machine, m); log(`registered ${m.name} again: GitHub no longer had it`); }
          else if (!st.running) { await wake(p, machine, m); log(`started ${m.name}: it had stopped`); }
        });
      }
    });
  }
  save(p.home, { ...load(p.home), checked: p.now().toISOString() });
  return problems;
}

// ---------------------------------------------------------------- the timer
const UNIT = "hashstack-runners";
const MARK = "# Written by hashstack runners; the last `runners remove` takes it out.";
/** systemd's own folder: an app can give its children another XDG_CONFIG_HOME, where systemd never looks. */
const timerFiles = (run: Runner, home: string) => {
  const theirs = run("systemctl", ["--user", "show-environment"], { timeout: 30_000 }).stdout.match(/^XDG_CONFIG_HOME=(\/.*)$/m)?.[1];
  return ["service", "timer"].map((x) => join(theirs ?? join(home, ".config"), "systemd", "user", `${UNIT}.${x}`));
};
export function timerTexts(command: string[], path: string): string[] {
  // systemd reads %, $, \ and " in a command line; a quoted word keeps everything else.
  const word = (w: string) => `"${w.replace(/[\\"]/g, "\\$&").replace(/%/g, "%%")}"`;
  return [
    `${MARK}\n[Unit]\nDescription=Wake and rest GitHub Actions runners (hashstack)\n\n[Service]\nType=oneshot\nEnvironment=${word(`PATH=${path}`)}\nExecStart=${command.map((w) => word(w).replace(/\$/g, "$$$$")).join(" ")}\nTimeoutStartSec=10min\n`,
    `${MARK}\n[Unit]\nDescription=Look for waiting GitHub Actions jobs (hashstack)\n\n[Timer]\nOnBootSec=1min\nOnUnitInactiveSec=2min\n\n[Install]\nWantedBy=timers.target\n`,
  ];
}
export function timerOn(run: Runner, home: string): boolean {
  const there = timerFiles(run, home).filter(existsSync);
  for (const f of there) if (!readFileSync(f, "utf8").startsWith(MARK)) throw new Error(`${f} isn't hashstack's, so it stays as it is`);
  return there.length === 2;
}
const systemctl = (run: Runner, ...args: string[]) => {
  const r = run("systemctl", ["--user", ...args], { timeout: 30_000 });
  if (r.code !== 0) throw new Error(`systemctl --user ${args.join(" ")} failed: ${said(r) || `exit ${r.code}`}`);
};
export function startTimer(run: Runner, home: string, path: string, command: string[]) {
  timerOn(run, home); // refuses someone else's file
  const files = timerFiles(run, home), texts = timerTexts(command, path);
  mkdirSync(dirname(files[0]), { recursive: true });
  files.forEach((f, i) => writeFileSync(f, texts[i]));
  try {
    systemctl(run, "daemon-reload");
    systemctl(run, "enable", "--now", `${UNIT}.timer`);
  } catch (e) { files.forEach((f) => rmSync(f, { force: true })); throw e; }
}
export function stopTimer(run: Runner, home: string) {
  if (!timerOn(run, home)) return;
  systemctl(run, "disable", "--now", `${UNIT}.timer`);
  for (const f of timerFiles(run, home)) rmSync(f, { force: true });
  systemctl(run, "daemon-reload");
}
