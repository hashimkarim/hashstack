// The Skills tab's API and the CLI behaviour behind it, in temp HOMEs: your
// own skills (one a duplicate, one far over the reader's cap), a fixture
// plugin through the fake `claude`, and the shipped manifest's categories
// through the fake skills CLI.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CLI, FIXTURES, ROOT, fakeBin, isolatedEnv, tempHome, startPanel } from "./helpers.ts";

const PLUGIN = "fixture-plugin@fixture-mkt";
const INLINE = "inline-plugin@fixture-mkt";
const read = (p: string) => readFileSync(p, "utf8");

function skill(dir: string, name: string, description: string, body = `The ${name} skill.`) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`);
}

// The server's CLI children inherit this environment: a throwaway HOME, and the fake `claude` first on PATH.
const HOME = tempHome();
const cache = (v: string) => join(HOME, ".claude", "plugins", "cache", "fixture-mkt", "fixture-plugin", v);
const fakeList = join(HOME, ".claude", "fake-plugin-list.json");
skill(join(HOME, ".claude", "skills", "release-notes"), "release-notes", "Draft release notes from merged pull requests.", "Read the merged PRs.\n\n<script>alert(1)</script>");
skill(join(HOME, ".agents", "skills", "release-notes"), "release-notes", "Draft release notes from merged pull requests.");
skill(join(HOME, ".claude", "skills", "sql-review"), "sql-review", "Review SQL migrations for locking.");
// Far over 256 KB, in characters that take three bytes each, so the cap lands inside one.
const BIG = `---\nname: big\ndescription: A large skill.\n---\n\n${"界".repeat(100_000)}\n`;
mkdirSync(join(HOME, ".claude", "skills", "big"), { recursive: true });
writeFileSync(join(HOME, ".claude", "skills", "big", "SKILL.md"), BIG);
mkdirSync(join(cache("1.0.0"), ".claude-plugin"), { recursive: true });
writeFileSync(join(cache("1.0.0"), ".claude-plugin", "plugin.json"), JSON.stringify({ name: "fixture-plugin", version: "1.0.0" }));
skill(join(cache("1.0.0"), "skills", "alpha"), "alpha", "Plugin skill alpha.");
skill(join(HOME, ".claude", "plugins", "marketplaces", "fixture-mkt", "plugins", "inline-plugin", "skills", "gamma"), "gamma", "Plugin skill gamma.");
writeFileSync(join(HOME, ".claude", "plugins", "installed_plugins.json"), read(join(FIXTURES, "stack", "installed_plugins.json")).replaceAll("$HOME", HOME));
cpSync(join(FIXTURES, "stack", "plugin-list.json"), fakeList);

const env = isolatedEnv(HOME, { prepend: fakeBin(["claude"]).dir });
for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
Object.assign(process.env, env);

let ui: Awaited<ReturnType<typeof startPanel>>;
before(async () => {
  ui = await startPanel();
});
after(() => ui.server.close());

type Reply = { status: number; headers: Record<string, unknown>; body: string };
function call(path: string, opts: { method?: string; token?: string | null; body?: unknown } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const req = request(
      {
        host: "127.0.0.1",
        port: ui.port,
        path,
        method: opts.method ?? "GET",
        headers: {
          host: `127.0.0.1:${ui.port}`,
          ...(opts.token === null ? {} : { "x-hashstack-token": opts.token ?? ui.token }),
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}
type Row = { id: string; name: string; state: string; where: { path: string }; owner: { kind: string; plugin?: string }; disableRefused?: string };
const listing = async () => JSON.parse((await call("/api/skills")).body).skills as Row[];
const pluginList = async () => JSON.parse((await call("/api/plugins")).body) as { id: string; enabled: boolean; disableRefused?: string }[];
const rows = async (name: string) => (await listing()).filter((r) => r.name === name);
const one = async (name: string) => {
  const r = await rows(name);
  assert.equal(r.length, 1, `${name}: ${r.length} rows`);
  return r[0];
};
/** Previews one action, runs it, and returns its exit code. */
async function act(body: Record<string, unknown>): Promise<number> {
  const preview = await call("/api/preview", { method: "POST", body });
  assert.equal(preview.status, 200, preview.body);
  const r = await call("/api/action", { method: "POST", body });
  assert.equal(r.status, 200, r.body);
  return JSON.parse(r.body.trim().split("\n").at(-1)!).exit;
}
/** A body the CLI's dry run refuses, with its reason: the action is never unlocked. */
async function refused(body: Record<string, unknown>, why: RegExp) {
  const preview = await call("/api/preview", { method: "POST", body });
  assert.equal(preview.status, 400, preview.body);
  assert.match(preview.body, why);
  assert.equal((await call("/api/action", { method: "POST", body })).status, 409);
}
const config = () => JSON.parse(read(join(HOME, ".config", "hashstack", "config.json")));
const state = async () => JSON.parse((await call("/api/state")).body);

test("the skills list is the CLI's, with every plugin and why a plugin skill can't be disabled; it needs the token", async () => {
  assert.equal((await call("/api/skills", { token: null })).status, 403);
  assert.equal((await call("/api/skill?id=000000000000", { token: null })).status, 403);
  assert.equal((await call("/api/plugins", { token: null })).status, 403);
  const skills = await listing();
  const plugins = await pluginList();
  assert.deepEqual(skills.map((r) => r.name).sort(), ["alpha", "big", "gamma", "release-notes", "release-notes", "sql-review"]);
  assert.equal(skills.find((r) => r.name === "gamma")?.disableRefused, "disabling is not supported for this plugin; disable the plugin instead");
  assert.equal(skills.find((r) => r.name === "alpha")?.disableRefused, undefined);
  assert.deepEqual(plugins.map((p) => [p.id, p.enabled, Boolean(p.disableRefused)]), [[PLUGIN, true, false], [INLINE, true, true]]);
});

test("a skill's SKILL.md is served as JSON text by id or ref; paths and unknown ids are refused with fixed messages", async () => {
  const notes = (await rows("release-notes")).find((r) => r.where.path.includes(".claude"))!;
  const r = await call(`/api/skill?id=${notes.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-type"], "application/json");
  const shown = JSON.parse(r.body);
  assert.deepEqual(shown.text, { name: "release-notes", text: read(join(HOME, ".claude", "skills", "release-notes", "SKILL.md")), from: "disk", bytes: Buffer.byteLength(read(join(HOME, ".claude", "skills", "release-notes", "SKILL.md"))), truncated: false });
  assert.equal(shown.description.own, "Draft release notes from merged pull requests.");
  // The CSP is the panel's, unchanged.
  assert.match(String(r.headers["content-security-policy"]), /default-src 'none'; script-src 'self'; style-src 'self';/);
  // A ref reads an offered skill before it is installed; offline here, so its text is unavailable, in a fixed sentence.
  const offer = JSON.parse((await call("/api/skill?ref=anthropic-skills:frontend-design")).body);
  assert.equal(offer.description.state, "notInstalled");
  assert.match(offer.text.unavailable, /^Couldn't reach GitHub/);

  for (const q of ["id=../../etc/passwd", "id=claude:release-notes", `id=${encodeURIComponent(join(HOME, ".claude", "skills", "sql-review"))}`, "id=0123456789abc", "id=", "ref=--json", "ref=frontend-design", "ref=../x:y", `id=${notes.id}&ref=anthropic-skills:frontend-design`, ""]) {
    const bad = await call(`/api/skill?${q}`);
    assert.deepEqual([bad.status, bad.body], [400, "unknown skill\n"], q);
  }
  for (const q of ["id=0123456789ab", "ref=nope:frontend-design"]) {
    const stale = await call(`/api/skill?${q}`);
    assert.deepEqual([stale.status, stale.body], [404, "no such skill\n"], q);
  }
});

test("an oversized SKILL.md is cut at 256 KB on a character boundary, and says how big it is", async () => {
  const r = await call(`/api/skill?id=${(await one("big")).id}`);
  assert.equal(r.status, 200);
  const { text } = JSON.parse(r.body);
  assert.equal(text.truncated, true);
  assert.equal(text.bytes, Buffer.byteLength(BIG));
  assert.ok(Buffer.byteLength(text.text) <= 256 * 1024 && Buffer.byteLength(text.text) > 256 * 1024 - 3);
  assert.ok(BIG.startsWith(text.text), "the text is the file's first 256 KB, with no character mangled");
});

const disk = (id: unknown, on: boolean) => ({ action: "changes-apply", intents: [{ kind: "disk", id, on }] });
const plugin = (id: unknown, on: unknown) => ({ action: "changes-apply", intents: [{ kind: "plugin", id, on }] });

test("explorer actions take ids only, never addresses or paths", async () => {
  const bad = [
    { action: "skill-disable", id: "0123456789ab" }, // switches are intents now (D28)
    disk(123, true),
    plugin(PLUGIN, "no"),
    { action: "skill-remove", id: "0123456789abc" },
    { action: "skill-restore", backup: "../x" },
    { action: "skill-restore", id: "0123456789ab" },
    { action: "projects-add", dir: "relative/path" },
    { action: "projects-add", dir: "--yes" },
    { action: "projects-add", dir: `/${"a".repeat(1100)}` },
    { action: "folder-add", dir: "relative/path", profile: "work", with: [] },
    { action: "folder-add", dir: "/tmp/x", profile: "--yes", with: [] },
    { action: "folder-add", dir: "/tmp/x", profile: "work", with: ["servers"] },
    { action: "folder-add", dir: "/tmp/x", profile: "work" }, // the page always answers what to add
    { action: "folder-add", dir: "/tmp/x", profile: "work", with: [], agent: "cursor" },
    { action: "folder-apply", dir: "--yes" },
    { action: "folder-follow", dir: "relative/path", on: true },
    { action: "folder-remove" },
  ];
  for (const body of bad) assert.equal((await call("/api/action", { method: "POST", body })).status, 400, JSON.stringify(body));
  // An intent travels on stdin, so no name reaches a command line; an address, a path or an id the CLI doesn't know (stale) is refused by its dry run, so the action stays locked.
  for (const id of ["claude:sql-review", join(HOME, ".claude", "skills", "sql-review"), "--yes", "0123456789ab"]) await refused(disk(id, false), /no skill with id/);
  await refused(plugin("nope", false), /not a plugin id/);
  await refused(plugin(`${PLUGIN} --yes`, true), /not a plugin id/);
});

test("disable and enable from the panel: the row's state follows, the reader reads a disabled skill from the store, and apply has nothing to do", async () => {
  const { id } = await one("sql-review");
  const before = read(join(HOME, ".claude", "skills", "sql-review", "SKILL.md"));
  assert.equal(await act(disk(id, false)), 0);
  assert.equal((await one("sql-review")).state, "disabled");
  const r = await call(`/api/skill?id=${id}`);
  assert.equal(r.status, 200);
  assert.deepEqual([JSON.parse(r.body).text.text, JSON.parse(r.body).text.from], [before, "disabled"]);
  const plan = await call("/api/preview", { method: "POST", body: { action: "stack-apply" } });
  assert.deepEqual(JSON.parse(plan.body).steps, []);
  assert.equal(await act(disk(id, true)), 0);
  assert.equal((await one("sql-review")).state, "enabled");
  assert.deepEqual(config().disabled, []);
});

test("delete keeps a backup that state lists, and restore puts the skill back", async () => {
  const { id } = await one("sql-review");
  assert.equal(await act({ action: "skill-remove", id }), 0);
  assert.deepEqual(await rows("sql-review"), []);
  const [backup] = (await state()).removed;
  assert.match(backup.id, new RegExp(`-${id}$`));
  assert.equal(backup.origin, "~/.claude/skills/sql-review");
  assert.equal(await act({ action: "skill-restore", backup: backup.id }), 0);
  assert.equal((await one("sql-review")).state, "enabled");
  assert.deepEqual((await state()).removed, []);
});

test("a plugin switched off still lists, without its skills, and switches on again", async () => {
  assert.equal(await act(plugin(PLUGIN, false)), 0);
  assert.equal((await pluginList()).find((p) => p.id === PLUGIN)?.enabled, false);
  assert.ok(!(await listing()).some((r) => r.name === "alpha"));
  assert.equal(await act(plugin(PLUGIN, true)), 0);
  assert.equal((await pluginList()).find((p) => p.id === PLUGIN)?.enabled, true);
  assert.equal((await one("alpha")).state, "enabled");
});

test("a project folder is added through the CLI's check, and its skills are listed", async () => {
  const project = tempHome();
  skill(join(project, ".agents", "skills", "site-deploy"), "site-deploy", "Deploy this site.");
  await refused({ action: "projects-add", dir: join(project, "missing") }, /./);
  await refused({ action: "projects-add", dir: HOME }, /home folder/);
  assert.equal(await act({ action: "projects-add", dir: project }), 0);
  assert.deepEqual((await state()).projects, [project]);
  assert.equal((await one("site-deploy")).state, "enabled");
});

test("drift: a plugin update brings a disabled skill back; Disable again disables the new copy, Keep it stops disabling it", async () => {
  /** What `claude plugin update` leaves: a new version folder with alpha, and the list pointing at it. */
  const update = (to: string) => {
    mkdirSync(join(cache(to), ".claude-plugin"), { recursive: true });
    writeFileSync(join(cache(to), ".claude-plugin", "plugin.json"), JSON.stringify({ name: "fixture-plugin", version: to }));
    skill(join(cache(to), "skills", "alpha"), "alpha", `Plugin skill alpha, version ${to}.`);
    const list = JSON.parse(read(fakeList));
    Object.assign(list.find((x: { id: string }) => x.id === PLUGIN), { version: to, installPath: `$HOME/.claude/plugins/cache/fixture-mkt/fixture-plugin/${to}` });
    writeFileSync(fakeList, JSON.stringify(list, null, 2));
  };
  const { id } = await one("alpha");
  assert.equal(await act(disk(id, false)), 0);
  update("2.0.0");
  assert.equal((await one("alpha")).state, "reenabled");
  assert.equal(await act(disk(id, false)), 0); // Disable again
  assert.equal((await one("alpha")).state, "disabled");

  update("3.0.0");
  assert.equal((await one("alpha")).state, "reenabled");
  assert.equal(await act(disk(id, true)), 0); // Keep it
  assert.equal((await one("alpha")).state, "enabled");
  assert.deepEqual(config().disabled, []);
  const plan = await call("/api/preview", { method: "POST", body: { action: "stack-apply" } });
  assert.deepEqual(JSON.parse(plan.body).steps, []);
});

test("skill-update takes an id only and runs skill update; the CLI refuses what it can't update", async () => {
  for (const id of ["claude:sql-review", join(HOME, ".claude", "skills", "sql-review"), "--yes", 7]) {
    assert.equal((await call("/api/action", { method: "POST", body: { action: "skill-update", id } })).status, 400, String(id));
  }
  await refused({ action: "skill-update", id: "0123456789ab" }, /no skill with id/);
  await refused({ action: "skill-update", id: (await one("sql-review")).id }, /upstream unknown/);
  const body = { action: "skill-update", id: (await one("alpha")).id };
  assert.match((await call("/api/preview", { method: "POST", body })).body, /Run claude plugin update/);
  const r = await call("/api/action", { method: "POST", body });
  assert.match(r.body, /"command":"hashstack skill update [0-9a-f]{12} --yes"/);
  assert.equal(JSON.parse(r.body.trim().split("\n").at(-1)!).exit, 0, r.body);
  assert.equal((await one("alpha")).state, "enabled");
});

// ---------------------------------------------------------------- the CLI: explorer actions agree with apply

function cli(h: string, args: string[]) {
  const { node } = fakeBin(["npx"]);
  return spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(h), HASHSTACK_FAKE_LOG: join(h, "fake.log") } });
}
const ok = (r: ReturnType<typeof cli>) => {
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
};
const cliRow = (h: string, name: string) => (JSON.parse(ok(cli(h, ["skills", "--json"]))) as Row[]).find((r) => r.name === name)!;
const nothingToDo = (h: string) => assert.deepEqual(JSON.parse(ok(cli(h, ["stack", "apply", "--dry-run", "--json"]))).steps, []);

test("disabling a category's pick unticks it there (your own mix); enabling ticks it again; deleting a pick is refused", () => {
  const h = tempHome();
  mkdirSync(join(h, ".claude"));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const { id } = cliRow(h, "frontend-design");

  for (const name of [id, "agents:frontend-design"]) {
    const del = cli(h, ["remove", name, "--yes"]);
    assert.equal(del.status, 1, name);
    assert.match(del.stderr, /picked in design, so apply would install it again; disable it first/);
  }

  const out = ok(cli(h, ["disable", id, "--yes"]));
  assert.match(out, /1\. Disable anthropic-skills:frontend-design in Design\n/);
  assert.deepEqual(load(h).categories.design, { ownMix: ["unslop:unslop"] });
  assert.deepEqual(load(h).disabled, [], "a pick dropped is disabled by the plan, not listed as an explicit disable");
  assert.equal(cliRow(h, "frontend-design").state, "disabled");
  nothingToDo(h);

  ok(cli(h, ["enable", id, "--yes"]));
  assert.deepEqual(load(h).categories.design, { ownMix: ["unslop:unslop", "anthropic-skills:frontend-design"] });
  // The address spelling takes the same route.
  ok(cli(h, ["disable", "agents:unslop", "--yes"]));
  assert.deepEqual(load(h).categories.design, { ownMix: ["anthropic-skills:frontend-design"] });
  nothingToDo(h);
  ok(cli(h, ["enable", cliRow(h, "unslop").id, "--yes"]));
  assert.equal(cliRow(h, "frontend-design").state, "enabled");
  assert.equal(JSON.parse(ok(cli(h, ["stack", "--json"]))).categories.find((c: { id: string }) => c.id === "design").mode.preset, "frontend-design-unslop");
  nothingToDo(h);
});
const load = (h: string) => JSON.parse(read(join(h, ".config", "hashstack", "config.json")));

test("a connector's skill can be disabled (an explicit disable wins, with a warning) but not deleted while it is connected", () => {
  const h = tempHome();
  mkdirSync(join(h, ".claude"));
  ok(cli(h, ["connector", "on", "android-agent-lab", "--yes"]));
  const row = (JSON.parse(ok(cli(h, ["skills", "--json"]))) as (Row & { owner: { connector?: string } })[]).find((r) => r.owner.kind === "connector")!;
  const del = cli(h, ["remove", row.id, "--yes"]);
  assert.equal(del.status, 1);
  assert.match(del.stderr, /comes with the connector android-agent-lab, so apply would install it again; turn off android-agent-lab first/);
  ok(cli(h, ["disable", row.id, "--yes"]));
  assert.equal(cliRow(h, row.name).state, "disabled");
  nothingToDo(h);
});
