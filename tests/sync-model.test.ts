// Device sync's pure model against the shared vectors
// (tests/fixtures/sync/vectors.json); rust/src/sync/model.rs runs the same
// vectors in its own tests, so both languages agree on items, hashes,
// clashes, follows and grants.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { allowed, copyOf, grantOf, itemsOf, meet, pending, pick } from "../src/sync-model.ts";
import { FIXTURES } from "./helpers.ts";

const V = JSON.parse(readFileSync(join(FIXTURES, "sync", "vectors.json"), "utf8"));

for (const c of V.itemsOf) test(`itemsOf: ${c.name}`, () => assert.deepEqual(itemsOf(c.state), c.items));
for (const c of V.meet) test(`meet: ${c.name}`, () => assert.deepEqual(meet(c.mine, c.theirs), c.out));
for (const c of V.copyOf) test(`copyOf: ${c.name}`, () => assert.deepEqual(copyOf(c.local, c.device), c.out));
for (const c of V.pick) test(`pick: ${c.name}`, () => assert.deepEqual(pick(c.a, c.b, c.hash, c.device), c.out));
for (const c of V.pending) test(`pending: ${c.name}`, () => assert.deepEqual(pending(c.device, c.followed, c.theirs, c.local), c.out));
for (const c of V.allowed) test(`allowed: ${c.name}`, () => assert.equal(allowed(c.grant, c.action), c.out));
for (const c of V.grantOf) {
  test(`grantOf: ${c.name}`, () => {
    if (c.error) assert.throws(() => grantOf(c.asked, c.limit), { message: c.error });
    else assert.deepEqual(grantOf(c.asked, c.limit), c.out);
  });
}
