/**
 * Drives the real Tauri app under a throwaway HOME, through tauri-driver
 * (WebDriver; Linux and Windows only): the panel loads with mockup C2's rail
 * and its routes, a skill's details open over a page, one change applies through the CLI (the fake skills CLI,
 * no network) and the server's request log shows what the page sent, the
 * window refuses to leave the local panel, the page can't reach Tauri, and
 * quitting stops the server. Writes screenshots to $SHOTS when set. Each
 * page's own steps arrive with its slice.
 *
 * HASHSTACK_APP picks the binary (default: the debug build), for testing an
 * installed or unpacked app. EXPECT_CLI, when set, must appear in the
 * server's command line: proof the app ran the CLI it bundles, not a
 * checkout.
 *
 * Needs `cargo build` first, `cargo install tauri-driver --locked`, and on
 * Linux the WebKitWebDriver binary (Fedora ships it with webkit2gtk4.1).
 */
import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Intent } from "../../../src/contract.ts";
import { idOf } from "../../../src/inventory.ts";
import { WORDS } from "../../../src/words.ts";
import { fakeBin, isolatedEnv, ROOT } from "../../../tests/helpers.ts";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = process.env.HASHSTACK_APP ?? join(APP, "target", "debug", process.platform === "win32" ? "hashstack-app.exe" : "hashstack-app");
const HOME = mkdtempSync(join(tmpdir(), "hs-tauri-"));
const DRIVER = "http://127.0.0.1:4444";

// A skill of your own whose SKILL.md holds HTML, for the details view.
const NOTES = join(HOME, ".claude", "skills", "e2e-notes", "SKILL.md");
mkdirSync(dirname(NOTES), { recursive: true });
writeFileSync(NOTES, "---\nname: e2e-notes\ndescription: A skill of your own, for the e2e.\n---\n\n<b>Shown as text.</b>\n");

let session = "";
// The app finds Node through HASHSTACK_NODE; the CLI runs npx from beside that Node, so the fake wins.
const fakes = fakeBin(["npx"]);
const LOG = join(HOME, "fake.log");
// The server appends each preview and action body the page sends here (D41).
const REQUESTS = join(HOME, "requests.log");
const env = { ...isolatedEnv(HOME, { prepend: fakes.dir }), HASHSTACK_NODE: fakes.node, HASHSTACK_FAKE_LOG: LOG, HASHSTACK_UI_REQUEST_LOG: REQUESTS };
/** What the page sent, in order: `{ path, body }` per preview or action. */
const sent = (): { path: string; body: Record<string, unknown> }[] => readFileSync(REQUESTS, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const driver = spawn("tauri-driver", [], { env, stdio: "ignore" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function wd(method: string, path: string, body?: unknown) {
  const res = await fetch(DRIVER + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${JSON.stringify(json.value)}`);
  return json.value;
}

try {
  for (let i = 0; ; i++) {
    if (await fetch(DRIVER + "/status").then(() => true, () => false)) break;
    if (i > 50) throw new Error("tauri-driver did not start");
    await sleep(100);
  }
  const { sessionId } = await wd("POST", "/session", {
    capabilities: { alwaysMatch: { browserName: "wry", "tauri:options": { application: BIN } } },
  });
  const s = (session = `/session/${sessionId}`);
  const run = (script: string) => wd("POST", `${s}/execute/sync`, { script, args: [] });
  const runAsync = (script: string) => wd("POST", `${s}/execute/async`, { script, args: [] });

  for (let i = 0; (await wd("POST", `${s}/elements`, { using: "css selector", value: "#rail" })).length === 0; i++) {
    if (i > 100) throw new Error("the panel never showed its rail");
    await sleep(200);
  }
  const origin = new URL(await wd("GET", `${s}/url`)).origin;
  if (process.env.EXPECT_CLI) {
    const servers = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }).split("\n").filter((l) => l.includes("ui --no-open --exit-with-stdin"));
    assert.ok(servers.length > 0 && servers.every((l) => l.includes(process.env.EXPECT_CLI!)), `server ran: ${servers.join(" | ")}`);
    console.log(`  server: ${servers[0]}`);
  }
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(await wd("GET", `${s}/title`), "hashstack");
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

  const find = async (xpath: string) => Object.values(await wd("POST", `${s}/element`, { using: "xpath", value: xpath }))[0] as string;
  const click = async (xpath: string) => wd("POST", `${s}/element/${await find(xpath)}/click`, {});
  // textContent, not WebDriver's rendered text, which WebKitWebDriver returned empty here.
  const text = (xpath: string): Promise<string> =>
    run(`return document.evaluate(${JSON.stringify(xpath)}, document, null, 9, null).singleNodeValue?.textContent ?? ""`);

  // The page's CSP refuses inline styles. Record any refusal from here on;
  // UI libraries that inject <style> tags fail here.
  await run(`window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); return true`);

  // The rail lists mockup C2's groups and items in order: the categories in manifest order, each page by its route.
  const manifest = JSON.parse(readFileSync(join(ROOT, "stack", "manifest.json"), "utf8")) as { categories: Record<string, { title: string }> };
  const want = [
    ["home", WORDS.page.home],
    ["agents", WORDS.page.agents],
    ...Object.entries(manifest.categories).map(([id, c]) => [`cat-${id}`, c.title]),
    ...(["skills", "plugins", "connectors", "profiles", "deploy", "updates", "health", "setup"] as const).map((p) => [p, WORDS.page[p]]),
  ];
  const rail = (await run(`return [...document.querySelectorAll("#rail a")].map((a) => [a.id, a.firstElementChild.textContent])`)) as string[][];
  assert.deepEqual(rail, want.map(([route, label]) => [`nav-${route}`, label]));
  assert.deepEqual(await run(`return [...document.querySelectorAll("#rail > div > div")].map((d) => d.textContent)`), [WORDS.rail.categories, WORDS.rail.computer, WORDS.rail.upkeep]);
  assert.equal(await text(`//a[@aria-current="page"]/span`), WORDS.page.home);

  // A route is the URL fragment: a rail link opens its page.
  await click(`//a[@id="nav-skills"]`);
  for (let i = 0; (await text(`//h1[@id="page-title"]`)) !== WORDS.page.skills; i++) {
    if (i > 50) throw new Error(`All skills never opened: ${await text(`//h1[@id="page-title"]`)}`);
    await sleep(100);
  }
  assert.equal(new URL(await wd("GET", `${s}/url`)).hash, "#skills");
  assert.equal(await text(`//a[@aria-current="page"]/span`), WORDS.page.skills);

  // One change through the server and the CLI, as the page sends it: its preview, then the action.
  // themespace is set up by hand, so this never reaches npx. (The drawer that sends it from the page is W3's.)
  const body = { action: "changes-apply", intents: [{ kind: "connector", id: "themespace", on: true } satisfies Intent] };
  const ran = (await runAsync(`const done = arguments[arguments.length - 1];
    const post = (path) => fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-hashstack-token": sessionStorage.getItem("hashstack-token") }, body: ${JSON.stringify(JSON.stringify(body))} });
    post("/api/preview").then((r) => r.json()).then((p) => post("/api/action").then((r) => r.text()).then((out) => done([p.action, out]))).catch((e) => done(["failed", String(e)]));`)) as [string, string];
  assert.equal(ran[0], "changes-apply", ran[1]);
  const lines = ran[1].trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines[0].command, "hashstack stack apply --changes - --yes");
  assert.equal(lines.at(-1).exit, 0, ran[1]);
  assert.deepEqual(sent(), [{ path: "/api/preview", body }, { path: "/api/action", body }]);
  assert.ok(JSON.parse(readFileSync(join(HOME, ".config", "hashstack", "config.json"), "utf8")).connected.includes("themespace"));
  assert.ok(!existsSync(LOG), "a connector set up by hand ran the skills CLI");

  // A skill's details open over the page by its route, and its SKILL.md is text: no markup in it becomes an element.
  const until = async (what: string, js: string) => {
    for (let i = 0; !(await run(`return Boolean(${js})`)); i++) {
      if (i > 100) throw new Error(`never: ${what}`);
      await sleep(100);
    }
  };
  const id = idOf({ root: "claude", name: "e2e-notes" });
  const before = { sent: sent().length, unsaved: Number(await text(`//span[@id="unsaved-count"]`)) };
  await run(`location.hash = "#skills/${id}"`);
  await until("the details' SKILL.md", `document.querySelector("#skill-details #skill-text")`);
  assert.equal(await text(`//pre[@id="skill-text"]`), readFileSync(NOTES, "utf8"));
  assert.equal(await run(`return document.querySelector("#skill-text").childElementCount`), 0, "SKILL.md was rendered as HTML");
  assert.equal(await text(`//h1[@id="page-title"]`), WORDS.page.skills, "the page stays behind the details");
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-details.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

  // Disable adds to Unsaved changes and sends nothing; Remove asks first, over the details, then runs.
  await click(`//button[@id="skill-toggle"]`);
  await until("the switch in Unsaved changes", `document.querySelector("#unsaved-count").textContent === "${before.unsaved + 1}" && document.querySelector("#skill-toggle").textContent === ${JSON.stringify(WORDS.details.added)}`);
  assert.equal(sent().length, before.sent, "a switch was sent before Apply");
  await click(`//button[@id="skill-remove"]`);
  await until("the confirm", `document.querySelector("#confirm #steps li")`);
  await click(`//button[@id="confirm-ok"]`);
  await until("the removal", `document.querySelector("#activity-title")?.textContent === "Finished"`);
  assert.deepEqual(sent().slice(before.sent), ["/api/preview", "/api/action"].map((path) => ({ path, body: { action: "skill-remove", id } })));
  assert.ok(!existsSync(NOTES), "Remove left the skill in place");
  assert.equal(await run(`return document.querySelector("#skill-details") === null && location.hash`), "#skills", "the details close so the output shows");
  await click(`//button[@id="activity-close"]`);

  // The narrow layout, drawn by the system web view: the rail becomes one scrolling row.
  assert.deepEqual(await run(`return window.__csp`), [], "the page tried to apply styles its CSP refuses");
  await wd("POST", `${s}/window/rect`, { width: 400, height: 860 });
  await sleep(500);
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-narrow.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

  // No new windows, and no navigation away from the panel. Plain http, so the
  // handler refuses without handing the test URL to the system browser.
  assert.equal(await run(`return window.open("http://example.com/") === null`), true, "window.open was allowed");
  await run(`location.href = "http://example.com/"`);
  await sleep(800);
  assert.equal(new URL(await wd("GET", `${s}/url`)).origin, origin, "navigated away from the panel");

  // The page has no route into Tauri or Node.
  assert.equal(await run(`return typeof window.__TAURI__ + "/" + typeof globalThis.require`), "undefined/undefined");
  const invoke = await runAsync(`const done = arguments[arguments.length - 1];
    const i = window.__TAURI_INTERNALS__;
    if (!i) return done("no internals");
    i.invoke("plugin:dialog|message", { message: "x" }).then(() => done("ALLOWED"), (e) => done("refused: " + e));`);
  assert.ok(invoke !== "ALLOWED", "the page reached a Tauri command");
  console.log(`  ipc: ${invoke}`);

  // Ending the session kills the app outright, the harshest way it can go;
  // the server must still go with it.
  await wd("DELETE", s);
  await sleep(1500);
  assert.equal(await fetch(origin).then(() => true, () => false), false, "the ui server outlived the app");
  console.log("tauri e2e: ok");
} finally {
  if (session) await wd("DELETE", session).catch(() => {}); // a failed run must not leave the app open
  driver.kill();
}
