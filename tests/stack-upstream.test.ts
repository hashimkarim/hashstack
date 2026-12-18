// Show everything upstream, two picks for one folder, Compare and Try, end
// to end against the shipped manifest, in temp HOMEs and temp projects, with
// the fake skills CLI (recorded -l listings, synthetic skills).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { record as remember } from "../src/install-record.ts";
import { disable, disabledStatus, disabledStore, readDisabledStore, swap, enable } from "../src/disable.ts";
import { frontmatter, tokensOf } from "../src/inventory.ts";
import { install } from "../src/skills-cli.ts";
import { checkProjectDir, configPath } from "../src/stack-config.ts";
import { CLI, ROOT, fakeBin, fakeRunner, isolatedEnv, tempHome } from "./helpers.ts";

const AGENTS = (home: string, dir = "") => join(home, ".agents", "skills", dir);
const read = (p: string) => readFileSync(p, "utf8");
const json = (p: string) => JSON.parse(read(p));
const record = (h: string) => json(join(h, ".config", "hashstack", "installed.json"));
const design = (h: string) => JSON.parse(ok(cli(h, ["stack", "--json"]))).categories.find((c: { id: string }) => c.id === "design");
const sourceSkills = (h: string, id: string) => design(h).sources.find((s: { id: string }) => s.id === id).skills as { ref: string; state: string; curated: boolean }[];

function home() {
  const h = tempHome();
  mkdirSync(join(h, ".claude"));
  return h;
}
const logs = mkdtempSync(join(tmpdir(), "hs-logs-"));
function cli(h: string, args: string[]) {
  const { node } = fakeBin(["npx"]);
  return spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(h), HASHSTACK_FAKE_LOG: join(logs, `${h.replaceAll(/[\\/:]/g, "_")}.log`) } });
}
const ok = (r: ReturnType<typeof cli>) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
const npxCalls = (h: string) => { const p = join(logs, `${h.replaceAll(/[\\/:]/g, "_")}.log`); return existsSync(p) ? read(p).trim().split("\n").map((l) => JSON.parse(l) as { argv: string[]; cwd: string }) : []; };

/** Every path, link target and file under a folder, hashed; `skip` names relative paths to leave out. */
function snapshot(dir: string, skip: string[] = []): string {
  const h = createHash("sha256");
  const walk = (p: string, rel: string) => {
    if (skip.includes(rel)) return;
    const st = lstatSync(p);
    if (st.isSymbolicLink()) h.update(`L ${rel} ${readlinkSync(p)}\0`);
    else if (st.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n), rel ? `${rel}/${n}` : n);
    else h.update(`F ${rel}\0`).update(readFileSync(p));
  };
  walk(dir, "");
  return h.digest("hex");
}

test("sources lists curated skills offline; --all fetches the whole listing once, marks the curated ones, and caches it", () => {
  const h = home();
  const curated = JSON.parse(ok(cli(h, ["sources", "open-design", "--json"])));
  assert.equal(curated.state, "curated");
  assert.deepEqual(curated.skills.map((s: { name: string }) => s.name), ["design-brief", "reference-design-contract", "pptx-html-fidelity-audit"]);
  assert.equal(npxCalls(h).length, 0, "without --all nothing is fetched");
  const all = JSON.parse(ok(cli(h, ["sources", "open-design", "--all", "--json"])));
  assert.equal(all.state, "cached");
  assert.equal(all.skills.length, 170);
  assert.ok(all.skills.every((s: { name: string; dir: string }) => s.dir && !s.dir.includes("/")), "each skill carries the folder it installs into");
  assert.deepEqual(all.skills.filter((s: { curated: boolean }) => s.curated).map((s: { name: string }) => s.name).sort(), ["design-brief", "pptx-html-fidelity-audit", "reference-design-contract"]);
  ok(cli(h, ["sources", "open-design", "--all"]));
  assert.equal(npxCalls(h).length, 1, "the listing is cached by commit");
  assert.match(ok(cli(h, ["sources"])), /open-design {2}nexu-io\/open-design@b7b1fc18b5e1 {2}3 curated skills, 170 at the pin/);
  assert.equal(cli(h, ["sources", "nope"]).status, 1);
});

test("An own mix accepts a show-all ref only when it is in the cached listing; forged names are refused, and a cleared cache doesn't disable an installed pick", () => {
  const h = home();
  const add = (ref: string) => cli(h, ["stack", "enable", "design", ref, "--yes"]);
  assert.match(add("open-design:frontend-design").stderr, /isn't in open-design's listing at its pin/);
  ok(cli(h, ["sources", "open-design", "--all"]));
  for (const forged of ["open-design:not-listed", "open-design:../up", "open-design:a&calc", "nope:frontend-design"]) {
    const r = add(forged);
    assert.equal(r.status, 1, forged);
    assert.ok(!existsSync(configPath(h)), `${forged}: nothing saved`);
  }
  ok(add("open-design:frontend-design"));
  assert.ok(existsSync(join(AGENTS(h, "frontend-design"), "SKILL.md")));
  assert.match(read(join(AGENTS(h, "frontend-design"), "SKILL.md")), /a second frontend skill/);
  const shown = sourceSkills(h, "open-design").find((s) => s.ref === "open-design:frontend-design");
  assert.deepEqual([shown?.state, shown?.curated], ["enabled", false], "a show-all pick is shown in its card so it can be unticked");

  rmSync(join(h, ".cache"), { recursive: true });
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/, "its install record vouches for it without the cache");
  ok(cli(h, ["stack", "disable", "design", "open-design:frontend-design", "--yes"]));
  assert.ok(!existsSync(AGENTS(h, "frontend-design")), "a drop is accepted without the listing, and disables");
});

test("two picks for one folder swap through apply, offline, each apply leaving nothing to do", () => {
  const h = home();
  ok(cli(h, ["sources", "open-design", "--all"]));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const skill = () => read(join(AGENTS(h, "frontend-design"), "SKILL.md"));
  const clean = () => assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);
  const lockSource = () => json(join(h, ".agents", ".skill-lock.json")).skills["frontend-design"]?.source;
  assert.match(skill(), /design-judgment/);

  // Ticking open-design's frontend-design unticks Anthropic's: disable one, install the other, in one apply.
  const there = ok(cli(h, ["stack", "enable", "design", "open-design:frontend-design", "--yes"]));
  assert.match(there, /Disable agents:frontend-design[\s\S]*Install frontend-design from nexu-io\/open-design/);
  assert.match(skill(), /a second frontend skill/);
  assert.equal(lockSource(), "nexu-io/open-design");
  assert.equal(readlinkSync(join(h, ".claude", "skills", "frontend-design")), join("..", "..", ".agents", "skills", "frontend-design"));
  clean();
  const states = () => Object.fromEntries(design(h).sources.flatMap((s: { skills?: { ref: string; state: string }[] }) => s.skills ?? []).filter((s: { ref: string }) => s.ref.endsWith(":frontend-design")).map((s: { ref: string; state: string }) => [s.ref, s.state]));
  assert.deepEqual(states(), { "anthropic-skills:frontend-design": "disabled", "open-design:frontend-design": "enabled" });
  // The live folder is open-design's: skills lists it as that pick, and compare gives the disabled partner its own cost, from its disabled copy.
  const rows = JSON.parse(ok(cli(h, ["skills", "--json"]))) as { dir: string; state: string; tokens: number; owner: { ref?: string } }[];
  const live = rows.find((r) => r.dir === "frontend-design" && r.state !== "disabled")!;
  assert.equal(live.owner.ref, "open-design:frontend-design");
  const cmp = JSON.parse(ok(cli(h, ["compare", "design", "frontend-design-unslop", "--json"])));
  const slot = readdirSync(disabledStore(h)).find((id) => existsSync(join(disabledStore(h), id, "files", "frontend-design", "SKILL.md")))!;
  const stored = frontmatter(read(join(disabledStore(h), slot, "files", "frontend-design", "SKILL.md"))).block;
  assert.deepEqual(cmp.presets[0].skills.find((x: { ref: string }) => x.ref === "anthropic-skills:frontend-design").tokens, { value: tokensOf(Buffer.byteLength(stored)), exact: true });
  assert.notEqual(tokensOf(Buffer.byteLength(stored)), live.tokens, "not the live partner's cost");

  // Back: a swap, with no skills CLI run.
  const calls = npxCalls(h).length;
  const back = ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  assert.match(back, /Switch skills at ~\/.agents\/skills\/frontend-design: disable open-design:frontend-design/);
  assert.equal(npxCalls(h).length, calls, "swapping back works offline");
  assert.match(skill(), /design-judgment/);
  assert.equal(lockSource(), "anthropics/skills");
  assert.ok(existsSync(join(h, ".claude", "skills", "frontend-design", "SKILL.md")), "Claude's link is back");
  assert.deepEqual(states(), { "anthropic-skills:frontend-design": "enabled" }, "an unpicked show-all skill leaves the card");
  clean();

  // And there again, as a swap the other way.
  assert.match(ok(cli(h, ["stack", "enable", "design", "open-design:frontend-design", "--yes"])), /Switch skills at /);
  assert.match(skill(), /a second frontend skill/);
  clean();

  // Off can't keep two disabled copies in one slot: it says which disable to delete, and disables the rest.
  const off = ok(cli(h, ["stack", "set", "design", "off", "--yes"]));
  assert.match(off, /open-design:frontend-design can't be disabled: the folder's disabled slot holds the disabled copy of anthropic-skills:frontend-design/);
  assert.ok(!existsSync(AGENTS(h, "unslop")));
});

test("a profile keeps a show-all pick that shares a folder: switching profiles swaps the pair, offline", () => {
  const h = home();
  ok(cli(h, ["sources", "open-design", "--all"]));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["stack", "enable", "design", "open-design:frontend-design", "--yes"]));
  ok(cli(h, ["profile", "save", "open"]));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["profile", "save", "plain"]));
  const skill = () => read(join(AGENTS(h, "frontend-design"), "SKILL.md"));
  const calls = npxCalls(h).length;
  assert.match(ok(cli(h, ["profile", "use", "open", "--yes"])), /Switch skills at /);
  assert.match(skill(), /a second frontend skill/);
  assert.ok(design(h).picks.includes("open-design:frontend-design"), "the show-all pick came back with the profile");
  assert.match(ok(cli(h, ["profile", "use", "plain", "--yes"])), /Switch skills at /);
  assert.match(skill(), /design-judgment/);
  assert.equal(npxCalls(h).length, calls, "no skills CLI run either way");
});

test("compare gives each preset's skills, count, cost, needs, licence, check and conflicts, plus the greyed app entry", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const cmp = JSON.parse(ok(cli(h, ["compare", "design", "frontend-design-unslop", "stitch", "--json"])));
  assert.deepEqual(cmp.current, { preset: "frontend-design-unslop" });
  assert.deepEqual(cmp.presets.map((p: { id: string }) => p.id), ["frontend-design-unslop", "stitch"]);
  const [mine, stitch] = cmp.presets;
  assert.equal(mine.count, 2);
  assert.ok(mine.tokens.value > 0 && mine.tokens.exact, "installed skills have an exact cost");
  assert.equal(stitch.tokens, null, "skills neither on disk nor listed have no figure");
  assert.match(stitch.requires[0].label, /Stitch MCP server/);
  assert.equal(stitch.skills[0].licence, "Apache-2.0");
  assert.match(stitch.check.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(Object.values(stitch.check.commits)[0] as string, /^[0-9a-f]{40}$/);
  assert.ok(stitch.check.note);
  assert.deepEqual(stitch.conflicts, []);
  assert.equal(cmp.listed[0].title, "Open Design app");
  assert.equal(cli(h, ["compare", "design", "nope"]).status, 1);
  assert.equal(cli(h, ["compare", "release"]).status, 1, "coming soon has nothing to compare");
});

test("checkProjectDir refuses agents' and hashstack's folders, over-long paths and NUL, on the real path", () => {
  const h = tempHome();
  for (const d of [".claude/skills", ".codex", ".gemini", ".cursor", ".agents", ".config/hashstack/disabled"]) mkdirSync(join(h, d), { recursive: true });
  for (const d of [".claude", ".claude/skills", ".codex", ".gemini", ".cursor", ".agents", ".config/hashstack", ".config/hashstack/disabled"]) {
    assert.throws(() => checkProjectDir(h, join(h, d)), /a folder your agents or hashstack keep for themselves/, d);
  }
  const sneaky = join(mkdtempSync(join(tmpdir(), "hs-link-")), "proj");
  symlinkSync(join(h, ".claude"), sneaky);
  assert.throws(() => checkProjectDir(h, sneaky), /keep for themselves/, "a link into ~/.claude is judged by where it leads");
  assert.throws(() => checkProjectDir(h, `/${"a".repeat(1024)}`), /at most 1024 characters/);
  assert.throws(() => checkProjectDir(h, "/tmp/a\0b"), /absolute path/);
  mkdirSync(join(h, "Git", "site"), { recursive: true });
  assert.equal(checkProjectDir(h, join(h, "Git", "site")), join(h, "Git", "site"), "a project inside HOME is fine");
});

test("try installs into one project only: HOME and a sibling project stay byte-identical but for the project list and its record", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  // The global stack as stack --json shows it, less the project list Try adds to.
  const globalState = () => JSON.parse(ok(cli(h, ["stack", "--json"])));
  const globalStack = globalState();
  const projects = mkdtempSync(join(tmpdir(), "hs-projects-"));
  const project = join(projects, "site");
  const sibling = join(projects, "other");
  mkdirSync(project);
  mkdirSync(join(sibling, ".agents", "skills", "mine"), { recursive: true });
  writeFileSync(join(sibling, ".agents", "skills", "mine", "SKILL.md"), "---\nname: mine\ndescription: a sibling's skill\n---\n");
  const config = json(configPath(h));
  // live.json too: every write stamps it, and it lists project skills (specs/live-sync.md).
  const own = [".config/hashstack/config.json", ".config/hashstack/installed.json", ".config/hashstack/live.json"];
  const [homeBefore, siblingBefore] = [snapshot(h, own), snapshot(sibling)];

  const preview = JSON.parse(ok(cli(h, ["try", "design", "stitch", "--project", project, "--dry-run", "--json"])));
  assert.deepEqual(preview.steps.map((x: { kind: string }) => x.kind), ["install"]);
  assert.match(preview.steps[0].text, new RegExp(` into ${project}$`), "into the project only");
  assert.deepEqual(readdirSync(project), [], "a preview changes nothing");

  const out = ok(cli(h, ["try", "design", "stitch", "--project", project, "--yes"]));
  assert.match(out, /into .*site only/);
  const call = npxCalls(h).at(-1)!;
  assert.equal(call.cwd, project, "the project reaches the skills CLI only as its working directory");
  assert.ok(call.argv.includes("-p") && !call.argv.includes(project));
  assert.ok(existsSync(join(project, ".agents", "skills", "stitch-generate-design", "SKILL.md")));
  assert.equal(snapshot(h, own), homeBefore, "nothing else in HOME changed");
  assert.equal(snapshot(sibling), siblingBefore);
  assert.deepEqual(json(configPath(h)), { ...config, projects: [project] }, "the config gained only the project");
  const rec = record(h);
  assert.deepEqual(Object.keys(rec.skills).sort(), ["anthropic-skills:frontend-design", "unslop:unslop"], "the global record is unchanged");
  assert.equal(rec.projects[project]["stitch:stitch::generate-design"].dir, "stitch-generate-design");
  assert.deepEqual(globalState(), globalStack, "the global stack reads the same");
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/, "apply never disables a trial");
  const rows = JSON.parse(ok(cli(h, ["skills", "--json"]))) as { name: string; where: { scope: unknown } }[];
  assert.deepEqual(rows.find((r) => r.name === "stitch::generate-design")?.where.scope, { project, projectDisplay: project }, "the explorer lists it under the project");

  // A skill installed globally can be tried too, without touching its global record; trying again is a no-op.
  ok(cli(h, ["try", "design", "anthropic-skills:frontend-design", "--project", project, "--yes"]));
  assert.ok(existsSync(join(project, ".agents", "skills", "frontend-design", "SKILL.md")));
  assert.deepEqual(globalState(), globalStack);
  assert.match(ok(cli(h, ["try", "design", "stitch", "--project", project, "--yes"])), /nothing to install/);
});

test("try refuses bad folders, unknown picks and installing over a project's own skill", () => {
  const h = home();
  const project = mkdtempSync(join(tmpdir(), "hs-proj-"));
  mkdirSync(join(project, ".claude", "skills", "unslop"), { recursive: true });
  for (const [args, msg] of [
    [["try", "design", "stitch", "--project", h], /home folder/],
    [["try", "design", "stitch", "--project", "relative"], /absolute path/],
    [["try", "design", "stitch", "--project", join(h, ".claude")], /keep for themselves/],
    [["try", "design", "open-design:not-listed", "--project", project], /isn't in open-design's listing/],
    [["try", "release", "x", "--project", project], /unknown category/],
    [["try", "design", "stitch"], /usage/],
  ] as const) {
    const r = cli(h, [...args, "--yes"]);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, msg);
  }
  const out = ok(cli(h, ["try", "design", "frontend-design-unslop", "--project", project, "--yes"]));
  assert.match(out, /\.claude\/skills\/unslop already holds a skill named unslop; not installing over it/);
  assert.ok(existsSync(join(project, ".agents", "skills", "frontend-design")));
  assert.deepEqual(readdirSync(join(project, ".claude", "skills", "unslop")), [], "the project's own folder is untouched");
  assert.deepEqual(json(configPath(h)).projects, [project], "refused tries added no project");
});

test("a swap interrupted at any move is reported as swapping, refused by disable and enable, and finished by running it again", () => {
  const A = ["anthropics/skills", "c82f95bc9d46711013adb11f692bcd915f559ce0"] as const;
  const B = ["nexu-io/open-design", "b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b"] as const;
  for (let failAt = 1; failAt <= 3; failAt++) {
    const h = home();
    const env = isolatedEnv(h);
    const put = ([repo, ref]: readonly [string, string], src: string) => {
      install(h, { repo, ref, names: ["frontend-design"], scope: "global" }, fakeRunner(h, join(logs, "swap.log")), env);
      remember(h, `${src}:frontend-design`, { repo, ref, dir: "frontend-design", scope: "global", installedAt: "2026-12-15T00:00:00.000Z" });
    };
    put(A, "anthropic-skills");
    const { meta } = disable(h, { root: "agents", name: "frontend-design" }, env);
    assert.equal(meta.managed, "anthropic-skills:frontend-design");
    put(B, "open-design");
    let moves = 0;
    const rename = (from: string, to: string) => { if (++moves === failAt) throw new Error("killed"); renameSync(from, to); };
    assert.throws(() => swap(h, meta.disabledId, "open-design:frontend-design", env, { rename }), /killed/);
    assert.equal(disabledStatus(h, readDisabledStore(h).disabled[0], env), "swapping");
    assert.throws(() => enable(h, meta.disabledId, env), /swap of two skills .* is unfinished/);
    assert.throws(() => disable(h, { root: "agents", name: "frontend-design" }, env), /is unfinished/);
    swap(h, meta.disabledId, "open-design:frontend-design", env);
    assert.match(read(join(AGENTS(h, "frontend-design"), "SKILL.md")), /design-judgment/, `failAt ${failAt}: A is back`);
    const [now] = readDisabledStore(h).disabled;
    assert.equal(now.managed, "open-design:frontend-design");
    assert.match(read(join(h, ".config", "hashstack", "disabled", now.disabledId, "files", "frontend-design", "SKILL.md")), /a second frontend skill/);
    assert.equal(disabledStatus(h, now, env), "both");
    assert.equal(json(join(h, ".agents", ".skill-lock.json")).skills["frontend-design"].source, "anthropics/skills");
  }
});
