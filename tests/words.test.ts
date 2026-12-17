// One vocabulary (specs/panel/words.md). The old words are this test's own
// fixture: no source file may hold one, so a missed rename fails the build.
// The old commands are unknown commands, and old state on disk isn't read.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { CLI, isolatedEnv, ROOT, tempHome } from "./helpers.ts";

/** Where hashstack's own words live (words.md "Code names"). */
const SCAN = ["src", "web/src", "desktop/gpui/src", "desktop/tauri/test", "tests", "scripts", "stack/profiles", "stack/manifest.json", "stack/connectors.json", "README.md"];
/** The committed build (rebuilt from web/, checked by the panel freshness check), third-party listings, and this file. */
const SKIP = ["src/ui", "tests/fixtures/stack/upstream", "tests/words.test.ts"];
/** JSON fields that describe or credit other products under their own names (a connector's description names "Gemini CLI"). */
const THIRD_PARTY = new Set(["description", "credit"]);

/**
 * The old words. Identifier-shaped ones are matched on the text split into
 * words (`parkStore` reads as "park store", `PARK_ID` as "park_id"), as word
 * starts, so every inflection counts: `(un)?park` covers park, parked,
 * parking, parkable and unpark. The rest are matched as written. No
 * `WORDS.agent` value is listed: "Antigravity" is the `agy` label.
 */
const OLD_WORDS: { word: string; re: RegExp }[] = [
  { word: "park / parked / parking / unpark", re: /(?<![a-z])(un)?park/ },
  { word: "rewire / wire / wired", re: /(?<![a-z])(re)?wir(e|ed|es|ing)(?![a-z])/ },
  { word: "doctor", re: /(?<![a-z])doctor/ },
  // Only the state: "drift" stays ordinary English for a pin that falls behind upstream (scripts/check-pins.ts).
  { word: "drifted", re: /(?<![a-z])drifted/ },
  { word: "adopt", re: /(?<![a-z])adopt/ },
];
const OLD_TEXT = ["managed-unselected", "parkRefused", "deleteRefused", "--dupes", "--behind", "--disabled", '"custom"', "Gemini CLI", "Gemini / Antigravity", "pinned copy"];

const words = (line: string) => line.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase();

function files(path: string): string[] {
  const rel = relative(ROOT, path).split(sep).join("/");
  if (SKIP.some((s) => rel === s || rel.startsWith(`${s}/`)) || !existsSync(path)) return [];
  if (statSync(path).isDirectory()) return readdirSync(path).flatMap((n) => (n === "node_modules" || n === "target" ? [] : files(join(path, n))));
  return [path];
}

/** A JSON file's text without its third-party fields. */
function ownText(path: string, text: string): string {
  if (!path.endsWith(".json")) return text;
  const strip = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !THIRD_PARTY.has(k)).map(([k, x]) => [k, strip(x)])) : v;
  return JSON.stringify(strip(JSON.parse(text)), null, 1);
}

test("no old word in source", () => {
  const hits: string[] = [];
  for (const file of SCAN.flatMap((p) => files(join(ROOT, p)))) {
    const raw = readFileSync(file);
    if (raw.includes(0)) continue; // images and other binaries
    const lines = ownText(file, raw.toString("utf8")).split("\n");
    lines.forEach((line, i) => {
      const split = words(line);
      for (const w of OLD_WORDS) if (w.re.test(split)) hits.push(`${relative(ROOT, file)}:${i + 1}: ${w.word}: ${line.trim().slice(0, 120)}`);
      for (const t of OLD_TEXT) if (line.includes(t)) hits.push(`${relative(ROOT, file)}:${i + 1}: ${t}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(hits, [], `old words (specs/panel/words.md):\n${hits.join("\n")}`);
});

const cli = (home: string, args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env: isolatedEnv(home, { only: "" }), encoding: "utf8", timeout: 60_000 });

test("every old command prints the usage and exits 1", () => {
  const home = tempHome();
  const old = [
    ["park", "agents:x"], ["park"], ["unpark", "abcdefabcdef"], ["delete", "agents:x"], ["rewire"], ["rewire", "--all"], ["doctor"],
    ["connect", "android-agent-lab"], ["disconnect", "android-agent-lab"], ["connectors"],
    ["plugin", "on", "a@b"], ["plugin", "off", "a@b"], ["stack", "adopt", "agents:x"], ["stack", "pick", "coding", "dzhng-skills:review", "--add"],
    ["skills", "--parked"], ["skills", "--dupes"], ["skills", "--behind"], ["skills", "--disabled"],
  ];
  for (const args of old) {
    const r = cli(home, args);
    assert.equal(r.status, 1, `${args.join(" ")} exits 1`);
    assert.match(r.stdout + r.stderr, /usage: hashstack/, `${args.join(" ")} prints the usage`);
  }
});

test("a version 2 config reads as empty with the notice", () => {
  const home = tempHome();
  mkdirSync(join(home, ".config", "hashstack"), { recursive: true });
  writeFileSync(join(home, ".config", "hashstack", "config.json"), JSON.stringify({ version: 2, connected: ["android-agent-lab"], categories: { design: { custom: ["anthropic-skills:frontend-design"] } }, parked: [] }));
  const r = cli(home, ["status", "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.stdout);
  assert.ok(s.stack.categories.every((c: { mode: string }) => c.mode === "off"), "every category is off");
  assert.ok(s.connectors.every((c: { on: boolean }) => !c.on), "nothing is connected");
  assert.ok(s.stack.notices.some((n: string) => /older than version 3/.test(n)), s.stack.notices.join("\n"));
});

test("a version 1 stack profile is refused with 'save it again'", () => {
  const home = tempHome();
  const dir = join(home, ".config", "hashstack", "profiles", "old");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "stack.json"), JSON.stringify({ version: 1, categories: {}, connected: [], parked: [], plugins: {} }));
  const r = cli(home, ["profile", "use", "old", "--dry-run"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /older hashstack, save it again/);
});
