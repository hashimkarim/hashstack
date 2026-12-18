import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { record, managed } from "../src/install-record.ts";
import type { Runner } from "../src/run.ts";
import { AGENT_HOST_ENV, install, listAvailable, lockOf, parseListing, putLockEntry, SKILLS_CLI, takeLockEntry, treeUrl, updateTracked } from "../src/skills-cli.ts";
import { FIXTURES, fakeRunner, isolatedEnv, tempHome } from "./helpers.ts";

const UPSTREAM = join(FIXTURES, "stack", "upstream");
const recorded = (prefix: string) => readFileSync(join(UPSTREAM, readdirSync(UPSTREAM).find((f) => f.startsWith(prefix))!), "utf8");

test("every recorded -l listing parses to as many skills as the CLI says it found", () => {
  const files = readdirSync(UPSTREAM).filter((f) => f.endsWith(".list.txt"));
  assert.ok(files.length >= 7);
  for (const f of files) {
    const skills = parseListing(readFileSync(join(UPSTREAM, f), "utf8"));
    assert.ok(skills.length > 0, f);
    for (const s of skills) assert.ok(s.description.length > 0, `${f}: ${s.name} has a description`);
  }
});

test("listing names are frontmatter names, :: included; descriptions join their wrapped lines", () => {
  const stitch = parseListing(recorded("google-labs-code_stitch-skills@"));
  assert.ok(stitch.some((s) => s.name === "stitch::generate-design"));
  assert.ok(stitch.every((s) => !s.description.includes("│")));
  assert.equal(parseListing(recorded("nexu-io_open-design@")).length, 170);
});

test("a listing whose count doesn't match the CLI's own line fails loudly", () => {
  const text = recorded("heydamir_unslop@");
  assert.throws(() => parseListing(text.replace(/Found 1 skill/, "Found 2 skill")), /found 2 skills but 1 were parsed/);
  assert.throws(() => parseListing("nothing here"), /no "Found N skills" line/);
});

const SHA = "1111111111111111111111111111111111111111";
const ALPHA = "fixture-org/alpha-skills";
const calls = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { argv: string[]; cwd: string }) : []);

test("a global install runs add <tree URL> -g -s <name>… -y and returns the folders that appeared", () => {
  const home = tempHome();
  const log = join(home, "fake.log");
  const got = install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one", "alpha-two"], scope: "global" }, fakeRunner(home, log), isolatedEnv(home));
  assert.deepEqual(got, [{ name: "alpha-one", dir: "alpha-one" }, { name: "alpha-two", dir: "alpha-two" }]);
  assert.deepEqual(calls(log).map((c) => c.argv), [["-y", SKILLS_CLI, "add", treeUrl(ALPHA, SHA), "-g", "-s", "alpha-one", "-s", "alpha-two", "-y"]]);
  // Installing again makes no new folder; the folders are still found.
  assert.deepEqual(install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one"], scope: "global" }, fakeRunner(home, log), isolatedEnv(home)), [{ name: "alpha-one", dir: "alpha-one" }]);
});

test("install and updateTracked strip host-agent env vars so skills CLI links into every installed agent", () => {
  const home = tempHome();
  const seen: (NodeJS.ProcessEnv | undefined)[] = [];
  const fake = fakeRunner(home);
  const spy: Runner = (cmd, args, opts) => {
    seen.push(opts?.env);
    return fake(cmd, args, opts);
  };
  const polluted: NodeJS.ProcessEnv = {
    ...isolatedEnv(home),
    KEEP_ME: "yes",
    ...Object.fromEntries(AGENT_HOST_ENV.map((k) => [k, "1"])),
  };
  install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one"], scope: "global" }, spy, polluted);
  updateTracked("alpha-one", (_cmd, _args, opts) => { seen.push(opts?.env); return { code: 0, stdout: "", stderr: "" }; }, { env: polluted });
  assert.equal(seen.length, 2);
  for (const env of seen) {
    assert.ok(env, "env passed to runner");
    assert.equal(env.KEEP_ME, "yes");
    for (const k of AGENT_HOST_ENV) assert.equal(env[k], undefined, `${k} must be stripped`);
  }
});

test("a project install runs -p with the project as cwd, --no-gitignore, and writes nothing in HOME", () => {
  const home = tempHome();
  const log = join(mkdtempSync(join(tmpdir(), "hs-log-")), "fake.log");
  const project = mkdtempSync(join(tmpdir(), "hs-proj-"));
  const got = install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one"], scope: { project } }, fakeRunner(home, log), isolatedEnv(home));
  assert.deepEqual(got, [{ name: "alpha-one", dir: "alpha-one" }]);
  const [c] = calls(log);
  assert.deepEqual(c.argv, ["-y", SKILLS_CLI, "add", treeUrl(ALPHA, SHA), "-p", "-s", "alpha-one", "--no-gitignore", "-y"]);
  assert.equal(c.cwd, project);
  assert.ok(existsSync(join(project, ".agents", "skills", "alpha-one", "SKILL.md")));
  assert.deepEqual(readdirSync(home), []);
  assert.throws(() => install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one"], scope: { project: "relative/path" } }, fakeRunner(home, log), isolatedEnv(home)), /not a project folder/);
});

test("a :: name reaches -s as written and the sanitised folder is the one recorded", () => {
  const home = tempHome();
  const log = join(home, "fake.log");
  const [got] = install(home, { repo: ALPHA, ref: SHA, names: ["fx::colon-skill"], scope: "global" }, fakeRunner(home, log), isolatedEnv(home));
  assert.deepEqual(got, { name: "fx::colon-skill", dir: "fx-colon-skill" });
  assert.ok(calls(log)[0].argv.includes("fx::colon-skill"));
  record(home, "alpha:fx::colon-skill", { repo: ALPHA, ref: SHA, dir: got.dir, scope: "global", installedAt: "2026-12-15T00:00:00.000Z" });
  assert.equal(managed(home)["alpha:fx::colon-skill"].dir, "fx-colon-skill");
});

test("names, repos and refs that fail their patterns are refused before anything is spawned", () => {
  const home = tempHome();
  let spawned = 0;
  const run: Runner = () => { spawned++; return { code: 0, stdout: "", stderr: "" }; };
  const bad = ["a&calc", "x|y", "%PATH%", "a b", "\"quoted\"", "^caret", "-s", "../up", ""];
  for (const name of bad) assert.throws(() => install(home, { repo: ALPHA, ref: SHA, names: [name], scope: "global" }, run, isolatedEnv(home)), /refusing skill name/, name);
  assert.throws(() => install(home, { repo: ALPHA, ref: SHA, names: [], scope: "global" }, run, isolatedEnv(home)), /needs skill names/);
  assert.throws(() => install(home, { repo: "a&b/c", ref: SHA, names: ["alpha-one"], scope: "global" }, run, isolatedEnv(home)), /not a GitHub repo/);
  assert.throws(() => install(home, { repo: ALPHA, ref: "main", names: ["alpha-one"], scope: "global" }, run, isolatedEnv(home)), /not a 40-hex commit/);
  assert.throws(() => listAvailable(ALPHA, "main", run), /not a 40-hex commit/);
  assert.equal(spawned, 0);
});

test("a skill missing after install, or a failed run, fails loudly", () => {
  const home = tempHome();
  assert.throws(() => install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one", "renamed-upstream"], scope: "global" }, fakeRunner(home), isolatedEnv(home)), /missing after install \(renamed upstream\?\): renamed-upstream/);
  // A folder that was already there doesn't prove the CLI installed anything: it skips unknown names and exits 0.
  const own = join(home, ".agents", "skills", "renamed-upstream");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, "SKILL.md"), "---\nname: renamed-upstream\ndescription: the user's own\n---\n");
  assert.throws(() => install(home, { repo: ALPHA, ref: SHA, names: ["renamed-upstream"], scope: "global" }, fakeRunner(home), isolatedEnv(home)), /missing after install/);
  const failing: Runner = () => ({ code: 2, stdout: "", stderr: "network down" });
  assert.throws(() => install(home, { repo: ALPHA, ref: SHA, names: ["alpha-one"], scope: "global" }, failing, isolatedEnv(home)), /exited 2: network down/);
  // A folder nobody asked for is as wrong as a missing one.
  const other = tempHome();
  const extra: Runner = () => {
    for (const d of ["alpha-one", "stowaway"]) { mkdirSync(join(other, ".agents", "skills", d), { recursive: true }); writeFileSync(join(other, ".agents", "skills", d, "SKILL.md"), ""); }
    return { code: 0, stdout: "", stderr: "" };
  };
  assert.throws(() => install(other, { repo: ALPHA, ref: SHA, names: ["alpha-one"], scope: "global" }, extra, isolatedEnv(other)), /unexpected folders appeared .*stowaway/);
});

test("listAvailable parses the CLI's -l output", () => {
  const home = tempHome();
  assert.deepEqual(listAvailable(ALPHA, SHA, fakeRunner(home)).map((s) => s.name).sort(), ["alpha-one", "alpha-two", "fx::colon-skill"]);
});

test("taking and putting a lock entry round-trips the file byte for byte; other versions are refused", () => {
  const home = tempHome();
  const lock = lockOf(home, "global", {});
  mkdirSync(join(home, ".agents"));
  const entry = (n: string) => ({ source: ALPHA, sourceType: "github", sourceUrl: `https://github.com/${ALPHA}.git`, ref: SHA, commit: SHA, skillPath: `skills/${n}/SKILL.md`, skillFolderHash: "0", installedAt: "t", updatedAt: "t" });
  const text = JSON.stringify({ version: 3, skills: { a: entry("a"), b: entry("b"), c: entry("c") }, dismissed: {} }, null, 2);
  writeFileSync(lock.path, text); // no final newline, as the real CLI may write it
  const hit = takeLockEntry(lock, "b")!;
  assert.deepEqual(hit, { name: "b", entry: entry("b"), index: 1 });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(lock.path, "utf8")).skills), ["a", "c"]);
  assert.equal(takeLockEntry(lock, "b"), undefined);
  putLockEntry(lock, hit.name, hit.entry, hit.index);
  assert.equal(readFileSync(lock.path, "utf8"), text);
  putLockEntry(lock, hit.name, hit.entry, hit.index); // already there: nothing to do
  assert.throws(() => putLockEntry(lock, "b", { ...entry("b"), ref: "other" }, 1), /different entry/);

  writeFileSync(lock.path, JSON.stringify({ version: 4, skills: { b: entry("b") } }));
  assert.throws(() => takeLockEntry(lock, "b"), /expected a version 3 skills lockfile, found version 4/);
  const project = lockOf(home, { project: home }, {});
  writeFileSync(project.path, JSON.stringify({ version: 3, skills: {} }));
  assert.throws(() => takeLockEntry(project, "b"), /expected a version 2/);
});
