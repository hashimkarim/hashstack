/**
 * hashstack desktop (Electron): a window around `hashstack ui`.
 *
 * The page and its server are the same ones the CLI serves; this only gives
 * them a window. The server runs under the system Node (Electron's own
 * binary is not a Node CLI), is started with `--no-open`, and is stopped
 * when the window closes. The window is sandboxed with no preload, may only
 * show the local panel, and sends external links to the system browser.
 */
import { app, BrowserWindow, dialog, session, shell } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// HASHSTACK_CLI points at an installed package's dist/cli.js; otherwise use this checkout.
const CLI = process.env.HASHSTACK_CLI ?? resolve(HERE, "..", "..", "src", "cli.ts");
const NODE = process.env.HASHSTACK_NODE ?? "node";

let server: ChildProcess | null = null;

function startServer(): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    if (!existsSync(CLI)) return reject(new Error(`hashstack CLI not found at ${CLI}. Set HASHSTACK_CLI.`));
    const child = spawn(NODE, ["--no-warnings", CLI, "ui", "--no-open"], { stdio: ["ignore", "pipe", "pipe"] });
    server = child;
    let out = "";
    const timer = setTimeout(() => reject(new Error(`hashstack ui did not start:\n${out}`)), 15000);
    const take = (b: Buffer) => {
      out += b.toString();
      const m = out.match(/hashstack ui: (http:\/\/127\.0\.0\.1:\d+\/#t=[\w-]+)/);
      if (m) {
        clearTimeout(timer);
        resolvePromise(m[1]);
      }
    };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`could not run ${NODE}: ${e.message}. Install Node 23.6+ or set HASHSTACK_NODE.`));
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`hashstack ui exited (${code}):\n${out}`));
    });
  });
}

function stopServer() {
  server?.kill();
  server = null;
}

async function createWindow() {
  const url = await startServer();
  const origin = new URL(url).origin;
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 380,
    title: "hashstack",
    backgroundColor: "#f6f8fa",
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  // Only the local panel renders here. Credit links and anything else go to the system browser.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https:\/\//.test(target)) shell.openExternal(target);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== origin) event.preventDefault();
  });
  await win.loadURL(url);
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  try {
    await createWindow();
  } catch (err) {
    dialog.showErrorBox("hashstack", (err as Error).message);
    app.quit();
  }
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", stopServer);
process.on("exit", stopServer);
