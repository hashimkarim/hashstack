// Opt-in: HASHSTACK_E2E_NETWORK=1 node --test tests/stack-network.e2e.ts
// Runs the real pinned skills CLI against GitHub under a temp HOME, to keep
// the behaviour the fakes and the park recipe rely on true as the pin moves.
// The weekly CI run executes it; normal test runs skip it.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { SKILLS_CLI } from "../src/skills-cli.ts";
import { isolatedEnv, tempHome } from "./helpers.ts";

const skip = process.env.HASHSTACK_E2E_NETWORK !== "1" && "set HASHSTACK_E2E_NETWORK=1 to run";
const PIN = "c363ed386ec75756d6cbd0a3d0d9e8d4427f3a5a"; // dzhng/skills, the coding bundle's pin
const SOURCE = `https://github.com/dzhng/skills/tree/${PIN}`;

function skills(home: string, args: string[], cwd = home) {
  const r = spawnSync("npx", ["-y", SKILLS_CLI, ...args], { cwd, encoding: "utf8", env: isolatedEnv(home), shell: process.platform === "win32", timeout: 5 * 60_000 });
  assert.equal(r.status, 0, `skills ${args.join(" ")}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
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

test("park recipe: a parked skill survives update, same-name folders survive, unpark tracks it again", { skip }, () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  skills(home, ["add", "-g", SOURCE, "-s", "write-docs", "-s", "write-tests", "-y"]);
  const mine = join(home, ".gemini", "skills", "write-docs");
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, "SKILL.md"), "---\nname: write-docs\ndescription: the user's own copy\n---\n");

  // Park: move the folder and take its lock entry out (never `skills remove`).
  const park = mkdtempSync(join(tmpdir(), "hs-park-"));
  renameSync(join(home, ".agents", "skills", "write-docs"), join(park, "write-docs"));
  const lock = readLock(home);
  const entry = lock.skills["write-docs"];
  assert.equal(lock.version, 3);
  delete lock.skills["write-docs"];
  writeFileSync(lockPath(home), JSON.stringify(lock, null, 2));

  skills(home, ["update", "-g", "-y"]);
  assert.ok(!existsSync(join(home, ".agents", "skills", "write-docs")), "update brought the parked skill back");
  assert.ok(existsSync(join(mine, "SKILL.md")), "the user's same-name folder was touched");
  assert.equal(readLock(home).skills["write-tests"].commit, PIN, "update moved past the pin");

  // Unpark: folder and entry back; the CLI tracks it again.
  renameSync(join(park, "write-docs"), join(home, ".agents", "skills", "write-docs"));
  const back = readLock(home);
  back.skills["write-docs"] = entry;
  writeFileSync(lockPath(home), JSON.stringify(back, null, 2));
  const listed = JSON.parse(skills(home, ["list", "-g", "--json"])) as { name: string; status?: string }[];
  const row = listed.find((s) => s.name === "write-docs");
  assert.ok(row, "unparked skill is listed");
  if (row.status !== undefined) assert.equal(row.status, "tracked");

  // Delete: a backup first, then the folder and its entry; update leaves it gone.
  const backup = mkdtempSync(join(tmpdir(), "hs-backup-"));
  cpSync(join(home, ".agents", "skills", "write-docs"), join(backup, "write-docs"), { recursive: true });
  rmSync(join(home, ".agents", "skills", "write-docs"), { recursive: true });
  const gone = readLock(home);
  delete gone.skills["write-docs"];
  writeFileSync(lockPath(home), JSON.stringify(gone, null, 2));
  skills(home, ["update", "-g", "-y"]);
  assert.ok(!existsSync(join(home, ".agents", "skills", "write-docs")));
  assert.ok(existsSync(join(backup, "write-docs", "SKILL.md")));
});

test("add -p writes into the project and leaves HOME as it was", { skip }, () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  const project = mkdtempSync(join(tmpdir(), "hs-proj-"));
  skills(home, ["add", SOURCE, "-l"]); // warms npm's cache and gh's state, which the snapshot ignores
  const before = snapshot(home);
  skills(home, ["add", SOURCE, "-s", "write-tests", "--no-gitignore", "-y"], project);
  assert.deepEqual(snapshot(home), before);
  assert.ok(existsSync(join(project, "skills-lock.json")));
  assert.equal(JSON.parse(readFileSync(join(project, "skills-lock.json"), "utf8")).version, 2);
});
