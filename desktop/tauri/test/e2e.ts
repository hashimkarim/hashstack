/**
 * Drives the real Tauri app under a throwaway HOME, through tauri-driver
 * (WebDriver; Linux and Windows only): the panel opens on Setup, whose last
 * step shows the steps of everything chosen and writes nothing before they
 * are confirmed, the panel has mockup C2's rail
 * and its routes, one change applies through the CLI (the fake skills CLI,
 * no network) and the server's request log shows what the page sent, a
 * category page's choices and switches reach the Unsaved-changes drawer,
 * which applies them after showing the steps, Compare opens, Home lists
 * what needs you and runs a fix only after its steps were shown, All
 * skills finds, reads, disables, enables, removes and restores a skill, a
 * skill's details open over a page, Agents and rules shows your personal
 * rules and refreshes every agent's after its steps, Updates asks for a
 * newer hashstack only on a press and updates a skill, Health check lists
 * its checks, a plugin's and an app's switch reach the drawer, a deploy
 * target saves after its steps and a pasted token never leaves the page,
 * Setup opens again and applies a category, Profiles and backups saves, uses
 * and removes a profile, restores a backup without Claude's settings and
 * tries two skills in one project, the window refuses to leave the local
 * panel, the page can't reach Tauri, and quitting stops the server. Writes
 * screenshots to $SHOTS when set. Each page's own steps arrive with its
 * slice.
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
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Attention, Health, Intent } from "../../../src/contract.ts";
import { idOf } from "../../../src/inventory.ts";
import { lockPath } from "../../../src/lock.ts";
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

// Another, for All skills: found, read, disabled, enabled, removed and restored there.
const OWN = join(HOME, ".claude", "skills", "e2e-own", "SKILL.md");
mkdirSync(dirname(OWN), { recursive: true });
writeFileSync(OWN, "---\nname: e2e-own\ndescription: Counts the swallows over the harbour.\n---\n\nOne swallow at a time.\n");

let session = "";
// The app finds Node through HASHSTACK_NODE; the CLI runs npx from beside that Node, so the fake wins.
const fakes = fakeBin(["npx", "claude", "git"]);
// A PATH entry under home, as a shell's has: without one, a missing program reads "check this yourself".
const USER_BIN = join(HOME, ".local", "bin");
const LOG = join(HOME, "fake.log");
// The server appends each preview and action body the page sends here (D41).
const REQUESTS = join(HOME, "requests.log");
const env = { ...isolatedEnv(HOME, { prepend: [fakes.dir, USER_BIN].join(delimiter) }), HASHSTACK_NODE: fakes.node, HASHSTACK_FAKE_LOG: LOG, HASHSTACK_UI_REQUEST_LOG: REQUESTS, HASHSTACK_FAKE_GIT_HEAD: "a".repeat(40), HASHSTACK_FAKE_GIT_REMOTE: "b".repeat(40) };
/** What the page sent, in order: `{ path, body }` per preview or action. */
const sent = (): { path: string; body: Record<string, unknown> }[] => readFileSync(REQUESTS, "utf8").trim().split("\n").map((l) => JSON.parse(l));
/** The skills CLI's installs so far: its listings and the sign-in check, which only read, are in the log too. */
const installs = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n").filter((l) => { const { argv } = JSON.parse(l); return argv.slice(0, 2).join(" ") !== "claude auth" && !argv.includes("-l"); }) : []);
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
  // The CLI the app runs: the one it bundles, or this checkout's. Every question below goes to the same one.
  const started = `${fakes.node} --no-warnings `;
  const [server] = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }).split("\n").filter((l) => l.startsWith(started));
  const served = server?.slice(started.length).split(" ui --no-open")[0];
  assert.ok(served?.includes(process.env.EXPECT_CLI ?? ""), `server ran: ${server}`);
  console.log(`  server: ${served}`);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(await wd("GET", `${s}/title`), "hashstack");
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

  const find = async (xpath: string) => Object.values(await wd("POST", `${s}/element`, { using: "xpath", value: xpath }))[0] as string;
  // A dialog that is fading out still covers the page for a moment; wait for it as a person would. What stays covered fails.
  const clickElement = async (el: string) => {
    for (let i = 0; ; i++) {
      try {
        return await wd("POST", `${s}/element/${el}/click`, {});
      } catch (e) {
        if (i > 25 || !(e as Error).message.includes("element click intercepted")) throw e;
        await sleep(200);
      }
    }
  };
  const click = async (xpath: string) => clickElement(await find(xpath));
  // textContent, not WebDriver's rendered text, which WebKitWebDriver returned empty here.
  const text = (xpath: string): Promise<string> =>
    run(`return document.evaluate(${JSON.stringify(xpath)}, document, null, 9, null).singleNodeValue?.textContent ?? ""`);

  // The page's CSP refuses inline styles. Record any refusal from here on;
  // UI libraries that inject <style> tags fail here.
  await run(`window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); return true`);

  // The rail lists mockup C2's groups and items in order: the categories in manifest order, each page by its route.
  const manifest = JSON.parse(readFileSync(join(ROOT, "stack", "manifest.json"), "utf8")) as { categories: Record<string, { title: string; question: string; presets: object }> };
  const want = [
    ["home", WORDS.page.home],
    ["agents", WORDS.page.agents],
    ...Object.entries(manifest.categories).map(([id, c]) => [`cat-${id}`, c.title]),
    ...(["skills", "plugins", "connectors", "profiles", "deploy", "updates", "health", "setup"] as const).map((p) => [p, WORDS.page[p]]),
  ];
  const rail = (await run(`return [...document.querySelectorAll("#rail a")].map((a) => [a.id, a.firstElementChild.textContent])`)) as string[][];
  assert.deepEqual(rail, want.map(([route, label]) => [`nav-${route}`, label]));
  assert.deepEqual(await run(`return [...document.querySelectorAll("#rail > div > div:not(:has(a))")].map((d) => d.textContent)`), [WORDS.rail.categories, WORDS.rail.computer, WORDS.rail.upkeep]);

  // The first run opens Setup by itself. Walk it: a category and an app become one batch at the last step, and nothing is written without a confirm.
  const W = WORDS.setup;
  const inSetup = async (what: string, js: string) => {
    for (let i = 0; !(await run(`return Boolean(${js})`)); i++) {
      if (i > 150) throw new Error(`Setup: never: ${what}: ${await text(`//main`)}`);
      await sleep(200);
    }
  };
  const atStep = (title: string) => inSetup(title, `document.querySelector("#setup-title")?.textContent === ${JSON.stringify(title)}`);
  // WebKitWebDriver refuses a button just below the window's edge, so bring the row to the middle first; the click stays a real one.
  const setupAction = async (label: string) => {
    await run(`document.querySelector("#setup-actions").scrollIntoView({ block: "center", behavior: "instant" })`);
    await click(`//*[@id="setup-actions"]//button[text()="${label}"]`);
  };
  // Presses through the page: a row may sit under the sticky top bar, where WebDriver's click is refused.
  const turn = (row: string) => run(`document.querySelector('${row} [role="switch"]').click(); return true`);
  const CONFIG = join(HOME, ".config", "hashstack", "config.json");
  {
    await atStep(W.agents);
    assert.equal(await text(`//a[@aria-current="page"]/span`), WORDS.page.setup);
    assert.equal(await run(`return window.scrollY`), 0, "Setup opened scrolled past its title");
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-setup.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
    await setupAction(W.next);
    await atStep(W.rules);
    await setupAction(W.skip);
    await atStep(W.categories);
    assert.deepEqual(await run(`return [...document.querySelectorAll("#setup [data-category] [id^=ask-]")].map((x) => x.textContent)`), Object.values(manifest.categories).map((c) => c.question));
    await turn(`[data-category="documents"]`);
    await setupAction(W.next);
    await atStep(W.apps);
    await turn(`[data-app="themespace"]`);
    await setupAction(W.next);
    await atStep(W.ready);
    assert.ok(!existsSync(REQUESTS), "setup sent something before its last step");

    // Turning on categories in setup shows the steps first: one batch, then the mark that setup is done.
    await setupAction(WORDS.ui.applyChanges);
    await inSetup("the steps", `document.querySelector("#confirm #steps li")`);
    const planned = (await run(`return [...document.querySelectorAll("#confirm #steps li")].map((li) => li.textContent)`)) as string[];
    assert.match(planned[0], /^1Install convert-pdfs-to-markdown/);
    assert.match(planned.at(-1)!, /Mark first-run setup done$/);
    const intents = [{ kind: "choose", category: "documents", to: { preset: Object.keys(manifest.categories.documents.presets)[0] } }, { kind: "connector", id: "themespace", on: true }] satisfies Intent[];
    assert.deepEqual(sent().map((x) => JSON.stringify(x)).sort(), [{ path: "/api/preview", body: { action: "changes-apply", intents } }, { path: "/api/preview", body: { action: "setup-done" } }].map((x) => JSON.stringify(x)).sort());
    await click(`//*[@id="confirm"]//button[text()="${WORDS.ui.cancel}"]`);
    await inSetup("the confirm closed", `!document.querySelector("#confirm")`);
    assert.ok(!existsSync(CONFIG), "setup saved a choice without a confirm");
    assert.deepEqual(installs(), [], "setup installed something without a confirm");

    // Back keeps what was chosen; putting the switches back leaves no change. Skip setup asks too, then goes Home.
    await setupAction(W.back);
    await atStep(W.apps);
    await turn(`[data-app="themespace"]`);
    await setupAction(W.back);
    await atStep(W.categories);
    await turn(`[data-category="documents"]`);
    await inSetup("no unsaved change", `document.querySelector("#unsaved-count").textContent === "0"`);
    await run(`window.scrollTo(0, 0); return true`);
    await click(`//button[@id="setup-skip"]`);
    await inSetup("Skip setup asks", `document.querySelector("#confirm #steps li")`);
    await click(`//button[@id="confirm-ok"]`);
    await inSetup("Home after Skip setup", `document.querySelector("#page-home") && document.querySelector("#activity-title")?.textContent === "Finished"`);
    await click(`//button[@id="activity-close"]`);
    assert.equal(JSON.parse(readFileSync(CONFIG, "utf8")).setupDone, true);
  }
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
  // themespace is set up by hand, so this never reaches npx.
  const body = { action: "changes-apply", intents: [{ kind: "connector", id: "themespace", on: true } satisfies Intent] };
  const unsent = sent().length;
  const ran = (await runAsync(`const done = arguments[arguments.length - 1];
    const post = (path) => fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-hashstack-token": sessionStorage.getItem("hashstack-token") }, body: ${JSON.stringify(JSON.stringify(body))} });
    post("/api/preview").then((r) => r.json()).then((p) => post("/api/action").then((r) => r.text()).then((out) => done([p.action, out]))).catch((e) => done(["failed", String(e)]));`)) as [string, string];
  assert.equal(ran[0], "changes-apply", ran[1]);
  const lines = ran[1].trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines[0].command, "hashstack stack apply --changes - --yes");
  assert.equal(lines.at(-1).exit, 0, ran[1]);
  assert.deepEqual(sent().slice(unsent), [{ path: "/api/preview", body }, { path: "/api/action", body }]);
  assert.ok(JSON.parse(readFileSync(join(HOME, ".config", "hashstack", "config.json"), "utf8")).connected.includes("themespace"));
  assert.deepEqual(installs(), [], "a connector set up by hand ran the skills CLI");

  // The Academic page: its source isn't cached, so the page reads its listing once; then Enable all, a switch and a choice, applied through the drawer.
  {
    const until = async (what: string, is: () => Promise<boolean>, tries = 150) => {
      for (let i = 0; !(await is()); i++) {
        if (i > tries) throw new Error(`never happened: ${what}: ${await text(`//main`)}`);
        await sleep(200);
      }
    };
    const count = () => text(`//*[@id="unsaved-count"]`);
    const rows = (sel: string) => run(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent)`) as Promise<string[]>;
    const ready = () => run(`return document.querySelector("#drawer-apply")?.disabled === false`) as Promise<boolean>;
    const before = sent().length;

    // The rail's switch and the Home card's are one: on takes the recommended choice, back off leaves no change.
    await click(`//a[@id="nav-home"]`);
    await until("the Home cards", () => run(`return Boolean(document.querySelector("#tiles"))`));
    const card = `document.querySelector('#tiles li:has(a[href="#cat-academic"]) [role="switch"]')`;
    const both = () => run(`return [document.querySelector("#switch-academic"), ${card}].map((x) => x.getAttribute("aria-checked")).join()`) as Promise<string>;
    assert.equal(await both(), "false,false");
    await click(`//button[@id="switch-academic"]`);
    await until("both switches on, as one change", async () => (await both()) === "true,true" && (await count()) === "1");
    assert.equal(await run(`return location.hash`), "#home", "a switch opened the category");
    await run(`${card}.click(); return true`);
    await until("both switches off, with no change", async () => (await both()) === "false,false" && (await count()) === "0");

    // Descriptions fill in from the listing, asked for once and never again by coming back to the page.
    const asks = () => run(`return performance.getEntriesByType("resource").filter((x) => x.name.includes("/api/upstream?source=thesis-skills")).length`);
    await click(`//a[@id="nav-cat-academic"]`);
    await until("the Academic page filled in its descriptions", () => run(`return Boolean(document.querySelector('[data-skill="thesis-writing"] p'))`));
    await click(`//a[@id="nav-home"]`);
    await click(`//a[@id="nav-cat-academic"]`);
    await until("the page came back", () => run(`return Boolean(document.querySelector('[data-skill="thesis-writing"] p'))`));
    assert.equal(await asks(), 1, "the source was asked for more than once");
    assert.equal(sent().length, before, "opening a category sent a change");

    // A switch adds the CLI's own intent, so the skill's details read "In Unsaved changes"; switching back leaves none.
    const toggle = `//li[@data-skill="thesis-presentation"]//button[@role="switch"]`;
    await click(toggle);
    await until("the top bar counts the switch", async () => (await count()) === "1");
    await click(`//li[@data-skill="thesis-presentation"]//a`);
    await until("the details know the switch", async () => (await text(`//button[@id="skill-toggle"]`)) === WORDS.details.added);
    await click(`//button[@id="skill-close"]`);
    await until("the details closed", async () => (await rows("#skill-details")).length === 0);
    await click(toggle);
    await until("switching back leaves no change", async () => (await count()) === "0");

    // Enable all switches each skill shown. A choice replaces them: the drawer then holds the choice, and a switch made after it.
    const shown = (await run(`return [...document.querySelectorAll("#source-thesis-skills [data-skill]")].map((x) => x.dataset.skill)`)) as string[];
    const all = shown.map((name) => ({ kind: "skill", category: "academic", ref: `thesis-skills:${name}`, on: true }) satisfies Intent);
    assert.equal(all.length, 6);
    await click(`//section[@id="source-thesis-skills"]//button[text()="${WORDS.verb.enableAll}"]`);
    await until("the top bar counts each skill", async () => (await count()) === String(all.length));
    await click(`//button[@id="unsaved"]`);
    await until("the drawer previewed Enable all", ready);
    assert.deepEqual(sent().slice(before), [{ path: "/api/preview", body: { action: "changes-apply", intents: all } }], "Enable all sends the skills shown");
    const cancelAll = async () => {
      await click(`//*[@id="drawer"]//button[text()="${WORDS.ui.cancelAll}"]`);
      await until("the empty drawer closed", async () => (await count()) === "0" && (await rows("#drawer")).length === 0);
    };
    await cancelAll();

    // open-design shows 3 of its many skills: Enable all leaves the rest alone until the whole list is open.
    const enabled = () => run(`return document.querySelector("#source-open-design header p").textContent`) as Promise<string>;
    const enableAll = () => run(`[...document.querySelectorAll("#source-open-design button")].find((x) => x.textContent === ${JSON.stringify(WORDS.verb.enableAll)}).click(); return true`);
    await click(`//a[@id="nav-cat-design"]`);
    await until("open-design's card", () => run(`return document.querySelectorAll("#source-open-design [data-skill]").length === 3`));
    await enableAll();
    await until("the 3 skills shown are on", async () => (await count()) === "3" && (await enabled()) === WORDS.figure.enabled(3, 3));
    await run(`document.querySelector("#source-open-design details").open = true; return true`);
    await until("the whole list", () => run(`return document.querySelectorAll("#source-open-design [data-skill]").length > 100`), 900); // it is read after the sources above it, one at a time
    const many = (await rows("#source-open-design [data-skill]")).length;
    assert.equal(await enabled(), WORDS.figure.enabled(3, many), "Enable all reached skills that weren't shown");
    await enableAll();
    await until("the whole list is on, as one change", async () => (await count()) === "1" && (await enabled()) === WORDS.figure.enabled(many, many));
    await click(`//button[@id="unsaved"]`);
    await until("the drawer previewed the whole source", ready);
    assert.deepEqual(sent().at(-1), { path: "/api/preview", body: { action: "changes-apply", intents: [{ kind: "source", category: "design", source: "open-design", on: true }] } });
    await cancelAll();
    await click(`//a[@id="nav-cat-academic"]`);
    await until("the Academic page again", () => run(`return Boolean(document.querySelector("#choice-preset-thesis-skills"))`));

    const choice = { kind: "choose", category: "academic", to: { preset: "thesis-skills" } } satisfies Intent;
    const dropped = { kind: "skill", category: "academic", ref: "thesis-skills:thesis-presentation", on: false } satisfies Intent;
    await click(`//label[@for="choice-preset-thesis-skills"]`);
    await click(toggle);
    await until("the top bar counts two changes", async () => (await count()) === "2");
    assert.equal(await run(`return document.querySelector("#choice-ownMix").getAttribute("aria-checked")`), "true", "a switch makes the choice your own mix");
    const start = sent().length;

    // The drawer shows the CLI's label for each change; Cancel drops one and previews what is left.
    await click(`//button[@id="unsaved"]`);
    await until("the drawer previewed both changes", ready);
    const labels = ["Academic / thesis: thesis-skills", "Disable thesis-skills:thesis-presentation in Academic / thesis"];
    assert.deepEqual(await rows("#drawer-changes li > span"), labels);
    await click(`//*[@id="drawer-changes"]/li[2]/button`);
    await until("the drawer previewed the change that is left", async () => sent().length === start + 2 && (await ready()));
    assert.deepEqual(await rows("#drawer-changes li > span"), labels.slice(0, 1));

    // Apply changes shows the numbered steps; nothing runs until they are confirmed.
    await click(`//button[@id="drawer-apply"]`);
    await until("the confirm opened", async () => (await rows("#confirm")).length === 1);
    const steps = await rows("#steps > li");
    assert.equal(steps.length, 1, steps.join(" | "));
    assert.match(steps[0], /^1Install thesis-writing, .* from hashimkarim\/thesis-skills@/);
    assert.deepEqual(installs(), [], "the skills CLI installed something before the steps were confirmed");
    await click(`//button[@id="confirm-ok"]`);
    await until("the apply finished", async () => /^(Finished|Stopped)/.test(await text(`//*[@id="activity-title"]`)));
    assert.equal(await text(`//*[@id="activity-title"]`), "Finished", await text(`//*[@id="activity-log"]`));
    assert.equal(await text(`//*[@id="activity-command"]`), "hashstack stack apply --changes - --yes");
    const one = { action: "changes-apply", intents: [choice] };
    assert.deepEqual(sent().slice(start), [
      { path: "/api/preview", body: { action: "changes-apply", intents: [choice, dropped] } },
      { path: "/api/preview", body: one },
      { path: "/api/preview", body: one }, // the confirm's own
      { path: "/api/action", body: one },
    ]);

    // Fresh state: no change is left, the drawer is closed and the rail no longer says Off.
    await until("the applied change left the store", async () => (await count()) === "0");
    assert.equal(await run(`return document.querySelector("#switch-academic").getAttribute("aria-checked")`), "true", "the rail's switch");
    await until("the drawer closed", async () => (await rows("#drawer")).length === 0);
    assert.deepEqual(JSON.parse(readFileSync(join(HOME, ".config", "hashstack", "config.json"), "utf8")).categories.academic, { preset: "thesis-skills" });
    assert.ok(existsSync(join(HOME, ".agents", "skills", "thesis-writing", "SKILL.md")), "the preset's skills weren't installed");
    assert.equal(await run(`return document.querySelector("#choice-preset-thesis-skills").getAttribute("aria-checked")`), "true");
    await click(`//button[@id="activity-close"]`);

    // Compare opens as a dialog over the choices, under the page's CSP.
    await click(`//a[@id="nav-cat-design"]`);
    await click(`//button[@id="compare-open"]`);
    await until("Compare listed the choices", () => run(`return document.querySelectorAll("#compare-table thead th").length === ${Object.keys(manifest.categories.design.presets).length}`));
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-compare.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
    await click(`//button[@id="compare-close"]`);
    await until("Compare closed", async () => (await rows("#compare")).length === 0);
  }

  assert.deepEqual(await run(`return window.__csp`), [], "the page tried to apply styles its CSP refuses");

  // Home: three agents without rules, a wokwi-cli older than Wokwi needs, and an apply killed after
  // its first install are five act items, one more than Home shows at once.
  for (const dir of [USER_BIN, ...[".claude", ".codex", ".gemini"].map((d) => join(HOME, d))]) mkdirSync(dir, { recursive: true });
  if (process.platform === "win32") writeFileSync(join(USER_BIN, "wokwi-cli.cmd"), "@echo off\r\necho wokwi-cli 0.28.0\r\n");
  else writeFileSync(join(USER_BIN, "wokwi-cli"), "#!/bin/sh\necho wokwi-cli 0.28.0\n", { mode: 0o755 });
  const cli = (args: string[], more: NodeJS.ProcessEnv = {}) => spawnSync(fakes.node, [served, ...args], { cwd: ROOT, env: { ...env, ...more }, encoding: "utf8" });
  const wokwi = cli(["stack", "set", "hardware", "wokwi", "--yes"]);
  assert.equal(wokwi.status, 0, wokwi.stdout + wokwi.stderr);
  cli(["stack", "set", "design", "frontend-design-unslop", "--yes"], { HASHSTACK_FAKE_KILL_PARENT: "1" });
  rmSync(lockPath(HOME)); // the killed apply's
  const { attention } = JSON.parse(cli(["health", "--json"]).stdout) as { attention: Attention[] };
  const act = attention.filter((a) => a.severity === "act").map((a) => a.key);
  assert.ok(act.length > 4 && act.includes("unfinishedApply"), `act items: ${act.join(", ")}`);

  // Only the first four act items show; the rest fold under N more.
  const keys = (list: string): Promise<string[]> => run(`return [...document.querySelectorAll(${JSON.stringify(list + " li")})].map((li) => li.dataset.key)`);
  const until = async (what: string, ok: () => Promise<boolean>) => {
    for (let i = 0; !(await ok()); i++) {
      if (i > 150) throw new Error(`${what}: ${await text(`//main`)}`);
      await sleep(200);
    }
  };
  const checked = () => run(`return document.querySelector("#attention")?.getAttribute("aria-busy") === "false"`);
  await run(`window.__old = true; location.hash = "home"; location.reload(); return true`);
  await until("Home never showed what needs you", async () => (await run(`return !window.__old`)) && (await checked()));
  // The reload started a new document: record its CSP refusals too.
  await run(`window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); return true`);
  const shown = act.slice(0, 4);
  assert.deepEqual(await keys("#attention-list"), shown);
  assert.deepEqual(await keys("#attention-more"), attention.map((a) => a.key).filter((k) => !shown.includes(k)));
  assert.equal(await text(`//details[@id="attention-more"]/summary`), `${attention.length - 4} ${WORDS.home.more}`);
  assert.equal(await run(`return document.querySelector("#attention-more").open`), false, "the rest isn't folded");
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-home.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

  // Home lists an unfinished apply and its fix previews: the steps show, and nothing runs until OK.
  const before = sent().length;
  await click(`//li[@data-key="unfinishedApply"]//button`);
  await until("the fix never showed its steps", () => run(`return Boolean(document.querySelector("#confirm #steps li"))`));
  const steps = JSON.parse(cli(["stack", "apply", "--dry-run", "--json"]).stdout) as { title: string; steps: { text: string }[] };
  assert.equal(await text(`//*[@id="confirm-title"]`), steps.title);
  assert.deepEqual(await run(`return [...document.querySelectorAll("#confirm #steps li")].map((li) => li.textContent)`), steps.steps.map((x, i) => `${i + 1}${x.text}`));
  assert.deepEqual(sent().slice(before), [{ path: "/api/preview", body: { action: "stack-apply" } }]);
  await click(`//*[@id="confirm-ok"]`);
  await until("the fixed item never left the list", async () => (await checked()) && !(await keys("#attention")).includes("unfinishedApply"));
  assert.deepEqual(sent().slice(before).map((x) => x.path), ["/api/preview", "/api/action"]);
  await click(`//button[@id="activity-close"]`);

  {
    // All skills: find your own skill, read it, disable it through the drawer, enable it again, then Remove and Restore.
    const id = idOf({ root: "claude", name: "e2e-own" });
    const row = `#skills-table tr[data-id="${id}"]`;
    const is = (what: string, js: string) => until(`All skills: ${what}`, () => run(`return Boolean(${js})`));
    const finish = async (what: string) => {
      await is(`${what} asks`, `document.querySelector("#confirm #steps li")`);
      await click(`//button[@id="confirm-ok"]`);
      await is(`${what} runs`, `/^(Finished|Stopped)/.test(document.querySelector("#activity-title")?.textContent)`);
      assert.equal(await text(`//*[@id="activity-title"]`), "Finished", await text(`//*[@id="activity-log"]`));
      await click(`//button[@id="activity-close"]`);
    };
    await click(`//a[@id="nav-skills"]`);
    await is("the table", `document.querySelector('#skills-table[aria-busy="false"] tbody tr')`);
    await wd("POST", `${s}/element/${await find(`//input[@id="skills-search"]`)}/value`, { text: "e2e-own" });
    await is("only the skill searched for", `document.querySelectorAll('#skills-table[aria-busy="false"] tbody tr').length === 1 && document.querySelector('${row}')`);
    await click(`//*[@id="skills-table"]//a[.="e2e-own"]`);
    await is("its SKILL.md", `document.querySelector("#skill-details #skill-text")`);
    assert.equal(await text(`//pre[@id="skill-text"]`), readFileSync(OWN, "utf8"));
    await click(`//button[@id="skill-close"]`);
    await is("the details close", `!document.querySelector("#skill-details")`);

    for (const on of [false, true]) {
      const from = sent().length;
      await click(`//*[@id="skills-table"]//button[@role="switch"]`);
      await is("the switch in Unsaved changes", `document.querySelector("#unsaved-count").textContent === "1"`);
      assert.equal(sent().length, from, "a switch was sent before Apply");
      await click(`//button[@id="unsaved"]`);
      await is("the drawer's preview", `document.querySelector("#drawer-apply")?.disabled === false`);
      assert.equal(await text(`//*[@id="drawer-changes"]/li/span`), `${on ? WORDS.verb.enable : WORDS.verb.disable} ~/.claude/skills/e2e-own`);
      await click(`//button[@id="drawer-apply"]`);
      await finish(on ? "Enable" : "Disable");
      const body = { action: "changes-apply", intents: [{ kind: "disk", id, on } satisfies Intent] };
      assert.deepEqual(sent().slice(from).at(-1), { path: "/api/action", body });
      assert.equal(existsSync(OWN), on);
      const label = on ? WORDS.state.enabled : WORDS.row.disabledByHand;
      await is(`the row says ${label}`, `document.querySelector('#skills-table[aria-busy="false"] tr[data-id="${id}"]')?.textContent.includes(${JSON.stringify(label)}) && document.querySelector("#unsaved-count").textContent === "0"`);
    }

    await click(`//*[@id="skills-table"]//a[.="e2e-own"]`);
    await is("its details", `document.querySelector("#skill-remove")`);
    await click(`//button[@id="skill-remove"]`);
    await finish("Remove");
    assert.ok(!existsSync(OWN), "Remove left the skill in place");
    await is("the removed skill", `document.querySelector("#removed-skills li") && document.querySelector("#skills-table").textContent === ${JSON.stringify(WORDS.skills.none)}`);
    await click(`//*[@id="removed-skills"]//button`);
    await finish("Restore");
    assert.ok(existsSync(OWN), "Restore didn't put the skill back");
    assert.equal(sent().at(-1)!.body.action, "skill-restore");
    await is("the restored skill", `document.querySelector('${row}') && !document.querySelector("#removed-skills")`);
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-skills.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
  }

  {
    // A skill's details open over the page by its route, and its SKILL.md is text: no markup in it becomes an element.
    const seen = async (what: string, js: string) => {
      for (let i = 0; !(await run(`return Boolean(${js})`)); i++) {
        if (i > 100) throw new Error(`never: ${what}`);
        await sleep(100);
      }
    };
    const id = idOf({ root: "claude", name: "e2e-notes" });
    const before = { sent: sent().length, unsaved: Number(await text(`//span[@id="unsaved-count"]`)) };
    await run(`location.hash = "#skills/${id}"`);
    await seen("the details' SKILL.md", `document.querySelector("#skill-details #skill-text")`);
    assert.equal(await text(`//pre[@id="skill-text"]`), readFileSync(NOTES, "utf8"));
    assert.equal(await run(`return document.querySelector("#skill-text").childElementCount`), 0, "SKILL.md was rendered as HTML");
    assert.equal(await text(`//h1[@id="page-title"]`), WORDS.page.skills, "the page stays behind the details");
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-details.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

    // Disable adds to Unsaved changes and sends nothing; Remove asks first, over the details, then runs.
    await click(`//button[@id="skill-toggle"]`);
    await seen("the switch in Unsaved changes", `document.querySelector("#unsaved-count").textContent === "${before.unsaved + 1}" && document.querySelector("#skill-toggle").textContent === ${JSON.stringify(WORDS.details.added)}`);
    assert.equal(sent().length, before.sent, "a switch was sent before Apply");
    await click(`//button[@id="skill-remove"]`);
    await seen("the confirm", `document.querySelector("#confirm #steps li")`);
    await click(`//button[@id="confirm-ok"]`);
    await seen("the removal", `document.querySelector("#activity-title")?.textContent === "Finished"`);
    assert.deepEqual(sent().slice(before.sent), ["/api/preview", "/api/action"].map((path) => ({ path, body: { action: "skill-remove", id } })));
    assert.ok(!existsSync(NOTES), "Remove left the skill in place");
    assert.equal(await text(`//span[@id="unsaved-count"]`), String(before.unsaved), "the removed skill's switch stayed in Unsaved changes");
    assert.equal(await run(`return document.querySelector("#skill-details") === null && location.hash`), "#skills", "the details close so the output shows");
    await click(`//button[@id="activity-close"]`);
  }

  {
    // Agents and rules: your personal rules read as text, and Refresh rules previews every agent's file, then writes them.
    const personal = "# Mine\n\n<b>Shown as text.</b>\n";
    mkdirSync(join(HOME, ".config", "hashstack", "overlay"), { recursive: true });
    writeFileSync(join(HOME, ".config", "hashstack", "overlay", "AGENTS.md"), personal);
    // The sign-in check runs the first codex on PATH: this one, never a real one.
    if (process.platform === "win32") writeFileSync(join(USER_BIN, "codex.cmd"), "@exit /b 1\r\n");
    else writeFileSync(join(USER_BIN, "codex"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const ours = ["claude", "codex", "gemini"];
    const statuses = (): Promise<string[]> => run(`return ${JSON.stringify(ours)}.map((a) => document.querySelector('#agents-list [data-agent="' + a + '"] [data-status]')?.textContent)`);
    const before = sent().length;
    await click(`//a[@id="nav-agents"]`);
    await until("the agents page never showed the sign-in states", () => run(`return document.querySelector('#agents-list [data-agent="codex"]')?.textContent.includes("codex login")`));
    assert.ok(!(await statuses()).includes(WORDS.rules.setUp), "no agent has the rules yet");

    const read = `//li[@data-rules="personal"]//button`;
    await until("your personal rules never loaded", () => run(`return Boolean(document.querySelector('[data-rules="personal"] button'))`));
    await click(read);
    assert.equal(await text(`//pre[@id="rules-personal"]`), personal);
    assert.equal(await run(`return document.querySelector("#rules-personal").childElementCount`), 0, "rule text was rendered as HTML");
    await click(read);
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-agents.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

    await run(`window.scrollTo(0, 0); return true`); // Read scrolled the page, and the button would sit under the sticky top bar
    await click(`//button[@id="rules-refresh"]`);
    await until("Refresh rules never showed its steps", () => run(`return Boolean(document.querySelector("#confirm #steps li"))`));
    const planned = (await run(`return [...document.querySelectorAll("#confirm #steps li")].map((li) => li.textContent)`)) as string[];
    for (const f of ["~/.claude/CLAUDE.md", "~/.codex/AGENTS.md", "~/.gemini/GEMINI.md"]) assert.ok(planned.some((x) => x.includes(f)), `no step for ${f}: ${planned.join(" | ")}`);
    assert.deepEqual(sent().slice(before), [{ path: "/api/preview", body: { action: "rules-refresh" } }]);
    assert.ok(!existsSync(join(HOME, ".codex", "AGENTS.md")), "the rules were written before the steps were confirmed");
    await click(`//button[@id="confirm-ok"]`);
    await until("the rows never said the rules are set up", async () => (await statuses()).every((x) => x === WORDS.rules.setUp));
    assert.deepEqual(sent().slice(before).map((x) => x.path), ["/api/preview", "/api/action"]);
    assert.ok(readFileSync(join(HOME, ".codex", "AGENTS.md"), "utf8").includes("<b>Shown as text.</b>"), "Codex's file holds your personal rules too");
    await click(`//button[@id="activity-close"]`);
  }

  {
    // Updates: a skill recorded at an older commit is listed and updates after its steps; hashstack's own version waits for a press.
    const record = join(HOME, ".config", "hashstack", "installed.json");
    const installed = JSON.parse(readFileSync(record, "utf8")) as { skills: Record<string, { ref: string }> };
    const pin = installed.skills["unslop:unslop"].ref;
    installed.skills["unslop:unslop"].ref = "0123456789abcdef0123456789abcdef01234567";
    writeFileSync(record, JSON.stringify(installed, null, 2));
    const gitCalls = () => readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l).argv as string[]).filter((a) => a[0] === "git").map((a) => a.join(" "));
    const names = () => run(`return [...document.querySelectorAll("#updates-list [data-skill]")].map((li) => li.dataset.skill)`) as Promise<string[]>;
    const before = sent().length;
    await click(`//a[@id="nav-updates"]`);
    await until("the skill with an update never showed", async () => (await names()).length > 0);
    assert.deepEqual(await names(), ["unslop"]);
    assert.deepEqual(gitCalls(), [], "the version was asked for without a press");

    // A bundled CLI is a package: it would ask the real npm, so only a checkout's check is driven.
    const checkout = served.endsWith("cli.ts");
    if (checkout) {
      await click(`//button[@id="check-updates"]`);
      await until("the check never found the newer version", () => run(`return Boolean(document.querySelector("#hashstack-update"))`));
      assert.ok(gitCalls().includes("git ls-remote origin HEAD"));
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-updates.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
      await click(`//button[@id="hashstack-update"]`);
      await until("hashstack's update never showed its steps", () => run(`return Boolean(document.querySelector("#confirm #steps li"))`));
      assert.match(await text(`//ol[@id="steps"]/li[1]`), /git pull --ff-only/);
      await click(`//*[@id="confirm"]//button[text()="${WORDS.ui.cancel}"]`);
      await until("the confirm never closed", () => run(`return !document.querySelector("#confirm")`));
    }

    await click(`//li[@data-skill="unslop"]//button`);
    await until("the skill's update never showed its steps", () => run(`return Boolean(document.querySelector("#confirm #steps li"))`));
    await click(`//button[@id="confirm-ok"]`);
    await until("the updated skill never left the list", async () => (await names()).length === 0 && (await text(`//*[@id="activity-title"]`)) === "Finished");
    assert.equal((JSON.parse(readFileSync(record, "utf8")) as typeof installed).skills["unslop:unslop"].ref, pin);
    assert.deepEqual(sent().slice(before).map((x) => [x.path, x.body.action]), [...(checkout ? [["/api/preview", "hashstack-update"]] : []), ["/api/preview", "skill-update"], ["/api/action", "skill-update"]]);
    assert.ok(!gitCalls().some((c) => c.includes("pull")), "a cancelled update pulled");
    await click(`//button[@id="activity-close"]`);

    // Health check: every check and need the CLI lists, and nothing to press but the re-check.
    await click(`//a[@id="nav-health"]`);
    await until("the health check never answered", () => run(`return document.querySelector("#check-health")?.disabled === false && Boolean(document.querySelector("#needs-list li"))`));
    const h = JSON.parse(cli(["health", "--json"]).stdout) as Health;
    assert.deepEqual(await run(`return [...document.querySelectorAll("#checks-list li")].map((li) => li.textContent)`), h.checks.map((c) => c.label + c.detail));
    assert.deepEqual(await run(`return [...document.querySelectorAll("#needs-list li")].map((li) => li.dataset.state)`), h.needs.map((n) => n.state));
    // Amber is only for what you turned on: Wokwi's too-old program, and any other missing one health raised.
    const amber = (await run(`return [...document.querySelectorAll('#needs-list [data-mark="warn"]')].map((li) => li.textContent)`)) as string[];
    assert.equal(amber.length, h.attention.filter((a) => a.kind === "needMissing").length);
    assert.ok(amber.some((x) => x.startsWith("wokwi-cli")), amber.join(" | "));
    assert.equal(await run(`return document.querySelectorAll("#page-health button").length`), 1);
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-health.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
  }

  {
    // Setup opens again from the rail, says what is in place, and applies a category as one changes-apply.
    const before = sent().length;
    await click(`//a[@id="nav-setup"]`);
    await atStep(W.agents);
    await setupAction(W.next);
    await atStep(W.rules);
    await setupAction(W.next); // the rules are set up, so there is nothing to skip
    await atStep(W.categories);
    await turn(`[data-category="documents"]`);
    await setupAction(W.next);
    await atStep(W.apps);
    await setupAction(W.next);
    await atStep(W.ready);
    await setupAction(WORDS.ui.applyChanges);
    await inSetup("the steps", `document.querySelector("#confirm #steps li")`);
    await click(`//button[@id="confirm-ok"]`);
    await inSetup("Home after the apply", `document.querySelector("#page-home") && /^(Finished|Stopped)/.test(document.querySelector("#activity-title")?.textContent)`);
    assert.equal(await text(`//*[@id="activity-title"]`), "Finished", await text(`//*[@id="activity-log"]`));
    const body = { action: "changes-apply", intents: [{ kind: "choose", category: "documents", to: { preset: Object.keys(manifest.categories.documents.presets)[0] } } satisfies Intent] };
    assert.deepEqual(sent().slice(before), [{ path: "/api/preview", body }, { path: "/api/action", body }]);
    assert.equal(await text(`//*[@id="unsaved-count"]`), "0");
    assert.ok(existsSync(join(HOME, ".agents", "skills", "convert-pdfs-to-markdown", "SKILL.md")), "the category's skill wasn't installed");
    await click(`//button[@id="activity-close"]`);
  }

  {
    // Claude plugins and Connected apps: each switch adds its own intent, and the drawer previews both as one batch.
    const id = "e2e-plugin@e2e-mkt";
    const plugins = join(HOME, ".claude", "plugins");
    const installPath = join(plugins, "cache", "e2e-mkt", "e2e-plugin", "1.0.0");
    mkdirSync(join(installPath, "skills", "e2e-tides"), { recursive: true });
    writeFileSync(join(installPath, "skills", "e2e-tides", "SKILL.md"), "---\nname: e2e-tides\ndescription: Reads the tide tables.\n---\n");
    const entry = { version: "1.0.0", scope: "user", installPath };
    writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { [id]: [entry] } }));
    writeFileSync(join(HOME, ".claude", "fake-plugin-list.json"), JSON.stringify([{ id, enabled: true, ...entry }]));
    const cancelAll = async () => {
      await click(`//*[@id="drawer"]//button[text()="${WORDS.ui.cancelAll}"]`);
      await until("the drawer never closed", () => run(`return !document.querySelector("#drawer") && document.querySelector("#unsaved-count").textContent === "0"`));
    };
    const before = sent().length;

    // Installed outside the panel: Health check's Check again reads it.
    await click(`//a[@id="nav-health"]`);
    await until("Health check never opened", () => run(`return document.querySelector("#check-health")?.disabled === false`));
    await click(`//button[@id="check-health"]`);
    await until("the health check never ran again", () => run(`return document.querySelector("#check-health")?.disabled === false`));
    await click(`//a[@id="nav-plugins"]`);
    await until("the plugin never showed its cost", () => run(`return /^1 skill, /.test(document.querySelector('[data-plugin="${id}"] .tabular-nums')?.textContent)`));
    await click(`//li[@data-plugin="${id}"]//button[@role="switch"]`);
    await click(`//a[@id="nav-connectors"]`);
    await until("themespace never showed", () => run(`return document.querySelector('[data-app="themespace"] [role="switch"]')?.getAttribute("aria-checked") === "true"`));
    // Android Agent Lab is off and was never listed here: its skills' descriptions fill in from its listing.
    await until("an app that is off never said what its skills do", () => run(`return Boolean(document.querySelector('[data-app="android-agent-lab"] [data-skill="adb-coordination"] p'))`));
    await click(`//section[@data-app="themespace"]//button[@role="switch"]`);
    assert.equal(await text(`//*[@id="unsaved-count"]`), "2");
    assert.equal(sent().length, before, "a switch was sent before Apply");
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-apps.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));

    await click(`//button[@id="unsaved"]`);
    await until("the drawer never previewed the two switches", () => run(`return document.querySelector("#drawer-apply")?.disabled === false`));
    const intents = [{ kind: "plugin", id, on: false }, { kind: "connector", id: "themespace", on: false }] satisfies Intent[];
    assert.deepEqual(sent().slice(before), [{ path: "/api/preview", body: { action: "changes-apply", intents } }]);
    await cancelAll();
  }

  {
    // Deploy targets: a pasted token never leaves the page; a saved target shows its steps first and then reads as agents read it.
    const type = async (selector: string, value: string) => {
      const input = `//*[@id="target-dialog"]//input[${selector}]`;
      await wd("POST", `${s}/element/${await find(input)}/clear`, {});
      await wd("POST", `${s}/element/${await find(input)}/value`, { text: value });
    };
    const at = `@aria-label="${WORDS.deploy.secretAt}"`;
    const fake = "ghp_" + "A".repeat(36); // shaped like a token, never a real one
    const profiles = join(HOME, ".config", "hashstack", "deploy", "profiles.json");
    const before = sent().length;
    await click(`//a[@id="nav-deploy"]`);
    await until("Deploy targets never opened", () => run(`return Boolean(document.querySelector("#deploy-add"))`));
    await click(`//button[@id="deploy-add"]`);
    await until("the form never opened", () => run(`return Boolean(document.querySelector("#target-dialog"))`));
    await type(`@id="target-name"`, "e2e-site");
    await type(`@id="target-host"`, "example.com");
    await click(`//button[@id="secret-add"]`);
    await type(`@aria-label="${WORDS.deploy.secretName}"`, "API_TOKEN");
    await type(at, fake);
    await click(`//button[@id="target-save"]`);
    await until("the pasted token was never refused", async () => (await text(`//*[@id="target-error"]`)) === WORDS.deploy.badSecretAt);
    assert.equal(sent().length, before, "the pasted token left the page");

    await type(at, "E2E_API_TOKEN");
    await click(`//button[@id="target-save"]`);
    await until("saving never showed its steps", () => run(`return Boolean(document.querySelector("#confirm #steps li"))`));
    const planned = (await run(`return [...document.querySelectorAll("#confirm #steps li")].map((li) => li.textContent)`)) as string[];
    assert.ok(/Add one line to your personal rules/.test(planned[1]) && planned.length > 2, `no step for the personal rules and the refresh: ${planned.join(" | ")}`);
    assert.ok(!existsSync(profiles), "the target was saved before its steps were confirmed");
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-deploy.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
    await click(`//button[@id="confirm-ok"]`);
    await until("the saved target never showed", () => run(`return Boolean(document.querySelector('[data-target="e2e-site"]')) && document.querySelector("#activity-title")?.textContent === "Finished"`));
    const target = { name: "e2e-site", kind: "", host: "example.com", user: "", port: "", url: "", notes: "", secrets: [{ key: "API_TOKEN", ref: "env:E2E_API_TOKEN" }] };
    assert.deepEqual(sent().slice(before), ["/api/preview", "/api/action"].map((path) => ({ path, body: { action: "deploy-save", target } })));
    assert.ok(!readFileSync(REQUESTS, "utf8").includes(fake), "the pasted token reached the server");
    await click(`//button[@id="activity-close"]`);
    await click(`//li[@data-target="e2e-site"]//button[text()="${WORDS.agents.read}"]`);
    await until("the target never read as agents read it", async () => (await text(`//pre[@id="target-text-e2e-site"]`)).includes("- secret API_TOKEN: env:E2E_API_TOKEN"));
  }

  {
    // Profiles and backups: what a profile holds, a save and a switch, a backup put back, and Try in one project.
    const is = (what: string, js: string) => until(`Profiles and backups: ${what}`, () => run(`return Boolean(${js})`));
    const rows = (sel: string) => run(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent)`) as Promise<string[]>;
    const type = async (id: string, value: string) => wd("POST", `${s}/element/${await find(`//input[@id="${id}"]`)}/value`, { text: value });
    // The sticky top bar would cover what WebDriver scrolls to the top.
    const press = async (sel: string) => {
      await run(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" }); return true`);
      const el = Object.values(await wd("POST", `${s}/element`, { using: "css selector", value: sel }))[0];
      await clickElement(el as string);
    };
    const asks = (what: string) => is(`${what} asks`, `document.querySelector("#confirm #steps li")`);
    const runs = async (what: string) => {
      await press("#confirm-ok");
      await is(`${what} runs`, `/^(Finished|Stopped)/.test(document.querySelector("#activity-title")?.textContent)`);
      assert.equal(await text(`//*[@id="activity-title"]`), "Finished", await text(`//*[@id="activity-log"]`));
      await press("#activity-close");
    };
    const both = (from: number, body: object) => assert.deepEqual(sent().slice(from), ["/api/preview", "/api/action"].map((path) => ({ path, body })));

    // A category's choice shows on All skills too, and choosing back leaves nothing unsaved.
    const ref = (sel: string) => `[...document.querySelectorAll('#skills-table[aria-busy="false"] tr')].find((r) => r.querySelector("a")?.textContent === "convert-pdfs-to-markdown")?.querySelector(${JSON.stringify(sel)})`;
    await click(`//a[@id="nav-cat-documents"]`);
    await is("the choices", `document.querySelector("#choices")`);
    await run(`document.querySelector('#choices [role="radio"][value="off"]').click(); return true`); // its row's label covers it
    await click(`//a[@id="nav-skills"]`);
    await is("the skill going off", `${ref('[role="switch"]')}?.getAttribute("aria-checked") === "false"`);
    await run(`${ref('[role="switch"]')}.click(); return true`);
    await is("the skill back on", `${ref('[role="switch"]')}?.getAttribute("aria-checked") === "true"`);
    await click(`//button[@id="unsaved"]`);
    await is("the drawer", `document.querySelector("#drawer-changes li")`);
    await click(`//*[@id="drawer"]//button[text()="${WORDS.ui.cancelAll}"]`);
    await is("nothing unsaved", `!document.querySelector("#drawer") && document.querySelector("#unsaved-count").textContent === "0"`);

    // Two presses before the first steps are in: one confirm, for the first.
    await click(`//a[@id="nav-profiles"]`);
    await is("Back up now", `document.querySelector("#backup")`);
    const asked = sent().length;
    await run(`document.querySelector("#backup").click(); document.querySelector('[data-profile="minimal"] button').click(); return true`);
    await asks("Back up now");
    await sleep(1500);
    assert.deepEqual(sent().slice(asked), [{ path: "/api/preview", body: { action: "backup" } }]);
    await press("#confirm button[type=button]");
    await is("the confirm closed", `!document.querySelector("#confirm")`);

    // A switch waits for the unsaved changes: neither lost nor mixed into the other profile.
    await click(`//a[@id="nav-skills"]`);
    const own = `#skills-table[aria-busy="false"] tr[data-id="${idOf({ root: "claude", name: "e2e-own" })}"] button[role="switch"]`;
    await is("your own skill", `document.querySelector('${own}')`);
    await press(own);
    await is("the unsaved switch", `document.querySelector('${own}').getAttribute("aria-checked") === "false"`);
    await click(`//a[@id="nav-profiles"]`);
    await is("Use and Save wait", `document.querySelector("#profiles-unsaved") && document.querySelector('[data-profile="minimal"] button').disabled && document.querySelector("#profile-save-open").disabled`);
    await click(`//button[@id="unsaved"]`);
    await is("the drawer", `document.querySelector("#drawer-changes li")`);
    await click(`//*[@id="drawer"]//button[text()="${WORDS.ui.cancelAll}"]`);
    await is("Use comes back", `!document.querySelector("#drawer") && !document.querySelector("#profiles-unsaved") && !document.querySelector('[data-profile="minimal"] button').disabled`);

    // Save under a name, kept only, then used from now on; the profile says what it holds.
    const save = async (name: string, use: boolean) => {
      const from = sent().length;
      await press("#profile-save-open");
      await is("the save dialog", `document.querySelector("#profile-name")`);
      await type("profile-name", name);
      if (!use) await press("#profile-active");
      await press("#profile-save-ok");
      await asks("Save");
      await runs("Save");
      both(from, { action: use ? "profile-save" : "profile-new", name });
      await is(`${name} is listed`, `document.querySelector('[data-profile="${name}"] dl')`);
    };
    await save("e2e-kept", false);
    await save("e2e-work", true);
    assert.equal(await run(`return document.querySelector("#profiles-list li").dataset.profile`), "e2e-work", "the profile in use comes first");
    const held = (await rows('[data-profile="e2e-work"] dl'))[0];
    for (const x of ["Academic / thesis: thesis-skills", "~/.claude/CLAUDE.md"]) assert.ok(held.includes(x), held);
    let from = sent().length;
    await press('[data-profile="e2e-kept"] button');
    await asks("Use");
    assert.equal((await rows("#steps li"))[0], "1Save your current setup as the profile e2e-work");
    await runs("Use");
    both(from, { action: "profile-use", name: "e2e-kept" });
    await is("the switched profile", `document.querySelector("#profiles-list li").dataset.profile === "e2e-kept"`);
    from = sent().length;
    await press('[data-profile="e2e-work"] button:last-child');
    await asks("Remove");
    assert.ok((await text(`//*[@id="confirm-body"]`)).includes(WORDS.profiles.removeNote));
    await runs("Remove");
    both(from, { action: "profile-remove", name: "e2e-work" });
    await is("the removed profile left", `!document.querySelector('[data-profile="e2e-work"]')`);

    // Restoring a backup shows the settings.json exclusion, in view, before it runs; the file stays as it is.
    const settings = join(HOME, ".claude", "settings.json");
    const rules = join(HOME, ".claude", "CLAUDE.md");
    const ruled = readFileSync(rules, "utf8");
    writeFileSync(settings, '{ "model": "before" }\n');
    await press("#backup");
    await asks("Back up now");
    await runs("Back up now");
    const id = (JSON.parse(cli(["backup", "list", "--json"]).stdout) as { id: string }[]).at(-1)!.id;
    await is("the new backup", `document.querySelector('#backups [data-backup]')?.dataset.backup === "${id}"`);
    writeFileSync(settings, '{ "model": "after" }\n');
    writeFileSync(rules, "changed since\n");
    from = sent().length;
    await press(`[data-backup="${id}"] button`);
    await asks("Restore");
    assert.match((await rows("#steps-excluded li")).join(), /^~\/\.claude\/settings\.json is backed up but never restored/);
    assert.ok(await run(`const box = document.querySelector("#confirm-body").getBoundingClientRect(), x = document.querySelector("#steps-excluded").getBoundingClientRect(); return x.height > 0 && x.top >= box.top && x.bottom <= box.bottom`), "the exclusion is out of sight");
    assert.equal(sent().length, from + 1, "the restore ran before it was confirmed");
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-restore.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
    await runs("Restore");
    both(from, { action: "backup-restore", backup: id });
    assert.equal(readFileSync(rules, "utf8"), ruled, "the backup's rule file didn't come back");
    assert.equal(readFileSync(settings, "utf8"), '{ "model": "after" }\n', "restore wrote Claude's settings");

    // Try in one project with two single skills sends their refs, and installs into that folder only.
    const project = join(HOME, "work", "e2e-demo");
    mkdirSync(project, { recursive: true });
    await type("project-dir", "~/work/e2e-demo");
    from = sent().length;
    await press("#project-add");
    await asks("Add folder");
    await runs("Add folder");
    both(from, { action: "projects-add", dir: project });
    await is("the listed folder", `document.querySelector("#projects-list [data-project] button")`);
    await press("#projects-list [data-project] button");
    await is("the Try dialog", `document.querySelector("#try-category")`);
    await click(`//select[@id="try-category"]/option[@value="coding"]`);
    await click(`//select[@id="try-choice"]/option[@value=""]`);
    await is("the single skills", `document.querySelector("#try-skills [data-ref]") && document.querySelector("#try-ok").disabled`);
    const picks = ["dzhng-skills:write-spec", "dzhng-skills:review"];
    for (const ref of picks) await press(`#try-skills [data-ref="${ref}"]`);
    from = sent().length;
    await press("#try-ok");
    await asks("Try");
    await runs("Try");
    both(from, { action: "try", category: "coding", picks, project });
    for (const name of ["write-spec", "review"]) {
      assert.ok(existsSync(join(project, ".agents", "skills", name, "SKILL.md")), `${name} isn't in the project`);
      assert.ok(!existsSync(join(HOME, ".agents", "skills", name)), `${name} was installed globally`);
    }
    from = sent().length;
    await press("#projects-list [data-project] button:last-child");
    await asks("Remove a folder");
    await runs("Remove a folder");
    both(from, { action: "projects-remove", dir: project });
    await is("no folder listed", `!document.querySelector("#projects-list [data-project]")`);
  }

  {
    // Ctrl K opens the palette and finds a skill: the CLI's search for one on disk, the status for one only offered.
    const is = (what: string, js: string) => until(`the palette: ${what}`, () => run(`return Boolean(${js})`));
    const keys = (value: string[]) => wd("POST", `${s}/actions`, { actions: [{ type: "key", id: "keyboard", actions: [...value.map((v) => ({ type: "keyDown", value: v })), ...value.toReversed().map((v) => ({ type: "keyUp", value: v }))] }] });
    const CTRL = "\uE009", ENTER = "\uE007", ESC = "\uE00C";
    const type = async (value: string) => wd("POST", `${s}/element/${await find(`//*[@id="palette"]//input`)}/value`, { text: value });
    const selected = `document.querySelector('#palette [cmdk-item][data-selected="true"]')?.textContent`;
    const before = sent().length;
    await keys([CTRL, "k"]);
    await is("it opens", `document.activeElement?.matches("#palette input")`);
    await type("e2e-own");
    await is("your own skill", `${selected}?.startsWith("e2e-own")`);
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-palette.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
    await keys([ENTER]);
    await is("its details", `!document.querySelector("#palette") && location.hash === "#skills/${idOf({ root: "claude", name: "e2e-own" })}" && document.querySelector("#skill-facts")`);
    await keys([CTRL, "k"]);
    await sleep(300);
    assert.equal(await run(`return document.querySelector("#palette")`), null, "the palette opened over the details");
    await keys([ESC]);
    await is("the details closed", `!document.querySelector("#skill-details")`);

    await click(`//button[@id="search"]`);
    await is("the search button opens it", `document.querySelector("#palette input")`);
    await type("scrapling");
    await is("a skill only offered", `document.querySelector('#palette [data-value^="scrapling:"]')?.textContent.includes(${JSON.stringify(WORDS.card.notInstalled)})`);
    await run(`const i = document.querySelector("#palette input"); i.select(); return true`);
    await type("back up");
    await is("the action", `${selected} === ${JSON.stringify(WORDS.profiles.backUp)}`);
    assert.equal(sent().length, before, "searching sent an action");
    await keys([ENTER]);
    await is("the action asks", `!document.querySelector("#palette") && document.querySelector("#confirm #steps li")`);
    assert.deepEqual(sent().slice(before), [{ path: "/api/preview", body: { action: "backup" } }]);
    await keys([ESC]);
    await is("cancelled", `!document.querySelector("#confirm")`);
  }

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
