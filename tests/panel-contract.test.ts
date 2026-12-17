// The goldens: every --json output a client reads, per scenario, generated
// from the real CLI by tests/panel-fixture.ts and committed under
// tests/fixtures/panel/scenarios/<scenario>/. A shape change that misses a
// consumer shows up here as a diff; gpui's tests and the web build read the
// same files. HASHSTACK_UPDATE_GOLDEN=1 rewrites them.
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FIXTURES } from "./helpers.ts";
import { outputs, SCENARIOS } from "./panel-fixture.ts";

const GOLDEN = join(FIXTURES, "panel", "scenarios");
const UPDATE = process.env.HASHSTACK_UPDATE_GOLDEN === "1";

/** The first path at which two JSON values differ, like `stack.categories[0].mode`, or null when they are equal. */
function firstDifference(want: unknown, got: unknown, path = ""): string | null {
  const here = path || "(root)";
  if (Array.isArray(want) || Array.isArray(got)) {
    if (!Array.isArray(want) || !Array.isArray(got)) return here;
    for (let i = 0; i < Math.max(want.length, got.length); i++) {
      if (i >= want.length || i >= got.length) return `${path}[${i}]`;
      const d = firstDifference(want[i], got[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (want && got && typeof want === "object" && typeof got === "object") {
    const a = want as Record<string, unknown>;
    const b = got as Record<string, unknown>;
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
      const at = path ? `${path}.${k}` : k;
      if (!(k in a) || !(k in b)) return at;
      const d = firstDifference(a[k], b[k], at);
      if (d) return d;
    }
    // Same keys and values in another order still changes the bytes.
    return Object.keys(a).join() === Object.keys(b).join() ? null : here;
  }
  return Object.is(want, got) ? null : here;
}

/** Why a golden doesn't match, naming the file and the first differing path; null when it matches byte for byte. */
function mismatch(file: string, want: string | undefined, got: string | undefined): string | null {
  if (want === got) return null;
  if (want === undefined) return `${file}: no golden for this output (HASHSTACK_UPDATE_GOLDEN=1 writes it)`;
  if (got === undefined) return `${file}: the golden is no longer produced`;
  const at = firstDifference(JSON.parse(want), JSON.parse(got));
  return `${file}: differs at ${at ?? "(formatting only)"} (HASHSTACK_UPDATE_GOLDEN=1 rewrites it)`;
}

test("every scenario's outputs match the goldens", async (t) => {
  for (const scenario of SCENARIOS) {
    await t.test(scenario, () => {
      const dir = join(GOLDEN, scenario);
      const got = outputs(scenario);
      const have = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
      if (UPDATE) {
        mkdirSync(dir, { recursive: true });
        for (const f of have) if (!Object.hasOwn(got, f.slice(0, -5))) rmSync(join(dir, f));
        for (const [name, text] of Object.entries(got)) writeFileSync(join(dir, `${name}.json`), text);
        return;
      }
      const names = [...new Set([...Object.keys(got), ...have.map((f) => f.slice(0, -5))])].sort();
      const problems = names.flatMap((name) => {
        const file = join("tests/fixtures/panel/scenarios", scenario, `${name}.json`);
        const want = have.includes(`${name}.json`) ? readFileSync(join(dir, `${name}.json`), "utf8") : undefined;
        const why = mismatch(file, want, got[name]);
        return why ? [why] : [];
      });
      assert.deepEqual(problems, []);
    });
  }
});

test("a golden that differs names the file and the first differing path", () => {
  const golden = JSON.stringify({ stack: { categories: [{ id: "design", mode: "off" }, { id: "coding", mode: "off" }] } }, null, 2);
  const changed = JSON.stringify({ stack: { categories: [{ id: "design", mode: "off" }, { id: "coding", mode: "ownMix" }] } }, null, 2);
  assert.equal(mismatch("populated/status.json", golden, golden), null);
  assert.equal(mismatch("populated/status.json", golden, changed), "populated/status.json: differs at stack.categories[1].mode (HASHSTACK_UPDATE_GOLDEN=1 rewrites it)");
  // A field gained or lost is named by the field; an item gained by its index.
  assert.equal(firstDifference({ a: 1 }, { a: 1, rulesOk: true }), "rulesOk");
  assert.equal(firstDifference({ l: [1] }, { l: [1, 2] }), "l[1]");
  assert.equal(firstDifference({ a: 1, b: 2 }, { b: 2, a: 1 }), "(root)", "a reordered key changes the bytes");
  assert.match(mismatch("fresh/skills.json", undefined, "[]\n")!, /^fresh\/skills\.json: no golden/);
  assert.match(mismatch("fresh/old.json", "[]\n", undefined)!, /^fresh\/old\.json: the golden is no longer produced/);
});
