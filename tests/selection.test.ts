import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseManifest, type Manifest } from "../src/manifest.ts";
import type { Choice } from "../src/contract.ts";
import { displayMode, resolve, toggle } from "../src/selection.ts";

const SHA = "1".repeat(40);
const many = Array.from({ length: 65 }, (_, i) => ({ name: `big-${i + 1}`, path: `big-${i + 1}/SKILL.md` }));
const m = parseManifest({
  sources: {
    big: { repo: "fixture-org/big", ref: SHA, licence: "MIT", credit: "Big", offer: [...many, { name: "alpha-one", path: "alpha-one/SKILL.md" }] },
    alpha: { repo: "fixture-org/alpha-skills", ref: "2".repeat(40), licence: "MIT", credit: "Alpha", offer: [{ name: "alpha-one", path: "alpha-one/SKILL.md" }, { name: "alpha-two", path: "alpha-two/SKILL.md" }, { name: "fx::colon-skill", path: "colon-skill/SKILL.md" }] },
    tool: { kind: "manual", url: "https://example.com/tool", note: "By hand.", credit: "Tool" },
  },
  categories: {
    design: {
      title: "Design", description: "d", question: "q?",
      presets: {
        alpha: { title: "Alpha", about: "a", recommended: true, picks: ["alpha:alpha-one", "alpha:alpha-two"] },
        big: { title: "Big", about: "a", picks: ["big:big-1", "big:big-2"], check: { date: "2026-12-15", commits: { big: SHA }, note: "n" } },
        tooled: { title: "Tooled", about: "a", picks: ["alpha:alpha-two"], manual: ["tool"], check: { date: "2026-12-15", commits: {}, note: "n" } },
      },
    },
    coding: { title: "Coding", description: "d", question: "q?", presets: { colon: { title: "Colon", about: "a", recommended: true, picks: ["alpha:fx::colon-skill"] } } },
  },
  conflicts: [
    { refs: ["alpha:alpha-two", "big:big-2"], why: "They give opposite advice." },
    { refs: ["alpha:alpha-one"], plugin: "alpha@fixture-mkt", why: "The plugin provides it too." },
  ],
}) as Manifest;
assert.ok(!Array.isArray(m), JSON.stringify(m));
const design = m.categories.design;
const refs = (choices: Record<string, Choice>, ctx = {}) => resolve(m, choices, ctx).desired.map((d) => d.ref).sort();

test("a preset gives its picks, with each source's repo and pin", () => {
  const r = resolve(m, { design: { preset: "alpha" } });
  assert.deepEqual(r.desired, [
    { ref: "alpha:alpha-one", repo: "fixture-org/alpha-skills", pin: "2".repeat(40), name: "alpha-one" },
    { ref: "alpha:alpha-two", repo: "fixture-org/alpha-skills", pin: "2".repeat(40), name: "alpha-two" },
  ]);
  assert.deepEqual(r.modes, { design: { preset: "alpha" }, coding: "off" });
});

test("an own mix mixes sources: 1 skill of 65 from one next to picks from another", () => {
  const r = resolve(m, { design: { ownMix: ["big:big-37", "alpha:alpha-two"] } });
  assert.deepEqual(r.desired.map((d) => d.ref).sort(), ["alpha:alpha-two", "big:big-37"]);
  assert.equal(r.modes.design, "ownMix");
});

test("off, a missing entry and an empty own mix all select nothing", () => {
  assert.deepEqual(refs({ design: "off" }), []);
  assert.deepEqual(refs({}), []);
  assert.equal(displayMode({ ownMix: [] }, design), "off");
});

test("an own mix equal to a preset's picks shows as that preset", () => {
  assert.deepEqual(displayMode({ ownMix: ["alpha:alpha-two", "alpha:alpha-one"] }, design), { preset: "alpha" });
  // A preset with manual steps can't be matched by skills alone.
  assert.equal(displayMode({ ownMix: ["alpha:alpha-two"] }, design), "ownMix");
});

test("toggling starts from the current picks and turns the choice into an own mix", () => {
  const off = toggle({ preset: "alpha" }, design, "alpha:alpha-two", false);
  assert.deepEqual(off, { ownMix: ["alpha:alpha-one"] });
  const back = toggle(off, design, "alpha:alpha-two", true);
  assert.deepEqual(displayMode(back, design), { preset: "alpha" }, "re-ticking returns to the preset");
  assert.deepEqual(toggle("off", design, "big:big-5", true), { ownMix: ["big:big-5"] });
});

test("a manifest conflict warns and never blocks", () => {
  const r = resolve(m, { design: { ownMix: ["alpha:alpha-two", "big:big-2"] } });
  assert.deepEqual(r.desired.map((d) => d.ref).sort(), ["alpha:alpha-two", "big:big-2"]);
  assert.deepEqual(r.warnings, [{ kind: "conflict", label: "These two conflict", refs: ["alpha:alpha-two", "big:big-2"], why: "They give opposite advice." }]);
});

test("a plugin conflict warns only while the plugin is enabled", () => {
  const choices = { design: { preset: "alpha" } } as const;
  assert.deepEqual(resolve(m, choices).warnings, []);
  assert.deepEqual(resolve(m, choices, { plugins: { "alpha@fixture-mkt": false } }).warnings, []);
  assert.deepEqual(resolve(m, choices, { plugins: { "alpha@fixture-mkt": true } }).warnings, [
    { kind: "plugin", label: "Conflicts with a Claude plugin", refs: ["alpha:alpha-one"], plugin: "alpha@fixture-mkt", why: "The plugin provides it too." },
  ]);
});

test("a preset's manual sources show as selected (manual) and install nothing", () => {
  const r = resolve(m, { design: { preset: "tooled" } });
  assert.deepEqual(r.manual, [{ category: "design", source: "tool" }]);
  assert.deepEqual(r.desired.map((d) => d.ref), ["alpha:alpha-two"]);
});

test("same-folder picks warn, and ticking one unticks the other (radio pair)", () => {
  const both = resolve(m, { design: { ownMix: ["alpha:alpha-one", "big:alpha-one"] } });
  assert.deepEqual(both.warnings.map((w) => [w.kind, w.refs]), [["samePlace", ["alpha:alpha-one", "big:alpha-one"]]]);
  assert.deepEqual(toggle({ preset: "alpha" }, design, "big:alpha-one", true), { ownMix: ["alpha:alpha-two", "big:alpha-one"] });
});

test("show-all refs count in an own mix only when the listing has them", () => {
  const choices = { design: { ownMix: ["big:upstream-only"] } };
  assert.deepEqual(refs(choices), []);
  assert.deepEqual(resolve(m, choices).ignored, ["design: big:upstream-only is not offered"]);
  assert.deepEqual(refs(choices, { listed: (r: string) => r === "big:upstream-only" }), ["big:upstream-only"]);
  assert.deepEqual(refs({ design: { ownMix: ["big:bad;name"] } }, { listed: () => true }), [], "a listed name still has to pass SKILL_NAME");
});

test("choices naming what the manifest no longer has are ignored, and say so", () => {
  const r = resolve(m, { design: { preset: "gone" }, nope: "off" });
  assert.equal(r.modes.design, "off");
  assert.deepEqual(r.ignored, ["design: no preset gone", "nope: no such category"]);
});

test("Stitch-style :: names resolve and keep their full name", () => {
  assert.deepEqual(resolve(m, { coding: { preset: "colon" } }).desired.map((d) => d.name), ["fx::colon-skill"]);
});
