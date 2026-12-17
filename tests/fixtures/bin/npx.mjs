// A stand-in for `npx -y skills@<pin> …`, matching the behaviour slice 01
// recorded from the real skills CLI (specs/done/stack/assets/probes.md). Sources
// are synthetic skills under tests/fixtures/stack/sources/<owner>__<repo>/;
// a repo without a fixture folder gets a synthetic skill for each name asked
// for, so any manifest source installs offline (the desktop e2e and gpui
// tests rely on this). `-l` prints a recorded listing when one exists for the
// repo and commit.
// Every call is appended to $HASHSTACK_FAKE_LOG as one JSON line.
// $HASHSTACK_FAKE_FAIL_REPO and $HASHSTACK_FAKE_KILL_PARENT inject failures;
// $HASHSTACK_FAKE_OFFLINE fails every add and listing, as with no network.
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "stack");
const argv = process.argv.slice(2);
if (process.env.HASHSTACK_FAKE_LOG) appendFileSync(process.env.HASHSTACK_FAKE_LOG, JSON.stringify({ argv, cwd: process.cwd() }) + "\n");

const fail = (msg) => { console.error(msg); process.exit(1); };
if (argv[0] !== "-y" || !/^skills@\d+\.\d+\.\d+$/.test(argv[1] ?? "")) fail(`fake npx: expected "-y skills@<version>", got ${argv.slice(0, 2).join(" ")}`);
const [cmd, ...rest] = argv.slice(2);
const flag = (f) => rest.includes(f);
const values = (f) => rest.flatMap((a, i) => (rest[i - 1] === f ? [a] : []));
const HOME = homedir();
const now = new Date().toISOString();

// The real CLI keeps the global lock under $XDG_STATE_HOME/skills/ when that is set.
const globalLock = () => (process.env.XDG_STATE_HOME ? join(process.env.XDG_STATE_HOME, "skills", ".skill-lock.json") : join(HOME, ".agents", ".skill-lock.json"));
const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : fallback);
const writeJson = (p, v) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + "\n"); };

/** `owner/repo`, a GitHub URL, or a tree URL → { repo, ref }. */
function parseSource(src) {
  const m = /^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/tree\/([0-9a-f]{7,40}))?\/?$/.exec(src ?? "");
  if (!m) fail(`fake npx: unsupported source ${src}`);
  return { repo: m[1], ref: m[2] ?? null };
}

/** A synthetic skill per name, in a throwaway folder: no fixture, no network, no third-party text. */
function synthesise(repo, names) {
  const root = join(tmpdir(), `hs-fake-source-${process.pid}`, repo.replace("/", "__"));
  for (const name of names) {
    const dir = join(root, folderFor(name));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: Synthetic stand-in for ${name} from ${repo}.\n---\n\n# ${name}\n`);
  }
  return root;
}

function skillsIn(repo, names = []) {
  let root = join(FIXTURES, "sources", repo.replace("/", "__"));
  if (!existsSync(root)) {
    if (!names.length) fail(`fake npx: no fixture source for ${repo}`);
    root = synthesise(repo, names);
  }
  const found = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "SKILL.md") {
        const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(p, "utf8"))?.[1] ?? "";
        const name = /^name:\s*(.+)$/m.exec(fm)?.[1].trim();
        const description = /^description:\s*(.+)$/m.exec(fm)?.[1].trim() ?? "";
        if (name) found.push({ name, description, folder: dirname(p), skillPath: relative(root, p).split("\\").join("/") });
      }
    }
  };
  walk(root);
  return found;
}

// `stitch::generate-design` installs into `stitch-generate-design`.
const folderFor = (name) => name.toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/^-+|-+$/g, "");

function folderHash(dir) {
  const h = createHash("sha256");
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else h.update(relative(dir, p)).update(readFileSync(p)); } };
  walk(dir);
  return h.digest("hex");
}

function link(target, at) {
  rmSync(at, { recursive: true, force: true });
  mkdirSync(dirname(at), { recursive: true });
  symlinkSync(relative(dirname(at), target), at, process.platform === "win32" ? "junction" : "dir");
}

function install(skill, repo, ref, global) {
  const base = global ? HOME : process.cwd();
  const dir = folderFor(skill.name);
  const canonical = join(base, ".agents", "skills", dir);
  rmSync(canonical, { recursive: true, force: true });
  cpSync(skill.folder, canonical, { recursive: true });
  if (existsSync(join(HOME, ".claude")) || !global) link(canonical, join(base, ".claude", "skills", dir));
  const hash = folderHash(canonical);
  if (global) {
    const lock = readJson(globalLock(), { version: 3, dismissed: {}, skills: {} });
    lock.skills[skill.name] = { source: repo, sourceType: "github", sourceUrl: `https://github.com/${repo}.git`, ref, commit: ref, skillPath: skill.skillPath, skillFolderHash: hash, installedAt: lock.skills[skill.name]?.installedAt ?? now, updatedAt: now };
    writeJson(globalLock(), lock);
  } else {
    const p = join(process.cwd(), "skills-lock.json");
    const lock = readJson(p, { version: 2, skills: {} });
    lock.skills[skill.name] = { source: repo, sourceType: "github", ref, commit: ref, skillPath: skill.skillPath, computedHash: hash };
    writeJson(p, lock);
  }
  console.log(`✓ ${relative(base, canonical)}`);
}

// Folders the real `remove -g` sweeps by name, links or not (probed: it deleted
// independent same-name folders under ~/.gemini/skills and ~/.cursor/skills).
const SWEPT = [[".agents", "skills"], [".claude", "skills"], [".gemini", "skills"], [".cursor", "skills"]];

switch (cmd) {
  case "add": {
    const { repo, ref } = parseSource(rest[0]);
    if (process.env.HASHSTACK_FAKE_OFFLINE) fail(`fake npx: can't reach github.com for ${repo} (offline as asked)`);
    if (flag("-l") || flag("--list")) {
      if (flag("--json")) fail("The --json flag cannot be combined with --list.");
      const recorded = join(FIXTURES, "upstream", `${repo.replace("/", "_")}@${ref}.list.txt`);
      if (existsSync(recorded)) process.stdout.write(readFileSync(recorded));
      else {
        const skills = skillsIn(repo);
        console.log(`◇  Found ${skills.length} skills\n│\n◇  Available Skills`);
        for (const s of skills) console.log(`│\n│    ${s.name}\n│\n│      ${s.description}`);
        console.log("\n│\n└  Use --skill <name> to install specific skills");
      }
      break;
    }
    if (!flag("-y")) fail("fake npx: interactive add is not supported; pass -y");
    // Test levers: fail an install from one repo, or kill the caller right after an install lands.
    if (process.env.HASHSTACK_FAKE_FAIL_REPO === repo) fail(`fake npx: failing ${repo} as asked`);
    const wanted = values("-s");
    const all = skillsIn(repo, wanted);
    for (const name of wanted) {
      const skill = all.find((s) => s.name === name);
      if (skill) install(skill, repo, ref, flag("-g"));
      else console.log(`skipped: no skill named ${name}`); // the real CLI skips unknown names without failing
    }
    if (process.env.HASHSTACK_FAKE_KILL_PARENT) process.kill(process.ppid, "SIGKILL");
    break;
  }
  case "remove": {
    const lock = readJson(globalLock(), null);
    for (const name of rest.filter((a) => !a.startsWith("-"))) {
      for (const parts of SWEPT) {
        const p = join(HOME, ...parts, folderFor(name));
        if (existsSync(p) || isLink(p)) rmSync(p, { recursive: true, force: true });
      }
      if (lock) delete lock.skills[name];
    }
    if (lock) writeJson(globalLock(), lock);
    break;
  }
  case "update": {
    // Reinstalls a locked skill whose folder is missing, at the locked ref (probed: never past the pin).
    // Named skills (`update -g <name> -y`) are reinstalled at their locked ref even when present; others are left alone.
    const names = rest.filter((a) => !a.startsWith("-"));
    const lock = readJson(globalLock(), { skills: {} });
    for (const [name, e] of Object.entries(lock.skills)) {
      if (names.length ? !names.includes(name) : existsSync(join(HOME, ".agents", "skills", folderFor(name)))) continue;
      const skill = skillsIn(e.source, [name]).find((s) => s.name === name);
      if (skill) { install(skill, e.source, e.ref, true); console.log(`✓ Updated ${name}`); }
    }
    break;
  }
  case "ls":
  case "list": {
    const lock = readJson(globalLock(), { skills: {} });
    const root = join(HOME, ".agents", "skills");
    const rows = existsSync(root) ? readdirSync(root).map((dir) => {
      const name = Object.keys(lock.skills).find((n) => folderFor(n) === dir) ?? dir;
      const e = lock.skills[name];
      return { name, path: join(root, dir), scope: "global", source: e?.source ?? null, status: e ? "tracked" : "untracked" };
    }) : [];
    if (flag("--json")) console.log(JSON.stringify(rows));
    else for (const r of rows) console.log(`${r.name}  ${r.path}`);
    break;
  }
  default:
    fail(`fake npx: unsupported skills command ${cmd}`);
}

function isLink(p) {
  try { return lstatSync(p).isSymbolicLink(); } catch { return false; }
}
