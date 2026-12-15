// The upstream list cache: fetched once per pinned commit, read without
// fetching, never written from a failed or short listing.
import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Runner } from "../src/run.ts";
import { parseListing } from "../src/skills-cli.ts";
import { cached, cachedAvailable } from "../src/upstream.ts";
import { FIXTURES, tempHome } from "./helpers.ts";

const UPSTREAM = join(FIXTURES, "stack", "upstream");
const OPEN_DESIGN = ["nexu-io/open-design", "b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b"] as const;
const recording = readFileSync(join(UPSTREAM, `nexu-io_open-design@${OPEN_DESIGN[1]}.list.txt`), "utf8");
const cacheDir = (home: string) => join(home, ".cache", "hashstack", "upstream");

function runner(stdout: string, code = 0) {
  const calls: string[][] = [];
  const run: Runner = (_cmd, args) => { calls.push(args); return { code, stdout, stderr: code ? "no network" : "" }; };
  return { run, calls };
}

test("a listing is fetched once per pinned commit, cached under the commit, and read back without the skills CLI", () => {
  const home = tempHome();
  assert.equal(cached(home, ...OPEN_DESIGN), undefined, "reading never fetches");
  const { run, calls } = runner(recording);
  const first = cachedAvailable(home, ...OPEN_DESIGN, run);
  assert.equal(first.length, 170);
  assert.deepEqual(readdirSync(cacheDir(home)), [`nexu-io__open-design@${OPEN_DESIGN[1]}.json`]);
  assert.deepEqual(cachedAvailable(home, ...OPEN_DESIGN, run), first);
  assert.deepEqual(cached(home, ...OPEN_DESIGN), first);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes("-l"));
});

test("a failed or short listing throws and caches nothing; the source's curated pool is unaffected", () => {
  const home = tempHome();
  assert.throws(() => cachedAvailable(home, ...OPEN_DESIGN, runner("", 1).run), /skills add -l exited 1: no network/);
  assert.throws(() => cachedAvailable(home, ...OPEN_DESIGN, runner(recording.replace("Found 170 skills", "Found 171 skills")).run), /found 171 skills but 170 were parsed/);
  assert.ok(!existsSync(cacheDir(home)));
  assert.throws(() => cachedAvailable(home, "not a repo", OPEN_DESIGN[1], runner(recording).run), /not a pinned GitHub source/);
});

test("ANSI colour codes around names and descriptions don't change the listing", () => {
  const coloured = recording.replace(/^(│ {4})(\S.*)$/gm, "$1\x1b[1m$2\x1b[22m").replace(/^(│ {6})(\S.*)$/gm, "$1\x1b[2m$2\x1b[0m");
  assert.notEqual(coloured, recording);
  assert.deepEqual(parseListing(coloured), parseListing(recording));
});
