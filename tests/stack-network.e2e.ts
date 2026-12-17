// Opt-in: HASHSTACK_E2E_NETWORK=1 node --test tests/stack-network.e2e.ts
// Runs the real pinned skills CLI against GitHub under a temp HOME, to keep
// the behaviour the fakes and the disable recipe rely on true as the pin moves,
// through hashstack's own install and disable modules.
// The weekly CI run executes it; normal test runs skip it.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { disable, remove, restore, treeHash, enable } from "../src/disable.ts";
import { spawnRunner, type Runner } from "../src/run.ts";
import { allSources } from "../src/manifest.ts";
import { install, skillPaths, SKILLS_CLI } from "../src/skills-cli.ts";
import { loadConnectors, loadManifest } from "../src/stack-files.ts";
import { isolatedEnv, ROOT, tempHome } from "./helpers.ts";

const skip = process.env.HASHSTACK_E2E_NETWORK !== "1" && "set HASHSTACK_E2E_NETWORK=1 to run";
const PIN = "c363ed386ec75756d6cbd0a3d0d9e8d4427f3a5a"; // dzhng/skills, the coding preset's pin
const SOURCE = `https://github.com/dzhng/skills/tree/${PIN}`;

function skills(home: string, args: string[], cwd = home) {
  const r = spawnSync("npx", ["-y", SKILLS_CLI, ...args], { cwd, encoding: "utf8", env: isolatedEnv(home), shell: process.platform === "win32", timeout: 5 * 60_000 });
  assert.equal(r.status, 0, `skills ${args.join(" ")}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
/** The real npx beside this Node, under the temp HOME. */
const real = (home: string): Runner => (cmd, args, opts = {}) => spawnRunner(cmd, args, { ...opts, env: isolatedEnv(home) });
const lockPath = (home: string) => join(home, ".agents", ".skill-lock.json");
const readLock = (home: string) => JSON.parse(readFileSync(lockPath(home), "utf8"));

/** Every path under `dir` with its type, link target or content hash. npm's cache and gh's device id are not skill state. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const rel = relative(dir, p).split("\\").join("/");
      if (rel === ".npm" || rel === ".local/state/gh") continue;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out.push(`${rel} -> ${readlinkSync(p)}`);
      else if (st.isDirectory()) { out.push(`${rel}/`); walk(p); }
      else out.push(`${rel} ${createHash("sha256").update(readFileSync(p)).digest("hex")}`);
    }
  };
  walk(dir);
  return out;
}

test("disable: a disabled skill survives update, same-name folders survive, enable tracks it again; delete and restore", { skip }, () => {
  const home = tempHome();
  const env = isolatedEnv(home);
  mkdirSync(join(home, ".claude"));
  const got = install(home, { repo: "dzhng/skills", ref: PIN, names: ["write-docs", "write-tests"], scope: "global" }, real(home), isolatedEnv(home));
  assert.deepEqual(got.map((s) => s.dir), ["write-docs", "write-tests"]);
  const mine = join(home, ".gemini", "skills", "write-docs");
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, "SKILL.md"), "---\nname: write-docs\ndescription: the user's own copy\n---\n");
  const lockBefore = readFileSync(lockPath(home), "utf8");
  const folder = treeHash(join(home, ".agents", "skills", "write-docs"));

  // Disable moves the folder and takes its lock entry out (never `skills remove`).
  const { meta } = disable(home, { root: "agents", name: "write-docs" }, env);
  assert.equal(meta.lockEntry?.lock, "global");
  assert.ok(meta.links.some((l) => l.path === join(home, ".claude", "skills", "write-docs")), "Claude's link was recorded");

  skills(home, ["update", "-g", "-y"]);
  assert.ok(!existsSync(join(home, ".agents", "skills", "write-docs")), "update brought the disabled skill back");
  assert.ok(existsSync(join(mine, "SKILL.md")), "the user's same-name folder was touched");
  assert.equal(readLock(home).skills["write-tests"].commit, PIN, "update moved past the pin");

  // Enable: folder, link and entry back; the CLI tracks it again.
  enable(home, meta.disabledId, env);
  assert.equal(treeHash(join(home, ".agents", "skills", "write-docs")), folder);
  assert.equal(readLock(home).skills["write-docs"].commit, PIN);
  assert.equal(JSON.stringify(readLock(home).skills["write-docs"]), JSON.stringify(JSON.parse(lockBefore).skills["write-docs"]));
  const listed = JSON.parse(skills(home, ["list", "-g", "--json"])) as { name: string; status?: string }[];
  const row = listed.find((s) => s.name === "write-docs");
  assert.ok(row, "enabled skill is listed");
  if (row.status !== undefined) assert.equal(row.status, "tracked");

  // Delete keeps a backup; update leaves it gone; restore brings it back tracked.
  const b = remove(home, { root: "agents", name: "write-docs" }, env);
  skills(home, ["update", "-g", "-y"]);
  assert.ok(!existsSync(join(home, ".agents", "skills", "write-docs")));
  assert.ok(existsSync(join(mine, "SKILL.md")));
  restore(home, b.backupId, env);
  assert.equal(treeHash(join(home, ".agents", "skills", "write-docs")), folder);
  assert.ok(JSON.parse(skills(home, ["list", "-g", "--json"])).some((s: { name: string }) => s.name === "write-docs"));
});

test("add -p writes into the project and leaves HOME and a sibling project as they were", { skip }, () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  const project = mkdtempSync(join(tmpdir(), "hs-proj-"));
  const sibling = mkdtempSync(join(tmpdir(), "hs-proj-"));
  mkdirSync(join(sibling, ".agents", "skills"), { recursive: true });
  writeFileSync(join(sibling, "AGENTS.md"), "a sibling project\n");
  const siblingBefore = snapshot(sibling);
  skills(home, ["add", SOURCE, "-l"]); // warms npm's cache and gh's state, which the snapshot ignores
  const before = snapshot(home);
  const got = install(home, { repo: "dzhng/skills", ref: PIN, names: ["write-tests"], scope: { project } }, real(home), isolatedEnv(home));
  assert.deepEqual(got, [{ name: "write-tests", dir: "write-tests" }]);
  assert.deepEqual(snapshot(home), before);
  assert.deepEqual(snapshot(sibling), siblingBefore);
  assert.ok(existsSync(join(project, "skills-lock.json")));
  assert.equal(JSON.parse(readFileSync(join(project, "skills-lock.json"), "utf8")).version, 2);
});

test("offer paths match a real install's skillPath", { skip }, () => {
  // Each source's offers into a throwaway project, as scripts/curate.ts --paths expects.
  const manifest = loadManifest(ROOT);
  for (const [id, s] of Object.entries(allSources(manifest, loadConnectors(ROOT, manifest)))) {
    if (s.kind !== "skills-cli") continue;
    const home = tempHome();
    mkdirSync(join(home, ".claude"));
    const project = mkdtempSync(join(tmpdir(), "hs-proj-"));
    install(home, { repo: s.repo, ref: s.ref, names: s.offer.map((o) => o.name), scope: { project } }, real(home), isolatedEnv(home));
    const got = skillPaths(join(project, "skills-lock.json"), s.repo, s.ref);
    assert.deepEqual(Object.fromEntries(s.offer.map((o) => [o.name, got[o.name]])), Object.fromEntries(s.offer.map((o) => [o.name, o.path])), id);
  }
});
