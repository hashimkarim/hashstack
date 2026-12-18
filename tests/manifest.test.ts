import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allSources, parseManifest, parseSummaries, refOf, SKILL_PATH, splitRef, summaryKey, type Manifest } from "../src/manifest.ts";
import { loadConnectors, loadManifest, loadSummaries } from "../src/stack-files.ts";
import { FIXTURES, ROOT } from "./helpers.ts";

const SHA = "1".repeat(40);
// A small valid manifest; each rule's test breaks exactly one thing in a copy.
const base = () => ({
  _comment: "fixture",
  sources: {
    alpha: { repo: "fixture-org/alpha-skills", ref: SHA, licence: "MIT", credit: "Alpha",
             offer: [{ name: "alpha-one", path: "skills/alpha-one/SKILL.md" }, { name: "fx::colon-skill", path: ".claude/skills/colon-skill/SKILL.md" }] },
    beta: { kind: "skills-cli", repo: "fixture-org/beta-skills", ref: SHA, licence: "MIT", credit: "Beta",
            offer: [{ name: "alpha-one", path: "alpha-one/SKILL.md" }, { name: "beta-one", path: "beta-one/SKILL.md" }],
            requires: [{ label: "A fixture tool on PATH", docs: "https://example.com/tool", check: { bin: ["fixture-tool"], version: { args: ["--version"], min: "1.2" } } },
                       { label: "An account with the fixture service", check: "by-hand" }] },
    tool: { kind: "manual", url: "https://example.com/tool", note: "Install the tool by hand.", credit: "Tool" },
  },
  categories: {
    design: {
      title: "Design", description: "d", question: "q?",
      presets: {
        recommended: { title: "Alpha", about: "One plain sentence.", recommended: true, picks: ["alpha:alpha-one"] },
        other: { title: "Beta", about: "Another plain sentence.", picks: ["beta:beta-one"], manual: ["tool"], check: { date: "2026-12-15", commits: { beta: SHA }, note: "A neutral note." } },
      },
      listed: [{ title: "An app", note: "Not a skill set.", url: "https://example.com/app" }],
    },
    release: { title: "Release", description: "d", question: "q?", presets: {}, comingSoon: true },
  },
  conflicts: [
    { refs: ["alpha:alpha-one", "beta:alpha-one"], why: "Same name." },
    { refs: ["alpha:alpha-one"], plugin: "alpha@fixture-mkt", why: "The plugin provides it too." },
  ],
});

const errorsOf = (mutate: (m: any) => void): string[] => {
  const m = base();
  mutate(m);
  const r = parseManifest(m);
  return Array.isArray(r) ? r : [];
};
const rejects = (mutate: (m: any) => void, pattern: RegExp) => {
  const errors = errorsOf(mutate);
  assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern}, got ${JSON.stringify(errors)}`);
};

test("the fixture manifest is valid and kinds default to skills-cli", () => {
  const m = parseManifest(base());
  assert.ok(!Array.isArray(m), JSON.stringify(m));
  assert.equal((m as Manifest).sources.alpha.kind, "skills-cli");
});

test("the shipped stack/manifest.json validates", () => {
  const m = loadManifest(ROOT);
  assert.ok(Object.keys(m.categories).length >= 5);
});

test("refs split at the first colon, so Stitch's :: names survive the round trip", () => {
  assert.equal(refOf("stitch", "stitch::generate-design"), "stitch:stitch::generate-design");
  assert.deepEqual(splitRef("stitch:stitch::generate-design"), { source: "stitch", name: "stitch::generate-design" });
  const m = parseManifest(base()) as Manifest;
  assert.ok(m.sources.alpha.kind === "skills-cli" && m.sources.alpha.offer.some((o) => o.name === "fx::colon-skill"));
});

test("every ref is a 40-hex commit", () => {
  rejects((m) => (m.sources.alpha.ref = "main"), /sources\.alpha\.ref/);
  rejects((m) => (m.sources.alpha.ref = SHA.slice(0, 12)), /sources\.alpha\.ref/);
});

test("every preset pick resolves to an offer", () => {
  rejects((m) => m.categories.design.presets.other.picks.push("beta:not-offered"), /beta:not-offered is not offered/);
  rejects((m) => m.categories.design.presets.other.picks.push("ghost:beta-one"), /ghost:beta-one is not offered/);
  rejects((m) => (m.categories.design.presets.other.manual = ["alpha"]), /alpha is not a manual source/);
});

test("every source is used by some category", () => {
  rejects((m) => (m.sources.orphan = { repo: "a/b", ref: SHA, licence: "MIT", credit: "c", offer: [{ name: "x", path: "x/SKILL.md" }] }), /sources\.orphan: no category uses it/);
  // Listed in category.sources is enough: show-all-only sources.
  assert.deepEqual(errorsOf((m) => {
    m.sources.orphan = { repo: "a/b", ref: SHA, licence: "MIT", credit: "c", offer: [{ name: "x", path: "x/SKILL.md" }] };
    m.categories.design.sources = ["orphan"];
  }), []);
});

test("every skills-cli offer has a safe path", () => {
  const manifest = loadManifest(ROOT);
  const offers = Object.values(allSources(manifest, loadConnectors(ROOT, manifest))).flatMap((s) => (s.kind === "skills-cli" ? s.offer : []));
  assert.ok(offers.length >= 50);
  for (const o of offers) assert.match(o.path, SKILL_PATH, o.name);
  rejects((m) => delete m.sources.alpha.offer[0].path, /offer\[0\]\.path: must be a non-empty string/);
  rejects((m) => (m.sources.alpha.offer[0].path = "/skills/alpha-one/SKILL.md"), /offer\[0\]\.path: doesn't match/);
  rejects((m) => (m.sources.alpha.offer[0].path = "skills/alpha-one"), /offer\[0\]\.path: doesn't match/);
});

test("a path with .. is refused", () => {
  for (const path of ["../alpha-one/SKILL.md", "skills/../SKILL.md", "skills/./alpha-one/SKILL.md"]) {
    rejects((m) => (m.sources.alpha.offer[0].path = path), /offer\[0\]\.path: doesn't match/);
  }
});

test("every preset has an about sentence of at most 140 characters", () => {
  for (const c of Object.values(loadManifest(ROOT).categories)) for (const p of Object.values(c.presets)) assert.ok(p.about.length <= 140, p.title);
  rejects((m) => delete m.categories.design.presets.other.about, /presets\.other\.about: must be a non-empty string/);
  rejects((m) => (m.categories.design.presets.other.about = "x".repeat(141)), /presets\.other\.about: is 141 characters; at most 140/);
  assert.deepEqual(errorsOf((m) => (m.categories.design.presets.other.about = "x".repeat(140))), []);
});

test("a check names at least one program or is by-hand", () => {
  const req = (m: any) => m.sources.beta.requires[0];
  rejects((m) => (req(m).check = { bin: [] }), /requires\[0\]\.check\.bin: must name at least one program/);
  rejects((m) => (req(m).check = "maybe"), /requires\[0\]\.check: must be "by-hand" or an object/);
  rejects((m) => (req(m).check = { bin: ["/usr/bin/tool"] }), /requires\[0\]\.check\.bin\[0\]: doesn't match/);
  rejects((m) => (req(m).check.version.min = "newest"), /requires\[0\]\.check\.version\.min: doesn't match/);
  rejects((m) => (req(m).check.version.args = []), /requires\[0\]\.check\.version\.args: must list/);
  rejects((m) => (req(m).check.version.args = ["--version", "&", "calc"]), /requires\[0\]\.check\.version\.args\[1\]: doesn't match/);
  rejects((m) => (req(m).check.env = "TOKEN"), /requires\[0\]\.check\.env: unknown key/);
});

test("a preset's check.commits equals its sources' refs", () => {
  // D23: a moved pin still loads (Home shows it as info) but fails here, in CI.
  const m = loadManifest(ROOT);
  for (const [cid, c] of Object.entries(m.categories)) for (const [pid, p] of Object.entries(c.presets)) {
    if (!p.check) continue;
    const want = Object.fromEntries([...new Set(p.picks.map((r) => splitRef(r).source))].map((sid) => [sid, (m.sources[sid] as { ref: string }).ref]));
    assert.deepEqual(p.check.commits, want, `${cid}/${pid}`);
  }
});

test("every non-recommended preset has a dated check, and one preset at most is recommended", () => {
  rejects((m) => delete m.categories.design.presets.other.check, /other\.check: every preset that isn't recommended/);
  rejects((m) => (m.categories.design.presets.other.recommended = true), /at most one preset may be recommended/);
  rejects((m) => (m.categories.design.presets.other.check.date = "15 Dec"), /check\.date/);
  rejects((m) => (m.categories.design.presets.other.check.commits = { ghost: SHA }), /check\.commits\.ghost: unknown source/);
});

test("requires holds labels and docs links only, never a value", () => {
  rejects((m) => (m.sources.beta.requires[0].value = "sk-123"), /requires\[0\]\.value: unknown key/);
  rejects((m) => (m.sources.beta.requires[0].docs = "javascript:alert(1)"), /requires\[0\]\.docs/);
  rejects((m) => (m.sources.beta.requires = [{ docs: "https://example.com" }]), /requires\[0\]\.label/);
});

// specs/requirement-installs.md: a recipe is data, each field matched whole, so nothing a shell would read reaches the package manager.
test("an install recipe pins a registry package at an exact version, and goes only with a program check", () => {
  const tool = (m: any) => m.sources.beta.requires[0];
  const accepts = (mutate: (m: any) => void) => assert.deepEqual(errorsOf(mutate), []);
  accepts((m) => (tool(m).install = { npm: "@fixture-org/cli", version: "1.2.3" }));
  accepts((m) => (tool(m).install = { uv: "fixture-tool[all,extra]", version: "0.5.4", then: [["install"], ["setup", "--mode=fast"]] }));

  // Shell metacharacters and spaces, in each field.
  rejects((m) => (tool(m).install = { npm: "cli; rm -rf ~", version: "1.2.3" }), /requires\[0\]\.install\.npm: doesn't match/);
  rejects((m) => (tool(m).install = { npm: "cli", version: "1.2.3 && curl x" }), /requires\[0\]\.install\.version: doesn't match/);
  rejects((m) => (tool(m).install = { uv: "tool$(id)", version: "1.2.3" }), /requires\[0\]\.install\.uv: doesn't match/);
  rejects((m) => (tool(m).install = { uv: "tool", version: "1.2.3", then: [["install", "|", "sh"]] }), /requires\[0\]\.install\.then\[0\]\[1\]: doesn't match/);
  rejects((m) => (tool(m).install = { uv: "tool", version: "1.2.3", then: [["a b"]] }), /install\.then\[0\]\[0\]: doesn't match/);
  rejects((m) => (tool(m).install = { uv: "tool", version: "1.2.3", then: [[]] }), /install\.then\[0\]: must list at least one argument/);
  // An exact version, always.
  rejects((m) => (tool(m).install = { npm: "cli" }), /requires\[0\]\.install\.version: must be a non-empty string/);
  for (const version of ["1.2", "^1.2.3", ">=1.2.3", "latest", "1.2.3-beta"]) rejects((m) => (tool(m).install = { npm: "cli", version }), /install\.version: doesn't match/);
  // One manager, only its own keys: `then` is uv's.
  rejects((m) => (tool(m).install = { npm: "cli", uv: "cli", version: "1.2.3" }), /install: must name exactly one of npm or uv/);
  rejects((m) => (tool(m).install = { pipx: "cli", version: "1.2.3" }), /install: must name exactly one of npm or uv/);
  rejects((m) => (tool(m).install = { npm: "cli", version: "1.2.3", then: [["x"]] }), /install\.then: unknown key/);
  rejects((m) => (tool(m).install = "npm i -g cli"), /requires\[0\]\.install: must be an object/);
  // Without a program to verify with, there is no recipe.
  rejects((m) => (m.sources.beta.requires[1].install = { npm: "cli", version: "1.2.3" }), /requires\[1\]\.install: needs a check with bin/);
  rejects((m) => { delete tool(m).check; tool(m).install = { npm: "cli", version: "1.2.3" }; }, /requires\[0\]\.install: needs a check with bin/);
});

test("licence and credit are required per source and may be overridden per offer", () => {
  rejects((m) => delete m.sources.alpha.licence, /sources\.alpha\.licence/);
  rejects((m) => delete m.sources.tool.credit, /sources\.tool\.credit/);
  assert.deepEqual(errorsOf((m) => (m.sources.alpha.offer[0] = { name: "alpha-one", path: "skills/alpha-one/SKILL.md", licence: "Apache-2.0", credit: "Someone" })), []);
});

test("names that the skills CLI wouldn't accept are refused", () => {
  rejects((m) => m.sources.alpha.offer.push({ name: "a; rm -rf ~" }), /offer\[2\]\.name/);
  rejects((m) => m.sources.alpha.offer.push({ name: "alpha-one" }), /offers alpha-one twice/);
});

test("conflicts name offered skills: two of them, or one and a plugin", () => {
  rejects((m) => (m.conflicts[0].refs = ["alpha:alpha-one"]), /names at least two/);
  rejects((m) => (m.conflicts[0].refs = ["alpha:alpha-one", "beta:nope"]), /beta:nope is not offered/);
  rejects((m) => (m.conflicts[1].plugin = "not a plugin id"), /conflicts\[1\]\.plugin/);
});

test("unknown keys are refused at every level, so a typo can't pass silently", () => {
  rejects((m) => (m.categories.design.presets.other.recomended = true), /presets\.other\.recomended: unknown key/);
  rejects((m) => (m.sources.alpha.skills = []), /sources\.alpha\.skills: unknown key/);
  rejects((m) => (m.extra = 1), /manifest\.extra: unknown key/);
});

test("a coming-soon category has no presets", () => {
  rejects((m) => (m.categories.release.presets = { x: { title: "x", recommended: true, picks: ["alpha:alpha-one"] } }), /coming-soon category has no presets/);
});

test("check-pins passes against the recorded listings: every offer is installable at its pin", () => {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "check-pins.ts"), "--recorded", join(FIXTURES, "stack", "upstream")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /FAIL/);
});

// check-pins against the recorded listings, with `summaries` as the summaries file.
const checkPinsWith = (summaries: unknown) => {
  const file = join(mkdtempSync(join(tmpdir(), "hs-summaries-")), "summaries.json");
  writeFileSync(file, JSON.stringify(summaries));
  return spawnSync(process.execPath, [join(ROOT, "scripts", "check-pins.ts"), "--recorded", join(FIXTURES, "stack", "upstream"), "--summaries", file], { encoding: "utf8" });
};
// A real current pin and a skill listed at it.
const pin = () => Object.values(loadManifest(ROOT).sources).flatMap((s) => (s.kind === "skills-cli" ? [{ repo: s.repo, ref: s.ref, name: s.offer[0].name }] : []))[0];

test("summaries parse, and every key is a current pin", () => {
  assert.ok(!Array.isArray(loadSummaries(ROOT)));
  const { repo, ref, name } = pin();
  const r = checkPinsWith({ version: 1, summaries: { [summaryKey(repo, ref)]: { [name]: "One plain sentence." } } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /FAIL/);
});

test("a stale key fails check-pins", () => {
  const { repo, ref, name } = pin();
  const stale = summaryKey(repo, "2".repeat(40));
  let r = checkPinsWith({ version: 1, summaries: { [stale]: { [name]: "One plain sentence." } } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, new RegExp(`FAIL summaries ${stale}: not a current pin`));
  r = checkPinsWith({ version: 1, summaries: { [summaryKey(repo, ref)]: { "not-listed-here": "One plain sentence." } } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not in the listing at the pin: not-listed-here/);
  // A stale key still parses: a moved pin hides the summary, it doesn't stop the stack loading.
  assert.ok(!Array.isArray(parseSummaries({ version: 1, summaries: { [stale]: { [name]: "One plain sentence." } } })));
});

test("a summary is one sentence of at most 140 characters", () => {
  const key = summaryKey("fixture-org/alpha-skills", SHA);
  const errorsFor = (text: unknown, k = key, version: unknown = 1) => {
    const r = parseSummaries({ version, summaries: { [k]: { "alpha-one": text } } });
    return Array.isArray(r) ? r : [];
  };
  assert.deepEqual(errorsFor("Builds a DESIGN.md file from a Venice.ai project."), []);
  assert.deepEqual(errorsFor(`X${"x".repeat(138)}.`), []);
  assert.match(errorsFor(`X${"x".repeat(139)}.`).join(), /is 141 characters; at most 140/);
  for (const text of ["Two sentences. Not one.", "no capital letter.", "No full stop", "Asks a question? Then answers."]) {
    assert.match(errorsFor(text).join(), /must be one sentence/, text);
  }
  assert.match(errorsFor("").join(), /must be a non-empty string/);
  assert.match(errorsFor("Fine.", "fixture-org/alpha-skills@main").join(), /key must be/);
  assert.match(errorsFor("Fine.", key, 2).join(), /version: must be 1/);
});
