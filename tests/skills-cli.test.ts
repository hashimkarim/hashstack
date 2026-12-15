import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseListing } from "../src/skills-cli.ts";
import { FIXTURES } from "./helpers.ts";

const UPSTREAM = join(FIXTURES, "stack", "upstream");
const recorded = (prefix: string) => readFileSync(join(UPSTREAM, readdirSync(UPSTREAM).find((f) => f.startsWith(prefix))!), "utf8");

test("every recorded -l listing parses to as many skills as the CLI says it found", () => {
  const files = readdirSync(UPSTREAM).filter((f) => f.endsWith(".list.txt"));
  assert.ok(files.length >= 7);
  for (const f of files) {
    const skills = parseListing(readFileSync(join(UPSTREAM, f), "utf8"));
    assert.ok(skills.length > 0, f);
    for (const s of skills) assert.ok(s.description.length > 0, `${f}: ${s.name} has a description`);
  }
});

test("listing names are frontmatter names, :: included; descriptions join their wrapped lines", () => {
  const stitch = parseListing(recorded("google-labs-code_stitch-skills@"));
  assert.ok(stitch.some((s) => s.name === "stitch::generate-design"));
  assert.ok(stitch.every((s) => !s.description.includes("│")));
  assert.equal(parseListing(recorded("nexu-io_open-design@")).length, 170);
});

test("a listing whose count doesn't match the CLI's own line fails loudly", () => {
  const text = recorded("heydamir_unslop@");
  assert.throws(() => parseListing(text.replace(/Found 1 skill/, "Found 2 skill")), /found 2 skills but 1 were parsed/);
  assert.throws(() => parseListing("nothing here"), /no "Found N skills" line/);
});
