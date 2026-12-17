// src/contract.ts is the one owner of the wire types. The web panel imports
// it type-only and has no Node types (specs/panel/research.md F4), so it may
// import types only, and only from the pure modules.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT } from "./helpers.ts";

test("contract.ts imports types only, from manifest.ts and words.ts", () => {
  const text = readFileSync(join(ROOT, "src", "contract.ts"), "utf8");
  // Every statement that names another module: imports, and re-exports with `from`.
  const statements = text.match(/^\s*(import|export)\b[^;]*?\bfrom\s+["'][^"']+["']/gms) ?? [];
  assert.ok(statements.length > 0, "contract.ts imports manifest.ts's shared types");
  for (const s of statements) {
    assert.match(s, /^\s*import type\b/, `not a type-only import: ${s.trim()}`);
    assert.match(s, /from\s+["']\.\/(manifest|words)\.ts["']$/, `imports from somewhere other than manifest.ts or words.ts: ${s.trim()}`);
  }
  assert.doesNotMatch(text, /\bimport\s*\(|\brequire\s*\(|\bNodeJS\./, "no dynamic import, require or Node type");
});
