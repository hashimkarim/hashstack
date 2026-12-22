// What the CLI says in the scenarios the gpui screenshots show: JSON on
// stdout, { <scenario>: { <arguments>: <stdout> } }. The scenarios are the
// golden fixtures' own (tests/panel-fixture.ts), with every source's listing
// read first, so skills have their descriptions as in a window that has been
// open for a moment. A loopback server stands in for GitHub's raw files.
//
//   node desktop/gpui/tests/shots.ts
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { BackupListed, Intent, State } from "../../../src/contract.ts";
import { CLI, ROOT } from "../../../tests/helpers.ts";
import { build, type Built, normalise, type Scenario } from "../../../tests/panel-fixture.ts";

const SKILL_MD = `---
name: design-brief
description: Parse a structured design brief into a concrete design spec.
---

# Design brief

Read the brief, then write down what it asks for:

- [the sections](https://example.com) it has to cover
- \`tokens\`, *spacing* and <b>type</b>

This text is shown as it is written.
`;
const server = createServer((req, res) => {
  const found = req.url?.endsWith("/SKILL.md");
  res.writeHead(found ? 200 : 404).end(found ? SKILL_MD : "");
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

/** A command's stdout; a command that fails is left out, so the shot that needs it says so. */
const ask = (b: Built, args: string[], input?: string) =>
  new Promise<string>((done) => {
    const child = spawn(b.node, ["--no-warnings", CLI, ...args], { cwd: ROOT, env: { ...b.env, HASHSTACK_FETCH_BASE: base }, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (x) => (out += x));
    child.on("close", () => done(out));
    child.stdin.end(input ?? "");
  });

/** The batch each scenario's drawer holds; tests/screenshots.rs makes the same one. */
const BATCH: Partial<Record<Scenario, Intent[]>> = {
  populated: [
    { kind: "choose", category: "design", to: { preset: "astryx" } },
    { kind: "skill", category: "coding", ref: "dzhng-skills:review", on: false },
    { kind: "choose", category: "academic", to: { preset: "thesis-skills" } },
  ],
  conflicts: [{ kind: "skill", category: "design", ref: "open-design:frontend-design", on: true }],
};

const all: Record<string, Record<string, string>> = {};
for (const scenario of ["populated", "conflicts"] as const) {
  const b = build(scenario);
  const said: Record<string, string> = {};
  const say = async (args: string[], input?: string) => (said[args.join(" ")] = normalise(await ask(b, args, input), b.home));
  const status = JSON.parse(await ask(b, ["status", "--json"])) as State;
  const sources = [...status.stack.categories.flatMap((c) => c.sources), ...status.connectors.map((c) => c.source)].filter((s) => s.kind === "skills-cli").map((s) => s.id);
  for (const id of new Set(sources)) await say(["sources", id, "--all", "--json"]);
  await say(["status", "--json"]);
  await say(["health", "--json"]);
  await say(["compare", "design", "--json"]);
  await say(["skills", "--sort", "tokens", "--json"]);
  await say(["plugin", "list", "--json"]);
  await say(["skills", "--search", "design", "--sort", "name", "--json"]);
  const skills = (JSON.parse(await ask(b, ["skills", "--json"])) as { name: string; id: string; state: string }[]).filter((x) => ["write-spec", "review", "release-notes"].includes(x.name));
  for (const skill of [...skills.map((x) => x.id), "open-design:design-brief", "open-design:frontend-design"]) await say(["skills", "show", skill, "--json"]);
  if (BATCH[scenario]) await say(["stack", "apply", "--changes", "-", "--dry-run", "--json"], JSON.stringify({ version: 1, intents: BATCH[scenario] }));
  if (scenario === "populated") {
    // Updates: three skills recorded at an older commit. The check is made up, since the real one asks a remote.
    const record = join(b.home, ".config", "hashstack", "installed.json");
    const installed = JSON.parse(readFileSync(record, "utf8")) as { skills: Record<string, { ref: string }> };
    for (const skill of ["anthropic-skills:frontend-design", "unslop:unslop", "dzhng-skills:write-spec"]) installed.skills[skill].ref = "0123456789abcdef0123456789abcdef01234567";
    writeFileSync(record, JSON.stringify(installed));
    await say(["skills", "--scope", "global", "--json"]);
    await say(["agents", "--json"]);
    said["update --check --json"] = JSON.stringify({ install: "clone", have: "a".repeat(40), latest: "b".repeat(40), newer: true, why: null });
  }
  all[scenario] = said;
}
{
  // Setup: what a machine with only Claude Code says, and the one question its last step asks.
  const b = build("fresh");
  const said: Record<string, string> = (all.fresh = {});
  const say = async (args: string[], input?: string) => (said[args.join(" ")] = normalise(await ask(b, args, input), b.home));
  for (const read of ["status", "health", "agents"]) await say([read, "--json"]);
  const intents: Intent[] = [
    { kind: "choose", category: "design", to: { preset: "frontend-design-unslop" } },
    { kind: "choose", category: "scraping", to: { preset: "scrapling" } },
    { kind: "connector", id: "themespace", on: true },
  ];
  await say(["stack", "apply", "--changes", "-", "--dry-run", "--json"], JSON.stringify({ version: 1, intents }));
  await say(["init", "--done", "--dry-run", "--json"]);
}
// ---- G4a to G4c: a set-up machine with more agents and personal rules, as the web's own shots of these pages have it.
{
  const b = build("populated");
  const docsSite = ["deploy", "add", "docs-site", "--replace", "--kind", "static", "--host", "docs.example.com", "--user", "deploy", "--url", "https://docs.example.com", "--notes", "npm run build, then rsync dist/ over ssh", "--port", "2222", "--secret", "SSH_KEY=file:~/.ssh/docs-site"];
  await ask(b, [...docsSite, "--yes"]);
  for (const dir of [".gemini", ".cursor"]) mkdirSync(join(b.home, dir));
  mkdirSync(join(b.home, ".config", "hashstack", "overlay"), { recursive: true });
  writeFileSync(join(b.home, ".config", "hashstack", "overlay", "AGENTS.md"), "# My rules\n\n- Ask before adding a dependency.\n- Write commit messages in the imperative.\n- Tests use `pnpm test`.\n");
  // One custom folder is behind already (the fixture's own); a second one is up to date and holds more.
  await ask(b, ["folder", "add", join(b.home, "work", "second-claude"), "--profile", "spare", "--agent", "claude", "--with", "own,apps", "--follow", "--yes"]);
  const said: Record<string, string> = {};
  const say = async (args: string[]) => (said[args.join(" ")] = normalise(await ask(b, args), b.home));
  await say(["folder", "list", "--json"]);
  for (const args of [["status"], ["agents"], ["rules", "show", "core"], ["rules", "show", "personal"], ...["work", "spare", "minimal"].map((name) => ["profile", "show", name]), ["deploy", "show", "docs-site"]]) await say([...args, "--json"]);
  for (const args of [["profile", "use", "minimal"], ["profile", "save", "spare"], docsSite, ["deploy", "remove", "docs-site"]]) await say([...args, "--dry-run", "--json"]);
  // Each backup keeps a time of its own, which the window shows and asks for it by.
  await ask(b, ["backup"]);
  const backups = JSON.parse(await ask(b, ["backup", "list", "--json"])) as BackupListed[];
  const steps = await ask(b, ["restore", backups.at(-1)!.id, "--dry-run", "--json"]);
  const dated = backups.map((x, i) => ({ ...x, id: `2026-12-19T13-4${i}-00-000Z`, created: `2026-12-19T13:4${i}:00.000Z` }));
  said["backup list --json"] = JSON.stringify(dated);
  said[`restore ${dated.at(-1)!.id} --dry-run --json`] = normalise(steps, b.home);
  all["populated-more"] = said;
}

server.close();
console.log(JSON.stringify(all));
