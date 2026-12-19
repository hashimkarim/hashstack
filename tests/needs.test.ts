// src/needs.ts: whether each requirement holds, from PATH and the
// manifest's version probes (specs/panel/data.md, "Needs"). Lookups and
// probes are fakes; the last tests use real files on a temp PATH.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import type { Requirement, Source } from "../src/manifest.ts";
import { locate, looksLikeDesktopPath, namesOf, needs } from "../src/needs.ts";
import type { Runner } from "../src/run.ts";
import { WORDS } from "../src/words.ts";
import "./helpers.ts"; // its self-cleaning temp folder

const HOME = join(tmpdir(), "hs-needs-home");
/** A PATH with an entry under home: a miss is a real miss. */
const SHELL_PATH = { path: [join(HOME, ".local", "bin"), "/usr/bin"].join(delimiter), home: HOME };
/** A PATH with nothing under home, as a desktop session may give an app. */
const DESKTOP_PATH = { path: ["/usr/bin", "/bin"].join(delimiter), home: HOME };

const source = (requires: Requirement[]): Record<string, Source> => ({
  tool: { kind: "manual", url: "https://example.com", note: "A tool.", credit: "Someone", requires },
});
/** A lookup that finds exactly these programs, under /fake/bin. */
const on = (...bins: string[]) => (bin: string) => (bins.includes(bin) ? `/fake/bin/${bin}` : null);
/** A Runner that answers every probe with `stdout`, recording each call. */
function runner(stdout: string, code = 0): Runner & { calls: { cmd: string; args: string[]; opts: unknown }[] } {
  const calls: { cmd: string; args: string[]; opts: unknown }[] = [];
  const run = ((cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { code, stdout, stderr: "" };
  }) as Runner & { calls: typeof calls };
  run.calls = calls;
  return run;
}
const never: Runner = () => assert.fail("nothing should be probed");

test("every bin found is met", () => {
  const [n] = needs(source([{ label: "Python 3 and scrapling", check: { bin: ["python3", "scrapling"] } }]), on("python3", "scrapling"), never, SHELL_PATH);
  assert.equal(n.state, "met");
  assert.deepEqual(n.found, { bin: "python3", path: "/fake/bin/python3" });
  assert.equal(n.why, undefined);

  const run = runner("Python 3.12.3\n");
  const [v] = needs(source([{ label: "Python 3.10+", docs: "https://python.org", check: { bin: ["python3"], version: { args: ["--version"], min: "3.10" } } }]), on("python3"), run, SHELL_PATH);
  assert.equal(v.state, "met");
  assert.deepEqual(v.found, { bin: "python3", path: "/fake/bin/python3", version: "3.12.3" });
  assert.equal(v.docs, "https://python.org");
  assert.deepEqual(run.calls.map((c) => [c.cmd.replaceAll('"', ""), c.args]), [["/fake/bin/python3", ["--version"]]], "only the program found, with the manifest's args");
  assert.ok((run.calls[0].opts as { timeout?: number }).timeout! > 0, "a probe has a time limit");
});

test("a missing bin is notFound", () => {
  const [n] = needs(source([{ label: "Python 3 and scrapling", check: { bin: ["python3", "scrapling"], version: { args: ["--version"], min: "3.10" } } }]), on("python3"), never, SHELL_PATH);
  assert.equal(n.state, "notFound");
  assert.equal(n.found, undefined);
});

test("a version below min is notFound and says which version was found", () => {
  const req: Requirement = { label: "wokwi-cli 0.29 or newer", check: { bin: ["wokwi-cli"], version: { args: ["--version"], min: "0.29" } } };
  const [n] = needs(source([req]), on("wokwi-cli"), runner("wokwi-cli 0.28.4 (abc123)\n"), SHELL_PATH);
  assert.equal(n.state, "notFound");
  assert.equal(n.found?.version, "0.28.4");
  assert.equal(n.why, "0.28.4 is installed; this needs 0.29 or newer.");
  assert.equal(n.line, "Needs wokwi-cli 0.29 or newer; you have 0.28.4");

  // Parts compare as numbers: 3.9 is older than 3.10, 3.10.0 is new enough.
  const py = (out: string) => needs(source([{ label: "Python", check: { bin: ["python3"], version: { args: ["--version"], min: "3.10" } } }]), on("python3"), runner(out), SHELL_PATH)[0].state;
  assert.equal(py("Python 3.9.18"), "notFound");
  assert.equal(py("Python 3.10.0"), "met");
});

test("a probe that fails or prints no version is cantCheck, and each probe runs once", () => {
  const req: Requirement = { label: "Python", check: { bin: ["python3"], version: { args: ["--version"], min: "3.10" } } };
  for (const run of [runner("", 127), runner("no version here")]) {
    const [n] = needs(source([req]), on("python3"), run, SHELL_PATH);
    assert.equal(n.state, "cantCheck");
    assert.equal(n.why, WORDS.need.cantCheck);
  }
  const run = runner("Python 3.12.3");
  needs({ ...source([req]), other: { ...source([req]).tool } }, on("python3"), run, SHELL_PATH);
  assert.equal(run.calls.length, 1);
});

test("by-hand and no-check are cantCheck", () => {
  const out = needs(source([{ label: "A Stitch API key", check: "by-hand" }, { label: "Something else" }]), on(), never, SHELL_PATH);
  assert.deepEqual(out.map((n) => [n.state, n.why]), [["cantCheck", WORDS.need.cantCheck], ["cantCheck", WORDS.need.cantCheck]]);
});

test("an env var in a label is never read", () => {
  const secret = "tok-7f3a9c-do-not-print";
  process.env.WOKWI_CLI_TOKEN = secret;
  try {
    const run = runner("wokwi-cli 0.30.1");
    const out = needs(source([
      { label: "wokwi-cli 0.29 or newer", check: { bin: ["wokwi-cli"], version: { args: ["--version"], min: "0.29" } } },
      { label: "A WOKWI_CLI_TOKEN set in your shell", check: "by-hand" },
    ]), on("wokwi-cli"), run, SHELL_PATH);
    assert.ok(!JSON.stringify(out).includes(secret));
    assert.ok(!JSON.stringify(run.calls).includes(secret), "no probe is given it");
    assert.equal(out[1].state, "cantCheck");
  } finally {
    delete process.env.WOKWI_CLI_TOKEN;
  }
});

test("the desktop-PATH wording from 05a3 is used when PATH is a desktop default", () => {
  const python: Requirement = { label: "Python 3", check: { bin: ["python3"] } };
  const [miss] = needs(source([python]), on(), never, DESKTOP_PATH);
  assert.deepEqual([miss.state, miss.why], ["cantCheck", WORDS.need.desktopPath]);
  assert.equal(miss.line, "Needs Python 3. This app may not see your terminal's PATH; check this in a terminal.");
  // A found program is met whatever the PATH; one too old may have a newer copy a terminal finds.
  assert.equal(needs(source([python]), on("python3"), never, DESKTOP_PATH)[0].state, "met");
  const old = needs(source([{ label: "Python 3.10+", check: { bin: ["python3"], version: { args: ["--version"], min: "3.10" } } }]), on("python3"), runner("Python 3.9.18"), DESKTOP_PATH)[0];
  assert.deepEqual([old.state, old.why, old.found?.version], ["cantCheck", WORDS.need.desktopPath, "3.9.18"]);

  assert.equal(looksLikeDesktopPath(DESKTOP_PATH.path, HOME), true);
  assert.equal(looksLikeDesktopPath("", HOME), true, "no PATH at all");
  assert.equal(looksLikeDesktopPath(SHELL_PATH.path, HOME), false);
  assert.equal(looksLikeDesktopPath(HOME, HOME), false, "home itself is inside home");
  assert.equal(looksLikeDesktopPath(`${HOME}-other${delimiter}/usr/bin`, HOME), true, "a sibling sharing the prefix isn't inside");
});

test("a need's sentence says who installs it: hashstack when it has a recipe and its package manager, else you", () => {
  const tool: Requirement = { label: "The Tool CLI", docs: "https://example.com", check: { bin: ["tool"] }, install: { npm: "tool", version: "1.2.3" } };
  const say = (r: Requirement, ...bins: string[]) => {
    const [n] = needs(source([r]), on(...bins), never, SHELL_PATH);
    return [n.installs, n.line];
  };
  assert.deepEqual(say(tool, "npm"), [true, "Needs the Tool CLI, which hashstack installs when you apply"]);
  assert.deepEqual(say(tool), [false, "Needs the Tool CLI, which isn't installed. Installing it needs npm on your PATH."]);
  assert.deepEqual(say(tool, "npm", "tool"), [false, "Needs the Tool CLI, which you have"]);
  assert.deepEqual(say({ label: "The Tool CLI", check: { bin: ["tool"] } }, "npm"), [false, "Needs the Tool CLI, which isn't installed"]);
  assert.deepEqual(say({ label: "A Tool API key", check: "by-hand" }), [false, "Needs a Tool API key: check this yourself"]);
  // Never installed from a PATH that can't see your tools.
  assert.equal(needs(source([tool]), on("npm"), never, DESKTOP_PATH)[0].installs, false);
});

test("on Windows a missing python3 is looked for as python", () => {
  assert.deepEqual(namesOf("python3", "win32"), ["python3", "python"]);
  assert.deepEqual(namesOf("python3", "linux"), ["python3"]);
  assert.deepEqual(namesOf("node", "win32"), ["node"]);
});

test("locate walks the PATH it is given and starts nothing", { skip: process.platform === "win32" && "POSIX modes" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-path-"));
  const a = join(dir, "a");
  const b = join(dir, "b");
  mkdirSync(a);
  mkdirSync(b);
  writeFileSync(join(a, "tool"), "not executable", { mode: 0o644 });
  writeFileSync(join(b, "tool"), "#!/bin/sh\n", { mode: 0o755 });
  mkdirSync(join(a, "folder"));
  const path = ["", a, b].join(delimiter);
  assert.equal(locate("tool", path), join(b, "tool"), "skips what can't run");
  assert.equal(locate("folder", path), null);
  assert.equal(locate("tool", ""), null);
});
