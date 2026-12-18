// Step text (src/steps.ts) is the one text of a write: the preview's
// Step.text, the dry-run printout and the apply stream say the same. Temp
// HOMEs only, with the fake skills CLI.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { stepText, toSteps } from "../src/steps.ts";
import { CLI, ROOT, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

test("the plan printout and the apply stream print the same Step.text the preview shows", () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  const { node } = fakeBin(["npx"]);
  const env = isolatedEnv(home);
  const cli = (args: string[]) => spawnSync(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env });
  const change = ["stack", "set", "design", "frontend-design-unslop"];
  const preview = cli([...change, "--dry-run", "--json"]);
  assert.equal(preview.status, 0, preview.stderr);
  const texts: string[] = JSON.parse(preview.stdout).steps.map((s: { text: string }) => s.text);
  assert.ok(texts.length > 1);
  // The printout numbers them in run order; the stream prints each as it runs.
  const dry = cli([...change, "--dry-run"]).stdout;
  const applied = cli([...change, "--yes"]);
  assert.equal(applied.status, 0, applied.stderr);
  const lines = applied.stdout.split("\n");
  texts.forEach((text, i) => {
    assert.ok(dry.split("\n").includes(`  ${i + 1}. ${text}`), `dry run: ${text}`);
    assert.ok(lines.includes(`  ${i + 1}. ${text}`), `printout: ${text}`);
    assert.ok(lines.includes(text), `stream: ${text}`);
  });
  assert.ok(lines.indexOf(texts[0]) < lines.indexOf(texts[1]), "the stream runs them in the order shown");
});

test("an install step names the package manager, the exact package and any follow-up command", () => {
  const astryx = { op: "tool" as const, source: "astryx", requirement: { label: "The Astryx CLI", check: { bin: ["astryx"] }, install: { npm: "@astryxdesign/cli", version: "0.7.29" } } };
  const scrapling = { op: "tool" as const, source: "scrapling", requirement: { label: "The Scrapling CLI", check: { bin: ["scrapling"] }, install: { uv: "scrapling[all]", version: "0.5.4", then: [["install"]] } } };
  assert.equal(stepText(astryx), "Install the Astryx CLI with npm (@astryxdesign/cli@0.7.29)");
  assert.equal(stepText(scrapling), "Install the Scrapling CLI with uv (scrapling[all]==0.5.4), then run scrapling install");
  assert.deepEqual(toSteps("stack-apply", { ops: [astryx], warnings: [], notices: [] }).steps, [{ kind: "install", text: stepText(astryx), destructive: false }]);
});
