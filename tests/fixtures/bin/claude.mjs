// A stand-in for Claude Code's plugin commands. `plugin list --json` answers
// from ~/.claude/fake-plugin-list.json (a copy of
// tests/fixtures/stack/plugin-list.json, with "$HOME" standing for the home
// folder); `plugin enable|disable <id>` flip `enabled` there. `plugin update
// <id>` moves the plugin to the version staged for it in
// ~/.claude/fake-plugin-next.json (`{ "<id>": { "version", "installPath" } }`;
// the test writes the version folder), or reports it is up to date. While
// ~/.claude/fake-hold exists, enable and disable wait. Every call is appended to $HASHSTACK_FAKE_LOG as one JSON line.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const argv = process.argv.slice(2);
if (process.env.HASHSTACK_FAKE_LOG) appendFileSync(process.env.HASHSTACK_FAKE_LOG, JSON.stringify({ argv: ["claude", ...argv], cwd: process.cwd() }) + "\n");

const state = join(homedir(), ".claude", "fake-plugin-list.json");
const load = () => (existsSync(state) ? JSON.parse(readFileSync(state, "utf8").replaceAll("$HOME", homedir().split("\\").join("/"))) : []);
const fail = (msg) => { console.error(msg); process.exit(1); };

const [group, cmd, id] = argv;
if (group !== "plugin") fail(`fake claude: unsupported command ${argv.join(" ")}`);
if (cmd === "list" && argv.includes("--json")) console.log(JSON.stringify(load(), null, 2));
else if (cmd === "enable" || cmd === "disable") {
  // Test lever: while ~/.claude/fake-hold exists, the switch waits, so a test can hold an action open.
  const hold = join(homedir(), ".claude", "fake-hold");
  while (existsSync(hold)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  const raw = existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : [];
  const p = raw.find((x) => x.id === id);
  if (!p) fail(`Plugin "${id}" not found`);
  p.enabled = cmd === "enable";
  writeFileSync(state, JSON.stringify(raw, null, 2) + "\n");
  console.log(`✔ ${cmd === "enable" ? "Enabled" : "Disabled"} plugin "${id}"`);
} else if (cmd === "update" && id) {
  const raw = existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : [];
  const p = raw.find((x) => x.id === id);
  if (!p) fail(`Plugin "${id}" not found`);
  const nextFile = join(homedir(), ".claude", "fake-plugin-next.json");
  const next = existsSync(nextFile) ? JSON.parse(readFileSync(nextFile, "utf8")) : {};
  if (!next[id]) console.log(`✔ ${id} is already at the latest version (${p.version})`);
  else {
    const from = p.version;
    Object.assign(p, next[id]);
    delete next[id];
    writeFileSync(state, JSON.stringify(raw, null, 2) + "\n");
    writeFileSync(nextFile, JSON.stringify(next, null, 2) + "\n");
    console.log(`✔ Plugin "${id}" updated from ${from} to ${p.version}. Restart to apply changes.`);
  }
} else fail(`fake claude: unsupported command ${argv.join(" ")}`);
