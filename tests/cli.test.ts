import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join, dirname } from "node:path";
import { test } from "node:test";
import { parseConnectors } from "../src/manifest.ts";
import { loadConnectors, loadManifest } from "../src/stack-files.ts";
import { CLI, ROOT, RUST, isolatedEnv, snapshot, tempHome } from "./helpers.ts";

// Every child runs under a temp HOME with the XDG and agent-home variables
// cleared, so no test can read or write the real profile.
function run(args: string[], home: string = tempHome()) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
}

test("the shipped connectors parse: complete entries, pinned and curated skills, ids apart from the manifest's sources", () => {
  const manifest = loadManifest(ROOT);
  const connectors = loadConnectors(ROOT, manifest);
  const names = Object.keys(connectors);
  assert.ok(names.length >= 3);
  for (const [name, c] of Object.entries(connectors)) {
    assert.ok(c.title && c.description && c.question, `${name} metadata`);
    assert.ok(!(name in manifest.sources), `${name} reuses a source id`);
    if (c.source.kind === "manual") assert.ok(c.source.note && c.source.url, `${name} manual note`);
    else {
      assert.match(c.source.ref, /^[0-9a-f]{40}$/, `${name} needs a full commit ref`);
      assert.ok(c.source.offer.length > 0, `${name} needs a curated skills list`);
    }
  }
  const raw = JSON.parse(readFileSync(join(ROOT, "stack", "connectors.json"), "utf8"));
  const clash = { connectors: { "anthropic-skills": raw.connectors.themespace } };
  assert.deepEqual(parseConnectors(clash, manifest), ["connectors.anthropic-skills: id is already a manifest source id"]);
  const unpinned = structuredClone(raw);
  unpinned.connectors["android-agent-lab"].source.ref = "main";
  assert.match(String(parseConnectors(unpinned, manifest)), /android-agent-lab\.source\.ref: doesn't match/);
});

test("status is read-only and reports categories", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const r = run(["status"], home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /categories:\n {2}design {5}off/);
  assert.match(r.stdout, /release {4}off/);
  assert.match(r.stdout, /loaded into every session/);
  assert.ok(!existsSync(join(home, ".config")), "status wrote nothing");
});

test("unknown category fails", () => {
  const r = run(["stack", "set", "definitely-not-a-category", "off"], mkdtempSync(join(tmpdir(), "hs-")));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown category/);
});

test("stack set does not record a choice when confirmation is unavailable", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const r = run(["stack", "set", "coding", "dzhng-skills"], home); // no TTY, no --yes -> declined
  assert.equal(r.status, 0);
  assert.match(r.stdout, /no terminal; rerun with --yes/);
  assert.ok(!existsSync(join(home, ".config", "hashstack", "config.json")));
  assert.ok(!existsSync(join(home, ".agents")));
});

test("init without a terminal shows every question it declined, and changes nothing", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(home, ".claude"));
  const r = run(["init"], home); // what an agent's shell looks like: no TTY, no --yes
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Prepend hashstack core block|Point .* at the hashstack core/);
  assert.match(r.stdout, /Do you build software features beyond quick scripts\?/);
  assert.match(r.stdout, /no terminal/);
  assert.doesNotMatch(r.stdout, /\(--yes\)/);
  assert.ok(!existsSync(join(home, ".claude", "CLAUDE.md")));
});

test("stack set runs the pinned skills install through the npx beside its own Node (a .cmd shim on Windows)", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  // A Node install that is NOT on PATH: a copy of this node with a stand-in npx beside it.
  // The CLI must use that npx, not the system's, which may sit on an older Node.
  const bin = mkdtempSync(join(tmpdir(), "hs-node-"));
  const node = join(bin, basename(process.execPath));
  copyFileSync(process.execPath, node);
  const log = join(home, "npx.json");
  const fake = join(home, "fake-npx.mjs");
  writeFileSync(fake, `
    import { mkdirSync, writeFileSync } from "node:fs";
    import { homedir } from "node:os";
    import { join } from "node:path";
    const args = process.argv.slice(2);
    const path = Object.entries(process.env).find(([k]) => k.toUpperCase() === "PATH")[1];
    writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args, path }));
    args.forEach((a, i) => { if (a === "-s") { const d = join(homedir(), ".agents", "skills", args[i + 1]); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "SKILL.md"), ""); } });
  `);
  if (process.platform === "win32") writeFileSync(join(bin, "npx.cmd"), `@"%~dp0${basename(node)}" "${fake}" %*\r\n`);
  else writeFileSync(join(bin, "npx"), `#!/bin/sh\nexec "$(dirname "$0")/${basename(node)}" "${fake}" "$@"\n`, { mode: 0o755 });

  const r = spawnSync(node, [CLI, "stack", "set", "coding", "dzhng-skills", "--yes"], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const m = loadManifest(ROOT);
  const src = m.sources["dzhng-skills"] as { repo: string; ref: string };
  const seen: { args: string[]; path: string } = JSON.parse(readFileSync(log, "utf8"));
  assert.deepEqual(seen.args.slice(0, 5), ["-y", "skills@1.11.0", "add", `https://github.com/${src.repo}/tree/${src.ref}`, "-g"]);
  assert.deepEqual(seen.args.filter((_, i) => seen.args[i - 1] === "-s"), m.categories.coding.presets["dzhng-skills"].picks.map((ref) => ref.split(":")[1]));
  assert.equal(seen.path.split(delimiter)[0], bin, "npx and the node it starts come from the CLI's own install");
  assert.match(r.stdout, /applied {2}1 step/);
});

test("import lines use forward slashes and escape spaces, as Claude Code reads them", () => {
  const home = mkdtempSync(join(tmpdir(), "hs space-"));
  mkdirSync(join(home, ".claude"));
  mkdirSync(join(home, ".config", "hashstack", "overlay"), { recursive: true });
  writeFileSync(join(home, ".config", "hashstack", "overlay", "AGENTS.md"), "## mine\n");
  const r = run(["rules", "refresh", "--yes"], home);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const imports = readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8").split("\n").filter((l) => l.startsWith("@"));
  assert.equal(imports.length, 2, imports.join("\n"));
  assert.match(imports[0], /\/core\/AGENTS\.md$/);
  assert.match(imports[1], /\/hs\\ space-[^/]*\/\.config\/hashstack\/overlay\/AGENTS\.md$/);
  for (const l of imports) assert.ok(!/\\(?! )/.test(l), `only escaped spaces may use a backslash: ${l}`);
  // Refreshing again recognises its own line instead of adding a second one.
  run(["rules", "refresh", "--yes"], home);
  const lines = readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8").split("\n").filter((l) => l.endsWith("/core/AGENTS.md"));
  assert.equal(lines.length, 1);
});

test("the context bill counts skills written with Windows line endings", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  for (const [name, eol] of [["unix", "\n"], ["windows", "\r\n"]]) {
    mkdirSync(join(home, ".agents", "skills", name), { recursive: true });
    writeFileSync(join(home, ".agents", "skills", name, "SKILL.md"), ["---", "name: x", "description: does a thing", "---", "body"].join(eol));
  }
  const r = run(["status", "--json"], home);
  assert.equal(r.status, 0, r.stderr);
  const skills: Array<{ name: string; bytes: number }> = JSON.parse(r.stdout).skills;
  const bytes = (n: string) => skills.find((s) => s.name === n)?.bytes;
  assert.ok(bytes("unix")! > 0);
  assert.ok(bytes("windows")! > 0, `a CRLF skill counts too: ${JSON.stringify(skills)}`);
});

test("init rules setup is idempotent across agents (temp HOME)", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  for (const dir of [".claude", ".codex", ".gemini"]) mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "# my rules\n");
  writeFileSync(join(home, ".codex", "AGENTS.md"), "# codex rules\n");
  writeFileSync(join(home, ".gemini", "GEMINI.md"), "# gemini rules\n");
  // overlay present: must be set up too
  mkdirSync(join(home, ".config", "hashstack", "overlay"), { recursive: true });
  writeFileSync(join(home, ".config", "hashstack", "overlay", "AGENTS.md"), "## my overlay rule\n");

  const first = run(["rules", "refresh", "--yes"], home); // rules refresh refreshes rules without pulling or installing
  assert.equal(first.status, 0, first.stderr);

  const snapshot = ["claude/CLAUDE.md", "codex/AGENTS.md", "gemini/GEMINI.md"].map((p) =>
    readFileSync(join(home, "." + p), "utf8"),
  );
  assert.match(snapshot[0], /@.*core\/AGENTS\.md/);
  assert.match(snapshot[0], /@.*overlay\/AGENTS\.md/);
  assert.match(snapshot[0], /# my rules/);
  for (const s of snapshot.slice(1)) {
    assert.match(s, /hashstack:begin/);
    assert.match(s, /Proof of done/);
    assert.match(s, /my overlay rule/);
  }

  const second = run(["rules", "refresh", "--yes"], home);
  assert.equal(second.status, 0, second.stderr);
  const snapshot2 = ["claude/CLAUDE.md", "codex/AGENTS.md", "gemini/GEMINI.md"].map((p) =>
    readFileSync(join(home, "." + p), "utf8"),
  );
  assert.deepEqual(snapshot2, snapshot, "second run must not change files");
});

test("committed core matches CORE_LOCK snapshot", async () => {
  const { createHash } = await import("node:crypto");
  const lock = JSON.parse(readFileSync(join(ROOT, "core", "CORE_LOCK.json"), "utf8"));
  const core = readFileSync(join(ROOT, "core", "AGENTS.md"), "utf8");
  assert.equal(lock.repo, "hashimkarim/hstack-core");
  assert.match(lock.sha, /^[0-9a-f]{40}$/);
  assert.equal(
    createHash("sha256").update(core).digest("hex"),
    lock.sha256,
    "core/AGENTS.md was edited without resyncing from hstack-core (run node scripts/sync-core.ts)",
  );
});

test("status never leaks manifest metadata", () => {
  const r = run(["status"]);
  assert.equal(r.status, 0);
  assert.ok(!r.stdout.includes("_comment"));
  assert.ok(!r.stdout.includes("undefined"));
});

test("connectors are listed and off by default", () => {
  const r = run(["connector"], mkdtempSync(join(tmpdir(), "hs-")));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /android-agent-lab/);
  assert.match(r.stdout, /off/);
  const u = run(["connector", "on", "nope"], mkdtempSync(join(tmpdir(), "hs-")));
  assert.equal(u.status, 1);
  assert.match(u.stderr, /unknown connector/);
});

test("deploy profiles store references, never values", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const dir = join(home, ".config", "hashstack", "deploy");

  const raw = run(["deploy", "add", "web", "--secret", "TOKEN=hunter2-actual-value"], home);
  assert.equal(raw.status, 1);
  assert.match(raw.stderr, /not a secret reference/);
  assert.ok(!raw.stderr.includes("hunter"), "no part of a rejected value is echoed back");

  const dsn = run(["deploy", "add", "web", "--url", "postgres://app:s3cretpass@db.example.com/app"], home);
  assert.equal(dsn.status, 1);
  assert.match(dsn.stderr, /embeds a password/);
  assert.ok(!dsn.stderr.includes("s3cretpass"));

  const leak = run(["deploy", "add", "web", "--notes", "token ghp_0123456789abcdefghijABCDEFGHIJ0123"], home);
  assert.equal(leak.status, 1);
  assert.match(leak.stderr, /looks like it contains a credential/);

  const ok = run(["deploy", "add", "web", "--kind", "vps", "--host", "deploy.example.com", "--user", "app",
    "--port", "2222", "--url", "https://app.example.com",
    "--secret", "SSH_KEY=file:~/.ssh/id_ed25519", "--secret", "API=env:APP_API_TOKEN", "--secret", "CI=gh:DEPLOY_KEY", "--yes"], home);
  assert.equal(ok.status, 0, ok.stderr);
  // Windows has no Unix modes (files there are 0o666 to Node); there the user profile's ACL protects it.
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "profiles.json")).mode & 0o777, 0o600);
  const doc = readFileSync(join(dir, "DEPLOY.md"), "utf8");
  assert.match(doc, /app@deploy\.example\.com \(port 2222\)/);
  assert.match(doc, /secret SSH_KEY: file:~\/\.ssh\/id_ed25519/);

  // --yes accepted the overlay pointer; refreshing rules embedded it for agents without imports
  const overlay = readFileSync(join(home, ".config", "hashstack", "overlay", "AGENTS.md"), "utf8");
  assert.match(overlay, /deploy\/DEPLOY\.md/);
  const again = run(["deploy", "add", "web", "--url", "https://new.example.com", "--yes"], home);
  assert.equal(again.status, 0);
  const overlay2 = readFileSync(join(home, ".config", "hashstack", "overlay", "AGENTS.md"), "utf8");
  assert.equal(overlay2, overlay, "pointer is added once");

  const shown = run(["deploy", "show", "web"], home);
  assert.match(shown.stdout, /new\.example\.com/);
  assert.match(shown.stdout, /secret API: env:APP_API_TOKEN/);

  assert.equal(run(["deploy", "remove", "web"], home).status, 0);
  assert.match(run(["deploy", "list"], home).stdout, /no deploy profiles/);
});

test("ordinary names near token prefixes still save", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  for (const [name, ...flags] of [
    ["flask-app", "--host", "task-queue.example.com"],
    ["desk-01", "--secret", "SSH_KEY=file:~/.ssh/disk-key"],
    ["runner", "--secret", "RUNNER=keychain:task-runner", "--secret", "SK_LIVE=env:SK_LIVE_KEY"],
  ]) {
    const r = run(["deploy", "add", name, ...flags, "--yes"], home);
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
  }
});

test("the package build runs as plain JavaScript", () => {
  const b = spawnSync(process.execPath, ["--no-warnings", join(ROOT, "scripts", "build.ts")], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  const dist = join(ROOT, "dist");
  for (const f of ["cli.js", "deploy.js", "ui.js", "ui/index.html", "ui/app.js", "ui/app.css"]) assert.ok(existsSync(join(dist, f)), f);
  assert.doesNotMatch(readFileSync(join(dist, "cli.js"), "utf8"), /from ["']\.\/[\w-]+\.ts["']|import\(["']\.\/[\w-]+\.ts["']\)/);
  const r = spawnSync(process.execPath, [join(dist, "cli.js"), "status", "--json"], {
    encoding: "utf8",
    env: isolatedEnv(tempHome()),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout).stack.categories.length > 0);
});

test("rule files keep one hashstack owner: a checkout wins over an installed copy", () => {
  // An installed copy is the package layout without .git, as npm and the desktop app ship it.
  const b = spawnSync(process.execPath, ["--no-warnings", join(ROOT, "scripts", "build.ts")], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  const pkg = mkdtempSync(join(tmpdir(), "hs-pkg-"));
  for (const f of [...JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).files, "package.json"]) cpSync(join(ROOT, f), join(pkg, f), { recursive: true });
  // The Rust binary on its own, outside any checkout, reads the copies built into it.
  const alone = join(mkdtempSync(join(tmpdir(), "hs-bin-")), "hashstack");
  if (RUST) copyFileSync(RUST, alone);
  const installed = (args: string[], home: string) =>
    spawnSync(process.execPath, [RUST ? CLI : join(pkg, "dist", "cli.js"), ...args], { encoding: "utf8", env: { ...isolatedEnv(home), ...(RUST ? { HASHSTACK_TEST_BIN: alone, HASHSTACK_ROOT: "" } : {}) } });
  const coreImports = (home: string) =>
    readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8").split("\n").filter((l) => l.startsWith("@") && l.endsWith("/core/AGENTS.md"));
  const checkoutCore = `@${join(ROOT, "core", "AGENTS.md").replaceAll("\\", "/")}`;

  // Checkout first: the installed copy leaves the rules setup alone and says whose it is.
  const a = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(a, ".claude"));
  assert.equal(run(["rules", "refresh", "--yes"], a).status, 0);
  assert.deepEqual(coreImports(a), [checkoutCore]);
  const r = installed(["rules", "refresh", "--yes"], a);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(coreImports(a), [checkoutCore], "the installed copy added a second core import");
  assert.match(r.stdout, new RegExp(`checkout at ${ROOT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const claude = JSON.parse(installed(["status", "--json"], a).stdout).agents.find((x: { name: string }) => x.name === "claude");
  assert.equal(claude.rules, "setUp", "the installed copy reported the checkout's rules as not set up");

  // Installed copy first: the checkout takes over instead of stacking a second import.
  const c = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(c, ".claude"));
  assert.equal(installed(["rules", "refresh", "--yes"], c).status, 0);
  assert.deepEqual(coreImports(c), [`@${join(c, ".config", "hashstack", "core", "AGENTS.md").replaceAll("\\", "/")}`]);
  assert.equal(run(["rules", "refresh", "--yes"], c).status, 0);
  assert.deepEqual(coreImports(c), [checkoutCore]);
});

test("first run is derived from what's set up, not only from a flag", () => {
  const fresh = mkdtempSync(join(tmpdir(), "hs-"));
  const done = (home: string) => JSON.parse(run(["status", "--json"], home).stdout).setup.done;
  assert.equal(done(fresh), false);
  assert.equal(run(["init", "--done"], fresh).status, 0);
  assert.equal(done(fresh), true);

  // A machine set up by hand never sees the wizard: rules set up count.
  const setUp = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(setUp, ".claude"));
  assert.equal(run(["rules", "refresh", "--yes"], setUp).status, 0);
  assert.equal(done(setUp), true);
});

test("agents lists the featured three with their official installers", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const r = run(["agents", "--json"], home);
  assert.equal(r.status, 0, r.stderr);
  const list: Array<{ id: string; featured: boolean; install: string | null; docs: string }> = JSON.parse(r.stdout);
  const hosts = { claude: "https://claude.ai/", codex: "https://chatgpt.com/codex/", agy: "https://antigravity.google/cli/" };
  for (const [id, host] of Object.entries(hosts)) assert.ok(list.find((a) => a.id === id && a.featured)?.install?.includes(host), id);
  for (const a of list) {
    assert.match(a.docs, /^https:\/\//, a.id);
    if (!a.featured) assert.equal(a.install, null, `${a.id} has no installer the panel runs`);
  }
});

test("agents install refuses agents without an official installer", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  for (const id of ["grok", "constructor", "../claude"]) {
    const r = run(["agents", "install", id, "--yes"], home);
    assert.equal(r.status, 1, id);
    assert.match(r.stderr, /usage: hashstack agents install <claude\|codex\|agy>/);
  }
});

// A stand-in `bash` on PATH plays the vendor installer; real ones run only in containers.
test("agents install runs the vendor installer and trusts only the binary it leaves", { skip: process.platform === "win32" && "PowerShell installer path" }, () => {
  const attempt = (script: string) => {
    const home = mkdtempSync(join(tmpdir(), "hs-"));
    const bin = mkdtempSync(join(tmpdir(), "hs-bin-"));
    writeFileSync(join(bin, "bash"), `#!/bin/sh\nprintf '%s\\n' "$@" > "$HOME/args"\necho "$CODEX_NON_INTERACTIVE" > "$HOME/env"\n${script}\nexit 0\n`, { mode: 0o755 });
    // No real agent on PATH: only the stand-in, this Node, and the system basics.
    const PATH = [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter);
    const r = spawnSync(process.execPath, [CLI, "agents", "install", "claude", "--yes"], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home, { only: PATH }) });
    return { r, home };
  };

  const ok = attempt('mkdir -p "$HOME/.local/bin" && printf "#!/bin/sh\\n" > "$HOME/.local/bin/claude" && chmod +x "$HOME/.local/bin/claude"');
  assert.equal(ok.r.status, 0, ok.r.stdout + ok.r.stderr);
  assert.deepEqual(readFileSync(join(ok.home, "args"), "utf8").trim().split("\n"), ["-c", "curl -fsSL https://claude.ai/install.sh | bash"]);
  assert.equal(readFileSync(join(ok.home, "env"), "utf8").trim(), "1", "installers are told not to prompt");
  assert.match(ok.r.stdout, /installed: Claude Code at .*\.local\/bin\/claude/);
  assert.match(ok.r.stdout, /sign in from a terminal: claude/);

  // `curl | bash` exits 0 even when the download failed: no binary, no success.
  const silent = attempt(":");
  assert.equal(silent.r.status, 1);
  assert.match(silent.r.stdout, /not installed: Claude Code/);
});

test("rules setup writes rule files for agents that aren't installed yet", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const files = [join(".claude", "CLAUDE.md"), join(".codex", "AGENTS.md"), join(".gemini", "GEMINI.md")];
  // No agent on PATH, so nothing counts as installed.
  const bare = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home, { only: dirname(process.execPath) }) });
  assert.equal(bare(["rules", "refresh", "--yes"]).status, 0);
  for (const f of files) assert.ok(!existsSync(join(home, f)), `plain rules refresh leaves ${f} alone without its agent`);
  assert.equal(bare(["rules", "setup", "--yes"]).status, 0);
  const agents = JSON.parse(bare(["status", "--json"]).stdout).agents;
  for (const name of ["claude", "codex", "gemini"]) assert.equal(agents.find((a: { name: string }) => a.name === name).rules, "setUp", name);
});

// No agent on PATH, so only what a test writes counts.
const bareRun = (home: string, args: string[]) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: isolatedEnv(home, { only: dirname(process.execPath) }) });

test("backups take rule and settings files, never sign-in tokens, and restore puts them back", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(home, ".claude", "skills", "mine"), { recursive: true });
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "mine\n");
  writeFileSync(join(home, ".claude", "skills", "mine", "SKILL.md"), "skill\n");
  writeFileSync(join(home, ".claude", ".credentials.json"), "TOKEN");
  writeFileSync(join(home, ".codex", "auth.json"), "TOKEN");
  assert.equal(bareRun(home, ["backup"]).status, 0);
  const [id] = bareRun(home, ["backup", "list"]).stdout.trim().split(/\s+/);
  const files = join(home, ".config", "hashstack", "backups", id, "files");
  assert.ok(existsSync(join(files, ".claude", "CLAUDE.md")));
  assert.ok(existsSync(join(files, ".claude", "skills", "mine", "SKILL.md")));
  assert.ok(!existsSync(join(files, ".claude", ".credentials.json")), "sign-in token copied");
  assert.ok(!existsSync(join(files, ".codex", "auth.json")), "sign-in token copied");

  writeFileSync(join(home, ".claude", "CLAUDE.md"), "changed\n");
  writeFileSync(join(home, ".codex", "AGENTS.md"), "new since the backup\n");
  assert.equal(bareRun(home, ["restore", id]).status, 0, "declines without a terminal");
  assert.equal(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8"), "changed\n");
  assert.equal(bareRun(home, ["restore", id, "--yes"]).status, 0);
  assert.equal(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8"), "mine\n");
  assert.ok(!existsSync(join(home, ".codex", "AGENTS.md")), "a rule file absent at backup time is removed");
  assert.equal(bareRun(home, ["backup", "list"]).stdout.trim().split("\n").length, 2, "restore backed up the current files first");
  assert.equal(bareRun(home, ["restore", "../../etc", "--yes"]).status, 1);
});

test("the first rule file hashstack writes is backed up first", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "mine\n");
  const r = bareRun(home, ["rules", "refresh", "--yes"]);
  assert.match(r.stdout, /backup {2}1 rule and settings file to/);
  const [id] = bareRun(home, ["backup", "list"]).stdout.trim().split(/\s+/);
  assert.equal(readFileSync(join(home, ".config", "hashstack", "backups", id, "files", ".claude", "CLAUDE.md"), "utf8"), "mine\n");
  assert.doesNotMatch(bareRun(home, ["rules", "refresh", "--yes"]).stdout, /backup/, "only before the first write");
});

test("profiles swap rule files in place and keep edits to the one you leave", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const claude = join(home, ".claude", "CLAUDE.md");
  mkdirSync(join(home, ".claude"));
  writeFileSync(claude, "work rules\n");
  assert.equal(bareRun(home, ["profile", "save", "work"]).status, 0);
  assert.equal(bareRun(home, ["profile", "new", "blank", "--empty"]).status, 0);
  writeFileSync(claude, "work rules, edited\n");
  assert.equal(bareRun(home, ["profile", "use", "blank"]).status, 0);
  assert.ok(!existsSync(claude), "a profile without the file removes it");
  assert.ok(!existsSync(join(home, ".claude")), "and an agent folder left empty");
  assert.equal(bareRun(home, ["profile", "use", "work"]).status, 0);
  assert.equal(readFileSync(claude, "utf8"), "work rules, edited\n", "edits were saved when switching away");
  assert.match(bareRun(home, ["profile", "list"]).stdout, /\* work/);
  assert.equal(bareRun(home, ["profile", "remove", "work"]).status, 1, "the active profile can't be removed");
  assert.equal(bareRun(home, ["profile", "save", "../x"]).status, 1);
  assert.equal(bareRun(home, ["profile", "remove", "blank"]).status, 0);
});

test("profile split keeps your rules apart from hashstack's", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const claude = join(home, ".claude", "CLAUDE.md");
  mkdirSync(join(home, ".claude"));
  writeFileSync(claude, "my own rule\n");
  assert.equal(bareRun(home, ["rules", "refresh", "--yes"]).status, 0); // merged first, as an earlier run would have
  assert.equal(bareRun(home, ["profile", "split", "--yes"]).status, 0);
  assert.equal(readFileSync(join(home, ".config", "hashstack", "profiles", "my-setup", ".claude", "CLAUDE.md"), "utf8"), "my own rule\n");
  assert.doesNotMatch(readFileSync(claude, "utf8"), /my own rule/);
  const s = JSON.parse(bareRun(home, ["status", "--json"]).stdout);
  assert.equal(s.rules.profiles.active, "hashstack");
  assert.equal(s.agents.find((a: { name: string }) => a.name === "claude").rules, "setUp");
  assert.equal(bareRun(home, ["profile", "use", "my-setup"]).status, 0);
  assert.equal(readFileSync(claude, "utf8"), "my own rule\n");
});

test("init --done, profile split and a rule-file restore wait for the writer lock, and change nothing while another hashstack writes", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "mine\n");
  assert.equal(bareRun(home, ["backup"]).status, 0);
  const [id] = bareRun(home, ["backup", "list"]).stdout.trim().split(/\s+/);
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "changed\n");
  const lock = join(home, ".config", "hashstack", "writer.lock");
  writeFileSync(lock, JSON.stringify({ pid: process.pid, command: "stack apply", startedAt: "now" }));
  const config = join(home, ".config", "hashstack", "config.json");

  const done = bareRun(home, ["init", "--done"]);
  assert.equal(done.status, 1, done.stdout + done.stderr);
  assert.match(done.stderr, /busy: another hashstack is writing: stack apply/);
  assert.ok(!existsSync(config), "init --done wrote config under someone else's lock");

  const split = bareRun(home, ["profile", "split", "--yes"]);
  assert.equal(split.status, 1, split.stdout + split.stderr);
  assert.match(split.stderr, /busy: another hashstack is writing/);
  assert.ok(!existsSync(join(home, ".config", "hashstack", "profiles")), "profile split wrote profiles under someone else's lock");

  const restored = bareRun(home, ["restore", id, "--yes"]);
  assert.equal(restored.status, 1, restored.stdout + restored.stderr);
  assert.match(restored.stderr, /busy: another hashstack is writing/);
  assert.equal(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8"), "changed\n");
  assert.equal(bareRun(home, ["backup", "list"]).stdout.trim().split("\n").length, 1, "no backup was taken under someone else's lock");
});

test("a corrupt hashstack file is named by its path, never quoted, by the commands that read it", () => {
  const MARK = "SECRET-MARKER-5678";
  const corrupt = (p: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, `{"version": 1, ${MARK}`); };
  const cfg = (home: string, ...rel: string[]) => join(home, ".config", "hashstack", ...rel);
  const cases: [string, string[]][] = [
    ["config.json", ["status", "--json"]],
    ["installed.json", ["status", "--json"]],
    ["deploy/profiles.json", ["status", "--json"]],
    ["profiles/profiles.json", ["profile", "list"]],
    ["profiles/work/stack.json", ["profile", "use", "work", "--dry-run", "--json"]],
    ["backups/2026-01-01T00-00-00-000Z/manifest.json", ["backup", "list"]],
    ["disabled/0123456789ab/meta.json", ["status", "--json"]],
  ];
  for (const [rel, args] of cases) {
    const home = mkdtempSync(join(tmpdir(), "hs-"));
    corrupt(cfg(home, ...rel.split("/")));
    const r = bareRun(home, args);
    assert.ok(!(r.stdout + r.stderr).includes(MARK), `${rel}, ${args.join(" ")}:\n${r.stdout}${r.stderr}`);
  }
});

// The skill list filters on SkillRow.state (D36): one flag for every state.
const byState = (home: string, state: string) =>
  (JSON.parse(run(["skills", "--json", "--state", state], home).stdout) as { where: { root: string }; state: string }[]).map((r) => `${r.where.root}:${r.state}`);

test("skills --state disabled lists disabled skills", () => {
  const home = tempHome("installed");
  assert.equal(run(["disable", "agents:alpha-one", "--yes"], home).status, 0);
  assert.deepEqual(byState(home, "disabled"), ["agents:disabled"]);
  assert.deepEqual(byState(home, "enabled"), ["codex:enabled"], "the codex copy is its own folder and stays on");
  const bad = run(["skills", "--state", "nope"], home);
  assert.equal(bad.status, 1, "an unknown state is refused, not ignored");
});

test("skills --state reenabled filters", () => {
  const home = tempHome("installed");
  const folder = join(home, ".agents", "skills", "alpha-one");
  const text = readFileSync(join(folder, "SKILL.md"), "utf8");
  assert.equal(run(["disable", "agents:alpha-one", "--yes"], home).status, 0);
  // Something (a plugin update, `skills update`) puts the folder back while hashstack still has it disabled.
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), text);
  assert.deepEqual(byState(home, "reenabled"), ["agents:reenabled"]);
  assert.deepEqual(byState(home, "disabled"), []);
});

// ---------------------------------------------------------------- slice 08: the CLI gap commands
const skillAt = (dir: string, name: string, description: string, body = "") => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n${body}`);
};
const jsonOf = (r: ReturnType<typeof bareRun>) => {
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
};
/** A HOME with Claude's skills folder and a listed project folder holding one skill of its own. */
function withProject() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hs-")));
  skillAt(join(home, ".claude", "skills", "release-notes"), "release-notes", "Draft notes from merged pull requests.");
  skillAt(join(home, ".claude", "skills", "sql-review"), "sql-review", "Review SQL migrations for locking. ".repeat(20));
  const project = join(home, "work", "demo");
  skillAt(join(project, ".claude", "skills", "demo-notes"), "demo-notes", "Notes for the demo project only.");
  assert.equal(bareRun(home, ["projects", "add", project, "--yes"]).status, 0);
  return { home, project };
}
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

test("projects remove forgets the folder and its preview changes nothing", () => {
  const { home, project } = withProject();
  assert.deepEqual(jsonOf(bareRun(home, ["projects", "--json"])), [{ path: project, pathDisplay: "~/work/demo" }]);
  const before = snapshot(home);
  const preview = jsonOf(bareRun(home, ["projects", "remove", project, "--dry-run", "--json"]));
  assert.equal(snapshot(home), before);
  assert.equal(preview.action, "projects-remove");
  assert.deepEqual(preview.steps, [{ kind: "write", text: "Stop listing the skills in ~/work/demo; the folder and its skills stay as they are", destructive: false }]);
  assert.equal(bareRun(home, ["projects", "remove", project, "--yes"]).status, 0);
  assert.deepEqual(jsonOf(bareRun(home, ["projects", "--json"])), []);
  assert.ok(existsSync(join(project, ".claude", "skills", "demo-notes", "SKILL.md")), "the folder and its skills stay");
  assert.ok(!names(jsonOf(bareRun(home, ["skills", "--json"]))).includes("demo-notes"), "no longer listed");
  const again = bareRun(home, ["projects", "remove", project, "--yes"]);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /isn't a listed project folder/);
});

test("projects remove refuses a folder a disabled key names", () => {
  const { home, project } = withProject();
  const row = (jsonOf(bareRun(home, ["skills", "--json"])) as { id: string; name: string }[]).find((r) => r.name === "demo-notes")!;
  assert.equal(bareRun(home, ["disable", row.id, "--yes"]).status, 0);
  const before = snapshot(home);
  for (const args of [["--dry-run", "--json"], ["--yes"]]) {
    const r = bareRun(home, ["projects", "remove", project, ...args]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, new RegExp(`still has skills disabled by hand: ${project.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} claude:demo-notes`));
  }
  assert.equal(snapshot(home), before, "nothing written");
});

test("profile show prints what a profile holds", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "mine\n");
  mkdirSync(join(home, ".config", "hashstack"), { recursive: true });
  writeFileSync(join(home, ".config", "hashstack", "config.json"), JSON.stringify({ version: 3, categories: { coding: { ownMix: ["dzhng-skills:review"] }, design: "off" }, connected: ["themespace"], disabled: [{ root: "claude", name: "old-notes" }], plugins: {}, projects: [] }));
  assert.equal(bareRun(home, ["profile", "save", "work"]).status, 0);
  const before = snapshot(home);
  const shown = jsonOf(bareRun(home, ["profile", "show", "work", "--json"]));
  assert.deepEqual(shown, {
    name: "work", active: true, example: false,
    ruleFiles: [{ agent: "claude", path: "~/.claude/CLAUDE.md" }],
    stack: { connected: ["themespace"], categories: { coding: { ownMix: ["dzhng-skills:review"] }, design: "off" }, disabled: [{ key: { root: "claude", name: "old-notes" }, label: "claude:old-notes" }], plugins: {} },
  });
  const text = bareRun(home, ["profile", "show", "work"]).stdout;
  assert.match(text, /^work \(active\)\n {2}rule files {2}~\/\.claude\/CLAUDE\.md\n/);
  assert.match(text, /coding {5}your own mix: dzhng-skills:review/);
  assert.match(text, /connected {3}themespace\n {2}disabled {4}claude:old-notes/);
  const example = jsonOf(bareRun(home, ["profile", "show", "minimal", "--json"]));
  assert.equal(example.example, true, "a shipped example not created yet");
  assert.equal(snapshot(home), before, "showing creates nothing");
  assert.equal(bareRun(home, ["profile", "show", "nope"]).status, 1);
});

test("backup list --json lists every backup", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "mine\n");
  assert.deepEqual(jsonOf(bareRun(home, ["backup", "list", "--json"])), []);
  assert.equal(bareRun(home, ["backup"]).status, 0);
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".codex", "AGENTS.md"), "codex\n");
  assert.equal(bareRun(home, ["backup"]).status, 0);
  const list = jsonOf(bareRun(home, ["backup", "list", "--json"])) as { id: string; created: string; files: string[] }[];
  assert.deepEqual(list.map((b) => b.files), [[".claude/CLAUDE.md"], [".claude/CLAUDE.md", ".codex/AGENTS.md"]], "oldest first");
  assert.deepEqual(list.map((b) => b.id), bareRun(home, ["backup", "list"]).stdout.trim().split("\n").map((l) => l.trim().split(/\s+/)[0]));
  for (const b of list) assert.ok(!Number.isNaN(Date.parse(b.created)), b.created);
});

test("skills --search matches names and descriptions", () => {
  const { home } = withProject();
  const search = (text: string) => names(jsonOf(bareRun(home, ["skills", "--json", "--search", text]))).sort();
  assert.deepEqual(search("RELEASE"), ["release-notes"], "a name, any case");
  assert.deepEqual(search("migrations for"), ["sql-review"], "a description");
  assert.deepEqual(search("notes"), ["demo-notes", "release-notes"]);
  assert.deepEqual(search("--updates"), [], "a value is never read as a flag");
});

test("skills --sort tokens orders by tokens", () => {
  const { home } = withProject();
  const rows = jsonOf(bareRun(home, ["skills", "--json", "--sort", "tokens"])) as { name: string; tokens: number }[];
  assert.equal(rows[0].name, "sql-review");
  assert.deepEqual(rows.map((r) => r.tokens), [...rows.map((r) => r.tokens)].sort((a, b) => b - a), "largest first");
  assert.deepEqual(names(jsonOf(bareRun(home, ["skills", "--json", "--sort", "name"]))), ["demo-notes", "release-notes", "sql-review"]);
  assert.equal(bareRun(home, ["skills", "--sort", "size"]).status, 1);
});

test("skills --scope filters by folder", () => {
  const { home, project } = withProject();
  assert.deepEqual(names(jsonOf(bareRun(home, ["skills", "--json", "--scope", project]))), ["demo-notes"]);
  assert.deepEqual(names(jsonOf(bareRun(home, ["skills", "--json", "--scope", "global", "--sort", "name"]))), ["release-notes", "sql-review"]);
  const other = bareRun(home, ["skills", "--json", "--scope", join(home, "work")]);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /isn't a listed project folder/);
});

test("deploy show --json returns the rendered target", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  assert.equal(bareRun(home, ["deploy", "add", "web", "--kind", "vps", "--host", "example.com", "--user", "deploy", "--secret", "SSH_KEY=file:~/.ssh/id_ed25519"]).status, 0);
  const shown = jsonOf(bareRun(home, ["deploy", "show", "web", "--json"]));
  assert.deepEqual(shown, { name: "web", text: "## web\n\n- kind: vps\n- ssh: deploy@example.com\n- secret SSH_KEY: file:~/.ssh/id_ed25519" });
  assert.equal(shown.text, bareRun(home, ["deploy", "show", "web"]).stdout.trimEnd(), "the same text as deploy show prints");
  assert.ok(readFileSync(join(home, ".config", "hashstack", "deploy", "DEPLOY.md"), "utf8").includes(shown.text), "as agents read it");
  assert.equal(bareRun(home, ["deploy", "show", "nope", "--json"]).status, 1);
});

test("rules show personal prints the file as text", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  const missing = jsonOf(bareRun(home, ["rules", "show", "personal", "--json"]));
  assert.deepEqual(missing, { which: "personal", path: join(home, ".config", "hashstack", "overlay", "AGENTS.md"), exists: false, text: "", bytes: 0 });
  const text = "- Use <b>tabs</b>. Café.\n";
  mkdirSync(join(home, ".config", "hashstack", "overlay"), { recursive: true });
  writeFileSync(missing.path, text);
  const before = snapshot(home);
  assert.deepEqual(jsonOf(bareRun(home, ["rules", "show", "personal", "--json"])), { ...missing, exists: true, text, bytes: Buffer.byteLength(text) });
  assert.equal(bareRun(home, ["rules", "show", "personal"]).stdout, text, "as it is, never rendered");
  const core = jsonOf(bareRun(home, ["rules", "show", "core", "--json"]));
  assert.equal(core.text, readFileSync(join(ROOT, "core", "AGENTS.md"), "utf8"), "a clone's agents import its core in place");
  assert.equal(snapshot(home), before, "read-only");
  const status = jsonOf(bareRun(home, ["status", "--json"]));
  assert.deepEqual(status.personalRules, { path: missing.path, exists: true, bytes: Buffer.byteLength(text) });
});

test("rules show refuses any other name", () => {
  const home = mkdtempSync(join(tmpdir(), "hs-"));
  for (const which of [[], ["other"], ["../../etc/passwd"], ["--json"]]) {
    const r = bareRun(home, ["rules", "show", ...which]);
    assert.equal(r.status, 1, which.join(" "));
    assert.match(r.stderr, /usage: hashstack rules show core\|personal/);
    assert.equal(r.stdout, "");
  }
});
