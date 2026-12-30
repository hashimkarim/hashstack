// src/cli.ts and the Rust binary, side by side (specs/rust-cli/README.md).
// Each round builds one HOME, runs the same commands with both programs from
// copies of it at the same path, and compares, after every command: stdout,
// stderr, the exit code, the calls made to other programs, and every file,
// link and mode under HOME. Rounds start from the panel scenarios, or from a
// random HOME with odd files in it, and take random commands.
//
// Runs only with HASHSTACK_TEST_BIN. HASHSTACK_PARITY_ROUNDS (default 12) and
// HASHSTACK_PARITY_SEED (default 1) choose how many rounds, and which.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { FIXTURES, ROOT, RUST, fakeBin } from "./helpers.ts";
import { build, fixTimes, SCENARIOS, type Built } from "./panel-fixture.ts";

const ROUNDS = Number(process.env.HASHSTACK_PARITY_ROUNDS ?? 12);
const SEED = Number(process.env.HASHSTACK_PARITY_SEED ?? 1);
const COMMANDS = 25;

// ---------------------------------------------------------------- chance
type Dice = { next(): number; of<T>(xs: readonly T[]): T; some<T>(xs: readonly T[], most: number): T[]; chance(p: number): boolean };
function dice(seed: number): Dice {
  let s = (seed * 0x9e3779b1) >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const of = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  return { next, of, chance: (p) => next() < p, some: (xs, most) => Array.from({ length: Math.floor(next() * (most + 1)) }, () => of(xs)) };
}

// ---------------------------------------------------------------- odd files
// Not "constructor": a known gap (specs/rust-cli/README.md).
const NAMES = ["notes", "Notes", "zeta", "éclair", "eclair", "naïve-ui", "日本語", "a.b", "a_b", "a-b", "a b", "10", "9", "x".repeat(70), "frontend-design", "write-spec", "unslop", "release-notes", "-dash", "😀"];
const TEXTS = [
  "Plain words for a skill.", "A long one about rendering, typography and layout. ".repeat(40), "Colon: inside, with # a hash", "emoji 😀😀😀 ".repeat(30), "日本語の説明 ".repeat(40), "", " padded ", "'single'", '"double \\" escaped"',
  "tab\there", "e\u0301 decomposed", "\u2028 line separator", "Review SQL migrations for locking.", "Review SQL migrations for locks.", "Distinctive, production-grade frontend interfaces.",
];
const HEADS: ((name: string, text: string) => string)[] = [
  (n, t) => `---\nname: ${n}\ndescription: ${t}\n---\n\nThe ${n} skill.\n`,
  (n, t) => `---\r\nname: ${n}\r\ndescription: ${t}\r\n---\r\n\r\nbody\r\n`,
  (n, t) => `\ufeff---\nname: ${n}\ndescription: ${t}\n---\nbody\n`,
  (n, t) => `---\nname: "${n}"\ndescription: >\n  ${t}\n  more\n\n  again\nlicense: MIT\n---\nbody`,
  (n, t) => `---\nname: ${n}\ndescription: |-\n  ${t}\n   deeper\n---\n`,
  (n, t) => `---\ndescription: ${t}\nmetadata:\n  name: nested\n---\n`,
  (_, t) => t,
  (n) => `---\nname: ${n}\n`,
  () => "",
  (n, t) => `--- \nname : ${n}\ndescription:   ${t}   \n---\n`,
  (n) => `---\nname: ${n}\ndescription: ${"word ".repeat(60_000)}\n---\n`,
];
const ROOTS = [".claude/skills", ".agents/skills", ".codex/skills", ".gemini/skills", ".cursor/skills", ".gemini/config/skills", "work/demo/.claude/skills", "work/demo/.agents/skills"];
const JSONS = ["", "{", "null", "[]", "{}", "3", '"x"', '{"version":1}', '{"version":99}', '{"version":3,"skills":{}}', '{"skills":[]}', '{"a":1e21,"b":-0,"10":1,"9":2,"a":3}', "\ufeff{}", '{"categories":{"design":"nope"}}', '{"hooks":null}', '{"hooks":[]}'];

function oddHome(home: string, d: Dice) {
  const put = (p: string, text: string | Buffer) => {
    const at = join(home, p);
    try { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); } catch { /* something else is there already */ }
  };
  for (let i = 0; i < 14; i++) {
    const at = `${d.of(ROOTS)}/${d.of(NAMES)}`;
    const abs = join(home, at);
    if (lstatSync(abs, { throwIfNoEntry: false })) continue;
    const what = d.next();
    if (what < 0.7) put(`${at}/SKILL.md`, d.of(HEADS)(d.of(NAMES), d.of(TEXTS)));
    else if (what < 0.76) put(`${at}/SKILL.md`, Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0xff, 0xfe, 0x61, 0xc3, 0x0a, 0xe2, 0x82]));
    else if (what < 0.8) put(at, "a file, not a folder");
    else if (what < 0.84) put(`${at}/README.md`, "no SKILL.md");
    else if (what < 0.87) put(`${at}/SKILL.md/inner`, "a folder called SKILL.md");
    else {
      mkdirSync(dirname(abs), { recursive: true });
      symlinkSync(d.of([join(home, d.of(ROOTS), d.of(NAMES)), `../../${d.of(ROOTS)}/${d.of(NAMES)}`, "nowhere", abs, ".", home]), abs);
    }
  }
  const settings = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] }, n: [] };
  const rules = ["# Mine\n\nBe kind.\n", "", "no newline", "@/nowhere/AGENTS.md\n", "a\r\nb\r\n", "<!-- hashstack -->\n", "\ufeffx\n", "日本".repeat(500)];
  for (const f of [".claude/CLAUDE.md", ".codex/AGENTS.md", ".gemini/GEMINI.md", ".config/hashstack/overlay/AGENTS.md"]) if (d.chance(0.5)) put(f, d.of(rules));
  for (const f of [".claude/settings.json", ".gemini/settings.json", ".codex/hooks.json"]) if (d.chance(0.5)) put(f, d.chance(0.7) ? JSON.stringify(settings, null, d.of([0, 2, 4, "\t"])) + d.of(["", "\n", "\r\n"]) : d.of(JSONS));
  for (const f of [".agents/.skill-lock.json", ".config/hashstack/config.json", ".config/hashstack/installed.json", ".config/hashstack/live.json", ".config/hashstack/deploy.json", ".claude/plugins/installed_plugins.json", ".claude/plugins/known_marketplaces.json"]) if (d.chance(0.12)) put(f, d.of(JSONS));
  if (d.chance(0.15)) { const p = join(home, ".claude", "skills", "locked"); mkdirSync(p, { recursive: true }); writeFileSync(join(p, "SKILL.md"), "x"); } // unreadable from the start of each run
  mkdirSync(join(home, "work", "demo"), { recursive: true });
}

// ---------------------------------------------------------------- commands
const manifest = JSON.parse(readFileSync(join(ROOT, "stack", "manifest.json"), "utf8"));
const connectors = Object.keys(JSON.parse(readFileSync(join(ROOT, "stack", "connectors.json"), "utf8")).connectors);
const categories = Object.keys(manifest.categories);
const presetsOf = (c: string) => [...Object.keys(manifest.categories[c]?.presets ?? {}), "off"];
const sources = Object.keys(manifest.sources);
const refs: string[] = sources.flatMap((s) => (manifest.sources[s].offer ?? []).map((o: { name: string }) => `${s}:${o.name}`));
/** `@skill` and friends stand for an id the HOME has by then, so a round reaches past "unknown id". */
type Command = { args: string[]; input?: string; env?: NodeJS.ProcessEnv };

const FLAGS = [["--dry-run", "--json"], ["--dry-run"], ["--yes"], ["--yes"], ["--yes"], []];
function command(d: Dice): Command {
  const flags = d.of(FLAGS);
  const answer = d.of([undefined, "y\n", "n\n", "", "yes\n", "Y\ny\ny\n"]);
  const c = d.of(categories);
  const json = d.chance(0.5) ? ["--json"] : [];
  const id = () => d.of(["@skill", "@skill", "@skill", d.of(refs), d.of(NAMES), `claude:${d.of(NAMES)}`, ""]);
  const write = (...args: string[]): Command => ({ args: [...args, ...flags], input: answer });
  const intent = () => d.of<object>([
    { kind: "choose", category: c, to: d.of(["off", "ownMix", { preset: d.of(presetsOf(c)) }]) },
    { kind: "skill", category: c, ref: d.of(refs), on: d.chance(0.6) },
    { kind: "source", category: c, source: d.of(sources), on: d.chance(0.6) },
    { kind: "connector", id: d.of([...connectors, "nope"]), on: d.chance(0.5) },
    { kind: "plugin", id: d.of(["fixture-plugin@fixture-mkt", "nope@x"]), on: d.chance(0.5) },
    { kind: "disk", id: id(), on: d.chance(0.4) },
    { kind: "bogus" },
  ]);
  const makers: (() => Command)[] = [
    () => ({ args: ["status", ...json] }), () => ({ args: ["health", ...json] }), () => ({ args: ["stack", ...json] }), () => ({ args: ["agents", ...json] }),
    () => ({ args: ["skills", ...json, ...d.of([[], ["--search", d.of(["a", "É", "sql", "😀", "--json", ""])], ["--sort", d.of(["tokens", "name", "x"])], ["--state", d.of(["enabled", "disabled", "missing", "x"])], ["--scope", d.of(["global", "~/work/demo", "/no"])], ["--agent", d.of(["claude", "codex", "gemini", "agy", "cursor", "x"])], ["--owner", d.of(["yours", "plugin", "category", "x"])], ["--duplicates"], ["--updates"]])] }),
    () => ({ args: ["skills", "show", id(), ...json] }), () => ({ args: ["sources", ...json] }), () => ({ args: ["sources", d.of([...sources, "nope"]), ...d.of([[], ["--all"]]), ...json] }),
    () => ({ args: ["compare", c, ...d.some(presetsOf(c), 2), ...json] }), () => ({ args: ["plugin", "list", ...json] }), () => ({ args: ["backup", "list", ...json] }),
    () => ({ args: ["rules", "show", d.of(["core", "personal", "x"]), ...json] }), () => ({ args: ["profile", "list", ...json] }), () => ({ args: ["profile", "show", d.of(["work", "minimal", "nope"]), ...json] }),
    () => ({ args: ["projects", ...json] }), () => ({ args: ["deploy", "list", ...json] }), () => ({ args: ["deploy", "show", d.of(["web", "nope", ".."]), ...json] }), () => ({ args: ["secrets"] }), () => ({ args: ["sync", "items", ...json] }), () => ({ args: ["sync", d.of(["", "nope"])] }), () => ({ args: ["connector", ...json] }),
    () => ({ args: d.of([[], ["nope"], ["skill"], ["rules"], ["disable"], ["hook"], ["hook", "x"], ["profile", "nope"], ["stack", "nope"], ["deploy", "nope"], ["--help"], ["ui", "--port", "x"]]) }),
    () => ({ args: ["update", "--check", ...json], env: d.of([{}, { HASHSTACK_FAKE_GIT_HEAD: "a".repeat(40), HASHSTACK_FAKE_GIT_REMOTE: "b".repeat(40) }, { HASHSTACK_FAKE_GIT_HEAD: "a".repeat(40), HASHSTACK_FAKE_GIT_REMOTE: "a".repeat(40) }]) }),
    () => ({ ...write("update"), env: d.of([{}, { HASHSTACK_FAKE_GIT_PULL: "1" }]) }),
    () => write("stack", "set", c, d.of([...presetsOf(c), "nope"])), () => write("stack", "set", c, d.of(presetsOf(c))), () => write("stack", "set", c, d.of(presetsOf(c))),
    () => write("stack", d.of(["enable", "disable"]), c, ...d.some(refs, 3)), () => write("stack", "apply"), () => write("stack", "manage", id()),
    () => ({ args: ["stack", "apply", "--changes", "-", ...flags.filter((f) => f !== "-y")], input: d.chance(0.1) ? d.of(JSONS) : JSON.stringify({ version: 1, intents: Array.from({ length: 1 + Math.floor(d.next() * 4) }, intent) }) }),
    () => write("disable", id()), () => write("disable", "@skill"), () => write("enable", "@disabled"), () => write("enable", id()), () => write("remove", "@skill"), () => write("restore", d.of(["@removed", "@backup", "nope"])),
    () => write("skill", "update", id()), () => write("skill", "update", "--all"), () => write("projects", "add", d.of(["~/work/demo", "work/demo", "~", "/no", "~/.claude"])), () => write("projects", "remove", d.of(["~/work/demo", "/no"])),
    () => write("plugin", d.of(["enable", "disable", "update"]), d.of(["fixture-plugin@fixture-mkt", "nope@x", "bad"])),
    () => write("try", c, d.of([...presetsOf(c), d.of(refs)]), "--project", d.of(["~/work/demo", "/no"])), () => write("connector", d.of(["on", "off"]), d.of([...connectors, "nope"])),
    () => write("rules", "refresh"), () => write("rules", "setup", ...d.of([[], ["--backup"]])), () => write("backup"),
    () => write("profile", "save", d.of(["work", "a b", "../x", "Work", "é"])), () => write("profile", "new", d.of(["spare", "work"]), ...d.of([[], ["--empty"]])), () => write("profile", "use", d.of(["work", "minimal", "spare", "nope"])), () => write("profile", "remove", d.of(["work", "spare", "minimal"])), () => write("profile", "split"),
    () => write("deploy", "add", d.of(["web", "api-1", "10", "bad name"]), ...d.of([[], ["--kind", "vps"]]), ...d.of([[], ["--host", "example.com"]]), ...d.of([[], ["--secret", "K=env:TOKEN"], ["--secret", "K=hunter2"], ["--port", "22", "--user", "me"]])), () => write("deploy", "remove", d.of(["web", "nope"])),
    () => write("deploy", "add", d.of(["web", "api-1"]), ...d.of([["--method", "ssh-compose"], ["--method", "dokploy=api-1", "--builds", "yes"], ["--method", "none"], ["--method", "ssh-files=~/x", "--replace"], ["--method", "é=1"], ["--builds", "no"]])),
    () => write("deploy", "app", "add", d.of(["shop", "10", "Bad"]), ...d.of([[], ["--repo", "me/shop"], ["--repo", "me/shop"]]), "--build", d.of(["github:linux", "here", "server:web", "runner:ci", "x"]), "--method", d.of(["ssh-compose", "publish", "dokploy", "x"]), ...d.of([[], ["--on", "web"], ["--on", "web"], ["--on", "nope"]]), ...d.of([[], ["--env", "alpha"], ["--url", "https://é.example.com/a b"], ["--url", "https://u@x.y"], ["--needs", "windows"], ["--secret", "K=env:T"], ["--branch", "a/b"]])),
    () => write("deploy", "app", "remove", d.of(["shop", "nope"]), ...d.of([[], ["--env", "alpha"]])),
    // Not `routes` for an app that exists: it asks GitHub.
    () => ({ args: ["deploy", ...d.of([["builds"], ["app"], ["app", "list"], ["app", "show", "shop"], ["app", "zz"], ["routes"], ["routes", "nope"]]), ...json] }),
    // Not `--yes`: hashstack.json holds a hash of the time it was written. tests/folders.test.ts compares what both write.
    () => ({ args: ["folder", "add", d.of(["~/work/demo", "~/new", "work", "/no/such", "~/.config/hashstack/x"]), "--profile", d.of(["work", "spare", "nope"]), ...d.of([[], ["--agent", d.of(["claude", "codex", "gemini", "cursor"])]]), ...d.of([[], ["--with", d.of(["own", "own,apps,plugins", "none", "all"])]]), ...d.of([["--dry-run", "--json"], ["--dry-run"], []])] }),
    () => ({ args: d.of([["folder"], ["folder", "list", ...json], ["folder", "apply", "~/work/demo"], ["folder", "remove", "~/new"], ["folder", "nope"], ["folder", "follow", "~/work/demo", "on"], ["folder", "follow", "~/new"], ["folder", "add", "~/new"]]) }),
    () => write("hook", d.of(["install", "uninstall"])), () => write("init"), () => write("init", "--done"),
    // Never confirmed: the installers are real.
    () => ({ args: ["agents", "install", d.of(["claude", "codex", "agy", "cursor", "nope"]), "--dry-run", ...json] }),
    () => ({ args: ["hook", d.of(["claude", "codex", "gemini", "agy"])], input: d.of([JSON.stringify({ session_id: "s", conversationId: "s", cwd: "/w" }), "{", "null", "[]"]) }),
  ];
  return d.of(makers)();
}

// ---------------------------------------------------------------- running and comparing
/** Every entry under HOME: a file's mode and text, a link's target. */
function tree(home: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    const p = join(home, rel);
    const st = lstatSync(p);
    const mode = (st.mode & 0o777).toString(8);
    if (st.isSymbolicLink()) out[rel] = `-> ${readlinkSync(p)}`;
    else if (st.isDirectory()) { out[`${rel}/`] = mode; for (const n of readdirSync(p)) walk(join(rel, n)); }
    else out[rel] = `${mode} ${st.mode & 0o400 ? normal(readFileSync(p, "latin1")) : "(unreadable)"}`;
  };
  for (const n of readdirSync(home)) walk(n);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [normal(k), v]));
}
/** What can't be the same twice: the time, random temp names, and the hook command (an intended difference). */
const normal = (s: string) => fixTimes(s)
  .replace(/(\/hs-[a-z-]*)[A-Za-z0-9]{6}(?=\/|["'\s]|$)/g, "$1XXXXXX")
  .replace(/(\\?")[^"\\]+\1 (\\?")[^"\\]+hashstack-hook\.ts\2 (\w+)/g, "<hook $3>")
  .replaceAll(new RegExp(`(\\\\?")${RUST}\\1 hashstack-hook\\.(\\w+)`, "g"), "<hook $2>");

type Ran = { out: string; err: string; code: number | null; tree: Record<string, string> };
/** A JavaScript stack trace, where the binary prints the message only (an intended difference). */
const thrown = (err: string) => /^\s+at .+\(?(?:file|node):/m.test(err);
/** Whether the binary's stderr is the same error without the trace: the message itself, but for JSON.parse's and the system's, worded by Node. */
function sameError(ts: string, rust: string): boolean {
  const [, kind, message] = /^(?:Uncaught )?(\w*Error): ([^]*?)\n\s+at /m.exec(ts) ?? [];
  return kind === "Error" && !/^E[A-Z]+[:,] /.test(message) ? rust.includes(message) : /\S/.test(rust) && !/panicked/.test(rust);
}

const ids = (b: Built, args: string[], pick: (v: any) => string[]): string[] => {
  const r = spawnSync(b.node, [join(ROOT, "src", "cli.ts"), ...args], { cwd: ROOT, encoding: "utf8", env: b.env });
  try { return pick(JSON.parse(r.stdout)); } catch { return []; }
};
const PLACES: Record<string, (b: Built) => string[]> = {
  "@skill": (b) => ids(b, ["skills", "--json"], (v) => v.map((r: any) => r.id)),
  "@disabled": (b) => ids(b, ["skills", "--json", "--state", "disabled"], (v) => v.map((r: any) => r.id)),
  "@removed": (b) => ids(b, ["status", "--json"], (v) => v.removed.map((r: any) => r.id)),
  "@backup": (b) => ids(b, ["backup", "list", "--json"], (v) => v.map((r: any) => r.id)),
};
function runAll(b: Built, cli: string, commands: Command[], picks: number[]): { ran: Ran[]; said: string[] } {
  const ran: Ran[] = [], said: string[] = [];
  commands.forEach((c, i) => {
    const fill = (s: string) => {
      for (const [name, list] of Object.entries(PLACES)) if (s.includes(name)) { const all = list(b); s = s.replaceAll(name, all.length ? all[Math.floor(picks[i] * all.length)] : "none"); }
      return s.replace(/^~(?=\/|$)/, b.home); // as a shell would
    };
    const args = c.args.map(fill);
    const r = spawnSync(b.node, [cli, ...args], { cwd: ROOT, encoding: "utf8", input: c.input === undefined ? undefined : fill(c.input), env: { ...b.env, HASHSTACK_FAKE_LOG: join(b.home, "calls.log"), ...c.env }, timeout: 60_000 });
    ran.push({ out: normal(r.stdout), err: normal(r.stderr), code: r.status, tree: tree(b.home) });
    said.push(`hashstack ${args.map((a) => (/^[\w@:.,/~=-]+$/.test(a) ? a : JSON.stringify(a))).join(" ")}${c.input === undefined ? "" : ` <<< ${JSON.stringify(c.input).slice(0, 400)}`}`);
  });
  return { ran, said };
}

/** The first difference between two runs of one command, in words; null when they are the same. */
function difference(a: Ran, b: Ran): string | null {
  const crash = thrown(a.err);
  if (a.code !== b.code) return `exit ${a.code} / ${b.code}\n${a.err}\n/\n${b.err}`;
  for (const k of ["out", "err"] as const) {
    if (a[k] === b[k] || (k === "err" && crash && sameError(a.err, b.err))) continue;
    const [x, y] = [a[k].split("\n"), b[k].split("\n")];
    const i = x.findIndex((l, n) => l !== y[n]);
    const at = i < 0 ? x.length : i;
    return `${k === "out" ? "stdout" : "stderr"} line ${at + 1}:\n  ts   ${JSON.stringify(x[at])?.slice(0, 600)}\n  rust ${JSON.stringify(y[at])?.slice(0, 600)}`;
  }
  for (const f of new Set([...Object.keys(a.tree), ...Object.keys(b.tree)])) {
    if (a.tree[f] === b.tree[f]) continue;
    const [x, y] = [a.tree[f] ?? "(none)", b.tree[f] ?? "(none)"];
    let i = 0;
    while (x[i] === y[i]) i++;
    return `file ${f}, from character ${i}:\n  ts   ${JSON.stringify(x.slice(Math.max(0, i - 80), i + 200))}\n  rust ${JSON.stringify(y.slice(Math.max(0, i - 80), i + 200))}`;
  }
  return null;
}

test("the TypeScript and Rust command lines do the same, command after command", { skip: RUST ? false : "set HASHSTACK_TEST_BIN" }, async (t) => {
  for (let round = SEED; round < SEED + ROUNDS; round++) {
    const scenario = [...SCENARIOS, "odd", "odd", "odd"][round % (SCENARIOS.length + 3)];
    await t.test(`${scenario}, seed ${round}`, () => {
      const d = dice(round);
      const b = build(scenario === "odd" ? "fresh" : (scenario as "fresh"));
      const git = fakeBin(["git"]);
      cpSync(join(git.dir, "git"), join(dirname(b.node), "git"));
      if (scenario === "odd") oddHome(b.home, d);
      const commands = Array.from({ length: COMMANDS }, () => command(d));
      const picks = commands.map(() => d.next());
      const start = `${b.home}-start`;
      cpSync(b.home, start, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
      const go = (cli: string) => {
        rmSync(b.home, { recursive: true, force: true });
        cpSync(start, b.home, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
        const locked = join(b.home, ".claude", "skills", "locked", "SKILL.md");
        if (existsSync(locked)) chmodSync(locked, 0);
        return runAll(b, cli, commands, picks);
      };
      const ts = go(join(ROOT, "src", "cli.ts"));
      const rust = go(join(ROOT, "tests", "rust-cli.mjs"));
      ts.ran.forEach((r, i) => {
        const why = difference(r, rust.ran[i]);
        assert.equal(why, null, `seed ${round}, command ${i + 1}: ${ts.said[i]}\n${why}\nafter:\n  ${ts.said.slice(0, i).join("\n  ")}`);
      });
      if (process.env.HASHSTACK_PARITY_SHOW) for (const [i, r] of ts.ran.entries()) console.log(`${r.code}${thrown(r.err) ? " threw" : ""} ${ts.said[i].slice(0, 150)} | ${(r.err || r.out).split("\n").find((l) => l.trim())?.slice(0, 100)}`);
    });
  }
});
