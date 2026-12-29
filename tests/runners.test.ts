// `hashstack runners` end to end against stand-ins for gh, ssh, scp and
// systemctl (tests/fixtures/bin/runner-tools.mjs). specs/runners/README.md.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLI, fakeBin, isolatedEnv, snapshot, tempHome } from "./helpers.ts";

const { dir, node } = fakeBin(["gh", "ssh", "scp", "systemctl"]);
const skip = process.platform !== "linux" && "the timer is Linux only";
const DAY = 86_400_000;

function setup(change: (s: any) => void = () => {}) {
  const home = tempHome(), log = join(home, "calls.log"), fake = join(home, "fake.json");
  const repo = (more = {}) => ({ private: true, default_branch: "main", runners: [], runs: [], ...more });
  const s = { login: "me", repos: { "me/app": repo(), "me/two": repo(), "me/open": repo({ private: false }), "team/app": repo() }, machine: {}, ssh: {} };
  change(s);
  writeFileSync(fake, JSON.stringify(s));
  const deploy = join(home, ".config", "hashstack", "deploy");
  mkdirSync(deploy, { recursive: true });
  writeFileSync(join(deploy, "profiles.json"), JSON.stringify({
    box: { kind: "windows-runner", host: "10.0.0.5", user: "me", port: 2222, secrets: { SSH_KEY: "file:~/.ssh/box" } },
    other: { kind: "windows-runner", host: "10.0.0.6", secrets: {} }, web: { kind: "vps", host: "10.0.0.7", secrets: {} },
  }));
  // Another XDG_CONFIG_HOME, as an app may give its children: the timer still goes where systemd looks.
  const env = { ...isolatedEnv(home, { prepend: dir }), HASHSTACK_FAKE_LOG: log, XDG_CONFIG_HOME: join(home, "elsewhere") };
  const file = join(home, ".config", "hashstack", "runners", "runners.json");
  const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  return {
    home, file,
    run: (...args: string[]) => { const r = spawnSync(node, [CLI, "runners", ...args], { env, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr }; },
    fake: () => json(fake), saved: () => json(file),
    edit: (path: "fake" | "saved", f: (x: any) => void) => { const p = path === "fake" ? fake : file, x = json(p); f(x); writeFileSync(p, JSON.stringify(x)); },
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).argv as string[]) : []),
    asked: () => (json(fake).asked ?? []).map((q: any) => q.do),
    timer: ["service", "timer"].map((x) => join(home, "systemd-config", "systemd", "user", `hashstack-runners.${x}`)),
  };
}
const ADD = ["add", "me/app", "--on", "box", "--yes"];
const ok = (r: { code: number | null; all: string }) => assert.equal(r.code, 0, r.all);
const refused = (r: { code: number | null; err: string }, why: RegExp) => { assert.equal(r.code, 1); assert.match(r.err, why); };
/** An added runner whose last look was long ago, last used `days` ago. */
const idle = (t: ReturnType<typeof setup>, days: number) => t.edit("saved", (s) => { delete s.checked; s.runners[0].since = new Date(Date.now() - days * DAY).toISOString(); });
const job = (labels: string[], more = {}) => ({ id: 7, status: "queued", event: "push", head_branch: "main", jobs: [{ status: "queued", labels }], ...more });

test("add sets up the runner, writes it down and starts the timer; the token is nowhere", { skip }, () => {
  const t = setup(), r = t.run(...ADD);
  ok(r);
  assert.match(r.out, /box-app is online. Use it with runs-on: windows-ci/);
  const [q] = t.fake().asked;
  assert.equal(q.token, "given");
  assert.match(q.hook, /\$repo = 'me\/app'\r?\n\$branch = 'main'/);
  assert.equal(q.sha256, "ab12");
  assert.deepEqual(t.saved().runners.map(({ since, ...m }: any) => m), [{ repo: "me/app", machine: "box", name: "box-app", labels: ["windows-ci"], branch: "main" }]);
  assert.equal(statSync(t.file).mode & 0o777, 0o600);
  assert.match(readFileSync(t.timer[0], "utf8"), /ExecStart=.*"runners" "tick"\n/);
  assert.ok(existsSync(t.timer[1]) && !existsSync(join(t.home, "elsewhere")));
  for (const text of [r.all, JSON.stringify(t.calls()), readFileSync(t.file, "utf8")]) assert.ok(!text.includes("SENTINELTOKEN"));
});

test("the machine is reached by the profile, or by your ssh config's name for the same host", { skip }, () => {
  const sent = (t: ReturnType<typeof setup>) => t.calls().find((c) => c[0] === "scp")!;
  const t = setup();
  ok(t.run(...ADD));
  assert.ok(sent(t).join(" ").includes(`-i ${t.home}/.ssh/box -P 2222`) && sent(t).at(-1) === "me@10.0.0.5:");
  const u = setup((s) => { s.ssh = { other: "10.0.0.6" }; });
  ok(u.run("add", "me/app", "--on", "other", "--yes"));
  assert.equal(sent(u).at(-1), "other:");
  for (const c of [...t.calls(), ...u.calls()]) assert.ok(!c.join(" ").includes("StrictHostKeyChecking"));
});

test("add refuses a public repository, someone else's, another's runner and another kind of machine", { skip }, () => {
  const t = setup((s) => { s.repos["me/two"].runners = [{ id: 1, name: "box-two", os: "Windows", status: "online", busy: false, labels: [] }]; });
  refused(t.run("add", "me/open", "--on", "box", "--yes"), /me\/open is public/);
  refused(t.run("add", "team/app", "--on", "box", "--yes"), /needs your own answer in a terminal; --yes doesn't give it/);
  refused(t.run("add", "me/two", "--on", "box", "--yes"), /that hashstack didn't add/);
  refused(t.run("add", "me/app", "--on", "web", "--yes"), /isn't of kind windows-runner/);
  refused(t.run("add", "me/app", "--on", "nope", "--yes"), /no deploy target named nope\. Windows runner machines: box, other/);
  refused(t.run("add", "me/app", "--on", "box", "--label", "a b", "--yes"), /labels are/);
  refused(t.run("remove", "me/two", "--on", "box", "--yes"), /hashstack didn't add a runner/);
  assert.deepEqual(t.asked(), []);
  assert.ok(!existsSync(t.file) && !existsSync(t.timer[0]));
});

test("a dry run asks for no token, reaches no machine and changes nothing", { skip }, () => {
  const t = setup(), before = snapshot(join(t.home, ".config"));
  const r = t.run("add", "me/app", "--on", "box", "--dry-run", "--json");
  ok(r);
  assert.equal(JSON.parse(r.out).steps.length, 3);
  assert.equal(snapshot(join(t.home, ".config")), before);
  assert.ok(!t.calls().some((c) => c[0] === "scp" || (c[0] === "gh" && c.includes("-X"))));
});

test("an add that fails leaves nothing behind", { skip }, () => {
  const t = setup((s) => { s.refuse = "install"; });
  refused(t.run(...ADD), /box: install went wrong/);
  assert.ok(!existsSync(t.file) && !existsSync(t.timer[0]) && !existsSync(t.timer[1]));
  const u = setup((s) => { s.down = true; });
  refused(u.run(...ADD), /box can't be reached: .*No route to host/);
  assert.ok(!existsSync(u.timer[0]));
});

test("a week without a job puts it to sleep; not when used since, busy or kept on", { skip }, () => {
  const t = setup();
  ok(t.run(...ADD));
  idle(t, 6); ok(t.run("tick")); assert.ok(!t.saved().runners[0].asleep);
  idle(t, 8); t.edit("fake", (s) => { s.machine.app.lastJob = new Date(Date.now() - DAY).toISOString(); });
  ok(t.run("tick")); assert.ok(!t.saved().runners[0].asleep);
  t.edit("fake", (s) => { s.machine.app = { running: true, busy: true, lastJob: "" }; });
  idle(t, 8); ok(t.run("tick")); assert.ok(!t.saved().runners[0].asleep);
  t.edit("fake", (s) => { s.machine.app.busy = false; });
  ok(t.run("keep-on", "me/app", "--on", "box", "on", "--yes"));
  idle(t, 8); ok(t.run("tick")); assert.ok(!t.saved().runners[0].asleep);
  ok(t.run("keep-on", "me/app", "--on", "box", "off", "--yes"));
  idle(t, 8);
  const r = t.run("tick");
  ok(r); assert.match(r.out, /put box-app to sleep/);
  assert.equal(t.fake().machine.app.running, false);
  assert.match(t.run("list").out, /box-app +asleep/);
});

test("only a job it may take wakes it", { skip }, () => {
  const t = setup();
  ok(t.run(...ADD)); ok(t.run("sleep", "me/app", "--on", "box", "--yes"));
  for (const run of [job(["ubuntu-latest"]), job(["windows-ci", "gpu"]), job(["windows-ci"], { event: "pull_request" }), job(["windows-ci"], { head_branch: "try" }),
    job(["windows-ci"], { status: "in_progress", jobs: [{ status: "in_progress", labels: ["windows-ci"] }] })]) {
    t.edit("fake", (s) => { s.repos["me/app"].runs = [run]; });
    ok(t.run("tick")); assert.ok(t.saved().runners[0].asleep, JSON.stringify(run));
  }
  t.edit("fake", (s) => { s.repos["me/app"].runs = [job(["Self-Hosted", "windows-ci"], { status: "in_progress" })]; });
  const r = t.run("tick");
  ok(r); assert.match(r.out, /woke box-app: a job was waiting\n/);
  assert.ok(!t.saved().runners[0].asleep);
  assert.equal(t.asked().at(-1), "start");
});

test("a runner GitHub dropped is registered again, asleep or awake", { skip }, () => {
  const t = setup(), drop = () => t.edit("fake", (s) => { s.repos["me/app"].runners = []; });
  ok(t.run(...ADD)); ok(t.run("sleep", "me/app", "--on", "box", "--yes"));
  drop(); t.edit("fake", (s) => { s.repos["me/app"].runs = [job(["windows-ci"])]; });
  assert.match(t.run("tick").out, /registered it again/);
  t.edit("saved", (s) => { delete s.checked; }); drop();
  assert.match(t.run("tick").out, /registered box-app again/);
  assert.equal(t.fake().repos["me/app"].runners.length, 1);
});

test("a repository that became public never wakes its runner, and turns it off", { skip }, () => {
  const t = setup(), open = (is: boolean) => t.edit("fake", (s) => { s.repos["me/app"].private = !is; });
  ok(t.run(...ADD));
  t.edit("saved", (s) => { delete s.checked; }); open(true);
  refused(t.run("tick"), /is public now, so its runner was turned off/);
  t.edit("fake", (s) => { s.repos["me/app"].runs = [job(["windows-ci"])]; });
  refused(t.run("tick"), /is public now, so its runner stays off/);
  assert.equal(t.fake().machine.app.running, false);
});

test("one runner's trouble doesn't stop the others, and a lock left by a dead process is taken over", { skip }, () => {
  const t = setup();
  ok(t.run(...ADD)); ok(t.run("add", "me/two", "--on", "other", "--yes"));
  t.edit("saved", (s) => { s.runners[0].machine = "gone"; for (const r of s.runners) r.asleep = r.since; });
  t.edit("fake", (s) => { for (const r of ["me/app", "me/two"]) s.repos[r].runs = [job(["windows-ci"])]; });
  writeFileSync(join(t.home, ".config", "hashstack", "runners", "lock"), "999999999");
  const r = t.run("tick");
  refused(r, /box-app: no deploy target named gone/);
  assert.match(r.out, /woke other-two/);
});

test("remove takes everything out, and the timer with the last runner", { skip }, () => {
  const t = setup();
  ok(t.run(...ADD)); ok(t.run("add", "me/two", "--on", "box", "--yes"));
  ok(t.run("remove", "me/app", "--on", "box", "--yes"));
  assert.ok(existsSync(t.timer[1]));
  ok(t.run("remove", "me/two", "--on", "box", "--yes"));
  assert.deepEqual([t.saved().runners, t.fake().machine, t.fake().repos["me/app"].runners, t.timer.some(existsSync)], [[], {}, [], false]);
});

test("list --all finds runners hashstack didn't add, and list says when GitHub doesn't answer", { skip }, () => {
  const t = setup((s) => { s.repos["me/two"].runners = [{ id: 1, name: "old", os: "Linux", status: "offline", busy: false, labels: [{ name: "ci" }] }]; });
  assert.match(t.run("list", "--all").out, /me\/two\n  old +offline +ci  \(not added by hashstack\)/);
  assert.equal(JSON.parse(t.run("list", "--json").out)[0].runners[0].ours, false);
  t.edit("fake", (s) => { delete s.repos["me/two"]; });
  refused(t.run("list"), /GitHub didn't answer/);
});
