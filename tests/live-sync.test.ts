// Live sync (specs/live-sync.md): the live.json stamp, the hook agents run,
// and hook install/uninstall. Temp HOMEs only, through isolatedEnv(); the CLI
// runs with fakeBin()'s Node and a PATH of fakes, so no real agent is found.
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { SkillRow } from "../src/contract.ts";
import { readDisabledStore } from "../src/disable.ts";
import { noteOf, type Harness } from "../src/hashstack-hook.ts";
import { snapshotOf, type Live } from "../src/live.ts";
import { CLI, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const HOOK = join(ROOT, "src", "hashstack-hook.ts");
const bin = fakeBin(["claude"]);
const cli = (home: string, ...args: string[]) => spawnSync(bin.node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home, { only: bin.dir }) });
const hook = (home: string, h: Harness, input: unknown) =>
  spawnSync(process.execPath, [HOOK, h], { encoding: "utf8", env: isolatedEnv(home), input: typeof input === "string" ? input : JSON.stringify(input) });
const read = (p: string) => readFileSync(p, "utf8");
const livePath = (home: string) => join(home, ".config", "hashstack", "live.json");
const liveOf = (home: string): Live => JSON.parse(read(livePath(home)));

function skill(dir: string, name: string) {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} for tests\n---\nbody\n`);
}
/** A live.json as stampLive would write it, for the hook tests. */
function writeLive(home: string, skills: Live["skills"], rules = "r1") {
  const body = { skills, off: [], rules: { hash: rules, files: ["/rules/AGENTS.md"] } };
  mkdirSync(join(home, ".config", "hashstack"), { recursive: true });
  writeFileSync(livePath(home), JSON.stringify({ version: 1, revision: JSON.stringify(body).length.toString(16) + rules + skills.map((s) => s.name).join(","), ...body }));
}
const ALPHA = { name: "alpha", path: "/s/alpha/SKILL.md", agents: ["claude", "codex", "gemini", "agy"] } as Live["skills"][number];
const BETA = { name: "beta", path: "/s/beta/SKILL.md", agents: ["claude", "codex", "gemini", "agy"] } as Live["skills"][number];

// ---------------------------------------------------------------- the snapshot
test("the snapshot lists live skills with their SKILL.md and readers, what is off, and a revision that follows the content", () => {
  const row = (name: string, state: SkillRow["state"], scope: SkillRow["where"]["scope"] = "global") =>
    ({ name, state, where: { scope, root: "agents", path: `/h/.agents/skills/${name}` }, readers: [{ agent: "codex", confidence: "documented" }] }) as unknown as SkillRow;
  const rows = [row("on", "enabled"), row("back", "reenabled"), row("hidden", "disabled"), row("gone", "missing"), row("local", "enabled", { project: "/w/p" })];
  const store = { disabled: [{ key: { root: "agents", name: "hidden" }, origin: "~/.agents/skills/hidden" }] } as never;
  const removed = [{ key: { plugin: "p@m", skill: "old" }, origin: "~/.claude/plugins/x/old" }] as never;
  const rules = [{ path: "/core/AGENTS.md", text: "be good" }];
  const a = snapshotOf({ rows: () => rows, store }, removed, rules);
  assert.deepEqual(a.skills, [
    { name: "on", path: "/h/.agents/skills/on/SKILL.md", agents: ["codex"] },
    { name: "back", path: "/h/.agents/skills/back/SKILL.md", agents: ["codex"] },
    { name: "local", path: "/h/.agents/skills/local/SKILL.md", agents: ["codex"], project: "/w/p" },
  ]);
  assert.deepEqual(a.off, [{ name: "hidden", origin: "~/.agents/skills/hidden" }, { name: "old", origin: "~/.claude/plugins/x/old" }]);
  assert.deepEqual(a.rules.files, ["/core/AGENTS.md"]);
  assert.equal(snapshotOf({ rows: () => rows, store }, removed, rules).revision, a.revision, "same disk, same revision");
  assert.notEqual(snapshotOf({ rows: () => rows, store }, removed, [{ path: "/core/AGENTS.md", text: "be better" }]).revision, a.revision, "rules count");
  assert.notEqual(snapshotOf({ rows: () => rows.slice(1), store }, removed, rules).revision, a.revision, "skills count");
});

test("a write command stamps live.json; its dry run and read-only commands don't", () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  skill(join(home, ".agents", "skills"), "mine");
  assert.equal(cli(home, "status").status, 0);
  assert.equal(cli(home, "disable", "agents:mine", "--dry-run").status, 0);
  assert.ok(!existsSync(livePath(home)), "nothing stamped by a read or a dry run");

  const off = cli(home, "disable", "agents:mine", "--yes");
  assert.equal(off.status, 0, off.stderr);
  const after = liveOf(home);
  assert.ok(!after.skills.some((s) => s.name === "mine"));
  assert.deepEqual(after.off.map((o) => o.name), ["mine"]);

  const on = cli(home, "enable", readDisabledId(home), "--yes");
  assert.equal(on.status, 0, on.stderr);
  const back = liveOf(home);
  assert.deepEqual(back.skills.filter((s) => s.name === "mine").map((s) => s.path), [join(home, ".agents", "skills", "mine", "SKILL.md")]);
  assert.notEqual(back.revision, after.revision);
});
const readDisabledId = (home: string) => readDisabledStore(home).disabled[0].disabledId;

// ---------------------------------------------------------------- the hook
test("the hook is silent on a session's first call and while nothing changes, then says the change once per session", () => {
  const home = tempHome();
  writeLive(home, [ALPHA]);
  const s1 = { session_id: "one", hook_event_name: "PostToolUse", cwd: "/w" };
  const s2 = { session_id: "two", hook_event_name: "UserPromptSubmit", cwd: "/w" };
  for (const s of [s1, s2]) assert.equal(hook(home, "claude", s).stdout, "", "first call: silent");
  assert.equal(hook(home, "claude", s1).stdout, "", "no change: silent");

  writeLive(home, [BETA]);
  const said = JSON.parse(hook(home, "claude", s1).stdout);
  assert.deepEqual(said, { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: noteOf([BETA], ["alpha"], null) } });
  assert.match(said.hookSpecificOutput.additionalContext, /Now on: beta \(\/s\/beta\/SKILL\.md\)\. Now off: alpha\./);
  assert.equal(hook(home, "claude", s1).stdout, "", "said once");
  assert.equal(JSON.parse(hook(home, "claude", s2).stdout).hookSpecificOutput.hookEventName, "UserPromptSubmit", "each session hears it");
  assert.equal(hook(home, "claude", { ...s1, agent_id: "sub" }).stdout, "", "a subagent's first call is silent too");

  writeLive(home, [BETA], "r2");
  assert.match(JSON.parse(hook(home, "claude", s1).stdout).hookSpecificOutput.additionalContext, /^Your hashstack rules changed: re-read \/rules\/AGENTS\.md\. You don't need a restart\.$/);
});

test("each agent hears only about skills it reads, and a project's skills only inside that project", () => {
  const home = tempHome();
  writeLive(home, []);
  const s = (id: string, cwd: string) => ({ session_id: id, conversationId: id, cwd });
  for (const id of ["c", "x", "p"]) hook(home, "codex", s(id, id === "p" ? "/w/proj/sub" : "/elsewhere"));
  writeLive(home, [{ ...ALPHA, agents: ["claude"] }, { ...BETA, agents: ["codex"], project: "/w/proj" }]);
  assert.equal(hook(home, "codex", s("c", "/elsewhere")).stdout, "", "claude's skill and another project's: nothing for codex here");
  assert.match(JSON.parse(hook(home, "codex", s("p", "/elsewhere")).stdout).hookSpecificOutput.additionalContext, /Now on: beta/, "the folder the session started in counts, wherever it has cd'd since");
});

test("each agent gets its own output shape; Antigravity's silence is {}", () => {
  for (const [h, event, shape] of [
    ["claude", "PostToolUse", "hook"],
    ["codex", "UserPromptSubmit", "hook"],
    ["gemini", "AfterTool", "hook"],
    ["agy", "PreInvocation", "agy"],
  ] as const) {
    const home = tempHome();
    writeLive(home, [ALPHA]);
    const input = h === "agy" ? { conversationId: "c", hookEventName: event, invocationNum: 0, cwd: "/w" } : { session_id: "s", hook_event_name: event, cwd: "/w" };
    const first = hook(home, h, input);
    assert.equal(first.status, 0);
    assert.equal(first.stdout.trim(), h === "agy" ? "{}" : "", h);
    writeLive(home, [ALPHA, BETA]);
    const out = JSON.parse(hook(home, h, input).stdout);
    const note = noteOf([BETA], [], null);
    if (shape === "agy") assert.deepEqual(out, { injectSteps: [{ systemMessage: { systemMessage: note } }] });
    else assert.deepEqual(out, { hookSpecificOutput: { hookEventName: event, additionalContext: note } }, h);
  }
});

test("the hook never fails the turn: bad input, no live.json or no session all print nothing, exit 0, write no stderr", () => {
  const home = tempHome();
  for (const [h, input] of [["claude", "not json"], ["claude", { session_id: "s" }], ["codex", "[1]"], ["gemini", {}], ["nobody" as Harness, { session_id: "s" }]] as const) {
    const r = hook(home, h, input);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""], `${h} ${JSON.stringify(input)}`);
  }
  mkdirSync(join(home, ".config", "hashstack"), { recursive: true });
  writeFileSync(livePath(home), "{ half");
  const r = hook(home, "claude", { session_id: "s" });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
});

test("parallel tool calls say a change once", async () => {
  const home = tempHome();
  writeLive(home, [ALPHA]);
  const input = JSON.stringify({ session_id: "par", hook_event_name: "PostToolUse" });
  hook(home, "claude", input);
  writeLive(home, [ALPHA, BETA]);
  const once = () =>
    new Promise<string>((done) => {
      const p = spawn(process.execPath, [HOOK, "claude"], { env: isolatedEnv(home) });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("close", () => done(out));
      p.stdin.end(input);
    });
  const outs = await Promise.all(Array.from({ length: 8 }, once));
  assert.equal(outs.filter((o) => o.includes("Now on: beta")).length, 1, outs.join("|"));
  assert.ok(!readdirSync(join(home, ".config", "hashstack", "hook-seen")).some((f) => f.endsWith(".lock")), "no lock left behind");
});

// ---------------------------------------------------------------- install and uninstall
const SETTINGS = {
  model: "opus",
  hooks: {
    UserPromptSubmit: [{ hooks: [{ type: "command", command: "curl -s localhost/hook" }] }],
    Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
    PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "lint" }] }],
  },
  permissions: { allow: ["Bash(ls:*)"] },
};

test("hook install appends hashstack's entries to each found agent, touching nothing else, and backs up first", () => {
  const home = tempHome();
  const claude = join(home, ".claude", "settings.json");
  const gemini = join(home, ".gemini", "settings.json");
  mkdirSync(join(home, ".claude"));
  mkdirSync(join(home, ".gemini"));
  const claudeText = JSON.stringify(SETTINGS, null, 2) + "\n";
  const geminiText = JSON.stringify({ ide: { enabled: true }, general: { previewFeatures: true } }, null, 2); // no final newline, as Gemini writes it
  writeFileSync(claude, claudeText, { mode: 0o600 });
  writeFileSync(gemini, geminiText);

  const preview = JSON.parse(cli(home, "hook", "install", "--dry-run", "--json").stdout);
  assert.deepEqual(preview.steps.map((s: { text: string }) => s.text), [
    "Back up 2 agent settings files to ~/.config/hashstack/hook-backups",
    "Add hashstack's live-sync hooks (UserPromptSubmit, PostToolUse) to ~/.claude/settings.json",
    "Add hashstack's live-sync hooks (BeforeAgent, AfterTool) to ~/.gemini/settings.json",
  ]);
  assert.deepEqual(preview.notices, ["Not found here, so left out: Codex, Antigravity"]);
  assert.equal(read(claude), claudeText, "a preview writes nothing");

  const r = cli(home, "hook", "install", "--yes");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(home, ".codex")), "an agent that isn't here gets no folder");
  assert.ok(existsSync(livePath(home)), "install stamps the baseline");
  assert.equal(statSync(claude).mode & 0o777, 0o600, "the file keeps its mode");

  const now = JSON.parse(read(claude));
  assert.deepEqual(Object.keys(now), Object.keys(SETTINGS));
  assert.deepEqual(now.model, SETTINGS.model);
  assert.deepEqual(now.permissions, SETTINGS.permissions);
  assert.deepEqual(Object.keys(now.hooks), ["UserPromptSubmit", "Stop", "PostToolUse"]);
  assert.deepEqual(now.hooks.Stop, SETTINGS.hooks.Stop);
  assert.deepEqual(now.hooks.UserPromptSubmit[0], SETTINGS.hooks.UserPromptSubmit[0], "yours stay first");
  assert.deepEqual(now.hooks.PostToolUse[0], SETTINGS.hooks.PostToolUse[0]);
  const ours = now.hooks.PostToolUse[1];
  assert.equal(ours.matcher, "*");
  assert.match(ours.hooks[0].command, /^".+" ".+hashstack-hook\.ts" claude 2>\/dev\/null \|\| true$/);
  assert.equal(now.hooks.UserPromptSubmit[1].hooks[0].command, ours.hooks[0].command);

  const g = read(gemini);
  assert.ok(!g.endsWith("\n"), "Gemini's file keeps its missing final newline");
  const gj = JSON.parse(g);
  assert.deepEqual(Object.keys(gj), ["ide", "general", "hooks"]);
  assert.equal(gj.hooks.AfterTool[0].hooks[0].timeout, 10000, "Gemini's timeout is in milliseconds");
  assert.match(gj.hooks.BeforeAgent[0].hooks[0].command, /hashstack-hook\.ts" gemini/);

  const backups = join(home, ".config", "hashstack", "hook-backups");
  const [stamp] = readdirSync(backups);
  assert.equal(read(join(backups, stamp, ".claude", "settings.json")), claudeText);
  assert.equal(read(join(backups, stamp, ".gemini", "settings.json")), geminiText);
});

test("hook install twice changes nothing; uninstall gives back every other byte", () => {
  const home = tempHome();
  const claude = join(home, ".claude", "settings.json");
  const codex = join(home, ".codex", "hooks.json");
  const agy = join(home, ".gemini", "config", "hooks.json");
  mkdirSync(join(home, ".claude"));
  mkdirSync(join(home, ".codex"));
  mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true });
  mkdirSync(join(home, ".gemini", "config"), { recursive: true });
  const claudeText = JSON.stringify(SETTINGS, null, "\t") + "\n";
  const agyText = JSON.stringify({ "lint-checker": { PostToolUse: [{ matcher: "run_command", hooks: [{ command: "./lint.sh" }] }] } }, null, 4) + "\n";
  writeFileSync(claude, claudeText);
  writeFileSync(agy, agyText);

  assert.equal(cli(home, "hook", "install", "--yes").status, 0);
  assert.ok(existsSync(codex), "a missing file is created");
  assert.match(read(claude), /\n\t"model"/, "tabs stay tabs");
  const agyNow = JSON.parse(read(agy));
  assert.deepEqual(Object.keys(agyNow), ["lint-checker", "hashstack-live-sync"]);
  assert.match(agyNow["hashstack-live-sync"].PreInvocation[0].command, /hashstack-hook\.ts" agy/);
  const installed = [claude, codex, agy].map(read);

  const again = JSON.parse(cli(home, "hook", "install", "--dry-run", "--json").stdout);
  assert.equal(again.nothingToDo, true);
  assert.equal(cli(home, "hook", "install", "--yes").status, 0);
  assert.deepEqual([claude, codex, agy].map(read), installed, "idempotent");

  const un = cli(home, "hook", "uninstall", "--yes");
  assert.equal(un.status, 0, un.stderr);
  assert.equal(read(claude), claudeText);
  assert.equal(read(agy), agyText);
  assert.equal(read(codex), "{}\n", "the file install created is left empty");
  assert.equal(JSON.parse(cli(home, "hook", "uninstall", "--dry-run", "--json").stdout).nothingToDo, true);
});

test("a file hashstack can't rewrite without reformatting is left alone, with a warning", () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  const claude = join(home, ".claude", "settings.json");
  writeFileSync(claude, '{"model": "opus"}\n');
  const preview = JSON.parse(cli(home, "hook", "install", "--dry-run", "--json").stdout);
  assert.deepEqual(preview.warnings, ["~/.claude/settings.json left alone: rewriting it would reformat it"]);
  assert.equal(cli(home, "hook", "install", "--yes").status, 0);
  assert.equal(read(claude), '{"model": "opus"}\n');
});
