// Every write previews (slice 03a): each panel action in src/actions.ts has a
// dry run that prints one Steps and changes nothing. Temp HOMEs only, built
// by tests/panel-fixture.ts with the fake skills CLI and the fake `claude`.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { ACTIONS } from "../src/actions.ts";
import type { ActionId, StepKind } from "../src/contract.ts";
import { WORDS } from "../src/words.ts";
import { ACTION_BODIES, actionPreview, build, run } from "./panel-fixture.ts";
import { snapshot } from "./helpers.ts";

const IDS = Object.keys(ACTIONS) as ActionId[];
const KINDS: StepKind[] = ["enable", "disable", "swap", "install", "plugin", "manual", "write", "run", "backup", "restore", "remove"];
const populated = build("populated");
// Worked out once, before any preview runs: finding an id reads the HOME too.
const previews = new Map(IDS.map((action) => [action, actionPreview(action, populated)]));

test("every action has a preview", () => {
  assert.deepEqual(Object.keys(ACTION_BODIES).sort(), [...IDS].sort(), "a request body for every action");
  for (const action of IDS) {
    const body = { action, ...ACTION_BODIES[action](populated) };
    const args = ACTIONS[action].args(body);
    const preview = ACTIONS[action].preview(body);
    assert.ok(Array.isArray(args) && Array.isArray(preview), action);
    // The preview is the action's own command, dry run: the same args but --yes.
    assert.deepEqual(preview.slice(-2), ["--dry-run", "--json"], action);
    assert.deepEqual(preview.slice(0, -2), args.filter((a) => a !== "--yes"), action);
  }
});

test("a preview prints exactly one Steps object and exits 0", () => {
  for (const action of IDS) {
    const { args, input } = previews.get(action)!;
    const r = run(populated, args, { ok: false, input });
    assert.equal(r.status, 0, `${action}: ${r.stdout}${r.stderr}`);
    const steps = JSON.parse(r.stdout); // a second object, or any other line, fails to parse
    const keys = ["action", "title", "steps", "warnings", "notices", "excluded", "kept", ...("intents" in steps ? ["intents"] : []), "nothingToDo"];
    assert.deepEqual(Object.keys(steps), keys, action);
    assert.equal(steps.action, action);
    assert.equal(steps.title, WORDS.action[action], action);
    for (const s of steps.steps) {
      assert.ok(KINDS.includes(s.kind) && typeof s.text === "string" && s.text.length && typeof s.destructive === "boolean", `${action}: ${JSON.stringify(s)}`);
    }
    assert.equal(steps.nothingToDo, steps.steps.length === 0, action);
  }
});

test("every preview leaves HOME byte-identical", () => {
  const b = build("populated");
  const each = IDS.map((action) => [action, actionPreview(action, b)] as const);
  for (const [action, { args, input }] of each) {
    const before = snapshot(b.home);
    run(b, args, { input });
    assert.equal(snapshot(b.home), before, action);
  }
});
