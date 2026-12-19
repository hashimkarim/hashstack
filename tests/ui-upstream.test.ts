// The panel's reads and actions for show everything upstream, Compare and
// Try: ids and refs only, each checked against status --json or the cached
// listing before the CLI runs. The listing is seeded into the cache, so
// nothing here reaches npx.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { parseListing } from "../src/skills-cli.ts";
import { FIXTURES, isolatedEnv, tempHome } from "./helpers.ts";

const HOME = tempHome();
const env = isolatedEnv(HOME);
for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
Object.assign(process.env, env);
const { startUi } = await import("../src/ui.ts");

const SHA = "b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b";
const cacheDir = join(HOME, ".cache", "hashstack", "upstream");
mkdirSync(cacheDir, { recursive: true });
writeFileSync(join(cacheDir, `nexu-io__open-design@${SHA}.json`), JSON.stringify(parseListing(readFileSync(join(FIXTURES, "stack", "upstream", `nexu-io_open-design@${SHA}.list.txt`), "utf8"))));

let ui: Awaited<ReturnType<typeof startUi>>;
before(async () => {
  ui = await startUi({ open: false, quiet: true });
});
after(() => ui.server.close());

function call(path: string, body?: unknown): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        host: "127.0.0.1", port: ui.port, path, method: payload ? "POST" : "GET",
        headers: { host: `127.0.0.1:${ui.port}`, "x-hashstack-token": ui.token, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
      },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

test("upstream and compare take ids known to status --json, and return the CLI's JSON", async () => {
  const up = await call("/api/upstream?source=open-design");
  assert.equal(up.status, 200, up.body);
  const listing = JSON.parse(up.body);
  assert.equal(listing.state, "cached");
  assert.equal(listing.skills.length, 170);
  // A connected app's source is listed the same way; one set up by hand has nothing to list.
  const app = JSON.parse((await call("/api/upstream?source=android-agent-lab")).body);
  assert.equal(app.state, "cached");
  assert.ok(app.skills.some((x: { name: string; description: string }) => x.name === "adb-coordination" && x.description));
  assert.equal((await call("/api/upstream?source=themespace")).status, 400);
  for (const q of ["source=nope", "source=open-design%20--json", "source=", "source=embedded-debugger-mcp"]) assert.equal((await call(`/api/upstream?${q}`)).status, 400, q);

  const cmp = await call("/api/compare?category=design&presets=stitch,astryx");
  assert.equal(cmp.status, 200, cmp.body);
  assert.deepEqual(JSON.parse(cmp.body).presets.map((p: { id: string }) => p.id), ["astryx", "stitch"]);
  assert.equal(JSON.parse((await call("/api/compare?category=design")).body).presets.length, 5);
  assert.deepEqual(JSON.parse((await call("/api/compare?category=release")).body).presets.map((p: { id: string }) => p.id), ["ci-optimization"]);
  for (const q of ["category=nope", "category=design&presets=nope", "category=design&presets=--json"]) assert.equal((await call(`/api/compare?${q}`)).status, 400, q);
});

test("a show-all ref is accepted when it is in the cached listing; forged and unlisted refs are refused by the CLI's preview", async () => {
  const skill = (ref: string) => ({ action: "changes-apply", intents: [{ kind: "skill", category: "design", ref, on: true }] });
  const ok = await call("/api/preview", skill("open-design:frontend-design"));
  assert.equal(ok.status, 200, ok.body);
  assert.match(JSON.parse(ok.body).steps[0].text, /^Install frontend-design from /);
  // Well-formed refs the CLI won't pick fail their preview (so the action stays locked); malformed ones fail the shape check.
  for (const ref of ["open-design:not-listed", "open-design:../x", "open-design:frontend-design --yes", "stitch:design-md-x"]) {
    const r = await call("/api/preview", skill(ref));
    assert.equal(r.status, 400, ref);
    assert.match(r.body, /isn't offered/, ref);
    assert.equal((await call("/api/action", skill(ref))).status, 409, ref);
  }
  assert.equal((await call("/api/preview", { action: "changes-apply", intents: [{ kind: "skill", category: "design", ref: 7, on: true }] })).status, 400, "a ref that isn't a name fails the shape check");
});

test("try takes a preset or listed refs and an absolute folder, previews the CLI's dry run, and never writes HOME doing so", async () => {
  const project = mkdtempSync(join(tmpdir(), "hs-ui-proj-"));
  const before = readdirSync(HOME).sort();
  const p = await call("/api/preview", { action: "try", category: "design", preset: "stitch", project });
  assert.equal(p.status, 200, p.body);
  const plan = JSON.parse(p.body);
  assert.deepEqual(plan.steps.map((x: { kind: string }) => x.kind), ["install"]);
  assert.match(plan.steps[0].text, new RegExp(`^Install .* into ${project}$`));
  const mix = await call("/api/preview", { action: "try", category: "design", picks: ["open-design:frontend-design", "unslop:unslop"], project });
  assert.equal(mix.status, 200, mix.body);
  assert.deepEqual(readdirSync(project), []);
  assert.deepEqual(readdirSync(HOME).sort(), before);
  // Refused by shape (400), or by the CLI's dry run so the action stays locked (409).
  const bad = [
    [{ action: "try", category: "design", preset: "stitch", project: "relative" }, 400],
    [{ action: "try", category: "design", preset: "stitch", project: `/${"a".repeat(1100)}` }, 400],
    [{ action: "try", category: "design", preset: "stitch" }, 400],
    [{ action: "try", category: "design", preset: "nope", project }, 409],
    [{ action: "try", category: "design", picks: ["open-design:not-listed"], project }, 409],
    [{ action: "try", category: "design", picks: [], project }, 400],
    [{ action: "try", category: "release", preset: "x", project }, 409],
  ] as const;
  for (const [body, action] of bad) {
    assert.equal((await call("/api/preview", body)).status, 400, JSON.stringify(body));
    assert.equal((await call("/api/action", body)).status, action, JSON.stringify(body));
  }
  // The CLI's own folder check refuses what only it can judge.
  const home = await call("/api/preview", { action: "try", category: "design", preset: "stitch", project: HOME });
  assert.equal(home.status, 400);
  assert.match(home.body, /home folder/);
});
