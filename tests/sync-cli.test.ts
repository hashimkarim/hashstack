// `hashstack sync items` (specs/device-sync/slices/02-sync-model.md): what a
// computer can sync, read from its files. Run against either CLI. The model's
// own cases are tests/sync-model.test.ts.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { CLI, ROOT, isolatedEnv, snapshot, tempHome } from "./helpers.ts";

const put = (home: string, rel: string, text: string) => { mkdirSync(dirname(join(home, rel)), { recursive: true }); writeFileSync(join(home, rel), text); };
const config = (extra: Record<string, unknown> = {}) => JSON.stringify({ version: 3, categories: { coding: "off" }, connected: [], disabled: [], plugins: {}, ...extra });
function items(home: string): Record<string, string> {
  const r = spawnSync(process.execPath, [CLI, "sync", "items", "--json"], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return Object.fromEntries(JSON.parse(r.stdout).map((i: { id: string; hash: string }) => [i.id, i.hash]));
}
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

test("sync items lists the stack, the rules, each profile and each deploy target, and writes nothing", () => {
  const h = tempHome();
  put(h, ".config/hashstack/config.json", config());
  put(h, ".config/hashstack/profiles/work/stack.json", JSON.stringify({ version: 2, categories: {}, connected: [], disabled: [], plugins: {} }));
  put(h, ".config/hashstack/deploy/profiles.json", JSON.stringify({ web: { host: "example.com", secrets: { SSH_KEY: "file:~/.ssh/id" } } }));
  const before = snapshot(h);
  const got = items(h);
  assert.deepEqual(Object.keys(got), ["deploy:web", "profile:work", "rules", "stack"]);
  assert.equal(got.stack, sha('{"categories":{"coding":"off"},"connected":[],"disabled":[],"plugins":{}}'));
  assert.equal(got["deploy:web"], sha('{"host":"example.com","secrets":{"SSH_KEY":"file:~/.ssh/id"}}'));
  assert.equal(snapshot(h), before);
});

test("what never syncs doesn't change a hash: project folders, setup done, hashstack's own lines in rule files", () => {
  const a = tempHome(), b = tempHome();
  put(a, ".config/hashstack/config.json", config());
  put(b, ".config/hashstack/config.json", config({ setupDone: true, projects: [join(b, "proj")] }));
  mkdirSync(join(b, "proj"));
  put(a, ".claude/CLAUDE.md", "My own line\n");
  // The core import names this checkout, a path only this computer has.
  put(b, ".claude/CLAUDE.md", `@${join(ROOT, "core", "AGENTS.md").replaceAll("\\", "/")}\n\nMy own line\n`);
  put(b, ".codex/AGENTS.md", "<!-- hashstack:begin -->\ncore text\n<!-- hashstack:end -->\n");
  const [x, y] = [items(a), items(b)];
  assert.equal(y.stack, x.stack);
  assert.equal(y.rules, x.rules);
  assert.equal(x.rules, sha('{"claude":"My own line\\n"}'));
});

test("another hashstack copy's core import is left out too, so a bundled app and a checkout agree", () => {
  const a = tempHome(), b = tempHome();
  put(a, ".claude/CLAUDE.md", "My own line\n");
  // A core import names a folder on one computer, wherever that copy lives.
  put(b, ".claude/CLAUDE.md", "@/elsewhere/My\\ Code/hashstack/core/AGENTS.md\n\nMy own line\n");
  assert.equal(items(b).rules, items(a).rules);
  // Both CLIs read a line the same way, whatever odd line breaks sit inside it.
  put(b, ".claude/CLAUDE.md", "@/elsewhere/a\rb\u2028c/core/AGENTS.md\nMy own line\n");
  assert.equal(items(b).rules, items(a).rules);
});

test("your personal rules sync as part of the rules", () => {
  const a = tempHome(), b = tempHome();
  put(b, ".config/hashstack/overlay/AGENTS.md", "Be brief.\n");
  assert.notEqual(items(b).rules, items(a).rules);
  assert.equal(items(b).rules, sha('{"personal":"Be brief.\\n"}'));
});

test("sync with no subcommand says what it takes", () => {
  const r = spawnSync(process.execPath, [CLI, "sync"], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(tempHome()) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /usage: hashstack sync <items>/);
});
