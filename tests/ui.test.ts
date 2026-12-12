import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

// The server's CLI children inherit HOME: point it at a throwaway directory so
// no test can touch the real rule files, config or skills.
const HOME = mkdtempSync(join(tmpdir(), "hs-ui-"));
process.env.HOME = HOME;
const { startUi } = await import("../src/ui.ts");

let ui: Awaited<ReturnType<typeof startUi>>;
before(async () => {
  ui = await startUi({ open: false, quiet: true });
});
after(() => ui.server.close());

type Reply = { status: number; headers: Record<string, unknown>; body: string };
function call(path: string, opts: { method?: string; host?: string; token?: string | null; body?: unknown } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const req = request(
      {
        host: "127.0.0.1",
        port: ui.port,
        path,
        method: opts.method ?? "GET",
        headers: {
          host: opts.host ?? `127.0.0.1:${ui.port}`,
          ...(opts.token === null ? {} : { "x-hashstack-token": opts.token ?? ui.token }),
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}
const config = () => JSON.parse(readFileSync(join(HOME, ".config", "hashstack", "config.json"), "utf8"));

test("the server binds loopback and puts the token only in the URL fragment", () => {
  assert.match(ui.url, new RegExp(`^http://127\\.0\\.0\\.1:${ui.port}/#t=`));
  assert.equal((ui.server.address() as { address: string }).address, "127.0.0.1");
});

test("the page loads nothing from the network", async () => {
  const r = await call("/", { token: null });
  assert.equal(r.status, 200);
  assert.match(String(r.headers["content-security-policy"]), /default-src 'none'.*connect-src 'self'/);
  assert.doesNotMatch(r.body, /https?:\/\//);
});

test("a request with another Host is refused (DNS rebinding)", async () => {
  assert.equal((await call("/api/state", { host: `evil.example:${ui.port}` })).status, 421);
  assert.equal((await call("/", { host: `localhost:${ui.port}` })).status, 421);
});

test("the API refuses calls without the launch token", async () => {
  assert.equal((await call("/api/state", { token: null })).status, 403);
  assert.equal((await call("/api/state", { token: "x".repeat(ui.token.length) })).status, 403);
  const r = await call("/api/action", { method: "POST", token: null, body: { action: "enable", name: "academic" } });
  assert.equal(r.status, 403);
});

test("state is the CLI's status --json", async () => {
  const r = await call("/api/state");
  assert.equal(r.status, 200);
  const s = JSON.parse(r.body);
  assert.ok(s.bundles.some((b: { name: string }) => b.name === "coding"));
  assert.ok(Array.isArray(s.connectors) && Array.isArray(s.deploy) && Array.isArray(s.skills));
  assert.ok(s.core.bytes > 0);
  assert.doesNotMatch(r.body, /_comment/);
});

test("actions accept only known actions and manifest names", async () => {
  const bad = [
    { action: "update", name: null },
    { action: "enable", name: "../../etc" },
    { action: "enable", name: "academic; rm -rf ~" },
    { action: "connect", name: "coding" }, // a bundle is not a connector
    { action: "constructor", name: "coding" }, // inherited keys are not actions
  ];
  for (const body of bad) assert.equal((await call("/api/action", { method: "POST", body })).status, 400, JSON.stringify(body));
});

test("turning a bundle on and off runs the CLI and streams its result", async () => {
  // academic is manual-only, so this never reaches npx.
  const on = await call("/api/action", { method: "POST", body: { action: "enable", name: "academic" } });
  assert.equal(on.status, 200);
  const lines = on.body.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines[0].command, "hashstack enable academic --yes");
  assert.equal(lines.at(-1).exit, 0);
  assert.ok(config().enabled.includes("academic"));

  const off = await call("/api/action", { method: "POST", body: { action: "disable", name: "academic" } });
  assert.equal(JSON.parse(off.body.trim().split("\n").at(-1)!).exit, 0);
  assert.ok(!config().enabled.includes("academic"));
});
