// The panel server's failure paths, in their own temp HOME: one action at a
// time holds through failed requests, and nothing read from disk reaches the
// browser in an error.
import { strict as assert } from "node:assert";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { FIXTURES, fakeBin, isolatedEnv, tempHome } from "./helpers.ts";

const PLUGIN = "fixture-plugin@fixture-mkt";
const HOME = tempHome();
mkdirSync(join(HOME, ".claude", "plugins"), { recursive: true });
writeFileSync(join(HOME, ".claude", "plugins", "installed_plugins.json"), readFileSync(join(FIXTURES, "stack", "installed_plugins.json"), "utf8").replaceAll("$HOME", HOME));
cpSync(join(FIXTURES, "stack", "plugin-list.json"), join(HOME, ".claude", "fake-plugin-list.json"));
const env = isolatedEnv(HOME, { prepend: fakeBin(["claude"]).dir });
for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
Object.assign(process.env, env);
const { startUi } = await import("../src/ui.ts");

let ui: Awaited<ReturnType<typeof startUi>>;
before(async () => {
  ui = await startUi({ open: false, quiet: true });
});
after(() => ui.server.close());

type Reply = { status: number; body: string };
function call(path: string, opts: { method?: string; raw?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = opts.raw;
    const req = request(
      {
        host: "127.0.0.1", port: ui.port, path, method: opts.method ?? "GET",
        headers: { host: `127.0.0.1:${ui.port}`, "x-hashstack-token": ui.token, ...(payload !== undefined ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
      },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}
const preview = (body: unknown) => call("/api/preview", { method: "POST", raw: JSON.stringify(body) });
const action = (body: unknown) => call("/api/action", { method: "POST", raw: JSON.stringify(body) });

test("a request that fails while an action runs doesn't free the one-at-a-time slot; malformed bodies are refused", async () => {
  const hold = join(HOME, ".claude", "fake-hold");
  writeFileSync(hold, "");
  assert.equal((await preview({ action: "changes-apply", intents: [{ kind: "plugin", id: PLUGIN, on: false }] })).status, 200);
  assert.equal((await preview({ action: "changes-apply", intents: [{ kind: "plugin", id: PLUGIN, on: true }] })).status, 200);
  const running = action({ action: "changes-apply", intents: [{ kind: "plugin", id: PLUGIN, on: false }] });
  try {
    await new Promise((r) => setTimeout(r, 1500)); // the CLI is now waiting in `claude plugin disable`
    for (const raw of ["null", "[]", '"x"', "7"]) assert.equal((await call("/api/action", { method: "POST", raw })).status, 400, raw);
    const second = await Promise.race([action({ action: "changes-apply", intents: [{ kind: "plugin", id: PLUGIN, on: true }] }), new Promise<Reply>((r) => setTimeout(() => r({ status: 0, body: "a second action started" }), 3000))]);
    assert.equal(second.status, 409, second.body);
    assert.equal((await preview({ action: "changes-apply", intents: [{ kind: "plugin", id: PLUGIN, on: true }] })).status, 409, "no preview while an action writes");
  } finally {
    rmSync(hold, { force: true });
  }
  const first = await running;
  assert.equal(JSON.parse(first.body.trim().split("\n").at(-1)!).exit, 0, first.body);
  const third = await action({ action: "changes-apply", intents: [{ kind: "plugin", id: PLUGIN, on: true }] });
  assert.equal(third.status, 200, third.body);
});

test("a corrupt config or disable record never reaches the browser: errors are fixed strings, and notices name only the path", async () => {
  const MARK = "SECRET-MARKER-1234";
  const cfg = join(HOME, ".config", "hashstack", "config.json");
  mkdirSync(join(HOME, ".config", "hashstack"), { recursive: true });
  writeFileSync(cfg, `{"version": 2, ${MARK}`);
  for (const path of ["/api/state", "/api/agents", "/api/skills", "/api/plugins", "/api/upstream?source=x", "/api/compare?category=design&presets=x"]) {
    const r = await call(path);
    assert.ok(!r.body.includes(MARK), `${path} (${r.status}): ${r.body}`);
  }
  const preview = await call("/api/preview", { method: "POST", raw: JSON.stringify({ action: "changes-apply", intents: [{ kind: "connector", id: "themespace", on: true }] }) });
  assert.ok(!preview.body.includes(MARK), `preview (${preview.status}): ${preview.body}`);
  rmSync(cfg);

  const disable = join(HOME, ".config", "hashstack", "disabled", "0123456789ab");
  mkdirSync(disable, { recursive: true });
  writeFileSync(join(disable, "meta.json"), `{"disabledId": ${MARK}`);
  const state = await call("/api/state");
  assert.equal(state.status, 200, state.body);
  assert.ok(!state.body.includes(MARK), state.body);
  assert.match(state.body, /0123456789ab.*meta\.json can't be read/);
  rmSync(disable, { recursive: true });
});
