// src/fetch.ts, the only network code hashstack runs, and the suite's
// network guard. Every request here goes to a loopback server; nothing
// leaves the machine.
import "./fixtures/net-guard.mjs";
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { test } from "node:test";
import { promisify } from "node:util";
import { allowed, fetcher, loopbackBase, rawUrl, treeUrl } from "../src/fetch.ts";
import { isolatedEnv, NET_GUARD, tempHome } from "./helpers.ts";

const REPO = "anthropics/skills";
const SHA = "c82f95bc9d46711013adb11f692bcd915f559ce0";

/** A loopback server that answers every request with `body`, and the paths it was asked for. */
async function serve(body: string) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, close: () => server.close() };
}

test("only the raw and tree URL shapes are allowed", async () => {
  assert.ok(allowed(rawUrl(REPO, SHA, "skills/frontend-design/SKILL.md")));
  assert.ok(allowed(rawUrl("D4Vinci/Scrapling", SHA, "agent-skill/Scrapling-Skill/SKILL.md")));
  assert.ok(allowed(treeUrl(REPO, SHA)));
  for (const url of [
    `http://raw.githubusercontent.com/${REPO}/${SHA}/skills/x/SKILL.md`,
    `https://raw.githubusercontent.com.example.com/${REPO}/${SHA}/skills/x/SKILL.md`,
    `https://raw.githubusercontent.com@example.com/${REPO}/${SHA}/skills/x/SKILL.md`,
    `https://example.com/${REPO}/${SHA}/skills/x/SKILL.md`,
    `https://raw.githubusercontent.com/${REPO}/main/skills/x/SKILL.md`,
    `https://raw.githubusercontent.com/${REPO}/${SHA}/skills/x/README.md`,
    `https://raw.githubusercontent.com/${REPO}/${SHA}/skills/../x/SKILL.md`,
    `https://raw.githubusercontent.com/../skills/${SHA}/skills/x/SKILL.md`,
    `https://raw.githubusercontent.com/${REPO}/${SHA}/skills/x/SKILL.md?token=1`,
    `https://raw.githubusercontent.com/${REPO}/${SHA}/%2e%2e/SKILL.md`,
    `https://api.github.com/repos/${REPO}/git/trees/${SHA}`,
    `https://api.github.com/repos/${REPO}/git/trees/${SHA}?recursive=1&x=1`,
    `https://api.github.com/repos/${REPO}/contents/${SHA}?recursive=1`,
    `https://api.github.com/user`,
  ]) assert.equal(allowed(url), false, url);
  // Refused before any request: the guard would throw if a socket opened.
  await assert.rejects(fetcher({})("https://example.com/"), /not a URL hashstack fetches/);
});

test("the base override accepts loopback only", async () => {
  assert.equal(loopbackBase("http://127.0.0.1:4321"), "http://127.0.0.1:4321");
  assert.equal(loopbackBase("http://[::1]:4321/"), "http://[::1]:4321");
  for (const base of ["http://localhost:4321", "https://127.0.0.1:4321", "http://127.0.0.1.example.com", "http://user@127.0.0.1:4321", "http://10.0.0.1:80", "http://127.0.0.1:4321/raw", "not a url"]) {
    assert.throws(() => loopbackBase(base), /loopback only/, base);
    assert.throws(() => fetcher({ HASHSTACK_FETCH_BASE: base }), /loopback only/, base);
  }
  // With the override, the same path goes to the loopback server; the URL is still checked first.
  const s = await serve("---\nname: x\n---\n");
  try {
    const got = await fetcher({ HASHSTACK_FETCH_BASE: s.base })(rawUrl(REPO, SHA, "skills/x/SKILL.md"));
    assert.deepEqual(got, { status: 200, type: "text/plain; charset=utf-8", text: "---\nname: x\n---\n" });
    await fetcher({ HASHSTACK_FETCH_BASE: s.base })(treeUrl(REPO, SHA));
    assert.deepEqual(s.asked, [`/${REPO}/${SHA}/skills/x/SKILL.md`, `/repos/${REPO}/git/trees/${SHA}?recursive=1`]);
    await assert.rejects(fetcher({ HASHSTACK_FETCH_BASE: s.base })("https://example.com/"), /not a URL hashstack fetches/);
    assert.equal(s.asked.length, 2);
  } finally {
    s.close();
  }
});

test("no request leaves loopback during the suite", async () => {
  // Every process isolatedEnv starts loads the guard, and fetches from a dead loopback port.
  const env = isolatedEnv(tempHome());
  assert.ok(env.NODE_OPTIONS?.includes(`--import=${NET_GUARD}`));
  assert.equal(new URL(env.HASHSTACK_FETCH_BASE!).hostname, "127.0.0.1");

  // In this process: plain and TLS fetches to a non-loopback address throw before a socket opens.
  for (const url of ["http://192.0.2.1/", "https://192.0.2.1/"]) {
    await assert.rejects(fetch(url, { signal: AbortSignal.timeout(5000) }), (e: Error) => /test network guard/.test(String((e.cause as Error)?.message ?? e.message)), url);
  }

  // In a child under isolatedEnv: the same socket throws there too, and loopback still works.
  const s = await serve("here");
  try {
    // Async, so this process's server can answer the child.
    const child = (code: string) => promisify(execFile)(process.execPath, ["-e", code], { encoding: "utf8", env, timeout: 10_000 });
    const out = await child(`try { require("node:net").connect(80, "192.0.2.1"); } catch (e) { console.log(e.message); }`);
    assert.match(out.stdout, /test network guard: a socket to 192\.0\.2\.1 would leave loopback/, out.stderr);
    const home = await child(`fetch(${JSON.stringify(s.base)}).then((r) => r.text()).then(console.log)`);
    assert.equal(home.stdout.trim(), "here", home.stderr);
  } finally {
    s.close();
  }
});
