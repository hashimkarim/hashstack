// The planner, pure: desired skills, inventory rows, disables and the install
// record in; steps and warnings out. No disk, no fakes.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { idOf, type InstallRecordView, type PluginRecord } from "../src/inventory.ts";
import type { DisableKey, SkillRow } from "../src/contract.ts";
import { plan, type DisabledEntry, type Want } from "../src/plan.ts";
import type { Desired } from "../src/selection.ts";

const PIN_A = "a".repeat(40);
const PIN_B = "b".repeat(40);
const want = (w: Partial<Want>): Want => ({ skills: [], disabled: [], plugins: {}, manual: [], ...w });
const skill = (source: string, name: string, repo = "org/alpha", pin = PIN_A): Desired => ({ ref: `${source}:${name}`, repo, pin, name });
const agents = (name: string): DisableKey => ({ root: "agents", name });

/** An inventory row for a key, as scan() would produce it. */
function row(key: DisableKey, state: SkillRow["state"] = "enabled", where: Partial<SkillRow["where"]> = {}): SkillRow {
  const dir = "plugin" in key ? key.skill : key.name;
  const scope = "project" in key ? { project: key.project } : "global";
  return {
    id: idOf(key), name: dir, dir, description: "", bytes: 0, tokens: 0,
    where: { scope, root: "plugin" in key ? "plugin" : key.root, path: `/home/x/${dir}`, ...where },
    owner: "plugin" in key ? { kind: "plugin", plugin: key.plugin } : { kind: "yours" },
    readers: [], state, installedTwice: [], similar: [],
  };
}
const disabledAs = (key: DisableKey, status: DisabledEntry["status"] = "disabled", managed?: string): DisabledEntry => ({ disabledId: idOf(key), key, status, ...(managed ? { managed } : {}) });
const rec = (dir: string): InstallRecordView[string] => ({ dir, scope: "global" });
const kinds = (ops: { op: string }[]) => ops.map((o) => o.op);

test("an install step for a program runs after every skill and plugin step and before manual steps", () => {
  const tool = { op: "tool" as const, source: "t", requirement: { label: "The T CLI", check: { bin: ["t"] }, install: { npm: "t-cli", version: "1.0.0" } } };
  const plugins: PluginRecord[] = [{ id: "p@m", version: "1", enabled: true, installPath: "/x" }];
  const { ops } = plan(
    want({ tools: [tool], skills: [skill("a", "new")], plugins: { "p@m": false }, manual: [{ source: "m", note: "by hand" }] }),
    [row(agents("old"))], [], { "a:old": rec("old") }, plugins,
  );
  assert.deepEqual(kinds(ops), ["disable", "install", "plugin", "tool", "manual"]);
  assert.deepEqual(ops[3], tool, "passed through as given");
  assert.deepEqual(kinds(plan(want({}), [], [], {}).ops), [], "no tools given, none planned");
});

test("steps come in order: enable, disable, install, plugin, manual", () => {
  const plugins: PluginRecord[] = [{ id: "p@m", version: "1", enabled: true, installPath: "/x" }];
  const { ops, warnings } = plan(
    want({
      skills: [skill("a", "new"), skill("a", "back")],
      plugins: { "p@m": false },
      manual: [{ source: "tool", note: "install it by hand" }],
    }),
    [row(agents("old"))],
    [disabledAs(agents("back"), "disabled", "a:back")],
    { "a:back": rec("back"), "a:old": rec("old") },
    plugins,
  );
  assert.deepEqual(warnings, []);
  assert.deepEqual(kinds(ops), ["enable", "disable", "install", "plugin", "manual"]);
  assert.deepEqual(ops[0], { op: "enable", disabledId: idOf(agents("back")) });
  assert.deepEqual(ops[1], { op: "disable", key: agents("old") });
  assert.deepEqual(ops[2], { op: "install", repo: "org/alpha", ref: PIN_A, names: ["new"], refs: ["a:new"], scope: "global" });
  assert.deepEqual(ops[3], { op: "plugin", id: "p@m", enabled: false });
});

test("unselecting disables, never removes; a disabled skill stays disabled; a managed skill already in place is left", () => {
  const record = { "a:one": rec("one"), "a:two": rec("two"), "a:three": rec("three") };
  const rows = [row(agents("one")), row(agents("three"))];
  const { ops } = plan(want({ skills: [skill("a", "three")] }), rows, [disabledAs(agents("two"), "disabled", "a:two")], record);
  assert.deepEqual(ops, [{ op: "disable", key: agents("one") }]);
  // Turning everything off disables what is in place and nothing else; no step ever deletes.
  const off = plan(want({}), rows, [disabledAs(agents("two"), "disabled", "a:two")], record);
  assert.deepEqual(off.ops, [{ op: "disable", key: agents("one") }, { op: "disable", key: agents("three") }]);
  assert.ok(off.ops.every((o) => o.op === "disable"));
});

test("skills hashstack didn't install are left alone, and nothing is installed over one", () => {
  const rows = [
    row(agents("mine")), // the user's own, never selected
    row(agents("wanted")), // present, not managed
    row({ root: "claude", name: "taken" }), // a same-name skill in another agent's folder
    row({ root: "codex", name: "linked" }, "enabled", { link: "/home/x/git/linked" }),
  ];
  const { ops, warnings } = plan(want({ skills: [skill("a", "wanted"), skill("a", "taken"), skill("a", "linked")] }), rows, [], {});
  assert.deepEqual(ops, []);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /a:wanted is installed outside hashstack .*hashstack stack manage [0-9a-f]{12}/);
  assert.match(warnings[1], /a:taken: \/home\/x\/taken already holds a skill named taken; not installing over it/);
  assert.match(warnings[2], /a:linked: .* already holds a skill named linked/);
  // A dangling link isn't a skill, so it doesn't block.
  assert.deepEqual(kinds(plan(want({ skills: [skill("a", "gone")] }), [row({ root: "claude", name: "gone" }, "missing", { link: "../x" })], [], {}).ops), ["install"]);
});

test("installs are batched per repo, pin and scope", () => {
  const project = "/work/site";
  const { ops } = plan(
    want({ skills: [skill("a", "one"), skill("b", "other", "org/beta", PIN_B), skill("a", "two"), skill("a", "old-pin", "org/alpha", PIN_B), skill("a", "here")] }),
    [], [],
    { "a:here": { dir: "here", scope: { project } } },
  );
  assert.deepEqual(ops.map((o) => o.op === "install" && [o.repo, o.ref.slice(0, 1), o.names, o.scope]), [
    ["org/alpha", "a", ["one", "two"], "global"],
    ["org/beta", "b", ["other"], "global"],
    ["org/alpha", "b", ["old-pin"], "global"],
    ["org/alpha", "a", ["here"], { project }],
  ]);
});

test("two picks that install into the same folder: only the first is installed", () => {
  const { ops, warnings } = plan(want({ skills: [skill("a", "Same"), skill("b", "same", "org/beta", PIN_B)] }), [], [], {});
  assert.deepEqual(ops.map((o) => o.op === "install" && o.refs), [["a:Same"]]);
  assert.match(warnings[0], /b:same installs into the folder same/);
});

test("drift gives disable: a plugin skill that came back, and a folder in place again", () => {
  const plugin: DisableKey = { plugin: "p@m", skill: "s" };
  const { ops } = plan(
    want({}),
    [row(plugin, "reenabled"), row(agents("back"), "reenabled")],
    [disabledAs(plugin), disabledAs(agents("back"), "back"), disabledAs(agents("half"), "unfinished"), disabledAs(agents("done"))],
    {},
  );
  assert.deepEqual(ops, [{ op: "disable", key: plugin }, { op: "disable", key: agents("back") }, { op: "disable", key: agents("half") }]);
});

test("a disabled skill and a different copy in its place give a warning, not a step; selected again, a folder in place is enabled", () => {
  const two = plan(want({}), [row(agents("x"), "reenabled")], [disabledAs(agents("x"), "both")], {});
  assert.deepEqual(two.ops, []);
  assert.match(two.warnings[0], /agents:x is in place and disabled, and the two copies differ/);
  const again = plan(want({ skills: [skill("a", "x")] }), [row(agents("x"), "reenabled")], [disabledAs(agents("x"), "back", "a:x")], { "a:x": rec("x") });
  assert.deepEqual(again.ops, [{ op: "enable", disabledId: idOf(agents("x")) }]);
});

test("a folder held by a disable that isn't another managed pick's isn't installed into", () => {
  const { ops, warnings } = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [row(agents("x"), "disabled")], [disabledAs(agents("x"), "disabled")], {});
  assert.deepEqual(ops, []);
  assert.match(warnings[0], /b:x: the folder x belongs to the disabled skill agents:x/);
});

test("two picks for one folder swap: the first switch disables the old pick and installs the new, switching back swaps them", () => {
  // a:x is in place; b:x, its same-folder partner, is picked instead.
  const theirs = { ...row(agents("x")), owner: { kind: "notChosen" as const, ref: "a:x" } };
  const first = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [theirs], [], { "a:x": rec("x") });
  assert.deepEqual(kinds(first.ops), ["disable", "install"]);
  assert.deepEqual(first.warnings, []);
  // a:x was disabled earlier (say, the category was off); its slot doesn't block b:x either.
  const later = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [row(agents("x"), "disabled")], [disabledAs(agents("x"), "disabled", "a:x")], { "a:x": rec("x") });
  assert.deepEqual(kinds(later.ops), ["install"]);
  // b:x is in place, a:x disabled in the folder's one slot: nothing to do while b:x is picked...
  const both = [disabledAs(agents("x"), "both", "a:x")];
  const record = { "a:x": rec("x"), "b:x": rec("x") };
  assert.deepEqual(plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [row(agents("x"))], both, record), { ops: [], warnings: [] });
  // ...and picking a:x again swaps them; an interrupted swap is finished the same way.
  assert.deepEqual(plan(want({ skills: [skill("a", "x")] }), [row(agents("x"))], both, record).ops, [{ op: "swap", disabledId: idOf(agents("x")), out: "b:x" }]);
  assert.deepEqual(plan(want({ skills: [skill("a", "x")] }), [row(agents("x"))], [disabledAs(agents("x"), "swapping", "a:x")], record).ops, [{ op: "swap", disabledId: idOf(agents("x")), out: "b:x" }]);
  // Turning both off can't disable a second copy into the slot: a warning names the disable to delete.
  const off = plan(want({}), [row(agents("x"))], both, record);
  assert.deepEqual(off.ops, []);
  assert.match(off.warnings[0], /b:x can't be disabled: the folder's disabled slot holds the disabled copy of a:x/);
  // The same whichever order the record lists the pair in.
  const reversed = plan(want({}), [row(agents("x"))], both, { "b:x": rec("x"), "a:x": rec("x") });
  assert.deepEqual(reversed.ops, []);
  assert.match(reversed.warnings[0], /b:x can't be disabled: the folder's disabled slot holds the disabled copy of a:x/);
});

test("a folder hashstack installed for another pick isn't installed over while the planner can't disable it", () => {
  // a:x is live, and the slot already holds a different disabled copy of a:x: nothing disables the live one, so b:x stays out.
  const theirs = { ...row(agents("x")), owner: { kind: "notChosen" as const, ref: "a:x" } };
  const { ops, warnings } = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [theirs], [disabledAs(agents("x"), "both", "a:x")], { "a:x": rec("x") });
  assert.deepEqual(ops, []);
  assert.ok(warnings.some((w) => /b:x: \/home\/x\/x already holds a skill named x; not installing over it/.test(w)), warnings.join("\n"));
});

test("a disable made outside categories (config disabled) disables that skill, managed or not", () => {
  const mine = { root: "claude" as const, name: "mine" };
  const { ops } = plan(want({ disabled: [mine] }), [row(mine)], [], {});
  assert.deepEqual(ops, [{ op: "disable", key: mine }]);
});

test("plugin switches: none without Claude's list, a warning when Claude can't answer or the plugin is gone", () => {
  const w = want({ plugins: { "p@m": false, "gone@m": true } });
  assert.deepEqual(plan(w, [], [], {}), { ops: [], warnings: [] });
  const unknown = plan(w, [], [], {}, [{ id: "p@m", version: "1", enabled: "unknown", installPath: "/x" }]);
  assert.deepEqual(unknown.ops, []);
  assert.equal(unknown.warnings.length, 2);
  assert.deepEqual(plan(w, [], [], {}, [{ id: "p@m", version: "1", enabled: false, installPath: "/x" }]).ops, []);
});

test("a disable made outside categories wins over a selection: the skill stays disabled, or is disabled, with a warning", () => {
  const record = { "a:x": rec("x"), "a:y": rec("y") };
  const w = want({ skills: [skill("a", "x"), skill("a", "y")], disabled: [agents("x"), agents("y")] });
  const { ops, warnings } = plan(w, [row(agents("y"))], [disabledAs(agents("x"), "disabled", "a:x")], record);
  assert.deepEqual(ops, [{ op: "disable", key: agents("y") }]);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /a:x is selected, and also disabled outside categories; it stays disabled/);
});

test("a profile switch releases disables the new choices don't make, unless something else still disables them", () => {
  const mine = agents("mine");
  const old = agents("old");
  const kept = agents("kept");
  const { ops, warnings } = plan(
    want({ disabled: [kept], released: [mine, old, kept] }),
    [],
    [disabledAs(mine), disabledAs(old, "disabled", "a:old"), disabledAs(kept)],
    { "a:old": rec("old") }, // managed, and nobody selects it: it stays disabled
  );
  assert.deepEqual(ops, [{ op: "enable", disabledId: idOf(mine) }]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(plan(want({ disabled: [kept] }), [], [disabledAs(mine), disabledAs(kept)], {}).ops, [], "without a release, a disable in the store stays");
});

test("an interrupted swap is finished first whatever is selected now, and nothing else is planned for its folder", () => {
  // b:x was in place and a:x disabled in the slot when a swap to a:x started; it stopped before (b:x still live) or after the move (slot holds b:x, a:x aside).
  const record = { "a:x": rec("x"), "b:x": rec("x") };
  const swapping = [disabledAs(agents("x"), "swapping", "a:x")];
  const finish = [{ op: "swap", disabledId: idOf(agents("x")), out: "b:x" }];
  for (const state of ["enabled", "disabled"] as const) {
    for (const skills of [[skill("a", "x")], [skill("b", "x", "org/beta", PIN_B)], []]) {
      const { ops, warnings } = plan(want({ skills }), [row(agents("x"), state)], swapping, record);
      assert.deepEqual(ops, finish, `${state}, selected ${skills.map((s) => s.ref).join(",") || "nothing"}: ${JSON.stringify(ops)}`);
      if (skills[0]?.ref !== "a:x") assert.ok(warnings.some((w) => /apply again/.test(w)), warnings.join("\n"));
    }
  }
});
