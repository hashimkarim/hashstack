// One action, three surfaces: the command a person types, the web panel's
// server, and the native app each show the same steps, write nothing while
// showing them, and leave the same status and the same files. Every case starts from the same
// HOME, put back at the same path. The native app takes part when
// desktop/gpui/tests/parity.rs runs this file: HASHSTACK_PARITY_NATIVE is the
// program that does what its window does, and HASHSTACK_PARITY_CLI the Rust
// command line it runs.
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ACTIONS } from "../src/actions.ts";
import type { ActionId, Intent, Steps } from "../src/contract.ts";
import { idOf } from "../src/inventory.ts";
import { CLI, ROOT, snapshot } from "./helpers.ts";
import { ACTION_BODIES, build, fixTimes, normalise, run } from "./panel-fixture.ts";

type Body = { action: ActionId } & Record<string, unknown>;
type Case = {
  name: string;
  body: Body;
  /** What a person types for it, without `--yes`. */
  typed: string[];
  input?: string;
  /** The typed command names one change, the panel sends a batch: the steps match, not the batch's own title. */
  stepsOnly?: boolean;
  /** Why it is shown but not run. */
  notRun?: string;
  /** Why the native app has no such button. */
  notNative?: string;
};

const NATIVE = process.env.HASHSTACK_PARITY_NATIVE;
const b = build("populated");
const kept = mkdtempSync(join(tmpdir(), "hs-parity-"));
const copy = (from: string, to: string) => cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
copy(b.home, kept);
const START = snapshot(b.home);
function putBack() {
  rmSync(b.home, { recursive: true });
  copy(kept, b.home);
  assert.equal(snapshot(b.home), START, "every surface starts from the same HOME");
}

/** What a person types for each action, given the panel's request. */
const TYPED: Record<ActionId, (body: any) => string[]> = {
  "stack-apply": () => ["stack", "apply"],
  "skill-remove": (x) => ["remove", x.id],
  "skill-restore": (x) => ["restore", x.backup],
  "skill-update": (x) => ["skill", "update", x.id],
  "skill-update-all": () => ["skill", "update", "--all"],
  "stack-manage": (x) => ["stack", "manage", x.id],
  "plugin-update": (x) => ["plugin", "update", x.id],
  "rules-refresh": () => ["rules", "refresh"],
  "rules-setup": () => ["rules", "setup", "--backup"],
  "rules-profiles": () => ["profile", "split"],
  backup: () => ["backup"],
  "backup-restore": (x) => ["restore", x.backup],
  "profile-use": (x) => ["profile", "use", x.name],
  "profile-save": (x) => ["profile", "save", x.name],
  "profile-new": (x) => ["profile", "new", x.name],
  "profile-remove": (x) => ["profile", "remove", x.name],
  "projects-add": (x) => ["projects", "add", x.dir],
  "projects-remove": (x) => ["projects", "remove", x.dir],
  "folder-add": (x) => ["folder", "add", x.dir, "--profile", x.profile, "--agent", x.agent, "--with", x.with.join(","), "--follow"],
  "folder-apply": (x) => ["folder", "apply", x.dir],
  "folder-follow": (x) => ["folder", "follow", x.dir, x.on ? "on" : "off"],
  "folder-remove": (x) => ["folder", "remove", x.dir],
  try: (x) => ["try", x.category, x.preset, "--project", x.project],
  "deploy-save": ({ target: t }) => ["deploy", "add", t.name, "--replace", "--kind", t.kind, "--host", t.host, "--user", t.user, "--port", t.port, ...t.secrets.flatMap((s: { key: string; ref: string }) => ["--secret", `${s.key}=${s.ref}`])],
  "deploy-remove": (x) => ["deploy", "remove", x.name],
  "agent-install": (x) => ["agents", "install", x.name],
  "setup-done": () => ["init", "--done"],
  "hashstack-update": () => ["update"],
  "hook-install": () => ["hook", "install"],
  "hook-uninstall": () => ["hook", "uninstall"],
  "changes-apply": () => ["stack", "apply", "--changes", "-"],
};
const NOT_RUN: Partial<Record<ActionId, string>> = {
  "hashstack-update": "it would pull this checkout",
  "agent-install": "it would download the vendor's installer",
};
const NOT_NATIVE: Partial<Record<ActionId, string>> = {
  "hook-install": "live sync has no control in either window yet",
  "hook-uninstall": "live sync has no control in either window yet",
};
const actions = (Object.keys(ACTIONS) as ActionId[]).map((action): Case => {
  const body = { action, ...ACTION_BODIES[action](b) };
  return { name: action, body, typed: TYPED[action](body), input: ACTIONS[action].input?.(body), notRun: NOT_RUN[action], notNative: NOT_NATIVE[action] };
});

const PLUGIN = "fixture-plugin@fixture-mkt";
const ownSkill = idOf({ root: "claude", name: "sql-review" });
const disabledSkill = idOf({ root: "agents", name: "release-notes" });
/** Each kind of unsaved change, and the one command that does the same; the kinds with none are the batch itself. */
const CHANGES: [string, Intent, string[]?][] = [
  ["a preset", { kind: "choose", category: "academic", to: { preset: "thesis-skills" } }, ["stack", "set", "academic", "thesis-skills"]],
  ["a category off", { kind: "choose", category: "design", to: "off" }, ["stack", "set", "design", "off"]],
  ["your own mix", { kind: "choose", category: "design", to: "ownMix" }],
  ["a skill on", { kind: "skill", category: "coding", ref: "dzhng-skills:write-docs", on: true }, ["stack", "enable", "coding", "dzhng-skills:write-docs"]],
  ["a skill off", { kind: "skill", category: "coding", ref: "dzhng-skills:review", on: false }, ["stack", "disable", "coding", "dzhng-skills:review"]],
  ["a source's skills on", { kind: "source", category: "coding", source: "dzhng-skills", on: true }],
  ["a connected app on", { kind: "connector", id: "themespace", on: true }, ["connector", "on", "themespace"]],
  ["a connected app off", { kind: "connector", id: "android-agent-lab", on: false }, ["connector", "off", "android-agent-lab"]],
  ["a Claude plugin off", { kind: "plugin", id: PLUGIN, on: false }, ["plugin", "disable", PLUGIN]],
  ["your own skill off", { kind: "disk", id: ownSkill, on: false }, ["disable", ownSkill]],
  ["your own skill on", { kind: "disk", id: disabledSkill, on: true }, ["enable", disabledSkill]],
];
const changes = CHANGES.map(([name, intent, typed]): Case => {
  const body: Body = { action: "changes-apply", intents: [intent] };
  return { name: `change: ${name}`, body, typed: typed ?? TYPED["changes-apply"](body), input: typed ? undefined : ACTIONS["changes-apply"].input!(body), stepsOnly: !!typed };
});

type Surface = { name: string; preview(c: Case): Promise<Steps>; refusal(c: Case): Promise<string>; run(c: Case): Promise<void>; skips?(c: Case): string | undefined };

const typed: Surface = {
  name: "command line",
  preview: async (c) => JSON.parse(run(b, [...c.typed, "--dry-run", "--json"], { input: c.input }).stdout),
  refusal: async (c) => {
    const r = run(b, [...c.typed, "--dry-run", "--json"], { input: c.input, ok: false });
    assert.notEqual(r.status, 0);
    return r.stderr;
  },
  // `--yes` where the command asks; one that never asks takes it too or refuses it, so it is only added when the action has it.
  run: async (c) => void run(b, [...c.typed, ...((ACTIONS[c.body.action].args(c.body) as string[]).includes("--yes") ? ["--yes"] : [])], { input: c.input }),
};

// The real server, as `hashstack ui` starts it.
const ui = spawn(b.node, [CLI, "ui", "--no-open"], { cwd: ROOT, env: b.env, stdio: ["ignore", "pipe", "inherit"] });
after(() => {
  ui.kill();
  for (const dir of [b.home, kept]) rmSync(dir, { recursive: true, force: true });
});
const [origin, token] = await new Promise<string[]>((resolve, reject) => {
  let said = "";
  ui.on("exit", () => reject(new Error(`hashstack ui stopped: ${said}`)));
  ui.stdout.on("data", (d) => {
    const at = /(http:\/\/\S+)\/#t=(\S+)/.exec((said += d));
    if (at) resolve([at[1], at[2]]);
  });
});
/**
 * One POST on a fresh connection. A pooled one can be closed under it: the
 * server drops idle connections after Node's 5 s keep-alive timeout, about
 * the time the other surfaces take between two web requests.
 */
function post(path: string, body: Body, status = 200): Promise<string> {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(`${origin}${path}`, { method: "POST", agent: false, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data), "x-hashstack-token": token } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d: string) => (text += d));
      res.on("end", () => {
        try { assert.equal(res.statusCode, status, text); resolve(text); } catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.end(data);
  });
}
const web: Surface = {
  name: "web panel",
  preview: async (c) => JSON.parse(await post("/api/preview", c.body)),
  refusal: (c) => post("/api/preview", c.body, 400),
  run: async (c) => {
    const said = await post("/api/action", c.body);
    assert.deepEqual(JSON.parse(said.trim().split("\n").at(-1)!), { exit: 0 }, said);
  },
};

function native(what: "preview" | "run", c: Case, code = 0): string {
  const r = spawnSync(NATIVE!, { encoding: "utf8", input: JSON.stringify(c.body), env: { ...b.env, HASHSTACK_PARITY: what, HASHSTACK_NODE: b.node, HASHSTACK_ROOT: ROOT, HASHSTACK_CLI: process.env.HASHSTACK_PARITY_CLI } });
  assert.equal(r.status, code, `${r.stdout}${r.stderr}`);
  return r.stdout;
}
const app: Surface = {
  name: "native app",
  preview: async (c) => JSON.parse(native("preview", c)),
  refusal: async (c) => native("preview", c, 1),
  run: async (c) => void native("run", c),
  skips: (c) => c.notNative,
};
const SURFACES = [typed, web, ...(NATIVE ? [app] : [])];

const told = (value: unknown) => JSON.parse(normalise(JSON.stringify(value), b.home));
/** The steps a person reads; a batch's title, action and echoed changes are the batch's own. */
const shown = (c: Case, s: Steps) => told(c.stepsOnly ? { ...s, action: null, title: null, intents: null } : s);
const status = () => told(JSON.parse(run(b, ["status", "--json"]).stdout));
/** Every file and link in HOME, with what it holds. */
function files(dir = b.home): string[] {
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name);
    const st = lstatSync(path);
    if (st.isDirectory()) return files(path);
    return [fixTimes(`${path.slice(b.home.length)} ${st.isSymbolicLink() ? `-> ${readlinkSync(path)}` : readFileSync(path, "utf8")}`)];
  });
}

test("a command, the web panel and the native app do the same thing", async (t) => {
  for (const c of [...actions, ...changes]) {
    await t.test(c.name, async (t) => {
      let want: { steps: unknown; status: unknown; files: string[] } | undefined;
      for (const surface of SURFACES) {
        await t.test(surface.name, { skip: surface.skips?.(c) }, async () => {
          putBack();
          const steps = shown(c, await surface.preview(c));
          assert.equal(snapshot(b.home), START, "showing the steps wrote something");
          if (!c.notRun) await surface.run(c);
          const got = { steps, status: status(), files: files() };
          assert.deepEqual(got.steps, (want ??= got).steps, "the steps differ from the command line's");
          assert.deepEqual(got.status, want.status, "the status after it differs from the command line's");
          assert.deepEqual(got.files, want.files, "the files after it differ from the command line's");
        });
      }
    });
  }
});

test("a refusal reads the same in all three", async () => {
  putBack();
  const refused: [Body, RegExp][] = [
    [{ action: "profile-remove", name: "work" }, /work/],
    [{ action: "profile-use", name: "nobody" }, /nobody/],
    [{ action: "changes-apply", intents: [{ kind: "choose", category: "nope", to: "off" }] }, /nope/],
  ];
  for (const [body, why] of refused) {
    const c: Case = { name: body.action, body, typed: TYPED[body.action](body), input: ACTIONS[body.action].input?.(body) };
    const said = await typed.refusal(c);
    assert.match(said, why);
    for (const surface of SURFACES) assert.equal((await surface.refusal(c)).trim(), said.trim(), `${surface.name}: ${body.action}`);
  }
  assert.equal(snapshot(b.home), START, "a refusal wrote something");
});
