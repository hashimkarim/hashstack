// Intents and the batch seam (src/changes.ts): `stack apply --changes`, and
// every single-switch command going through the same `intend`. Temp HOMEs
// only, with the fake skills CLI and the fake `claude`.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { adapters, apply } from "../src/apply.ts";
import { commit, intend } from "../src/changes.ts";
import type { Intent } from "../src/contract.ts";
import { idOf, NO_PLUGINS } from "../src/inventory.ts";
import { parseListing } from "../src/skills-cli.ts";
import { load, save } from "../src/stack-config.ts";
import { manualChanges, planOf, readState, type Place } from "../src/stack-state.ts";
import { build, type Built } from "./panel-fixture.ts";
import { CLI, FIXTURES, ROOT, fakeBin, fakeRunner, isolatedEnv, tempHome } from "./helpers.ts";

const OPEN_DESIGN = "b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b";

/** A temp HOME where Claude is present, run with the fake skills CLI. */
function home(): Built {
  const h = tempHome();
  mkdirSync(join(h, ".claude"));
  const { node } = fakeBin(["npx"]);
  return { home: h, node, env: { ...isolatedEnv(h), HASHSTACK_FAKE_LOG: join(h, "fake.log") } };
}
function cli(b: Built, args: string[], input?: string) {
  return spawnSync(b.node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: b.env, input });
}
const ok = (r: ReturnType<typeof cli>) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
const changes = (intents: Intent[]) => JSON.stringify({ version: 1, intents });
const batch = (b: Built, intents: Intent[], ...flags: string[]) => cli(b, ["stack", "apply", "--changes", "-", ...flags], changes(intents));
const previewOf = (b: Built, intents: Intent[]) => JSON.parse(ok(batch(b, intents, "--dry-run", "--json")));

/** open-design's whole listing (170 skills) in the upstream cache, as `sources open-design --all` leaves it. */
function seedOpenDesign(h: string) {
  const dir = join(h, ".cache", "hashstack", "upstream");
  mkdirSync(dir, { recursive: true });
  const listing = parseListing(readFileSync(join(FIXTURES, "stack", "upstream", `nexu-io_open-design@${OPEN_DESIGN}.list.txt`), "utf8"));
  writeFileSync(join(dir, `nexu-io__open-design@${OPEN_DESIGN}.json`), JSON.stringify(listing));
  return listing;
}

/** Every path, link target and file under a folder, hashed: "writes nothing" means this stays equal. */
function snapshot(dir: string): string {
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

/** The batch's io over a real HOME, counting config writes and plans; `install` may stand in for the real one. */
function io(h: string, install?: (real: (op: never) => void) => (op: never) => void) {
  const place: Place = { home: h, root: ROOT, env: isolatedEnv(h) };
  const real = adapters(h, place.env, fakeRunner(h), NO_PLUGINS);
  const run = { ...real, lock: () => () => {}, ...(install ? { install: install(real.install as (op: never) => void) } : {}) };
  const counts = { saves: 0, plans: 0 };
  return {
    counts,
    io: {
      load: () => load(h),
      read: (cfg: ReturnType<typeof load>) => readState(place, cfg),
      save: (cfg: ReturnType<typeof load>) => { counts.saves++; save(h, cfg); },
      plan: (cfg: ReturnType<typeof load>, before: ReturnType<typeof load>) => { counts.plans++; const r = readState(place, cfg); return planOf(r, manualChanges(r, before, cfg)); },
      run: (p: ReturnType<typeof planOf>) => { apply(p.ops, run); },
    },
  };
}

test("a batch is one config write and one plan", () => {
  const { home: h } = home();
  const { io: batchIo, counts } = io(h);
  const r = commit([
    { kind: "choose", category: "design", to: { preset: "frontend-design-unslop" } },
    { kind: "skill", category: "coding", ref: "dzhng-skills:write-spec", on: true },
    { kind: "connector", id: "themespace", on: true },
  ], batchIo);
  assert.deepEqual(r.refused, []);
  assert.deepEqual(counts, { saves: 1, plans: 1 });
  const cfg = load(h);
  assert.deepEqual(cfg.categories, { design: { preset: "frontend-design-unslop" }, coding: { ownMix: ["dzhng-skills:write-spec"] } });
  assert.deepEqual(cfg.connected, ["themespace"]);
  assert.deepEqual(readdirSync(join(h, ".agents", "skills")).sort(), ["frontend-design", "unslop", "write-spec"]);
});

test("any refused intent refuses the batch with every reason, writing nothing", () => {
  const b = home();
  ok(cli(b, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const before = snapshot(b.home);
  const intents: Intent[] = [
    { kind: "connector", id: "themespace", on: true },
    { kind: "choose", category: "nope", to: "off" },
    { kind: "skill", category: "design", ref: "nope:x", on: true },
    { kind: "disk", id: "000000000000", on: true },
  ];
  for (const flags of [["--dry-run", "--json"], ["--yes"]]) {
    const r = batch(b, intents, ...flags);
    assert.equal(r.status, 1, flags.join(" "));
    assert.equal(r.stdout, "", flags.join(" "));
    assert.deepEqual(r.stderr.trim().split("\n").map((l) => l.split(/[.:]/)[0]), ["unknown category", "nope", "nothing is disabled as 000000000000"]);
  }
  assert.equal(snapshot(b.home), before);
});

test("an unknown category is refused by intend, not by the shape check", () => {
  const b = home();
  const shape = batch(b, [{ kind: "choose", category: "design", to: "sideways" } as unknown as Intent], "--dry-run", "--json");
  assert.equal(shape.status, 1);
  assert.match(shape.stderr, /intent 1: to must be "off", "ownMix" or \{"preset": …\}/);
  const meaning = batch(b, [{ kind: "choose", category: "sideways", to: "off" }], "--dry-run", "--json");
  assert.equal(meaning.status, 1);
  assert.match(meaning.stderr, /^unknown category: sideways\. Categories: design, /);
  assert.equal(batch(b, Array(501).fill({ kind: "connector", id: "themespace", on: true }), "--dry-run", "--json").status, 1, "at most 500 intents");
  assert.ok(!existsSync(join(b.home, ".config", "hashstack", "config.json")));
});

test("a changes preview labels every intent", () => {
  const b = home();
  const p = previewOf(b, [
    { kind: "choose", category: "design", to: { preset: "frontend-design-unslop" } },
    { kind: "choose", category: "coding", to: "ownMix" },
    { kind: "choose", category: "academic", to: "off" },
    { kind: "skill", category: "coding", ref: "dzhng-skills:write-spec", on: true },
    { kind: "source", category: "design", source: "unslop", on: false },
    { kind: "connector", id: "themespace", on: true },
  ]);
  assert.deepEqual(p.intents.map((i: { label: string }) => i.label), [
    "Design: frontend-design + unslop",
    "Coding workflow: Your own mix",
    "Academic / thesis: Off",
    "Enable dzhng-skills:write-spec in Coding workflow",
    "Disable all from unslop in Design",
    "Turn on themespace",
  ]);
  assert.deepEqual(p.kept, []);
});

test("Enable all over a source with a same-folder pair keeps one and names it in kept", () => {
  const b = home();
  seedOpenDesign(b.home);
  ok(cli(b, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const p = previewOf(b, [{ kind: "source", category: "design", source: "open-design", on: true }]);
  assert.deepEqual(p.kept, [{ kept: "open-design:frontend-design", dropped: "anthropic-skills:frontend-design", why: "Both install into the folder frontend-design; only one can be installed." }]);
  assert.deepEqual(p.warnings, [], "the pair is resolved, not left as a conflict");
});

test("Enable all over a source larger than 64 skills works", () => {
  const b = home();
  const listing = seedOpenDesign(b.home);
  assert.ok(listing.length > 64);
  const intents: Intent[] = [{ kind: "source", category: "design", source: "open-design", on: true }];
  const r = intend(load(b.home), readState({ home: b.home, root: ROOT, env: b.env }), intents);
  assert.deepEqual(r.refused, []);
  const picks = (r.cfg.categories.design as { ownMix: string[] }).ownMix;
  assert.equal(new Set(picks.map((ref) => ref.split(":")[1])).size, listing.length);
  // One intent crosses to the CLI, which plans one install of every skill.
  const p = previewOf(b, intents);
  assert.equal(p.ops.length, 1);
  assert.equal(p.ops[0].names.length, listing.length);
  const off = intend(r.cfg, readState({ home: b.home, root: ROOT, env: b.env }, r.cfg), [{ kind: "source", category: "design", source: "open-design", on: false }]);
  assert.deepEqual(off.cfg.categories.design, { ownMix: [] });
});

test("an interrupted batch is finished by stack apply", () => {
  const b = home();
  const { io: batchIo } = io(b.home, (real) => {
    let n = 0;
    return (op) => { if (n++) throw new Error("the network went away"); real(op); };
  });
  const r = commit([{ kind: "choose", category: "design", to: { preset: "frontend-design-unslop" } }], batchIo);
  assert.deepEqual(r.refused, []);
  assert.deepEqual(load(b.home).categories.design, { preset: "frontend-design-unslop" }, "the choice was saved before the plan ran");
  assert.deepEqual(readdirSync(join(b.home, ".agents", "skills")), ["frontend-design"]);
  const rest = JSON.parse(ok(cli(b, ["stack", "apply", "--dry-run", "--json"])));
  assert.deepEqual(rest.ops.map((o: { op: string; names: string[] }) => [o.op, o.names]), [["install", ["unslop"]]]);
  ok(cli(b, ["stack", "apply", "--yes"]));
  assert.deepEqual(readdirSync(join(b.home, ".agents", "skills")).sort(), ["frontend-design", "unslop"]);
});

test("a disk intent disables a skill Added by you and records it in config disabled", () => {
  const h = tempHome("installed");
  const b: Built = { home: h, node: process.execPath, env: isolatedEnv(h) };
  const id = idOf({ root: "agents", name: "alpha-one" });
  const rows = JSON.parse(ok(cli(b, ["skills", "--json"]))) as { id: string; owner: { kind: string } }[];
  assert.equal(rows.find((r) => r.id === id)?.owner.kind, "yours");
  ok(batch(b, [{ kind: "disk", id, on: false }], "--yes"));
  assert.ok(!existsSync(join(h, ".agents", "skills", "alpha-one")));
  assert.deepEqual(load(h).disabled, [{ root: "agents", name: "alpha-one" }]);
  ok(batch(b, [{ kind: "disk", id, on: true }], "--yes"));
  assert.ok(existsSync(join(h, ".agents", "skills", "alpha-one", "SKILL.md")));
  assert.deepEqual(load(h).disabled, []);
  assert.deepEqual(load(h).releasing, [], "released once it is back");
});

test("each single-switch command previews the same Steps as its intent through --changes", () => {
  const b = build("populated");
  const row = (name: string, kind: string) => (JSON.parse(ok(cli(b, ["skills", "--json"]))) as { id: string; name: string; owner: { kind: string } }[]).find((r) => r.name === name && r.owner.kind === kind)!.id;
  const sql = row("sql-review", "yours");
  const cases: [string[], Intent[]][] = [
    [["stack", "set", "design", "off"], [{ kind: "choose", category: "design", to: "off" }]],
    [["stack", "enable", "coding", "unslop:unslop"], [{ kind: "skill", category: "coding", ref: "unslop:unslop", on: true }]],
    [["stack", "disable", "coding", "dzhng-skills:review"], [{ kind: "skill", category: "coding", ref: "dzhng-skills:review", on: false }]],
    [["disable", sql], [{ kind: "disk", id: sql, on: false }]],
    [["disable", "agents:frontend-design"], [{ kind: "skill", category: "design", ref: "anthropic-skills:frontend-design", on: false }]],
    [["connector", "on", "themespace"], [{ kind: "connector", id: "themespace", on: true }]],
    [["connector", "off", "android-agent-lab"], [{ kind: "connector", id: "android-agent-lab", on: false }]],
    [["plugin", "disable", "fixture-plugin@fixture-mkt"], [{ kind: "plugin", id: "fixture-plugin@fixture-mkt", on: false }]],
    [["plugin", "enable", "fixture-plugin@fixture-mkt"], [{ kind: "plugin", id: "fixture-plugin@fixture-mkt", on: true }]],
  ];
  const same = ([args, intents]: (typeof cases)[number]) => {
    const single = ok(cli(b, [...args, "--dry-run", "--json"]));
    assert.ok(JSON.parse(single).intents.length, args.join(" "));
    assert.equal(single, ok(batch(b, intents, "--dry-run", "--json")), args.join(" "));
  };
  cases.forEach(same);
  ok(cli(b, ["disable", sql, "--yes"]));
  same([["enable", sql], [{ kind: "disk", id: sql, on: true }]]);
});
