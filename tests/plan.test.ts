// The planner, pure: desired skills, inventory rows, parks and the install
// record in; steps and warnings out. No disk, no fakes.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { idOf, type InstallRecordView, type PluginRecord } from "../src/inventory.ts";
import type { ParkKey, SkillRow } from "../src/contract.ts";
import { plan, type Parked, type Want } from "../src/plan.ts";
import type { Desired } from "../src/selection.ts";

const PIN_A = "a".repeat(40);
const PIN_B = "b".repeat(40);
const want = (w: Partial<Want>): Want => ({ skills: [], parked: [], plugins: {}, manual: [], ...w });
const skill = (source: string, name: string, repo = "org/alpha", pin = PIN_A): Desired => ({ ref: `${source}:${name}`, repo, pin, name });
const agents = (name: string): ParkKey => ({ root: "agents", name });

/** An inventory row for a key, as scan() would produce it. */
function row(key: ParkKey, state: SkillRow["state"] = "active", where: Partial<SkillRow["where"]> = {}): SkillRow {
  const dir = "plugin" in key ? key.skill : key.name;
  const scope = "project" in key ? { project: key.project } : "global";
  return {
    id: idOf(key), name: dir, dir, description: "", bytes: 0, tokens: 0,
    where: { scope, root: "plugin" in key ? "plugin" : key.root, path: `/home/x/${dir}`, ...where },
    owner: "plugin" in key ? { kind: "plugin", plugin: key.plugin } : { kind: "yours" },
    readers: [], state, duplicates: [], near: [],
  };
}
const parkedAs = (key: ParkKey, status: Parked["status"] = "parked", managed?: string): Parked => ({ parkId: idOf(key), key, status, ...(managed ? { managed } : {}) });
const rec = (dir: string): InstallRecordView[string] => ({ dir, scope: "global" });
const kinds = (ops: { op: string }[]) => ops.map((o) => o.op);

test("steps come in order: unpark, park, install, plugin, manual", () => {
  const plugins: PluginRecord[] = [{ id: "p@m", version: "1", enabled: true, installPath: "/x" }];
  const { ops, warnings } = plan(
    want({
      skills: [skill("a", "new"), skill("a", "back")],
      plugins: { "p@m": false },
      manual: [{ source: "tool", note: "install it by hand" }],
    }),
    [row(agents("old"))],
    [parkedAs(agents("back"), "parked", "a:back")],
    { "a:back": rec("back"), "a:old": rec("old") },
    plugins,
  );
  assert.deepEqual(warnings, []);
  assert.deepEqual(kinds(ops), ["unpark", "park", "install", "plugin", "manual"]);
  assert.deepEqual(ops[0], { op: "unpark", parkId: idOf(agents("back")) });
  assert.deepEqual(ops[1], { op: "park", key: agents("old") });
  assert.deepEqual(ops[2], { op: "install", repo: "org/alpha", ref: PIN_A, names: ["new"], refs: ["a:new"], scope: "global" });
  assert.deepEqual(ops[3], { op: "plugin", id: "p@m", enabled: false });
});

test("unselecting parks, never removes; a parked skill stays parked; a managed skill already in place is left", () => {
  const record = { "a:one": rec("one"), "a:two": rec("two"), "a:three": rec("three") };
  const rows = [row(agents("one")), row(agents("three"))];
  const { ops } = plan(want({ skills: [skill("a", "three")] }), rows, [parkedAs(agents("two"), "parked", "a:two")], record);
  assert.deepEqual(ops, [{ op: "park", key: agents("one") }]);
  // Turning everything off parks what is in place and nothing else; no step ever deletes.
  const off = plan(want({}), rows, [parkedAs(agents("two"), "parked", "a:two")], record);
  assert.deepEqual(off.ops, [{ op: "park", key: agents("one") }, { op: "park", key: agents("three") }]);
  assert.ok(off.ops.every((o) => o.op === "park"));
});

test("skills hashstack didn't install are left alone, and nothing is installed over one", () => {
  const rows = [
    row(agents("mine")), // the user's own, never selected
    row(agents("wanted")), // present, not managed
    row({ root: "claude", name: "taken" }), // a same-name skill in another agent's folder
    row({ root: "codex", name: "linked" }, "active", { link: "/home/x/git/linked" }),
  ];
  const { ops, warnings } = plan(want({ skills: [skill("a", "wanted"), skill("a", "taken"), skill("a", "linked")] }), rows, [], {});
  assert.deepEqual(ops, []);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /a:wanted is present, not managed .*hashstack stack adopt [0-9a-f]{12}/);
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

test("drift gives park: a plugin skill that came back, and a folder in place again", () => {
  const plugin: ParkKey = { plugin: "p@m", skill: "s" };
  const { ops } = plan(
    want({}),
    [row(plugin, "drifted"), row(agents("back"), "drifted")],
    [parkedAs(plugin), parkedAs(agents("back"), "back"), parkedAs(agents("half"), "unfinished"), parkedAs(agents("done"))],
    {},
  );
  assert.deepEqual(ops, [{ op: "park", key: plugin }, { op: "park", key: agents("back") }, { op: "park", key: agents("half") }]);
});

test("a parked skill and a different copy in its place give a warning, not a step; selected again, a folder in place is unparked", () => {
  const two = plan(want({}), [row(agents("x"), "drifted")], [parkedAs(agents("x"), "both")], {});
  assert.deepEqual(two.ops, []);
  assert.match(two.warnings[0], /agents:x is in place and parked, and the two copies differ/);
  const again = plan(want({ skills: [skill("a", "x")] }), [row(agents("x"), "drifted")], [parkedAs(agents("x"), "back", "a:x")], { "a:x": rec("x") });
  assert.deepEqual(again.ops, [{ op: "unpark", parkId: idOf(agents("x")) }]);
});

test("a folder held by a park that isn't another managed pick's isn't installed into", () => {
  const { ops, warnings } = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [row(agents("x"), "parked")], [parkedAs(agents("x"), "parked")], {});
  assert.deepEqual(ops, []);
  assert.match(warnings[0], /b:x: the folder x belongs to the parked skill agents:x/);
});

test("two picks for one folder swap: the first switch parks the old pick and installs the new, switching back swaps them", () => {
  // a:x is in place; b:x, its same-folder partner, is picked instead.
  const theirs = { ...row(agents("x")), owner: { kind: "managed-unselected" as const, ref: "a:x" } };
  const first = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [theirs], [], { "a:x": rec("x") });
  assert.deepEqual(kinds(first.ops), ["park", "install"]);
  assert.deepEqual(first.warnings, []);
  // a:x was parked earlier (say, the category was off); its slot doesn't block b:x either.
  const later = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [row(agents("x"), "parked")], [parkedAs(agents("x"), "parked", "a:x")], { "a:x": rec("x") });
  assert.deepEqual(kinds(later.ops), ["install"]);
  // b:x is in place, a:x parked in the folder's one slot: nothing to do while b:x is picked...
  const both = [parkedAs(agents("x"), "both", "a:x")];
  const record = { "a:x": rec("x"), "b:x": rec("x") };
  assert.deepEqual(plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [row(agents("x"))], both, record), { ops: [], warnings: [] });
  // ...and picking a:x again swaps them; an interrupted swap is finished the same way.
  assert.deepEqual(plan(want({ skills: [skill("a", "x")] }), [row(agents("x"))], both, record).ops, [{ op: "swap", parkId: idOf(agents("x")), out: "b:x" }]);
  assert.deepEqual(plan(want({ skills: [skill("a", "x")] }), [row(agents("x"))], [parkedAs(agents("x"), "swapping", "a:x")], record).ops, [{ op: "swap", parkId: idOf(agents("x")), out: "b:x" }]);
  // Turning both off can't park a second copy into the slot: a warning names the park to delete.
  const off = plan(want({}), [row(agents("x"))], both, record);
  assert.deepEqual(off.ops, []);
  assert.match(off.warnings[0], /b:x can't be parked: the folder's park slot holds the parked copy of a:x/);
  // The same whichever order the record lists the pair in.
  const reversed = plan(want({}), [row(agents("x"))], both, { "b:x": rec("x"), "a:x": rec("x") });
  assert.deepEqual(reversed.ops, []);
  assert.match(reversed.warnings[0], /b:x can't be parked: the folder's park slot holds the parked copy of a:x/);
});

test("a folder hashstack installed for another pick isn't installed over while the planner can't park it", () => {
  // a:x is live, and the slot already holds a different parked copy of a:x: nothing parks the live one, so b:x stays out.
  const theirs = { ...row(agents("x")), owner: { kind: "managed-unselected" as const, ref: "a:x" } };
  const { ops, warnings } = plan(want({ skills: [skill("b", "x", "org/beta", PIN_B)] }), [theirs], [parkedAs(agents("x"), "both", "a:x")], { "a:x": rec("x") });
  assert.deepEqual(ops, []);
  assert.ok(warnings.some((w) => /b:x: \/home\/x\/x already holds a skill named x; not installing over it/.test(w)), warnings.join("\n"));
});

test("a park made outside categories (config parked) parks that skill, managed or not", () => {
  const mine = { root: "claude" as const, name: "mine" };
  const { ops } = plan(want({ parked: [mine] }), [row(mine)], [], {});
  assert.deepEqual(ops, [{ op: "park", key: mine }]);
});

test("plugin switches: none without Claude's list, a warning when Claude can't answer or the plugin is gone", () => {
  const w = want({ plugins: { "p@m": false, "gone@m": true } });
  assert.deepEqual(plan(w, [], [], {}), { ops: [], warnings: [] });
  const unknown = plan(w, [], [], {}, [{ id: "p@m", version: "1", enabled: "unknown", installPath: "/x" }]);
  assert.deepEqual(unknown.ops, []);
  assert.equal(unknown.warnings.length, 2);
  assert.deepEqual(plan(w, [], [], {}, [{ id: "p@m", version: "1", enabled: false, installPath: "/x" }]).ops, []);
});

test("a park made outside categories wins over a selection: the skill stays parked, or is parked, with a warning", () => {
  const record = { "a:x": rec("x"), "a:y": rec("y") };
  const w = want({ skills: [skill("a", "x"), skill("a", "y")], parked: [agents("x"), agents("y")] });
  const { ops, warnings } = plan(w, [row(agents("y"))], [parkedAs(agents("x"), "parked", "a:x")], record);
  assert.deepEqual(ops, [{ op: "park", key: agents("y") }]);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /a:x is selected, and also parked outside categories; it stays parked/);
});

test("a profile switch releases parks the new choices don't make, unless something else still parks them", () => {
  const mine = agents("mine");
  const old = agents("old");
  const kept = agents("kept");
  const { ops, warnings } = plan(
    want({ parked: [kept], released: [mine, old, kept] }),
    [],
    [parkedAs(mine), parkedAs(old, "parked", "a:old"), parkedAs(kept)],
    { "a:old": rec("old") }, // managed, and nobody selects it: it stays parked
  );
  assert.deepEqual(ops, [{ op: "unpark", parkId: idOf(mine) }]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(plan(want({ parked: [kept] }), [], [parkedAs(mine), parkedAs(kept)], {}).ops, [], "without a release, a park in the store stays");
});

test("an interrupted swap is finished first whatever is selected now, and nothing else is planned for its folder", () => {
  // b:x was in place and a:x parked in the slot when a swap to a:x started; it stopped before (b:x still live) or after the move (slot holds b:x, a:x aside).
  const record = { "a:x": rec("x"), "b:x": rec("x") };
  const swapping = [parkedAs(agents("x"), "swapping", "a:x")];
  const finish = [{ op: "swap", parkId: idOf(agents("x")), out: "b:x" }];
  for (const state of ["active", "parked"] as const) {
    for (const skills of [[skill("a", "x")], [skill("b", "x", "org/beta", PIN_B)], []]) {
      const { ops, warnings } = plan(want({ skills }), [row(agents("x"), state)], swapping, record);
      assert.deepEqual(ops, finish, `${state}, selected ${skills.map((s) => s.ref).join(",") || "nothing"}: ${JSON.stringify(ops)}`);
      if (skills[0]?.ref !== "a:x") assert.ok(warnings.some((w) => /apply again/.test(w)), warnings.join("\n"));
    }
  }
});
