// The Rust built-in skills installer (specs/rust-cli/installer.md), end to
// end through the CLI, offline: a loopback stand-in for GitHub serves each
// fixture repo (tests/fixtures/stack/sources/<owner>__<repo>/) as codeload
// tarballs and API answers. Its parity with the real skills CLI on real repos
// is tests/installer-parity.test.ts. Rust only: src/cli.ts always uses npx.
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { CLI, FIXTURES, ROOT, RUST, fakeBin, isolatedEnv, snapshot, tempHome } from "./helpers.ts";

const skip = RUST ? false : "the built-in installer is Rust only";
const ANTHROPIC = { repo: "anthropics/skills", commit: "c82f95bc9d46711013adb11f692bcd915f559ce0" };
const UNSLOP = { repo: "heydamir/unslop", commit: "896748a3220f50b16070b065941d9abba9e9b4f3" };

type Entry = { path: string; data?: Buffer; mode?: number; link?: string; dir?: boolean };

/** The files under `dir`, as tarball entries (folders first, as git archive writes them). */
function entriesOf(dir: string): Entry[] {
  const out: Entry[] = [];
  const walk = (p: string, rel: string) => {
    for (const n of readdirSync(p).sort()) {
      const full = join(p, n), r = rel ? `${rel}/${n}` : n, st = lstatSync(full);
      if (st.isSymbolicLink()) out.push({ path: r, link: readlinkSync(full) });
      else if (st.isDirectory()) { out.push({ path: r, dir: true }); walk(full, r); }
      else out.push({ path: r, data: readFileSync(full), mode: st.mode & 0o777 });
    }
  };
  walk(dir, "");
  return out;
}

/** A gzipped ustar archive, every entry under `top/`. */
function tarball(top: string, entries: Entry[]): Buffer {
  const blocks: Buffer[] = [];
  const header = (name: string, size: number, mode: number, type: string, link = "") => {
    assert.ok(Buffer.byteLength(name) <= 100, `tar name too long for this writer: ${name}`);
    const h = Buffer.alloc(512);
    const put = (s: string, at: number, len: number) => h.write(s, at, len, "utf8");
    const oct = (n: number, len: number) => n.toString(8).padStart(len - 1, "0") + "\0";
    put(name, 0, 100);
    put(oct(mode, 8), 100, 8); put(oct(0, 8), 108, 8); put(oct(0, 8), 116, 8);
    put(oct(size, 12), 124, 12); put(oct(0, 12), 136, 12);
    put("        ", 148, 8); put(type, 156, 1); put(link, 157, 100);
    put("ustar\0", 257, 6); put("00", 263, 2);
    let sum = 0;
    for (const b of h) sum += b;
    put(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return h;
  };
  blocks.push(header(`${top}/`, 0, 0o775, "5"));
  for (const e of entries) {
    const name = `${top}/${e.path}`;
    if (e.dir) blocks.push(header(`${name}/`, 0, 0o775, "5"));
    else if (e.link !== undefined) blocks.push(header(name, 0, 0o777, "2", e.link));
    else {
      blocks.push(header(name, e.data!.length, e.mode ?? 0o664, "0"), e.data!);
      const pad = (512 - (e.data!.length % 512)) % 512;
      if (pad) blocks.push(Buffer.alloc(pad));
    }
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

type Repo = {
  entries: Entry[];
  commit: string;
  /** Branches the API answers for, each naming `commit`. */
  branches?: string[];
  /** Changes every folder's tree sha, as a new upstream commit would. */
  version?: number;
};
type Asked = { path: string; auth: string | undefined };

/** The tree the API gives: a sha per folder and file, from its path and the repo's version. */
function treeOf(name: string, r: Repo) {
  const sha = (s: string) => createHash("sha1").update(`${name}:${r.version ?? 0}:${s}`).digest("hex");
  const tree = r.entries.map((e) => ({ path: e.path, type: e.dir ? "tree" : "blob", sha: sha(e.path) }));
  return { sha: sha(""), tree, truncated: false };
}

/**
 * A loopback GitHub: codeload tarballs, `repos/O/R`, trees, commits and raw
 * files. `limited`: API calls without `authorization: Bearer good` get the
 * rate-limit answer.
 */
async function github(repos: Record<string, Repo>, opts: { limited?: boolean } = {}) {
  const asked: Asked[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    asked.push({ path: req.url ?? "", auth: req.headers.authorization });
    const send = (status: number, body: string | Buffer, headers: Record<string, string> = {}) => { res.writeHead(status, headers); res.end(body); };
    const json = (v: unknown) => send(200, JSON.stringify(v), { "content-type": "application/json" });
    const parts = url.pathname.split("/").filter(Boolean);
    const api = parts[0] === "repos";
    if (api && opts.limited && req.headers.authorization !== "Bearer good") return send(403, "{}", { "x-ratelimit-remaining": "0" });
    const name = api ? `${parts[1]}/${parts[2]}` : `${parts[0]}/${parts[1]}`;
    const r = repos[name];
    if (!r) return send(404, "{}");
    if (!api && parts[2] === "tar.gz") return parts[3] === r.commit ? send(200, tarball(`${parts[1]}-${r.commit}`, r.entries)) : send(404, "");
    if (!api) { // raw.githubusercontent.com/O/R/<commit>/<path>
      const e = r.entries.find((x) => x.path === parts.slice(3).join("/") && x.data);
      return e && parts[2] === r.commit ? send(200, e.data!) : send(404, "");
    }
    if (parts.length === 3) return json({ full_name: name });
    const t = treeOf(name, r);
    if (parts[3] === "git" && parts[4] === "trees") return parts[5] === r.commit || (r.branches ?? []).includes(parts[5]) ? json(t) : send(404, "{}");
    if (parts[3] === "commits") return json([{ sha: r.commit, commit: { tree: { sha: t.sha } } }]);
    send(404, "{}");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as { port: number };
  return { base: `http://127.0.0.1:${port}`, asked, close: () => server.close() };
}

const fixture = (owner: string, name: string) => entriesOf(join(FIXTURES, "stack", "sources", `${owner}__${name}`));
const DESIGN = { [ANTHROPIC.repo]: { entries: fixture("anthropics", "skills"), commit: ANTHROPIC.commit }, [UNSLOP.repo]: { entries: fixture("heydamir", "unslop"), commit: UNSLOP.commit } };

/** A temp HOME where Claude is present. */
function home(): string {
  const h = tempHome();
  mkdirSync(join(h, ".claude"));
  return h;
}

type Ran = { status: number; stdout: string; stderr: string };
/**
 * The CLI with the built-in installer and the loopback GitHub; the fake npx
 * logs any call that slips through. Async, so this process's server can answer it.
 */
function cli(h: string, base: string, args: string[], extra: NodeJS.ProcessEnv = {}): Promise<Ran> {
  const { node } = fakeBin(["npx"]);
  const env = { ...isolatedEnv(h), HASHSTACK_INSTALLER: "builtin", HASHSTACK_FETCH_BASE: base, HASHSTACK_FAKE_LOG: join(h, "fake.log"), GITHUB_TOKEN: "", GH_TOKEN: "", ...extra };
  return new Promise((done) => {
    execFile(node, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env, timeout: 60_000 }, (err, stdout, stderr) => {
      done({ status: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
}
const ok = (r: Ran) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
const lock = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const GLOBAL_LOCK = (h: string) => join(h, ".agents", ".skill-lock.json");

test("stack set installs through the built-in installer, as the skills CLI lays it out", { skip }, async () => {
  const gh = await github(DESIGN);
  try {
    const h = home();
    ok(await cli(h, gh.base, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
    assert.equal(existsSync(join(h, "fake.log")), false, "npx was never run");

    for (const name of ["frontend-design", "unslop"]) {
      const canonical = join(h, ".agents", "skills", name);
      assert.ok(statSync(join(canonical, "SKILL.md")).isFile(), name);
      // Claude Code reads its own folder: a relative link to the canonical copy.
      assert.equal(readlinkSync(join(h, ".claude", "skills", name)), relative(join(h, ".claude", "skills"), canonical));
    }

    const l = lock(GLOBAL_LOCK(h));
    assert.equal(l.version, 3);
    const tree = treeOf(ANTHROPIC.repo, DESIGN[ANTHROPIC.repo]);
    const e = l.skills["frontend-design"];
    assert.deepEqual(
      { ...e, installedAt: typeof e.installedAt, updatedAt: typeof e.updatedAt },
      {
        source: ANTHROPIC.repo, sourceType: "github", sourceUrl: `https://github.com/${ANTHROPIC.repo}.git`,
        ref: ANTHROPIC.commit, commit: ANTHROPIC.commit, skillPath: "skills/frontend-design/SKILL.md",
        // The folder's tree sha from the API, which `update` later compares.
        skillFolderHash: tree.tree.find((t) => t.path === "skills/frontend-design")!.sha,
        installedAt: "string", updatedAt: "string",
      },
    );
    assert.ok(readFileSync(GLOBAL_LOCK(h), "utf8").endsWith("}\n"));
    // Nothing but the loopback GitHub was asked, and no credentials were sent.
    assert.ok(gh.asked.some((a) => a.path === `/${UNSLOP.repo}/tar.gz/${UNSLOP.commit}`));
    assert.ok(gh.asked.every((a) => a.auth === undefined));
  } finally {
    gh.close();
  }
});

test("a project install writes skills-lock.json with the content hash, and leaves the global lock alone", { skip }, async () => {
  // A quoted name, so a hash of a rewritten name line would differ.
  const quoted: Repo = { commit: UNSLOP.commit, entries: DESIGN[UNSLOP.repo].entries.map((e) => (e.path === "skills/unslop/SKILL.md" ? { ...e, data: Buffer.from(e.data!.toString().replace(/^name: .*$/m, 'name: "unslop"')) } : e)) };
  const gh = await github({ ...DESIGN, [UNSLOP.repo]: quoted });
  try {
    const h = home();
    const proj = mkdtempSync(join(tmpdir(), "hs-proj-"));
    ok(await cli(h, gh.base, ["try", "design", "frontend-design-unslop", "--project", proj, "--yes"]));
    assert.ok(statSync(join(proj, ".agents", "skills", "unslop", "SKILL.md")).isFile());
    assert.equal(existsSync(GLOBAL_LOCK(h)), false);
    const l = lock(join(proj, "skills-lock.json"));
    assert.deepEqual(Object.keys(l), ["skills", "version"]);
    assert.equal(l.version, 2);
    const e = l.skills.unslop;
    assert.deepEqual(Object.keys(e).sort(), ["commit", "computedHash", "ref", "skillPath", "source", "sourceType"]);
    // The folder's files as they are, name line and all: the skill isn't renamed.
    const md = quoted.entries.find((x) => x.path === "skills/unslop/SKILL.md")!.data!;
    assert.equal(e.computedHash, createHash("sha256").update(`SKILL.md\0${md.length}\0`).update(md).digest("hex"));
  } finally {
    gh.close();
  }
});

test("sources --all lists a repo's skills from its tarball", { skip }, async () => {
  const gh = await github(DESIGN);
  try {
    const h = home();
    const out = JSON.parse(ok(await cli(h, gh.base, ["sources", "unslop", "--all", "--json"])));
    assert.match(JSON.stringify(out), /"unslop"/);
    assert.ok(gh.asked.some((a) => a.path.endsWith(`/tar.gz/${UNSLOP.commit}`)));
  } finally {
    gh.close();
  }
});

/** A HOME holding one skill of the user's own, tracked on `main` of fixture-org/own, as `skills add` leaves it. */
function ownSkill(h: string, hash: string) {
  const dir = join(h, ".agents", "skills", "mine");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: mine\ndescription: old\n---\nold\n");
  mkdirSync(join(h, ".claude", "skills"), { recursive: true });
  symlinkSync(relative(join(h, ".claude", "skills"), dir), join(h, ".claude", "skills", "mine"));
  const at = "2026-01-01T00:00:00.000Z";
  writeFileSync(GLOBAL_LOCK(h), JSON.stringify({ version: 3, skills: { mine: { source: "fixture-org/own", sourceType: "github", sourceUrl: "https://github.com/fixture-org/own.git", ref: "main", skillPath: "skills/mine/SKILL.md", skillFolderHash: hash, installedAt: at, updatedAt: at } }, dismissed: {} }, null, 2) + "\n");
}
const OWN: Repo = {
  commit: "1111111111111111111111111111111111111111", branches: ["main"],
  entries: [{ path: "skills", dir: true }, { path: "skills/mine", dir: true }, { path: "skills/mine/SKILL.md", data: Buffer.from("---\nname: mine\ndescription: new\n---\nnew\n") }],
};

test("skill update reinstalls your own skill when its folder changed upstream, and records the new hash and commit", { skip }, async () => {
  const gh = await github({ "fixture-org/own": OWN });
  try {
    const h = home();
    ownSkill(h, "0".repeat(40));
    ok(await cli(h, gh.base, ["skill", "update", "agents:mine", "--yes"]));
    assert.match(readFileSync(join(h, ".agents", "skills", "mine", "SKILL.md"), "utf8"), /description: new/);
    const e = lock(GLOBAL_LOCK(h)).skills.mine;
    assert.equal(e.skillFolderHash, treeOf("fixture-org/own", OWN).tree.find((t) => t.path === "skills/mine")!.sha);
    assert.equal(e.commit, OWN.commit);
    assert.equal(e.ref, "main", "still tracks the branch");
    assert.equal(e.installedAt, "2026-01-01T00:00:00.000Z");
    assert.notEqual(e.updatedAt, e.installedAt);
  } finally {
    gh.close();
  }
});

test("skill update changes nothing when the folder is unchanged upstream", { skip }, async () => {
  const gh = await github({ "fixture-org/own": OWN });
  try {
    const h = home();
    ownSkill(h, treeOf("fixture-org/own", OWN).tree.find((t) => t.path === "skills/mine")!.sha);
    const before = snapshot(join(h, ".agents"));
    ok(await cli(h, gh.base, ["skill", "update", "agents:mine", "--yes"]));
    assert.equal(snapshot(join(h, ".agents")), before);
    assert.ok(!gh.asked.some((a) => a.path.includes("tar.gz")), "nothing downloaded");
  } finally {
    gh.close();
  }
});

test("when GitHub's hourly limit is spent, the API calls are retried with GITHUB_TOKEN, and only they carry it", { skip }, async () => {
  const gh = await github(DESIGN, { limited: true });
  try {
    const h = home();
    ok(await cli(h, gh.base, ["stack", "set", "design", "frontend-design-unslop", "--yes"], { GITHUB_TOKEN: "good" }));
    const tree = treeOf(UNSLOP.repo, DESIGN[UNSLOP.repo]);
    assert.equal(lock(GLOBAL_LOCK(h)).skills.unslop.skillFolderHash, tree.tree.find((t) => t.path === "skills/unslop")!.sha);
    assert.ok(gh.asked.some((a) => a.path.startsWith("/repos/") && a.auth === "Bearer good"));
    assert.ok(gh.asked.filter((a) => !a.path.startsWith("/repos/")).every((a) => a.auth === undefined), "the token never goes to codeload or raw");
  } finally {
    gh.close();
  }
});

test("with no tree from the API, the lock records the folder's file hash instead", { skip }, async () => {
  const gh = await github(DESIGN, { limited: true });
  try {
    const h = home();
    ok(await cli(h, gh.base, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
    const e = lock(GLOBAL_LOCK(h)).skills.unslop;
    // hashSkillFiles: sha256 over each file's relative path, length and content, sorted by path.
    const md = DESIGN[UNSLOP.repo].entries.find((x) => x.path === "skills/unslop/SKILL.md")!.data!;
    assert.equal(e.skillFolderHash, createHash("sha256").update(`SKILL.md\0${md.length}\0`).update(md).digest("hex"));
  } finally {
    gh.close();
  }
});

test("a tarball with a path that leaves the repo is refused, and nothing is installed", { skip }, async () => {
  const bad: Repo = { commit: UNSLOP.commit, entries: [...DESIGN[UNSLOP.repo].entries, { path: "../escape.md", data: Buffer.from("x") }] };
  const gh = await github({ ...DESIGN, [UNSLOP.repo]: bad });
  try {
    const h = home();
    const r = await cli(h, gh.base, ["stack", "set", "design", "frontend-design-unslop", "--yes"]);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /refused a path that leaves the repo/);
    assert.equal(existsSync(join(h, ".agents", "skills", "unslop")), false);
  } finally {
    gh.close();
  }
});

test("a symlink in the repo that points outside it is not followed into the copy", { skip }, async () => {
  const outside = mkdtempSync(join(tmpdir(), "hs-outside-"));
  writeFileSync(join(outside, "secret.txt"), "not yours");
  const repo: Repo = { commit: UNSLOP.commit, entries: [...DESIGN[UNSLOP.repo].entries, { path: "skills/unslop/leak.txt", link: join(outside, "secret.txt") }] };
  const gh = await github({ ...DESIGN, [UNSLOP.repo]: repo });
  try {
    const h = home();
    ok(await cli(h, gh.base, ["stack", "set", "design", "frontend-design-unslop", "--yes"]));
    assert.ok(statSync(join(h, ".agents", "skills", "unslop", "SKILL.md")).isFile());
    assert.equal(existsSync(join(h, ".agents", "skills", "unslop", "leak.txt")), false);
  } finally {
    gh.close();
  }
});

test("a skill the repo doesn't hold fails with the skills it does hold, and nothing is installed", { skip }, async () => {
  const empty: Repo = { commit: UNSLOP.commit, entries: fixture("fixture-org", "beta-skills") };
  const gh = await github({ ...DESIGN, [UNSLOP.repo]: empty });
  try {
    const h = home();
    const r = await cli(h, gh.base, ["stack", "set", "design", "frontend-design-unslop", "--yes"]);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /No matching skills found for: unslop[\s\S]*beta-one/);
    assert.equal(existsSync(join(h, ".agents", "skills", "unslop")), false);
  } finally {
    gh.close();
  }
});

test("with GitHub unreachable, the install fails and says so, writing nothing", { skip }, async () => {
  const h = home();
  const r = await cli(h, "http://127.0.0.1:9", ["stack", "set", "design", "frontend-design-unslop", "--yes"]);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /GitHub could not be reached/);
  assert.equal(existsSync(join(h, ".agents")), false);
  assert.equal(existsSync(join(h, ".claude", "skills")), false);
});

for (const [what, extra] of [
  ["a folder link an earlier entry made", (out: string): Entry[] => [{ path: "zz", link: out }, { path: "zz/pwned.txt", data: Buffer.from("x") }]],
  ["a file link an earlier entry made", (out: string): Entry[] => [{ path: "zv", link: join(out, "victim.txt") }, { path: "zv", data: Buffer.from("x") }]],
] as const) {
  test(`unpacking never writes through ${what}`, { skip }, async () => {
    const outside = mkdtempSync(join(tmpdir(), "hs-outside-"));
    writeFileSync(join(outside, "victim.txt"), "untouched");
    const before = snapshot(outside);
    const repo: Repo = { commit: UNSLOP.commit, entries: [...DESIGN[UNSLOP.repo].entries, ...extra(outside)] };
    const gh = await github({ ...DESIGN, [UNSLOP.repo]: repo });
    try {
      const r = await cli(home(), gh.base, ["sources", "unslop", "--all", "--json"]);
      assert.match(r.stdout + r.stderr, /refused (an entry that goes through a link|a second entry)/);
      assert.equal(snapshot(outside), before);
    } finally {
      gh.close();
    }
  });
}

test("a project install with no agent found is refused, since the tool would also write Eve's files", { skip }, async () => {
  const gh = await github(DESIGN);
  try {
    const h = tempHome(); // no agent folders
    const proj = mkdtempSync(join(tmpdir(), "hs-proj-"));
    const r = await cli(h, gh.base, ["try", "design", "frontend-design-unslop", "--project", proj, "--yes"]);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /No agent was found here, so the skills CLI would install for every agent, eve included/);
    assert.deepEqual(readdirSync(proj), []);
  } finally {
    gh.close();
  }
});
