// Updating skills (slice 12), end to end in temp HOMEs: a skill hashstack
// installed moves to the shipped manifest's pin and never past it, a disabled
// one updates its stored copy and stays disabled, your own lock-tracked skill
// goes through the unpinned `skills update`, and a plugin skill through
// `claude plugin update` and the drift check. The manifest is the shipped one,
// so a pin that moved is simulated the other way round: the install record
// (and lockfile) say an older commit.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { idOf } from "../src/inventory.ts";
import { loadManifest } from "../src/stack-files.ts";
import { disabledStore } from "../src/disable.ts";
import { installedFile } from "../src/plugins.ts";
import { treeUrl } from "../src/skills-cli.ts";
import type { Runner } from "../src/run.ts";
import { checkForUpdate } from "../src/update-check.ts";
import { CLI, FIXTURES, ROOT, fakeBin, isolatedEnv, snapshot, tempHome } from "./helpers.ts";

const OLD = "0123456789abcdef0123456789abcdef01234567";
const read = (p: string) => readFileSync(p, "utf8");
const json = (p: string) => JSON.parse(read(p));
const AGENTS = (h: string, dir = "") => join(h, ".agents", "skills", dir);
const LOCK = (h: string) => join(h, ".agents", ".skill-lock.json");
const RECORD = (h: string) => join(h, ".config", "hashstack", "installed.json");
const manifest = loadManifest(ROOT);
const pinOf = (source: string) => {
  const s = manifest.sources[source];
  assert.equal(s.kind, "skills-cli");
  return s as { repo: string; ref: string };
};

function home() {
  const h = tempHome();
  mkdirSync(join(h, ".claude"));
  return h;
}
function cli(h: string, args: string[], extra: NodeJS.ProcessEnv = {}, bin = fakeBin(["npx", "claude"])) {
  return spawnSync(bin.node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...isolatedEnv(h, { prepend: bin.dir }), HASHSTACK_FAKE_LOG: join(h, "fake.log"), ...extra } });
}
const ok = (r: ReturnType<typeof cli>) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
/** Every program call the fakes logged since the last clear. */
const calls = (h: string): string[][] => (existsSync(join(h, "fake.log")) ? read(join(h, "fake.log")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).argv) : []);
const npxCalls = (h: string) => calls(h).filter((a) => a[0] !== "claude");
const clear = (h: string) => writeFileSync(join(h, "fake.log"), "");
type Row = { id: string; name: string; state: string; owner: { kind: string }; updateAvailable?: { have: string; pin: string }; tracked?: { source: string } };
const rows = (h: string): Row[] => JSON.parse(ok(cli(h, ["skills", "--json"])));
const row = (h: string, name: string) => {
  const r = rows(h).filter((x) => x.name === name);
  assert.equal(r.length, 1, `${name}: ${r.length} rows`);
  return r[0];
};

/** A saved config with these category choices, before anything is applied. */
function save(h: string, categories: object) {
  mkdirSync(join(h, ".config", "hashstack"), { recursive: true });
  writeFileSync(join(h, ".config", "hashstack", "config.json"), JSON.stringify({ version: 3, categories }));
}

/** `skill update <id>`'s preview: its step lines; it runs nothing and writes nothing. */
function previewUpdate(h: string, id: string): string[] {
  clear(h);
  const before = snapshot(h);
  const p = JSON.parse(ok(cli(h, ["skill", "update", id, "--dry-run", "--json"])));
  assert.equal(snapshot(h), before, "the preview writes nothing");
  assert.deepEqual(calls(h), [], "the preview runs nothing");
  return p.steps.map((x: { kind: string; text: string }) => `${x.kind}: ${x.text}`);
}

/** As if the manifest had moved since: the record says `ref` was installed. */
function installedAt(h: string, skillRef: string, ref: string) {
  const f = json(RECORD(h));
  f.skills[skillRef].ref = ref;
  writeFileSync(RECORD(h), JSON.stringify(f, null, 2) + "\n");
}

test("a managed skill behind its pin is listed as behind and updates to the manifest's pin, through add at that commit, never skills update", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  const { repo, ref: pin } = pinOf("anthropic-skills");
  assert.equal(row(h, "frontend-design").updateAvailable, undefined, "at its pin, nothing to update");
  installedAt(h, "anthropic-skills:frontend-design", OLD);

  const r = row(h, "frontend-design");
  assert.deepEqual(r.updateAvailable, { have: OLD, pin });
  assert.equal(row(h, "unslop").updateAvailable, undefined);
  const listed = ok(cli(h, ["skills", "--updates"]));
  assert.match(listed, /frontend-design {2}\[update available\]/);
  assert.match(listed, new RegExp(`installed at ${OLD.slice(0, 12)}, tested version ${pin.slice(0, 12)} \\(hashstack skill update ${r.id}\\)`));
  assert.doesNotMatch(listed, /unslop/);

  assert.deepEqual(previewUpdate(h, r.id), [`install: Update anthropic-skills:frontend-design from ${OLD.slice(0, 12)} to the tested version ${pin.slice(0, 12)}`]);
  clear(h);
  const out = ok(cli(h, ["skill", "update", r.id, "--yes"]));
  assert.match(out, new RegExp(`updated anthropic-skills:frontend-design to ${pin.slice(0, 12)}`));
  assert.deepEqual(npxCalls(h), [["-y", "skills@1.11.0", "add", treeUrl(repo, pin), "-g", "-s", "frontend-design", "-y"]], "exactly the pin, by commit");
  assert.equal(json(RECORD(h)).skills["anthropic-skills:frontend-design"].ref, pin);
  assert.equal(json(LOCK(h)).skills["frontend-design"].ref, pin);
  assert.equal(row(h, "frontend-design").updateAvailable, undefined);
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);

  clear(h);
  assert.match(ok(cli(h, ["skill", "update", r.id, "--yes"])), /is at its pin/);
  assert.deepEqual(npxCalls(h), [], "at the pin, nothing runs");
});

test("a failed update leaves the record at the old commit, so the skill still shows as behind", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  installedAt(h, "anthropic-skills:frontend-design", OLD);
  const { id } = row(h, "frontend-design");
  const r = cli(h, ["skill", "update", id, "--yes"], { HASHSTACK_FAKE_FAIL_REPO: "anthropics/skills" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /skills add exited 1/);
  assert.equal(json(RECORD(h)).skills["anthropic-skills:frontend-design"].ref, OLD);
  assert.deepEqual(row(h, "frontend-design").updateAvailable?.have, OLD);
  assert.ok(existsSync(join(AGENTS(h, "frontend-design"), "SKILL.md")));
});

test("a disabled managed skill updates its stored copy and stays disabled; enabling later brings the new version back", () => {
  const h = home();
  ok(cli(h, ["stack", "enable", "design", "open-design:design-brief", "--yes"]));
  ok(cli(h, ["stack", "disable", "design", "open-design:design-brief", "--yes"])); // disabled: managed, nobody picks it
  const { repo, ref: pin } = pinOf("open-design");
  installedAt(h, "open-design:design-brief", OLD);
  const r = row(h, "design-brief");
  assert.equal(r.state, "disabled");
  assert.deepEqual(r.updateAvailable, { have: OLD, pin });

  // A failed install while disabled: it is disabled again, at the old commit.
  let failed = cli(h, ["skill", "update", r.id, "--yes"], { HASHSTACK_FAKE_FAIL_REPO: "nexu-io/open-design" });
  assert.equal(failed.status, 1, failed.stdout);
  assert.equal(row(h, "design-brief").state, "disabled");
  assert.ok(!existsSync(AGENTS(h, "design-brief")));
  assert.equal(json(RECORD(h)).skills["open-design:design-brief"].ref, OLD);

  assert.deepEqual(previewUpdate(h, r.id), [`install: Update open-design:design-brief from ${OLD.slice(0, 12)} to the tested version ${pin.slice(0, 12)}; it stays disabled`]);
  clear(h);
  assert.match(ok(cli(h, ["skill", "update", r.id, "--yes"])), /updated open-design:design-brief to [0-9a-f]{12}; it stays disabled/);
  assert.deepEqual(npxCalls(h), [["-y", "skills@1.11.0", "add", treeUrl(repo, pin), "-g", "-s", "design-brief", "-y"]]);
  const after = row(h, "design-brief");
  assert.equal(after.state, "disabled");
  assert.equal(after.updateAvailable, undefined);
  assert.ok(!existsSync(AGENTS(h, "design-brief")), "nothing left in place");
  assert.ok(!existsSync(join(h, ".claude", "skills", "design-brief")), "nor Claude's link");
  assert.equal(json(LOCK(h)).skills["design-brief"], undefined, "the lockfile entry stays out");
  const meta = json(join(disabledStore(h), r.id, "meta.json"));
  assert.equal(meta.lockEntry.entry.ref, pin, "the disabled entry is the new version's");
  assert.equal(meta.managed, "open-design:design-brief");
  assert.ok(existsSync(join(disabledStore(h), r.id, "files", "design-brief", "SKILL.md")));
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);

  ok(cli(h, ["stack", "enable", "design", "open-design:design-brief", "--yes"]));
  assert.equal(json(LOCK(h)).skills["design-brief"].ref, pin);
  assert.ok(existsSync(join(AGENTS(h, "design-brief"), "SKILL.md")));
  failed = cli(h, ["skill", "update", r.id, "--yes"]);
  assert.match(failed.stdout, /is at its pin/);
});

test("your own lock-tracked skill updates through skills update with its one name; one without a source is upstream unknown", () => {
  const h = home();
  const bin = fakeBin(["npx", "claude"]);
  const r0 = spawnSync(bin.node, [join(FIXTURES, "bin", "npx.mjs"), "-y", "skills@1.11.0", "add", treeUrl("fixture-org/alpha-skills", "1".repeat(40)), "-g", "-s", "alpha-one", "-s", "alpha-two", "-y"], { encoding: "utf8", env: isolatedEnv(h) });
  assert.equal(r0.status, 0, r0.stderr);
  mkdirSync(join(h, ".claude", "skills", "notes"), { recursive: true });
  writeFileSync(join(h, ".claude", "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Mine.\n---\n");

  const mine = row(h, "alpha-one");
  assert.equal(mine.owner.kind, "yours");
  assert.deepEqual(mine.tracked, { source: "fixture-org/alpha-skills" });
  assert.equal(mine.updateAvailable, undefined, "hashstack can't know: it isn't pinned by hashstack");
  assert.equal(row(h, "notes").tracked, undefined);
  assert.match(ok(cli(h, ["skills"])), /from fixture-org\/alpha-skills, not held to a tested version by hashstack/);

  clear(h);
  const out = ok(cli(h, ["skill", "update", mine.id, "--yes"], {}, bin));
  assert.match(out, /updated alpha-one \(unpinned, through skills update\)/);
  assert.deepEqual(npxCalls(h), [["-y", "skills@1.11.0", "update", "-g", "alpha-one", "-y"]], "one name, never a bare update");

  clear(h);
  const unknown = cli(h, ["skill", "update", row(h, "notes").id, "--yes"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /notes: upstream unknown/);
  assert.deepEqual(npxCalls(h), []);
  const usage = cli(h, ["skill", "update"]);
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /usage: hashstack skill update <id>/);
});

const PLUGIN = "fixture-plugin@fixture-mkt";
const cache = (h: string, v: string) => join(h, ".claude", "plugins", "cache", "fixture-mkt", "fixture-plugin", v);
function pluginVersion(h: string, v: string, skills: string[]) {
  mkdirSync(join(cache(h, v), ".claude-plugin"), { recursive: true });
  writeFileSync(join(cache(h, v), ".claude-plugin", "plugin.json"), JSON.stringify({ name: "fixture-plugin", version: v }));
  for (const s of skills) {
    mkdirSync(join(cache(h, v), "skills", s), { recursive: true });
    writeFileSync(join(cache(h, v), "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: The ${s} skill, version ${v}.\n---\n`);
  }
}
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

test("a plugin skill updates through claude plugin update; a skill of it that was disabled and came back is disabled again", () => {
  const h = home();
  mkdirSync(join(h, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(h, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { [PLUGIN]: true } }, null, 2));
  writeFileSync(installedFile(h), read(join(FIXTURES, "stack", "installed_plugins.json")).replaceAll("$HOME", h));
  cpSync(join(FIXTURES, "stack", "plugin-list.json"), join(h, ".claude", "fake-plugin-list.json"));
  pluginVersion(h, "1.0.0", ["alpha", "beta"]);
  const guarded = [join(h, ".claude", "settings.json"), installedFile(h)];
  const before = guarded.map(sha);

  const alpha = idOf({ plugin: PLUGIN, skill: "alpha" });
  ok(cli(h, ["disable", alpha, "--yes"]));
  assert.match(ok(cli(h, ["skills"])), /beta\n {8}plugin fixture-plugin@fixture-mkt 1\.0\.0/, "the row shows Claude's version");

  // Up to date: Claude says so, nothing moves.
  clear(h);
  const beta = row(h, "beta").id;
  assert.match(ok(cli(h, ["skill", "update", beta, "--yes"])), /ok {6}fixture-plugin@fixture-mkt is at 1\.0\.0/);

  // Claude has 2.0.0 for it, which brings alpha back.
  pluginVersion(h, "2.0.0", ["alpha", "beta"]);
  writeFileSync(join(h, ".claude", "fake-plugin-next.json"), JSON.stringify({ [PLUGIN]: { version: "2.0.0", installPath: "$HOME/.claude/plugins/cache/fixture-mkt/fixture-plugin/2.0.0" } }));
  clear(h);
  const out = ok(cli(h, ["skill", "update", beta, "--yes"]));
  assert.match(out, /disabled alpha again: the update re-enabled it/);
  assert.match(out, /updated fixture-plugin@fixture-mkt 1\.0\.0 -> 2\.0\.0/);
  assert.deepEqual(calls(h).filter((a) => a[1] === "plugin" && a[2] !== "list"), [["claude", "plugin", "update", PLUGIN]], "Claude's own update, without -y");
  assert.ok(!existsSync(join(cache(h, "2.0.0"), "skills", "alpha")), "alpha stays disabled");
  assert.equal(json(join(disabledStore(h), alpha, "meta.json")).plugin.version, "2.0.0", "the stored copy is the new version's");
  assert.equal(row(h, "alpha").state, "disabled");
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);
  assert.deepEqual(guarded.map(sha), before, "Claude's settings and plugin list are never written");
});

test("hashstack update counts the skills behind their pin and updates none of them", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  installedAt(h, "anthropic-skills:frontend-design", OLD);
  installedAt(h, "unslop:unslop", OLD);
  clear(h);
  const out = ok(cli(h, ["update"])); // no --yes: no pull, no apply; the count is read-only
  assert.match(out, /2 skills have updates available: hashstack skills --updates lists them, hashstack skill update <id> updates one/);
  assert.deepEqual(npxCalls(h), []);
  assert.equal(json(RECORD(h)).skills["unslop:unslop"].ref, OLD);
  assert.deepEqual(readdirSync(AGENTS(h)).sort(), ["frontend-design", "unslop"]);
});

test("a failed git pull stops hashstack update: it exits 1 and nothing after it runs", () => {
  const h = home();
  save(h, { design: { preset: "frontend-design-unslop" } });
  const git = fakeBin(["npx", "claude", "git"]);
  const failed = cli(h, ["update", "--yes"], {}, git); // the fake git refuses to pull
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stderr, /git pull failed, so hashstack wasn't updated; your rules and skills weren't touched/);
  assert.deepEqual(calls(h), [["git", "pull", "--ff-only"]]);
  assert.ok(!existsSync(join(h, ".claude", "CLAUDE.md")), "no rule file was written");

  clear(h);
  assert.match(ok(cli(h, ["update", "--yes"], { HASHSTACK_FAKE_GIT_PULL: "1" }, git)), /Install frontend-design/);
  assert.deepEqual(calls(h)[0], ["git", "pull", "--ff-only"]);
  assert.ok(existsSync(join(h, ".claude", "CLAUDE.md")), "after a pull, the rules are refreshed");
});

test("two picks that share a folder: update moves the one in place, and its disabled partner keeps its own record", () => {
  const h = home();
  ok(cli(h, ["sources", "open-design", "--all"]));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["stack", "enable", "design", "open-design:frontend-design", "--yes"])); // Anthropic's is disabled in the folder's slot
  installedAt(h, "open-design:frontend-design", OLD);
  installedAt(h, "anthropic-skills:frontend-design", OLD);
  const { repo, ref: pin } = pinOf("open-design");
  const live = rows(h).filter((r) => r.dir === "frontend-design" && r.state !== "disabled");
  assert.equal(live.length, 1);
  assert.deepEqual(live[0].updateAvailable, { have: OLD, pin }, "the row is the pick in place");

  clear(h);
  assert.match(ok(cli(h, ["skill", "update", live[0].id, "--yes"])), /updated open-design:frontend-design/);
  assert.deepEqual(npxCalls(h), [["-y", "skills@1.11.0", "add", treeUrl(repo, pin), "-g", "-s", "frontend-design", "-y"]]);
  const record = json(RECORD(h)).skills;
  assert.equal(record["open-design:frontend-design"].ref, pin);
  assert.equal(record["anthropic-skills:frontend-design"].ref, OLD, "the disabled partner isn't touched");
  assert.equal(json(LOCK(h)).skills["frontend-design"].source, "nexu-io/open-design");
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);
});

test("a connector's skill updates to the connector's pin", () => {
  const h = home();
  ok(cli(h, ["connector", "on", "android-agent-lab", "--yes"]));
  const record = json(RECORD(h)).skills;
  const ref = Object.keys(record).find((r) => r.startsWith("android-agent-lab:"))!;
  installedAt(h, ref, OLD);
  const r = rows(h).find((x) => x.owner.kind === "connector" && x.updateAvailable)!;
  assert.equal(r.updateAvailable?.have, OLD);
  clear(h);
  ok(cli(h, ["skill", "update", r.id, "--yes"]));
  const [call] = npxCalls(h);
  assert.equal(call[3], treeUrl(record[ref].repo, r.updateAvailable!.pin));
  assert.equal(call[2], "add");
  assert.equal(json(RECORD(h)).skills[ref].ref, r.updateAvailable!.pin);
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);
});

test("a project's copy of a skill that is also installed globally: update and disabled update touch only the project's copy, never the global one", () => {
  const h = home();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "hs-project-")));
  ok(cli(h, ["stack", "set", "scraping", "scrapling", "--yes"]));
  installedAt(h, "scrapling:scrapling-official", OLD);
  ok(cli(h, ["try", "scraping", "scrapling", "--project", project, "--yes"]));
  const globalCopy = AGENTS(h, "scrapling-official");
  const before = json(RECORD(h)).skills["scrapling:scrapling-official"];
  const id = idOf({ project, root: "agents", name: "scrapling-official" });

  ok(cli(h, ["disable", id, "--yes"]));
  clear(h);
  const disabled = cli(h, ["skill", "update", id, "--yes"]);
  assert.equal(disabled.status, 1, disabled.stdout + disabled.stderr);
  assert.match(disabled.stderr, /in a project folder; hashstack updates only global skills/);
  assert.deepEqual(npxCalls(h), [], "nothing was installed");
  assert.ok(existsSync(join(globalCopy, "SKILL.md")), "the global copy was disabled or replaced");
  assert.deepEqual(json(RECORD(h)).skills["scrapling:scrapling-official"], before, "the global record moved");
  assert.ok(!existsSync(join(project, ".agents", "skills", "scrapling-official")), "the project's copy stays disabled");

  ok(cli(h, ["enable", id, "--yes"]));
  clear(h);
  const live = cli(h, ["skill", "update", id, "--yes"]);
  assert.match(live.stderr, /in a project folder; hashstack updates only global skills/);
  assert.deepEqual(json(RECORD(h)).skills["scrapling:scrapling-official"], before, `the global record moved: ${live.stdout}${live.stderr}`);
  assert.ok(npxCalls(h).every((a) => !a.includes("-g")), "a global install ran");
});

test("skill update --all updates every skill with an update and previews each", () => {
  const h = home();
  ok(cli(h, ["sources", "open-design", "--all"]));
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  ok(cli(h, ["stack", "enable", "design", "open-design:frontend-design", "open-design:design-brief", "--yes"])); // Anthropic's frontend-design is disabled in the folder's slot
  ok(cli(h, ["stack", "disable", "design", "open-design:design-brief", "--yes"])); // disabled: managed, nobody picks it
  for (const ref of ["unslop:unslop", "open-design:frontend-design", "open-design:design-brief", "anthropic-skills:frontend-design"]) installedAt(h, ref, OLD);
  const pin = (source: string) => pinOf(source).ref.slice(0, 12);
  const old = OLD.slice(0, 12);

  clear(h);
  const before = snapshot(h);
  const preview = JSON.parse(ok(cli(h, ["skill", "update", "--all", "--dry-run", "--json"])));
  assert.equal(snapshot(h), before, "the preview writes nothing");
  assert.deepEqual(calls(h), [], "the preview runs nothing");
  assert.equal(preview.action, "skill-update-all");
  // Anthropic's frontend-design, disabled in the folder's slot, has no row of its own, so it isn't listed (as with skill update <id>).
  assert.deepEqual(preview.steps.map((x: { kind: string; text: string }) => `${x.kind}: ${x.text}`).sort(), [
    `install: Update open-design:design-brief from ${old} to the tested version ${pin("open-design")}; it stays disabled`,
    `install: Update open-design:frontend-design from ${old} to the tested version ${pin("open-design")}`,
    `install: Update unslop:unslop from ${old} to the tested version ${pin("unslop")}`,
  ]);

  clear(h);
  const out = ok(cli(h, ["skill", "update", "--all", "--yes"]));
  assert.equal(npxCalls(h).filter((a) => a[2] === "add").length, 3, out);
  const record = json(RECORD(h)).skills;
  for (const [ref, source] of [["unslop:unslop", "unslop"], ["open-design:frontend-design", "open-design"], ["open-design:design-brief", "open-design"]]) {
    assert.equal(record[ref].ref, pinOf(source).ref, ref);
  }
  assert.equal(record["anthropic-skills:frontend-design"].ref, OLD, "the disabled partner isn't touched");
  assert.equal(json(LOCK(h)).skills["frontend-design"].source, "nexu-io/open-design", "the pick in place stays in place");
  assert.equal(row(h, "design-brief").state, "disabled");
  assert.ok(rows(h).every((r) => !r.updateAvailable), "nothing left to update");
  assert.match(ok(cli(h, ["stack", "apply", "--dry-run"])), /nothing to do/);

  clear(h);
  assert.match(ok(cli(h, ["skill", "update", "--all", "--yes"])), /every skill hashstack installed is at its tested version/);
  assert.deepEqual(npxCalls(h), []);
});

test("update --dry-run --json lists its steps and writes nothing", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  rmSync(AGENTS(h, "unslop"), { recursive: true }); // the disk no longer matches: apply would install it again
  clear(h);
  const before = snapshot(h);
  const s = JSON.parse(ok(cli(h, ["update", "--dry-run", "--json"])));
  assert.equal(snapshot(h), before);
  assert.deepEqual(calls(h).filter((a) => a[0] !== "claude"), [], "no pull, no install, no git");
  assert.equal(s.action, "hashstack-update");
  // Pull (this is a clone), the rules refresh with its first backup (one write per agent found on this machine), then stack apply.
  const kinds = s.steps.map((x: { kind: string }) => x.kind);
  assert.deepEqual([kinds[0], kinds[1], kinds.at(-1)], ["run", "backup", "install"], kinds.join(" "));
  assert.match(s.steps[0].text, /git pull --ff-only/);
  assert.ok(s.steps.some((x: { kind: string; text: string }) => x.kind === "write" && x.text.includes("~/.claude/CLAUDE.md")));
  assert.match(s.steps.at(-1).text, /^Install unslop/);
});

/**
 * `update --check` with a fake git standing in for this clone's: HEAD is
 * `head`, origin's HEAD `remote`, and `known` the commits already in the
 * local history. Its calls are logged outside the HOME, which must not change.
 */
function check(h: string, git: { head: string; remote?: string; known?: string[] }, args = ["--json"]) {
  const log = join(mkdtempSync(join(tmpdir(), "hs-log-")), "git.log");
  const env = { HASHSTACK_FAKE_LOG: log, HASHSTACK_FAKE_GIT_HEAD: git.head, ...(git.remote ? { HASHSTACK_FAKE_GIT_REMOTE: git.remote } : {}), HASHSTACK_FAKE_GIT_KNOWN: (git.known ?? []).join(",") };
  const r = cli(h, ["update", "--check", ...args], env, fakeBin(["npx", "claude", "git"]));
  return { r, calls: read(log).trim().split("\n").map((l) => JSON.parse(l) as { argv: string[]; cwd: string }) };
}

test("update --check reports a newer commit for a clone", () => {
  const h = home();
  const [a, b, c] = ["a", "b", "c"].map((x) => x.repeat(40));
  const newer = check(h, { head: a, remote: b });
  assert.deepEqual(JSON.parse(ok(newer.r)), { install: "clone", have: a, latest: b, newer: true, why: null });
  assert.deepEqual(newer.calls.map((x) => x.argv), [["git", "rev-parse", "HEAD"], ["git", "ls-remote", "origin", "HEAD"], ["git", "merge-base", "--is-ancestor", b, "HEAD"]], "only these, never a pull");
  assert.ok(newer.calls.every((x) => x.cwd === ROOT), "in hashstack's own checkout, as the working directory");
  assert.equal(JSON.parse(ok(check(h, { head: a, remote: a }).r)).newer, false, "at origin's commit");
  assert.equal(JSON.parse(ok(check(h, { head: a, remote: c, known: [c] }).r)).newer, false, "ahead of origin");
  const offline = JSON.parse(ok(check(h, { head: a }).r));
  assert.deepEqual([offline.latest, offline.newer], [null, false]);
  assert.match(offline.why, /git ls-remote origin HEAD failed/);
  assert.match(ok(check(h, { head: a, remote: b }, []).r), new RegExp(`a newer hashstack is available: ${b.slice(0, 12)} \\(you have ${a.slice(0, 12)}\\)`));
  assert.equal(check(h, { head: a }, []).r.status, 1, "a check that couldn't run says so");
});

test("update --check writes nothing", () => {
  const h = home();
  ok(cli(h, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
  rmSync(join(h, "fake.log"));
  const before = snapshot(h);
  for (const remote of ["b".repeat(40), undefined]) for (const args of [["--json"], []]) check(h, { head: "a".repeat(40), remote }, args);
  assert.equal(snapshot(h), before);
});

test("update --check asks npm for an installed package's latest version", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-pkg-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "hashstack", version: "0.9.2" }));
  const asked: string[][] = [];
  const npm = (stdout: string, code = 0): Runner => (cmd, args) => { asked.push([cmd, ...args]); return { code, stdout, stderr: "" }; };
  assert.deepEqual(checkForUpdate(root, npm("0.10.0\n")), { install: "package", have: "0.9.2", latest: "0.10.0", newer: true, why: null });
  assert.deepEqual(asked, [["npm", "view", "hashstack", "version"]]);
  assert.equal(checkForUpdate(root, npm("0.9.2\n")).newer, false);
  assert.equal(checkForUpdate(root, npm("0.9.1\n")).newer, false);
  const failed = checkForUpdate(root, npm("", 1));
  assert.deepEqual([failed.latest, failed.newer], [null, false]);
  assert.match(failed.why!, /npm view hashstack version failed/);
});
