// The inventory scanner and the read-only `skills` and `status` commands.
// Every home is a temp folder; links are made here, at run time.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CLI, FIXTURES, ROOT, isolatedEnv, tempHome } from "./helpers.ts";
import type { SkillRow } from "../src/contract.ts";
import { idOf, scan, similarPairs, tokenBill, type PluginRecord } from "../src/inventory.ts";
import { describe as describeSkill } from "../src/describe.ts";
import { EMPTY } from "../src/stack-config.ts";
import { planOf, readState, stackState } from "../src/stack-state.ts";

function skill(folder: string, name: string, description: string, eol = "\n") {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), ["---", `name: ${name}`, `description: ${description}`, "---", "", "body"].join(eol));
}
const link = (target: string, path: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  symlinkSync(target, path, "dir");
};
const named = (rows: SkillRow[], name: string) => rows.filter((r) => r.name === name);
const cli = (home: string, args: string[]) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test("a canonical folder with a .claude link is one row, read by Claude and by the .agents readers", () => {
  const home = tempHome();
  skill(join(home, ".agents", "skills", "shared"), "shared", "Shared by every agent.");
  link(join("..", "..", ".agents", "skills", "shared"), join(home, ".claude", "skills", "shared"));
  const rows = named(scan(home), "shared");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].where.root, "agents");
  assert.equal(rows[0].where.link, undefined);
  const agents = rows[0].readers.map((r) => r.agent);
  assert.ok(agents.includes("claude") && agents.includes("codex") && agents.includes("gemini"), JSON.stringify(rows[0].readers));
  assert.deepEqual(rows[0].readers.find((r) => r.agent === "gemini"), { agent: "gemini", confidence: "probed" });
});

test("a link into a git checkout is yours, even when the install record names the same folder", () => {
  const home = tempHome();
  const checkout = mkdtempSync(join(tmpdir(), "hs-checkout-"));
  mkdirSync(join(checkout, ".git"));
  skill(join(checkout, "skills", "mine"), "mine", "My own skill.");
  link(join(checkout, "skills", "mine"), join(home, ".claude", "skills", "mine"));
  const [row] = scan(home, { installRecord: { "src:mine": { dir: "mine", scope: "global" } }, selected: { "src:mine": "coding" } });
  assert.deepEqual(row.owner, { kind: "yours" });
  assert.equal(row.where.root, "claude");
  assert.equal(row.where.path, join(home, ".claude", "skills", "mine"));
  assert.equal(row.where.link, join(checkout, "skills", "mine"));
  assert.deepEqual(row.readers, [{ agent: "claude", confidence: "documented" }]);
});

test("a link in .agents is yours too: the skills CLI installs real folders there", () => {
  const home = tempHome();
  const checkout = mkdtempSync(join(tmpdir(), "hs-checkout-"));
  skill(join(checkout, "mine"), "mine", "My own skill.");
  link(join(checkout, "mine"), join(home, ".agents", "skills", "mine"));
  const [row] = scan(home, { installRecord: { "src:mine": { dir: "mine", scope: "global" } } });
  assert.equal(row.where.root, "agents");
  assert.deepEqual(row.owner, { kind: "yours" });
});

test("a root folder behind a link still groups by physical folder", () => {
  const home = tempHome();
  skill(join(home, ".agents", "skills", "shared"), "shared", "Shared.");
  link(join(home, ".agents", "skills"), join(home, ".claude", "skills"));
  const rows = scan(home);
  assert.equal(rows.length, 1, JSON.stringify(rows.map((r) => r.where)));
  assert.ok(rows[0].readers.some((r) => r.agent === "claude"));
});

test("the install record owns only the .agents folder; a same-name folder in another root stays yours", () => {
  const home = tempHome("installed");
  const record = { "alpha:alpha-one": { dir: "alpha-one", scope: "global" as const } };
  const unselected = named(scan(home, { installRecord: record }), "alpha-one");
  assert.deepEqual(unselected.find((r) => r.where.root === "agents")!.owner, { kind: "notChosen", ref: "alpha:alpha-one" });
  assert.deepEqual(unselected.find((r) => r.where.root === "codex")!.owner, { kind: "yours" });
  const selected = named(scan(home, { installRecord: record, selected: { "alpha:alpha-one": "coding" } }), "alpha-one");
  assert.deepEqual(selected.find((r) => r.where.root === "agents")!.owner, { kind: "category", category: "coding", ref: "alpha:alpha-one" });
});

test("the same name in two roots gives duplicates that point at each other", () => {
  const rows = named(scan(tempHome("installed")), "alpha-one");
  assert.equal(rows.length, 2);
  const [a, b] = rows;
  assert.deepEqual(a.installedTwice, [b.id]);
  assert.deepEqual(b.installedTwice, [a.id]);
  assert.equal(b.description, "The user's own independent copy, not a link.");
});

test("a dangling link is reported as missing and costs nothing", () => {
  const home = tempHome();
  link(join(home, "gone"), join(home, ".claude", "skills", "ghost"));
  const rows = scan(home);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, "missing");
  assert.equal(rows[0].where.link, join(home, "gone"));
  assert.equal(rows[0].tokens, 0);
  assert.deepEqual(tokenBill(rows), []);
});

test("a skills-dir plugin is treated as a plugin, not as a skill", () => {
  const home = tempHome();
  const plugin = join(home, ".claude", "skills", "dir-plugin");
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
  writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "dir-plugin" }));
  skill(join(plugin, "skills", "inner"), "inner", "A skill inside a plugin folder.");
  const rows = scan(home);
  assert.deepEqual(rows.map((r) => [r.name, r.where.root, r.owner]), [["inner", "plugin", { kind: "plugin", plugin: "dir-plugin" }]]);
  assert.deepEqual(rows[0].readers, [{ agent: "claude", confidence: "documented" }]);
  assert.equal(rows[0].id, idOf({ plugin: "dir-plugin", skill: "inner" }));
});

test("plugin rows come from the port: installPath, or readFromFolder when the record has one", () => {
  const home = tempHome();
  const records: PluginRecord[] = JSON.parse(readFileSync(join(FIXTURES, "stack", "plugin-list.json"), "utf8").replaceAll("$HOME", home));
  const [cached, inline] = records;
  skill(join(cached.installPath, "skills", "alpha"), "alpha", "From the plugin cache.");
  skill(join(inline.installPath, "skills", "stale"), "stale", "A cache copy Claude doesn't read.");
  skill(join(inline.readFromFolder!, "skills", "beta"), "beta", "From the marketplace folder.");
  const off = { ...cached, id: "off-plugin@fixture-mkt", enabled: false, installPath: join(home, "off") };
  skill(join(off.installPath, "skills", "gamma"), "gamma", "A disabled plugin's skill.");
  const rows = scan(home, { plugins: { installed: () => [...records, off] } });
  assert.deepEqual(rows.map((r) => [r.name, r.owner]), [
    ["alpha", { kind: "plugin", plugin: "fixture-plugin@fixture-mkt" }],
    ["beta", { kind: "plugin", plugin: "inline-plugin@fixture-mkt" }],
  ]);
});

test("CRLF and non-ASCII descriptions parse cleanly and cost their UTF-8 bytes", () => {
  const home = tempHome();
  const desc = "Résumé helper — 日本語 ✓";
  skill(join(home, ".agents", "skills", "crlf"), "crlf", desc, "\r\n");
  const [row] = scan(home);
  assert.equal(row.description, desc);
  const block = `name: crlf\r\ndescription: ${desc}`;
  assert.equal(row.bytes, Buffer.byteLength(block, "utf8"));
  assert.ok(row.bytes > block.length, "counted in bytes, not characters");
  assert.equal(row.tokens, Math.round(row.bytes / 4));
});

test("quoted and folded descriptions are read as their text", () => {
  const home = tempHome();
  mkdirSync(join(home, ".agents", "skills", "quoted"), { recursive: true });
  writeFileSync(join(home, ".agents", "skills", "quoted", "SKILL.md"), '---\nname: "quoted"\ndescription: "Says: hello."\n---\n');
  mkdirSync(join(home, ".agents", "skills", "folded"), { recursive: true });
  writeFileSync(join(home, ".agents", "skills", "folded", "SKILL.md"), "---\nname: folded\ndescription: >-\n  Spans two\n  lines.\nlicense: MIT\n---\n");
  assert.deepEqual(scan(home).map((r) => [r.name, r.description]), [["folded", "Spans two lines."], ["quoted", "Says: hello."]]);
});

test("the disable folder is never scanned; disabled keys become rows that cost nothing", () => {
  const home = tempHome("installed");
  skill(join(home, ".config", "hashstack", "disabled", "abc123", "files", "hidden"), "hidden", "Disabled; no agent reads it.");
  skill(join(home, ".config", "hashstack", "backups", "skills", "x", "hidden2"), "hidden2", "A backup.");
  link(join("..", "..", ".agents", "skills", "alpha-one"), join(home, ".claude", "skills", "alpha-one"));
  // The second key names the .claude link to the skill: it matches the skill's row, not a phantom.
  const rows = scan(home, { disabled: [{ root: "claude", name: "old-thing" }, { root: "claude", name: "alpha-one" }] });
  assert.deepEqual(named(rows, "hidden").concat(named(rows, "hidden2")), []);
  const disabled = named(rows, "old-thing")[0];
  assert.equal(disabled.state, "disabled");
  assert.equal(disabled.id, idOf({ root: "claude", name: "old-thing" }));
  assert.deepEqual(disabled.readers, []);
  // A disabled key whose folder is back on disk is drift: apply disables it again.
  assert.equal(rows.find((r) => r.where.root === "agents")!.state, "reenabled");
  assert.equal(named(rows, "alpha-one").length, 2, "the skill and the user's .codex copy, nothing more");
  assert.deepEqual(tokenBill(rows).map((b) => b.name), ["alpha-one"]);
});

test("project folders are scanned only when listed", () => {
  const home = tempHome();
  const project = mkdtempSync(join(tmpdir(), "hs-project-"));
  skill(join(project, ".agents", "skills", "proj"), "proj", "A project skill.");
  link(join("..", "..", ".agents", "skills", "proj"), join(project, ".claude", "skills", "proj"));
  assert.deepEqual(scan(home), []);
  const [row] = scan(home, { projects: [project] });
  assert.deepEqual(row.where.scope, { project });
  assert.ok(row.readers.some((r) => r.agent === "claude"));
  assert.equal(row.id, idOf({ project, root: "agents", name: "proj" }));
});

test("near-duplicates flag only the paraphrased pair in the fixture set", () => {
  const rows = scan(tempHome("near"));
  const flagged = rows.filter((r) => r.similar.length).map((r) => r.name).sort();
  assert.deepEqual(flagged, ["lint-prose", "prose-sweep"]);
  const lint = named(rows, "lint-prose")[0];
  assert.deepEqual(lint.similar, [{ ref: null, id: named(rows, "prose-sweep")[0].id, name: "prose-sweep" }]);
});

test("similar works over listing descriptions before install", () => {
  const listings = [
    { name: "alpha-lint", description: "Check markdown prose for passive voice, filler words, and awkward phrasing before publishing." },
    { name: "beta-sweep", description: "Check markdown prose for passive voice, filler words, and awkward phrasing before release." },
    { name: "unrelated", description: "Manage Docker containers and compose networks on a remote host." },
  ];
  const pairs = similarPairs(listings);
  assert.equal(pairs.length, 1);
  assert.deepEqual([pairs[0][0].name, pairs[0][1].name], ["alpha-lint", "beta-sweep"]);

  // End-to-end before install: a cached listing's description matches a skill already on disk on CardSkill and SkillDescription.
  const home = tempHome();
  const cachedDir = join(home, ".cache", "hashstack", "upstream");
  mkdirSync(cachedDir, { recursive: true });
  const pin = "c82f95bc9d46711013adb11f692bcd915f559ce0";
  const desc = "Create distinctive production-grade frontend interfaces with bold typography and layout craft.";
  writeFileSync(join(cachedDir, `anthropics__skills@${pin}.json`), JSON.stringify([{ name: "frontend-design", description: desc }]));
  skill(join(home, ".claude", "skills", "my-ui-craft"), "my-ui-craft", "Create distinctive production-grade frontend interfaces with bold typography and layout polish.");
  const read = readState({ home, root: ROOT, env: isolatedEnv(home) }, EMPTY);
  const design = stackState(planOf(read)).categories.find((c) => c.id === "design")!;
  const fd = design.sources.find((s) => s.id === "anthropic-skills" && s.kind === "skills-cli");
  assert.ok(fd && fd.kind === "skills-cli");
  const card = fd.skills.find((s) => s.name === "frontend-design")!;
  assert.equal(card.state, "notInstalled");
  assert.deepEqual(card.similar, [{ ref: null, id: idOf({ root: "claude", name: "my-ui-craft" }), name: "my-ui-craft" }]);
  assert.deepEqual(describeSkill(read, "anthropic-skills:frontend-design").similar, card.similar);
});

test("the same function judges disk rows", () => {
  const rows = scan(tempHome("near"));
  const direct = similarPairs(rows).map(([a, b]) => [a.id, b.id]);
  const fromScan = rows.flatMap((r) => r.similar.map((s) => [r.id, s.id])).filter(([a, b]) => a! < b!);
  assert.equal(direct.length, 1);
  assert.deepEqual(direct.map(([a, b]) => (a < b ? [a, b] : [b, a])), fromScan);
});

test("status token totals for the existing fixtures are unchanged", () => {
  const home = tempHome("installed");
  assert.deepEqual(JSON.parse(cli(home, ["status", "--json"])).skills, [{ name: "alpha-one", bytes: 59 }]);
  const crlf = tempHome();
  skill(join(crlf, ".agents", "skills", "unix"), "x", "does a thing");
  skill(join(crlf, ".agents", "skills", "windows"), "x", "does a thing", "\r\n");
  assert.deepEqual(JSON.parse(cli(crlf, ["status", "--json"])).skills, [{ name: "windows", bytes: 34 }, { name: "unix", bytes: 33 }]);
});

test("skills filters by agent, owner, disabled and duplicates", () => {
  const home = tempHome("installed");
  const ids = (args: string[]) => (JSON.parse(cli(home, ["skills", "--json", ...args])) as SkillRow[]).map((r) => r.where.root);
  assert.deepEqual(ids([]), ["agents", "codex"]);
  assert.deepEqual(ids(["--agent", "gemini"]), ["agents"]);
  assert.deepEqual(ids(["--owner", "plugin"]), []);
  assert.deepEqual(ids(["--state", "disabled"]), []);
  assert.deepEqual(ids(["--duplicates"]), ["agents", "codex"]);
  assert.match(cli(home, ["skills"]), /alpha-one  \[installed twice\]/);
  const bad = spawnSync(process.execPath, [CLI, "skills", "--agent", "nobody"], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
  assert.equal(bad.status, 1);
});

function snapshot(dir: string, out: Record<string, string> = {}, rel = ""): Record<string, string> {
  for (const name of readdirSync(join(dir, rel))) {
    const p = join(rel, name);
    const st = lstatSync(join(dir, p));
    if (st.isSymbolicLink()) out[p] = `link ${readlinkSync(join(dir, p))}`;
    else if (st.isDirectory()) { out[p] = "dir"; snapshot(dir, out, p); }
    else out[p] = `file ${createHash("sha256").update(readFileSync(join(dir, p))).digest("hex")}`;
  }
  return out;
}

test("status and skills write nothing", () => {
  const home = tempHome("installed");
  link(join("..", "..", ".agents", "skills", "alpha-one"), join(home, ".claude", "skills", "alpha-one"));
  link(join(home, "gone"), join(home, ".claude", "skills", "ghost"));
  const before = snapshot(home);
  for (const args of [["status"], ["status", "--json"], ["skills"], ["skills", "--json"]]) cli(home, args);
  assert.deepEqual(snapshot(home), before);
});
