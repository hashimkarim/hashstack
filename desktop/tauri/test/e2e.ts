/**
 * Drives the real Tauri app under a throwaway HOME, through tauri-driver
 * (WebDriver; Linux and Windows only): the panel loads and its setup can be
 * walked without installing anything, a category's preset applies through
 * the fake skills CLI (no network), a skill of your own opens, disables and
 * enables again from the Skills tab, the window refuses
 * to leave the local panel, the page can't reach Tauri, and quitting stops
 * the server. Writes a screenshot to $SHOTS when set.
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
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeBin, isolatedEnv } from "../../../tests/helpers.ts";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = process.env.HASHSTACK_APP ?? join(APP, "target", "debug", process.platform === "win32" ? "hashstack-app.exe" : "hashstack-app");
const HOME = mkdtempSync(join(tmpdir(), "hs-tauri-"));
mkdirSync(join(HOME, ".claude", "skills", "e2e-notes"), { recursive: true });
writeFileSync(join(HOME, ".claude", "skills", "e2e-notes", "SKILL.md"), "---\nname: e2e-notes\ndescription: A skill of your own, for the e2e.\n---\n\n<b>Shown as text.</b>\n");
const DRIVER = "http://127.0.0.1:4444";

let session = "";
// The app finds Node through HASHSTACK_NODE; the CLI runs npx from beside that Node, so the fake wins.
const fakes = fakeBin(["npx"]);
const LOG = join(HOME, "fake.log");
const env = { ...isolatedEnv(HOME, { prepend: fakes.dir }), HASHSTACK_NODE: fakes.node, HASHSTACK_FAKE_LOG: LOG };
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

  for (let i = 0; (await wd("POST", `${s}/elements`, { using: "css selector", value: "#stack article" })).length === 0; i++) {
    if (i > 100) throw new Error("the panel never listed categories");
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

  // A real action through WebKit: the confirm dialog, the streamed output, the refreshed row.
  const find = async (xpath: string) => Object.values(await wd("POST", `${s}/element`, { using: "xpath", value: xpath }))[0] as string;
  const click = async (xpath: string) => wd("POST", `${s}/element/${await find(xpath)}/click`, {});
  // textContent, not WebDriver's rendered text, which WebKitWebDriver returned empty here.
  const text = (xpath: string): Promise<string> =>
    run(`return document.evaluate(${JSON.stringify(xpath)}, document, null, 9, null).singleNodeValue?.textContent ?? ""`);
  const waitFor = async (xpath: string, what: string) => {
    for (let i = 0; !(await run(`return Boolean(document.evaluate(${JSON.stringify(xpath)}, document, null, 9, null).singleNodeValue)`)); i++) {
      if (i > 100) throw new Error(`never showed ${what}`);
      await sleep(200);
    }
  };

  // The page's CSP refuses inline styles. Record any refusal from here on, while
  // dialogs open below; UI libraries that inject <style> tags fail here.
  await run(`window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); return true`);

  // A fresh HOME opens on the setup wizard: walk it without installing anything.
  const primary = `//div[@id="setup-actions"]//button[@data-variant="default"]`;
  await waitFor(`//ul[@id="setup-agents"]`, "the agents step");
  await click(primary); // Next, or Continue without an agent
  assert.equal(await text(`//*[@id="setup-title"]`), "Set up hashstack's rules");
  await click(`//div[@id="setup-actions"]//button[.="Skip"]`);
  assert.equal(await text(`//*[@id="setup-title"]`), "Turn on categories for your work");
  await click(primary); // Continue, no categories picked
  await waitFor(`//div[@id="setup-actions"]//button[.="Finish"]`, "the ready step");
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-setup-ready.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
  await click(primary); // Finish
  await waitFor(`//ol[@id="steps"]/li[@data-kind="write"]`, "setup done's one step in the confirm dialog");
  await click(`//button[@id="confirm-ok"]`);
  await waitFor(`//body[not(.//section[@id="setup"]) and not(.//*[@id="confirm"])]`, "the panel after setup");
  for (let i = 0; (await text(`//*[@id="activity-title"]`)) !== "Finished"; i++) {
    if (i > 100) throw new Error(`setup done never finished: ${await text(`//*[@id="activity-title"]`)}`);
    await sleep(200);
  }
  assert.equal(await text(`//*[@id="activity-command"]`), "hashstack init --done");
  await click(`//button[@id="activity-close"]`);

  assert.ok(!existsSync(LOG), "setup without picks ran the skills CLI");

  // Choose a preset, Apply, read the plan, confirm.
  await click(`//button[@id="tab-stack"]`);
  await click(`//select[@id="preset-academic"]/option[@value="thesis-skills"]`);
  await click(`//button[@id="apply-academic"]`);
  await waitFor(`//ol[@id="steps"]/li[@data-kind="install"]`, "the steps in the confirm dialog");
  await click(`//button[@id="confirm-ok"]`);
  // The dialog fades out before it unmounts; a fast action can finish inside that fade.
  await waitFor(`//body[not(.//*[@id="confirm"])]`, "the confirm dialog to close");
  for (let i = 0; (await text(`//*[@id="activity-title"]`)) !== "Finished"; i++) {
    if (i > 100) throw new Error(`the action never finished: ${await text(`//*[@id="activity-title"]`)}`);
    await sleep(200);
  }
  assert.equal(await text(`//*[@id="activity-command"]`), "hashstack stack set academic thesis-skills --yes");
  const installed = () => run(`return document.getElementById("skill-academic-thesis-writing")?.dataset.state ?? ""`);
  for (let i = 0; (await installed()) !== "enabled"; i++) {
    if (i > 50) throw new Error(`the card never showed the new state: ${await installed()}`);
    await sleep(200);
  }
  assert.equal(await run(`return document.getElementById("preset-academic").value`), "thesis-skills");
  assert.equal(readFileSync(LOG, "utf8").trim().split("\n").length, 1, "one pinned install through the fake skills CLI");
  await click(`//button[@id="activity-close"]`);

  // The Skills tab: open your own skill, read its SKILL.md as text, disable it, then enable it.
  const row = `//table[@id="skills"]//tr[.//button[.="e2e-notes"]]`;
  const finished = async (command: RegExp) => {
    // The confirm and the sheet fade out before they unmount; until then they cover the page.
    await waitFor(`//body[not(.//*[@id="confirm"]) and not(.//*[@id="skill-detail"])]`, "the confirm and the sheet to close");
    for (let i = 0; (await text(`//*[@id="activity-title"]`)) !== "Finished"; i++) {
      if (i > 100) throw new Error(`the action never finished: ${await text(`//*[@id="activity-title"]`)}`);
      await sleep(200);
    }
    assert.match(await text(`//*[@id="activity-command"]`), command);
    await click(`//button[@id="activity-close"]`);
  };
  const rowState = async (want: string) => {
    for (let i = 0; (await run(`return document.evaluate(${JSON.stringify(row)}, document, null, 9, null).singleNodeValue?.dataset.state ?? ""`)) !== want; i++) {
      if (i > 50) throw new Error(`e2e-notes never showed ${want}`);
      await sleep(200);
    }
  };
  await click(`//button[@id="tab-skills"]`);
  await waitFor(row, "your skill in the Skills tab");
  await click(`${row}//button`);
  await waitFor(`//pre[@id="skill-text"]`, "the SKILL.md reader");
  assert.match(await text(`//pre[@id="skill-text"]`), /<b>Shown as text\.<\/b>/);
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-explorer-reader.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
  await click(`//button[@id="skill-disable"]`);
  await waitFor(`//ol[@id="steps"]/li[@data-kind="disable"]`, "the disable step in the confirm dialog");
  await click(`//button[@id="confirm-ok"]`);
  await finished(/^hashstack disable [0-9a-f]{12} --yes$/);
  await rowState("disabled");
  await click(`${row}//button`);
  await click(`//button[@id="skill-enable"]`);
  await waitFor(`//ol[@id="steps"]/li[@data-kind="enable"]`, "the enable step in the confirm dialog");
  await click(`//button[@id="confirm-ok"]`);
  await finished(/^hashstack enable [0-9a-f]{12} --yes$/);
  await rowState("enabled");

  // The deploy form, then the narrow layout, both drawn by the system web view.
  await click(`//button[@id="tab-deploy"]`);
  await click(`//button[@id="deploy-add"]`);
  await sleep(300);
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "tauri-dialog.png"), Buffer.from(await wd("GET", `${s}/screenshot`), "base64"));
  await click(`//button[@id="target-cancel"]`);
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
