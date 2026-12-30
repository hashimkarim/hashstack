/**
 * Routes: build place → method → server (specs/deploy/README.md). Says where
 * an app can be built, which ways of getting it to a server work, and why the
 * others don't. Asks GitHub about the app's repository and nothing else.
 */
import { type App, type AppEnv, type Apps, routeOf, type System } from "./apps.ts";
import { LOOKS_SECRET, METHODS, NAME, type Profile, type Profiles, SECRET_KEY, validateRef } from "./deploy.ts";
import { type GitHubRunner, LABEL, load as loadRunners, type Managed, type Port, REPO, repoOf, runnersOf } from "./runners.ts";

export const SYSTEMS: Record<System, { name: string; runsOn: string }> = {
  linux: { name: "Linux", runsOn: "ubuntu-latest" },
  windows: { name: "Windows", runsOn: "windows-latest" },
  macos: { name: "macOS", runsOn: "macos-latest" },
};
const ALL = Object.keys(SYSTEMS) as System[];
const PUBLISH = "publish";
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._\/-]*$/;
const own = <T>(o: Record<string, T>, k: string | undefined): T | undefined => (k !== undefined && Object.hasOwn(o, k) ? o[k] : undefined);

const systemOf = (p: Profile): System => (p.kind?.startsWith("windows") ? "windows" : p.kind?.startsWith("macos") ? "macos" : "linux");
export const thisSystem = (): System => (process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux");

export type Build = { id: string; system: System; server: string | null; runsOn: string | null };
/** Where any app can be built. Runners belong to one repository, so they are not here. */
export function buildsNow(profiles: Profiles): Build[] {
  return [
    ...ALL.map((s) => ({ id: `github:${s}`, system: s, server: null, runsOn: SYSTEMS[s].runsOn })),
    { id: "here", system: thisSystem(), server: null, runsOn: null },
    ...Object.keys(profiles).sort().filter((n) => profiles[n].builds).map((n) => ({ id: `server:${n}`, system: systemOf(profiles[n]), server: n, runsOn: null })),
  ];
}
export type RunnerMachine = { name: string; system: System; repos: string[]; canAdd: boolean };
/** Machines whose kind says they are for runners. `repos`: those hashstack added a runner for. */
export function runnerMachines(profiles: Profiles, managed: Managed[]): RunnerMachine[] {
  return Object.keys(profiles).sort().filter((n) => profiles[n].kind?.endsWith("-runner"))
    .map((n) => ({ name: n, system: systemOf(profiles[n]), repos: managed.filter((m) => m.machine === n).map((m) => m.repo).sort(), canAdd: profiles[n].kind === "windows-runner" }));
}

/** An address only its own network reaches, so GitHub's computers can't. */
export function isPrivate(host: string): boolean {
  const h = host.toLowerCase(), ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (ip) {
    const a = Number(ip[1]), b = Number(ip[2]);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (h.includes(":")) return h === "::1" || /^f[cd]|^fe[89ab]/.test(h);
  return !h.includes(".") || /\.(local|lan|internal|home\.arpa|ts\.net)$/.test(h);
}
/** Why GitHub's own computers can't hand the app over, if they can't. */
function outOfReach(profiles: Profiles, build: string, method: string, on: string): string | null {
  if (!build.startsWith("github:")) return null;
  // With Dokploy it is Dokploy's page that has to answer, not the server.
  const at = method === "dokploy" ? own(profiles[on].methods ?? {}, "dokploy") || on : on, p = own(profiles, at);
  if (!p || (method === "dokploy" && p.url) || !p.host || !isPrivate(p.host)) return null;
  return `${at} has a private address, which GitHub's computers can't reach`;
}

/** Every rule an app's environment must meet, without asking anyone. Messages never repeat a refused value. */
export function checkEnv(name: string, repo: string, env: string, e: AppEnv, profiles: Profiles): string | null {
  for (const v of [name, repo, env, e.build, e.method, e.on, e.with, e.branch, e.url]) if (v && LOOKS_SECRET.test(v)) return "refusing: that looks like a credential. Store a reference with --secret instead.";
  if (!NAME.test(name) || !NAME.test(env)) return "app and environment names are lowercase letters, digits, dot, dash and underscore";
  if (!REPO.test(repo)) return "name the repository as owner/name: --repo me/app";
  if (!Object.hasOwn(SYSTEMS, e.needs)) return `--needs is one of: ${ALL.join(", ")}`;
  if (e.with !== undefined && !NAME.test(e.with)) return "--with takes a skill's name";
  if (e.branch !== undefined && !BRANCH.test(e.branch)) return "--branch takes a branch's name";
  if (e.url !== undefined) {
    let u: URL | null = null;
    try { u = new URL(e.url); } catch {}
    if (!u || !/^https?:$/.test(u.protocol)) return "--url takes the app's address: https://app.example.com";
    if (u.username || u.password) return "refusing: --url embeds a password. Store the URL without it and add the credential with --secret.";
  }
  for (const [key, ref] of Object.entries(e.secrets)) {
    if (!SECRET_KEY.test(key)) return "secret names are letters, digits and underscore, starting with a letter or underscore";
    if (LOOKS_SECRET.test(key) || LOOKS_SECRET.test(ref)) return "refusing: that looks like a credential, not a reference. Store where the secret lives, never the secret itself.";
    const err = validateRef(ref);
    if (err) return err;
  }
  const build = buildsNow(profiles).find((b) => b.id === e.build);
  if (!build && !(e.build.startsWith("runner:") && LABEL.test(e.build.slice(7)))) {
    const server = e.build.startsWith("server:") ? e.build.slice(7) : null;
    if (server && Object.hasOwn(profiles, server)) return `builds may not run on ${server}. Allow it with hashstack deploy add ${server} --builds yes`;
    return "--build is github:linux, github:windows, github:macos, here, server:<target> or runner:<label>";
  }
  if (build && build.system !== e.needs) return `${e.build} is ${SYSTEMS[build.system].name}, and this needs ${SYSTEMS[e.needs].name}`;
  if (e.method === PUBLISH) return e.on === undefined ? null : `${PUBLISH} is for a store or a registry, so it takes no --on`;
  if (!Object.hasOwn(METHODS, e.method)) return `--method is one of: ${[...Object.keys(METHODS), PUBLISH].join(", ")}`;
  if (e.on === undefined) return `${e.method} needs a server: --on <deploy target>`;
  return noMethod(profiles, e.on, e.method) ?? outOfReach(profiles, e.build, e.method, e.on);
}
function noMethod(profiles: Profiles, on: string, method: string): string | null {
  const p = own(profiles, on);
  if (!p) return `no deploy target named ${on}`;
  if (!p.methods) return `${on} doesn't say yet which methods it allows: hashstack deploy add ${on} --method ${method}`;
  if (!Object.hasOwn(p.methods, method)) return `${on} doesn't allow ${method}. If it is set up there: hashstack deploy add ${on} --method ${method}`;
  const via = p.methods.dokploy;
  return method === "dokploy" && via && !Object.hasOwn(profiles, via) ? `${via}, whose Dokploy manages ${on}, isn't a deploy target any more` : null;
}

// ---------------------------------------------------------------- the routes of one environment
type Way = { build: string; method: string; on: string | null };
export type Routes = {
  app: string; env: string; needs: System; branch: string | null;
  /** `fits`: by the settings and GitHub's answer; null when GitHub couldn't be asked. No server was asked. */
  now: Way & { fits: boolean | null; why: string | null };
  fits: Way[];
  /** One axis or a pair that doesn't work: what is missing is not the reason. */
  not: { build: string | null; method: string | null; on: string | null; why: string }[];
  /** Runners nobody could tell about, and why. */
  unknown: string | null;
  hints: string[];
};
export type Answer = { private: boolean; branch: string; runners: GitHubRunner[] } | { problem: string };
export function askGitHub(p: Port, repo: string): Answer {
  try { const r = repoOf(p, repo); return { private: r.private, branch: r.branch, runners: runnersOf(p, r.name) }; } catch (e) { return { problem: (e as Error).message }; }
}

const OWN = ["self-hosted", "linux", "windows", "macos", "x64", "x86", "arm64", "arm"];
/** What to put in runs-on to get this runner: its labels that aren't GitHub's own, or self-hosted. */
const labelsOf = (r: GitHubRunner) => { const l = r.labels.filter((x) => !OWN.includes(x.toLowerCase())); return l.length ? l : ["self-hosted"]; };
const osOf = (r: GitHubRunner): System => { const os = r.os.toLowerCase(); return os.startsWith("win") ? "windows" : os.startsWith("mac") || os === "osx" ? "macos" : "linux"; };

/** Each runner label of the repository, with why it can't build this, if it can't. */
function runnerBuilds(a: Exclude<Answer, { problem: string }>, managed: Managed[], e: AppEnv): { id: string; why: string | null }[] {
  // One hashstack put to sleep may be gone from GitHub's list; waking it brings it back.
  const gone = managed.filter((m) => m.asleep && !a.runners.some((r) => r.name === m.name))
    .map((m) => ({ id: 0, name: m.name, os: "Windows", status: "offline", busy: false, labels: m.labels }));
  const all = [...a.runners, ...gone], ids = [...new Set(all.flatMap(labelsOf))].sort(), saved = e.build.startsWith("runner:") ? e.build.slice(7) : null;
  if (saved !== null && !ids.includes(saved)) ids.push(saved);
  return ids.map((label) => {
    const with_ = all.filter((r) => labelsOf(r).includes(label)), able = with_.filter((r) => osOf(r) === e.needs);
    const ours = (r: GitHubRunner) => managed.find((m) => m.name === r.name), up = able.filter((r) => r.status === "online" || ours(r)?.asleep);
    const why = !with_.length ? "the repository has no runner with this label"
      : !a.private ? "the repository is public, and a stranger's pull request could run code there"
      : !able.length ? `it is ${SYSTEMS[osOf(with_[0])].name}, and this needs ${SYSTEMS[e.needs].name}`
      : !up.length ? "every runner with this label is offline"
      : e.branch && e.branch !== a.branch && !/^v/.test(e.branch) && up.every(ours) ? `it takes only ${a.branch} and v* tags, and this is built from ${e.branch}`
      : null;
    return { id: `runner:${label}`, why };
  });
}

/** Every way for `env`, to `on` or the server it uses now. */
export function routesOf(name: string, app: App, env: string, profiles: Profiles, managed: Managed[], a: Answer, on?: string): Routes {
  const e = app.environments[env], to = on ?? e.on ?? null, asked = !("problem" in a);
  const mine = managed.filter((m) => m.repo.toLowerCase() === app.repo.toLowerCase());
  const fixed = buildsNow(profiles).map((b) => ({ id: b.id, why: b.system === e.needs ? null : `it is ${SYSTEMS[b.system].name}, and this needs ${SYSTEMS[e.needs].name}` }));
  if (e.build.startsWith("server:") && !fixed.some((b) => b.id === e.build)) fixed.push({ id: e.build, why: "builds may not run there" });
  const builds: { id: string; why: string | null }[] = [...fixed, ...(asked ? runnerBuilds(a, mine, e) : [])];
  const methods = to === null ? [{ method: PUBLISH, why: null as string | null }] : Object.keys(METHODS).map((method) => ({ method, why: noMethod(profiles, to, method) }));

  const fits: Way[] = [], not: Routes["not"] = [];
  for (const b of builds) if (b.why) not.push({ build: b.id, method: null, on: null, why: b.why });
  for (const m of methods) if (m.why) not.push({ build: null, method: m.method, on: to, why: m.why });
  for (const m of methods.filter((m) => !m.why)) {
    const far = builds.filter((b) => !b.why && to !== null && outOfReach(profiles, b.id, m.method, to));
    for (const b of builds.filter((b) => !b.why)) {
      if (far.includes(b)) not.push({ build: b.id, method: m.method, on: to, why: outOfReach(profiles, b.id, m.method, to!)! });
      else fits.push({ build: b.id, method: m.method, on: to });
    }
  }
  const now: Way = { build: e.build, method: e.method, on: e.on ?? null };
  const wrong = [builds.find((b) => b.id === e.build)?.why, e.on === undefined ? null : noMethod(profiles, e.on, e.method) ?? outOfReach(profiles, e.build, e.method, e.on)].find((x) => x) ?? null;
  const blind = !asked && e.build.startsWith("runner:");
  const hints = asked && a.private && e.needs === "windows" && !fits.some((w) => w.build.startsWith("runner:"))
    ? runnerMachines(profiles, mine).filter((m) => m.canAdd && !m.repos.length).map((m) => `${m.name} could build it too: hashstack runners add ${app.repo} --on ${m.name}`) : [];
  return { app: name, env, needs: e.needs, branch: e.branch ?? (asked ? a.branch : null), now: { ...now, fits: wrong ? false : blind ? null : true, why: wrong }, fits, not, unknown: asked ? null : a.problem, hints };
}

export function printRoutes(r: Routes) {
  const show = (w: { build: string | null; method: string | null; on: string | null }) => [w.build, w.method, w.method === null ? null : w.on].filter((x) => x !== null).join(" → ");
  console.log(`${r.app} ${r.env}  (needs ${SYSTEMS[r.needs].name}${r.branch ? `, from ${r.branch}` : ""})`);
  console.log(`  now  ${show(r.now)}${r.now.fits ? "" : r.now.fits === null ? "  (can't tell if it works)" : `  (won't work: ${r.now.why})`}`);
  console.log(r.fits.length ? "\n  Should work" : "\n  Nothing fits yet");
  for (const w of r.fits) console.log(`    ${show(w)}`);
  if (r.not.length) console.log("\n  Won't work");
  for (const n of r.not) console.log(`    ${show(n)}: ${n.why}`);
  if (r.unknown) console.log(`\n  Couldn't ask about its own runners. ${r.unknown}`);
  if (r.hints.length) console.log("");
  for (const h of r.hints) console.log(`  ${h}`);
  console.log("\n  This goes by your settings and GitHub. No server was asked.");
}

// ---------------------------------------------------------------- saving an app
export type Change = { app: App; env: string; notices: string[]; text: string };
/** What `deploy app add` will save, or why it can't. */
export function planApp(apps: Apps, profiles: Profiles, name: string, f: Record<string, string[]>): Change | string {
  const last = (k: string) => f[k]?.at(-1), saved = own(apps, name), env = last("env") ?? "production", old = own(saved?.environments ?? {}, env);
  const repo = last("repo") ?? saved?.repo;
  if (!repo) return "a new app needs its repository: --repo me/app";
  const method = last("method") ?? old?.method, build = last("build") ?? old?.build;
  if (!build || !method) return `a new environment needs --build and --method${method === PUBLISH ? "" : ", and --on for its server"}`;
  // Going to a store leaves the server behind.
  const on = last("on") ?? (method === PUBLISH ? undefined : old?.on), secrets = { ...old?.secrets };
  for (const pair of f.secret ?? []) {
    const eq = pair.indexOf("=");
    if (eq <= 0) return "--secret takes NAME=REF (e.g. API=env:APP_API_TOKEN); got a malformed pair";
    if (pair.slice(0, eq) === "__proto__") return "secret names are letters, digits and underscore, starting with a letter or underscore";
    secrets[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  const opt = (k: "with" | "branch" | "url") => { const v = last(k) ?? old?.[k]; return v === undefined ? {} : { [k]: v }; };
  const e: AppEnv = { build, needs: (last("needs") ?? old?.needs ?? "linux") as System, method, ...(on === undefined ? {} : { on }), ...opt("with"), ...opt("branch"), ...opt("url"), secrets };
  const err = checkEnv(name, repo, env, e, profiles);
  if (err) return err;
  const notices = old?.on && (old.on !== e.on || old.method !== e.method) ? [`${old.on} may still run the copy that ${old.method} put there. hashstack doesn't remove it.`] : [];
  return { app: { repo, environments: { ...saved?.environments, [env]: e } }, env, notices, text: `${name} ${env}: ${routeOf(e)}` };
}

export const managedRunners = (home: string) => loadRunners(home).runners;
