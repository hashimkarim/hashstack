// src/describe.ts: any skill's description, tokens and SKILL.md text, by
// row id or by ref, in temp HOMEs. Fetches go to a fake Fetcher; nothing
// reaches the network.
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { describe, text, TEXT_LIMIT } from "../src/describe.ts";
import { disable } from "../src/disable.ts";
import { rawUrl, treeUrl, type Fetcher } from "../src/fetch.ts";
import { idOf } from "../src/inventory.ts";
import { readState, type Place } from "../src/stack-state.ts";
import { cachedAvailable } from "../src/upstream.ts";
import { fakeRunner, isolatedEnv, ROOT, tempHome } from "./helpers.ts";

const ANTHROPIC = { repo: "anthropics/skills", sha: "c82f95bc9d46711013adb11f692bcd915f559ce0" };
const OPEN_DESIGN = { repo: "nexu-io/open-design", sha: "b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b" };
const FRONTEND = "anthropic-skills:frontend-design";

function place(): Place {
  const home = tempHome();
  return { home, root: ROOT, env: isolatedEnv(home) };
}
const skillMd = (name: string, description: string, body = "") => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;
function writeSkill(dir: string, name: string, description: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), skillMd(name, description, `The ${name} skill.\n`));
}

/** A Fetcher that answers from `pages` (URL → body; a missing URL is a 404) and records every URL asked. */
function fake(pages: Record<string, string>): Fetcher & { asked: string[] } {
  const asked: string[] = [];
  const f = async (url: string) => {
    asked.push(url);
    return url in pages ? { status: 200, type: "text/plain; charset=utf-8", text: pages[url] } : { status: 404, type: "text/plain", text: "404: Not Found" };
  };
  return Object.assign(f, { asked });
}
const noFetch = fake({});

test("a disabled skill's text is read from the store", async () => {
  const p = place();
  writeSkill(join(p.home, ".claude", "skills", "mine"), "mine", "My own skill, disabled for now.");
  const written = readFileSync(join(p.home, ".claude", "skills", "mine", "SKILL.md"), "utf8");
  disable(p.home, { root: "claude", name: "mine" }, p.env);
  const id = idOf({ root: "claude", name: "mine" });
  const read = readState(p);

  const t = await text(read, id, noFetch);
  assert.deepEqual(t, { name: "mine", text: written, from: "disabled", bytes: Buffer.byteLength(written), truncated: false });
  const d = describe(read, id);
  assert.equal(d.state, "disabled");
  assert.deepEqual([d.own, d.ownFrom], ["My own skill, disabled for now.", "disabled"]);
  assert.equal(d.tokens?.exact, true);
  assert.deepEqual(d.actions, ["changes-apply", "skill-remove"]);
  assert.deepEqual(noFetch.asked, []);
});

test("an offered skill is fetched once, then read from the cache", async () => {
  const p = place();
  const url = rawUrl(ANTHROPIC.repo, ANTHROPIC.sha, "skills/frontend-design/SKILL.md");
  const body = skillMd("frontend-design", "Build distinctive interfaces.", "# Frontend design\n");
  const f = fake({ [url]: body });

  assert.equal(describe(readState(p), FRONTEND).tokens, null, "no listing and no text yet: no figure");
  const first = await text(readState(p), FRONTEND, f);
  assert.deepEqual(first, { name: "frontend-design", text: body, from: "fetched", bytes: Buffer.byteLength(body), truncated: false });
  const again = await text(readState(p), FRONTEND, f);
  assert.deepEqual(again, { ...first, from: "cache" });
  assert.deepEqual(f.asked, [url], "fetched once, by the offer's path at the pin");
  const d = describe(readState(p), FRONTEND);
  assert.equal(d.tokens?.exact, true, "cached frontmatter is exact");
  assert.deepEqual([d.own, d.ownFrom], ["Build distinctive interfaces.", "cache"]);
  // A failed fetch is a fixed sentence, never the error's own text.
  const other = await text(readState(p), "unslop:unslop", fake({}));
  assert.deepEqual(other, { unavailable: "GitHub answered 404 for its SKILL.md in heydamir/unslop at the tested version." });
});

test("a listed skill outside the offers is found through the tree; copies that differ read unavailable", async () => {
  const p = place();
  cachedAvailable(p.home, OPEN_DESIGN.repo, OPEN_DESIGN.sha, fakeRunner(p.home));
  const ref = "open-design:frontend-design";
  const raw = (path: string) => rawUrl(OPEN_DESIGN.repo, OPEN_DESIGN.sha, path);
  const tree = (entries: [string, string][]) => JSON.stringify({ truncated: false, tree: [...entries.map(([path, sha]) => ({ path, type: "blob", sha })), { path: "skills/other/SKILL.md", type: "blob", sha: "c" }] });
  const body = skillMd("frontend-design", "A second frontend skill.");

  // Two folders with the same blob: one text, fetched once.
  const same = fake({ [treeUrl(OPEN_DESIGN.repo, OPEN_DESIGN.sha)]: tree([["skills/frontend-design/SKILL.md", "a"], ["plugins/x/frontend-design/SKILL.md", "a"]]), [raw("skills/frontend-design/SKILL.md")]: body });
  assert.equal((await text(readState(p), ref, same) as { from: string }).from, "fetched");
  assert.deepEqual(same.asked, [treeUrl(OPEN_DESIGN.repo, OPEN_DESIGN.sha), raw("skills/frontend-design/SKILL.md")]);

  // A fresh HOME, where the two copies differ: which one installs is the skills CLI's call.
  const q = place();
  cachedAvailable(q.home, OPEN_DESIGN.repo, OPEN_DESIGN.sha, fakeRunner(q.home));
  const differ = fake({
    [treeUrl(OPEN_DESIGN.repo, OPEN_DESIGN.sha)]: tree([["skills/frontend-design/SKILL.md", "a"], ["plugins/x/frontend-design/SKILL.md", "b"]]),
    [raw("skills/frontend-design/SKILL.md")]: body,
    [raw("plugins/x/frontend-design/SKILL.md")]: skillMd("frontend-design", "An older copy."),
  });
  assert.deepEqual(await text(readState(q), ref, differ), { unavailable: "nexu-io/open-design has 2 different SKILL.md files for this skill at the tested version; which one installs is the skills CLI's call, so it can be read once installed." });
  const d = describe(readState(q), ref);
  assert.equal(d.ownFrom, "listing", "the description still comes from the listing");
  assert.equal(d.tokens?.exact, false);
  await text(readState(q), ref, differ);
  assert.equal(differ.asked.filter((u) => u.startsWith("https://api.github.com/")).length, 1, "the tree is fetched once per repo and commit");
});

test("text over 256 KB is cut and marked truncated", async () => {
  const p = place();
  const url = rawUrl(ANTHROPIC.repo, ANTHROPIC.sha, "skills/frontend-design/SKILL.md");
  const big = skillMd("frontend-design", "Big.", "é".repeat(TEXT_LIMIT)); // two bytes a character: the cut lands mid-character
  const t = await text(readState(p), FRONTEND, fake({ [url]: big }));
  assert.ok(!("unavailable" in t));
  assert.equal(t.truncated, true);
  assert.equal(t.bytes, Buffer.byteLength(big));
  assert.ok(Buffer.byteLength(t.text) <= TEXT_LIMIT && Buffer.byteLength(t.text) > TEXT_LIMIT - 2);
  assert.ok(big.startsWith(t.text), "the first 256 KB, with no character mangled");
  const cache = join(p.home, ".cache", "hashstack", "skill-md");
  assert.ok(!existsSync(cache) || readdirSync(cache, { recursive: true }).every((f) => !String(f).endsWith(".md")), "a cut text is never cached");
});

test("an estimate is marked not exact; frontmatter on disk is exact", () => {
  const p = place();
  cachedAvailable(p.home, ANTHROPIC.repo, ANTHROPIC.sha, fakeRunner(p.home));
  const listed = describe(readState(p), FRONTEND);
  assert.equal(listed.ownFrom, "listing");
  assert.equal(listed.tokens?.exact, false);
  assert.ok(listed.tokens!.value > 0);

  // Your own copy in the folder the skill would install into is what loads: its frontmatter is exact.
  writeSkill(join(p.home, ".agents", "skills", "frontend-design"), "frontend-design", "My own frontend skill.");
  const mine = describe(readState(p), FRONTEND);
  assert.equal(mine.state, "enabled");
  assert.deepEqual([mine.own, mine.ownFrom], ["My own frontend skill.", "disk"]);
  assert.equal(mine.tokens?.exact, true);
  assert.equal(mine.id, idOf({ root: "agents", name: "frontend-design" }));
  assert.deepEqual(describe(readState(p), mine.id!).tokens, mine.tokens, "the same figure by id and by ref");
});

test("a summary for another commit is not shown", () => {
  const p = place();
  const read = readState(p);
  const old = "0".repeat(40);
  assert.equal(describe({ ...read, summaries: { [`${ANTHROPIC.repo}@${old}`]: { "frontend-design": "Old words." } } }, FRONTEND).summary, null);
  assert.equal(describe({ ...read, summaries: { [`${ANTHROPIC.repo}@${ANTHROPIC.sha}`]: { "frontend-design": "Current words." } } }, FRONTEND).summary, "Current words.");
});

test("an unknown id or ref is refused", () => {
  const read = readState(place());
  assert.throws(() => describe(read, "0123456789ab"), /no skill with id 0123456789ab/);
  assert.throws(() => describe(read, "nope:frontend-design"), /neither a skill id nor a ref/);
  assert.throws(() => describe(read, "open-design:not-listed"), /isn't offered, and isn't in open-design's listing at its pin/);
});
