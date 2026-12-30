// `hashstack deploy app|builds|routes` and a target's methods, end to end
// against a stand-in for gh (tests/fixtures/bin/runner-tools.mjs).
// specs/deploy/README.md.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLI, fakeBin, isolatedEnv, snapshot, tempHome } from "./helpers.ts";

const { dir, node } = fakeBin(["gh", "ssh", "scp", "systemctl"]);
const skip = process.platform !== "linux" && "`here` is this computer, and the apps below need Linux";
const TARGETS = {
  web: { kind: "vps", host: "203.0.113.7", secrets: {}, methods: { "ssh-compose": "/srv/apps", dokploy: "panel" } },
  panel: { kind: "vps", host: "203.0.113.8", secrets: {}, methods: { dokploy: "" }, builds: true },
  attic: { kind: "docker", host: "10.0.0.9", secrets: {}, methods: { "ssh-compose": "" } },
  plain: { kind: "vps", host: "203.0.113.9", secrets: {} },
  box: { kind: "windows-runner", host: "10.0.0.5", secrets: {} },
};
const runner = (name: string, os: string, status: string, ...labels: string[]) => ({ id: name.length, name, os, status, busy: false, labels: ["self-hosted", os, "X64", ...labels].map((l) => ({ name: l })) });

function setup(repo: object = {}, targets: object = TARGETS) {
  const home = tempHome(), log = join(home, "calls.log"), at = join(home, ".config", "hashstack");
  writeFileSync(join(home, "fake.json"), JSON.stringify({ login: "me", repos: { "me/shop": { private: true, default_branch: "main", runners: [], ...repo } }, machine: {}, ssh: {} }));
  mkdirSync(join(at, "deploy"), { recursive: true });
  mkdirSync(join(at, "overlay"), { recursive: true });
  writeFileSync(join(at, "overlay", "AGENTS.md"), "see deploy/DEPLOY.md\n");
  writeFileSync(join(at, "deploy", "profiles.json"), JSON.stringify(targets));
  const env = { ...isolatedEnv(home, { prepend: dir }), HASHSTACK_FAKE_LOG: log };
  const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  return {
    home, at, apps: join(at, "deploy", "apps.json"),
    run: (...args: string[]) => { const r = spawnSync(node, [CLI, "deploy", ...args], { env, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr }; },
    doc: () => readFileSync(join(at, "deploy", "DEPLOY.md"), "utf8"),
    targets: () => json(join(at, "deploy", "profiles.json")), saved: () => json(join(at, "deploy", "apps.json")),
    managed: (more: object) => {
      mkdirSync(join(at, "runners"), { recursive: true });
      writeFileSync(join(at, "runners", "runners.json"), JSON.stringify({ version: 1, repos: [], runners: [{ repo: "me/shop", machine: "box", name: "box-shop", labels: ["windows-ci"], branch: "main", since: "2026-01-01T00:00:00.000Z", ...more }] }));
    },
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).argv as string[]) : []),
  };
}
type T = ReturnType<typeof setup>;
const ok = (r: { code: number | null; all: string; out: string }) => { assert.equal(r.code, 0, r.all); return r.out; };
const refused = (r: { code: number | null; err: string }, why: RegExp) => { assert.equal(r.code, 1, r.err); assert.match(r.err, why); };
const SHOP = ["app", "add", "shop", "--repo", "me/shop", "--build", "github:linux", "--method", "ssh-compose", "--on", "web"];
const routes = (t: T, ...more: string[]) => JSON.parse(ok(t.run("routes", "shop", "--json", ...more)));
const why = (r: any, build: string | null, method: string | null = null) => r.not.find((n: any) => n.build === build && n.method === method)?.why;
const ways = (r: any) => r.fits.map((w: any) => [w.build, w.method, w.on].join(" "));

test("a target keeps several methods, each with its detail, and DEPLOY.md shows them", { skip }, () => {
  const t = setup();
  ok(t.run("add", "new", "--host", "203.0.113.20", "--method", "dokploy=panel", "--method", "ssh-files=/srv/www", "--builds", "yes"));
  assert.deepEqual(t.targets().new.methods, { dokploy: "panel", "ssh-files": "/srv/www" });
  assert.match(t.doc(), /## new\n\n- ssh: 203\.0\.113\.20\n- methods: dokploy \(through panel\), ssh-files \(\/srv\/www\)\n- builds may run here\n/);
  ok(t.run("add", "new", "--method", "ssh-compose", "--builds", "no"));
  assert.deepEqual([Object.keys(t.targets().new.methods), t.targets().new.builds], [["dokploy", "ssh-files", "ssh-compose"], undefined], "adds to the others");
  ok(t.run("add", "new", "--method", "none"));
  assert.equal(t.targets().new.methods, undefined);
  for (const [m, said] of [["ftp", /unknown method/], ["__proto__", /unknown method/], ["ssh-compose=srv", /takes the folder/], ["dokploy=nope", /no deploy target named nope/], ["dokploy=A b", /takes the target/]] as const) refused(t.run("add", "new", "--method", m), said);
  refused(t.run("add", "new", "--builds", "maybe"), /yes or no/);
});

test("replacing a target, as the page's form does, keeps the methods it doesn't show", { skip }, () => {
  const t = setup();
  ok(t.run("add", "panel", "--replace", "--kind", "server", "--host", "203.0.113.80"));
  assert.deepEqual(t.targets().panel, { secrets: {}, methods: { dokploy: "" }, builds: true, kind: "server", host: "203.0.113.80" });
});

test("an app is saved beside the targets, private, and agents can read it", { skip }, () => {
  const t = setup();
  const first = ok(t.run(...SHOP, "--url", "https://shop.example.com", "--secret", "API=env:SHOP_API"));
  assert.match(first, /saved shop production: github:linux → ssh-compose → web/);
  ok(t.run("app", "add", "shop", "--env", "alpha", "--build", "here", "--method", "dokploy", "--on", "panel", "--branch", "next"));
  assert.deepEqual(t.saved(), { shop: { repo: "me/shop", environments: {
    production: { build: "github:linux", needs: "linux", method: "ssh-compose", on: "web", url: "https://shop.example.com", secrets: { API: "env:SHOP_API" } },
    alpha: { build: "here", needs: "linux", method: "dokploy", on: "panel", branch: "next", secrets: {} },
  } } });
  assert.equal(statSync(t.apps).mode & 0o777, 0o600);
  assert.match(t.doc(), /# Apps\n[^]*## shop\n\n- repository: me\/shop\n- alpha: here → dokploy → panel\n  - builds on linux, from the branch next\n- production: github:linux → ssh-compose → web\n  - builds on linux, from the default branch\n  - url: https:\/\/shop\.example\.com\n  - secret API: env:SHOP_API\n/);
  ok(t.run("add", "plain", "--notes", "later"));
  assert.match(t.doc(), /# Apps/, "saving a target keeps the apps in DEPLOY.md");
  assert.ok(!ok(t.run("show", "web")).includes("Apps"));
  assert.match(ok(t.run("app", "list")), /shop {2}me\/shop\n {2}alpha .*\n {2}production {5}github:linux → ssh-compose → web/);
  assert.equal(JSON.parse(ok(t.run("app", "show", "shop", "--json"))).environments.alpha.on, "panel");
  assert.deepEqual(t.calls(), [], "nobody was asked");
});

test("an app that can't work, or holds a credential, is refused and nothing is written", { skip }, () => {
  const t = setup(), before = snapshot(t.home), token = `ghp_${"a".repeat(30)}`;
  const add = (...more: string[]) => t.run(...SHOP, ...more);
  refused(add("--on", "plain"), /plain doesn't say yet which methods it allows: hashstack deploy add plain --method ssh-compose/);
  refused(add("--on", "panel"), /panel doesn't allow ssh-compose/);
  refused(add("--on", "gone"), /no deploy target named gone/);
  refused(add("--on", "attic"), /attic has a private address, which GitHub's computers can't reach/);
  refused(add("--needs", "windows"), /github:linux is Linux, and this needs Windows/);
  refused(add("--needs", "constructor"), /--needs is one of/);
  refused(add("--build", "server:web"), /builds may not run on web\. Allow it with/);
  refused(add("--build", "moon"), /--build is /);
  refused(add("--method", "ftp"), /--method is one of/);
  refused(add("--method", "publish"), /takes no --on/);
  refused(add("--repo", "shop"), /owner\/name/);
  refused(add("--env", "Pro d"), /names are lowercase/);
  refused(add("--url", "https://a:b@example.com"), /embeds a password/);
  refused(add("--url", "shop"), /--url takes/);
  refused(add("--secret", "API=hunter2"), /not a secret reference/);
  refused(add("--colour", "red"), /unknown flag\(s\): --colour/);
  for (const flag of ["--branch", "--with", "--url", "--build"]) { const r = add(flag, token); refused(r, /looks like a credential/); assert.ok(!r.all.includes(token)); }
  refused(t.run("app", "add", "shop", "--build", "here", "--method", "dokploy"), /needs its repository/);
  refused(t.run("app", "add", "shop", "--repo", "me/shop"), /needs --build and --method/);
  assert.match(ok(add("--dry-run")), /1\. Save shop production: github:linux → ssh-compose → web\ndry run/);
  assert.equal(JSON.parse(ok(add("--dry-run", "--json"))).action, "deploy-app-save");
  assert.deepEqual(snapshot(t.home), before);
});

test("moving an app says what may be left behind; publishing needs no server", { skip }, () => {
  const t = setup();
  ok(t.run(...SHOP));
  assert.match(ok(t.run("app", "add", "shop", "--method", "dokploy")), /web may still run the copy that ssh-compose put there/);
  assert.ok(!ok(t.run("app", "add", "shop", "--branch", "main")).includes("may still run"));
  ok(t.run("app", "add", "shop", "--method", "publish", "--with", "release-kit"));
  const { on, ...e } = t.saved().shop.environments.production;
  assert.deepEqual([on, e.method, e.with], [undefined, "publish", "release-kit"]);
  assert.deepEqual(ways(routes(t)[0]), ["github:linux publish ", "here publish ", "server:panel publish "]);
});

test("what an app uses can't be taken away from under it", { skip }, () => {
  const t = setup();
  ok(t.run(...SHOP));
  ok(t.run("app", "add", "shop", "--env", "alpha", "--build", "server:panel", "--method", "dokploy", "--on", "web"));
  refused(t.run("remove", "web"), /web is still used by shop alpha, shop production/);
  refused(t.run("remove", "panel"), /panel is still used by shop alpha, web/);
  refused(t.run("add", "web", "--method", "none"), /still needs what this takes away from web/);
  refused(t.run("add", "panel", "--builds", "no"), /shop alpha still needs/);
  ok(t.run("add", "web", "--replace", "--host", "203.0.113.70"));
  assert.match(ok(t.run("app", "remove", "shop", "--env", "alpha")), /removed shop alpha/);
  assert.deepEqual(Object.keys(t.saved().shop.environments), ["production"]);
  assert.match(ok(t.run("app", "remove", "shop", "--dry-run")), /Remove shop from hashstack's list\. What runs on a server stays there/);
  ok(t.run("app", "remove", "shop"));
  assert.deepEqual(t.saved(), {});
  assert.ok(!t.doc().includes("# Apps"));
  ok(t.run("remove", "web"));
  ok(t.run("add", "own", "--host", "203.0.113.30", "--method", "dokploy=own"));
  ok(t.run("remove", "own"));
  refused(t.run("app", "remove", "shop"), /no app named shop/);
  refused(t.run("app", "show", "constructor"), /no app named constructor/);
});

test("builds lists GitHub's own, this computer, servers that allow it and runner machines, and asks nobody", { skip }, () => {
  const t = setup();
  t.managed({});
  const b = JSON.parse(ok(t.run("builds", "--json")));
  assert.deepEqual(b.builds.map((x: any) => x.id), ["github:linux", "github:windows", "github:macos", "here", "server:panel"]);
  assert.deepEqual(b.machines, [{ name: "box", system: "windows", repos: ["me/shop"], canAdd: true }]);
  assert.match(ok(t.run("builds")), /github:windows {5}Windows {2}GitHub's own, runs-on: windows-latest/);
  assert.deepEqual(t.calls(), []);
});

test("routes lists what works and why the rest doesn't, asking GitHub and never a server", { skip }, () => {
  const t = setup({ runners: [runner("nas", "Linux", "online", "home-ci"), runner("old", "Linux", "offline", "old-ci"), runner("win", "Windows", "online", "win-ci"), runner("bare", "Linux", "online")] });
  ok(t.run(...SHOP));
  const [r] = routes(t);
  assert.deepEqual(r.now, { build: "github:linux", method: "ssh-compose", on: "web", fits: true, why: null });
  assert.equal(r.branch, "main");
  for (const w of ["github:linux dokploy web", "github:linux ssh-compose web", "runner:home-ci dokploy web", "runner:self-hosted ssh-compose web", "server:panel dokploy web"]) assert.ok(ways(r).includes(w), w);
  assert.match(why(r, "github:windows"), /it is Windows, and this needs Linux/);
  assert.match(why(r, "runner:old-ci"), /every runner with this label is offline/);
  assert.match(why(r, "runner:win-ci"), /it is Windows/);
  assert.match(why(r, null, "ssh-files"), /web doesn't allow ssh-files/);
  const [home] = routes(t, "--on", "attic");
  assert.match(why(home, "github:linux", "ssh-compose"), /private address/);
  assert.ok(ways(home).includes("runner:home-ci ssh-compose attic") && !ways(home).includes("github:linux ssh-compose attic"));
  const text = ok(t.run("routes", "shop"));
  assert.match(text, /No server was asked\.\n$/);
  assert.match(text, /shop production {2}\(needs Linux, from main\)\n {2}now {2}github:linux → ssh-compose → web\n\n {2}Should work\n/);
  assert.match(text, /\n {2}Won't work\n[^]*ssh-files → web: web doesn.t allow ssh-files/);
  for (const c of t.calls()) assert.ok(c[0] === "gh" && !c.includes("-X"), c.join(" "));
  refused(t.run("routes", "shop", "--env", "beta"), /no environment named beta\. It has: production/);
  refused(t.run("routes", "shop", "--on", "gone"), /no deploy target named gone/);
  refused(t.run("routes", "nope"), /no app named nope/);
});

test("without an answer from GitHub, routes says it doesn't know", { skip }, () => {
  const t = setup();
  ok(t.run("app", "add", "shop", "--repo", "me/missing", "--build", "runner:home-ci", "--method", "ssh-compose", "--on", "attic"));
  const [r] = routes(t);
  assert.deepEqual([r.now.fits, r.now.why], [null, null]);
  assert.match(r.unknown, /GitHub didn't answer/);
  assert.ok(![...r.fits, ...r.not].some((x: any) => x.build?.startsWith("runner:")));
  assert.match(ok(t.run("routes", "shop")), /can't tell if it works[^]*Couldn't ask about its own runners/);
});

test("runners: not for a public repository, asleep ones count, and hashstack's take only the default branch", { skip }, () => {
  const win = ["app", "add", "shop", "--repo", "me/shop", "--needs", "windows", "--build", "runner:windows-ci", "--method", "dokploy", "--on", "web"];
  const open = setup({ private: false, runners: [runner("box-shop", "Windows", "online", "windows-ci")] });
  ok(open.run(...win));
  assert.match(routes(open)[0].now.why, /the repository is public/);

  const t = setup();
  ok(t.run(...win));
  assert.match(routes(t)[0].now.why, /no runner with this label/);
  assert.deepEqual(routes(t)[0].hints, ["box could build it too: hashstack runners add me/shop --on box"]);
  t.managed({ asleep: "2026-01-09T00:00:00.000Z" });
  assert.deepEqual([routes(t)[0].now.fits, routes(t)[0].hints], [true, []], "asleep, and gone from GitHub's list");
  ok(t.run("app", "add", "shop", "--branch", "beta"));
  assert.match(routes(t)[0].now.why, /takes only main and v\* tags, and this is built from beta/);
  ok(t.run("app", "add", "shop", "--branch", "main"));
  assert.equal(routes(t)[0].now.fits, true);
});

test("a target edited by hand to lose what an app uses is named, not crashed on", { skip }, () => {
  const t = setup();
  ok(t.run(...SHOP));
  const { web, ...left } = TARGETS;
  writeFileSync(join(t.at, "deploy", "profiles.json"), JSON.stringify(left));
  assert.match(routes(t)[0].now.why, /no deploy target named web/);
  assert.match(ok(t.run("routes", "shop")), /Nothing fits yet/);
});
