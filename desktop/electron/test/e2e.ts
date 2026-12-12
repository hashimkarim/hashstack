/**
 * Drives the real Electron app under a throwaway HOME: the panel loads, the
 * window refuses to leave the local panel, and quitting stops the server.
 * Writes screenshots to $SHOTS when set.
 */
import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = mkdtempSync(join(tmpdir(), "hs-electron-"));
mkdirSync(join(HOME, ".claude"));
const shots = process.env.SHOTS;

const electronApp = await electron.launch({ args: [APP], cwd: APP, env: { ...process.env, HOME } });
const win = await electronApp.firstWindow();
await win.waitForSelector("#bundles li", { timeout: 20000 });
const origin = new URL(win.url()).origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(await win.title(), "hashstack");
if (shots) {
  await win.setViewportSize({ width: 1280, height: 860 });
  await win.screenshot({ path: join(shots, "electron.png") });
}

// No new windows, and no navigation away from the panel.
assert.equal(await win.evaluate(() => window.open("https://example.com") === null), true, "window.open was allowed");
await win.evaluate(() => (location.href = "https://example.com"));
await win.waitForTimeout(500);
assert.equal(new URL(win.url()).origin, origin, "navigated away from the panel");

// Node is unreachable from the page.
assert.equal(await win.evaluate(() => typeof (globalThis as { require?: unknown }).require), "undefined");

await electronApp.close();
await new Promise((r) => setTimeout(r, 500));
const stillUp = await fetch(origin).then(() => true, () => false);
assert.equal(stillUp, false, "the ui server outlived the app");
console.log("electron e2e: ok");
