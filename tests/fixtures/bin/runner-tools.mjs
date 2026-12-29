// Stand-ins for gh, ssh, scp and systemctl, for tests/runners.test.ts. One
// file, ~/fake.json, is GitHub and the machine together:
// { login, repos: { "<owner/name>": { private, default_branch, runners, jobs } },
//   machine: { "<folder>": { running, busy, lastJob } }, ssh: { "<name>": host }, down }.
// Every call is appended to $HASHSTACK_FAKE_LOG as one JSON line.
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const TOKEN = "SENTINELTOKEN";
export function main(tool) {
  const argv = process.argv.slice(2), file = join(homedir(), "fake.json"), there = join(homedir(), "machine");
  if (process.env.HASHSTACK_FAKE_LOG) appendFileSync(process.env.HASHSTACK_FAKE_LOG, JSON.stringify({ argv: [tool, ...argv] }) + "\n");
  const s = JSON.parse(readFileSync(file, "utf8")), save = () => writeFileSync(file, JSON.stringify(s, null, 2));
  const fail = (why) => { console.error(why); process.exit(1); };
  const print = (x) => console.log(JSON.stringify(x));
  if (tool === "systemctl") {
    if (argv[1] === "show-environment") console.log(`HOME=${homedir()}\nXDG_CONFIG_HOME=${homedir()}/systemd-config`);
    return;
  }
  if (tool === "scp") {
    if (s.down) fail("ssh: connect to host box port 22: No route to host");
    mkdirSync(there, { recursive: true });
    for (const f of argv.filter((a) => /\.(ps1|json)$/.test(a))) copyFileSync(f, join(there, basename(f)));
    return;
  }
  if (tool === "ssh") {
    if (argv[0] === "-G") return console.log(`hostname ${s.ssh?.[argv[1]] ?? argv[1]}\nuser me\nport 22`);
    const command = argv.at(-1), request = command.match(/-Request (\S+)/)?.[1];
    if (!request) return;
    const q = JSON.parse(readFileSync(join(there, request), "utf8"));
    rmSync(join(there, request));
    s.asked = [...(s.asked ?? []), { ...q, token: q.token === TOKEN ? "given" : q.token }];
    if (s.refuse === q.do) { save(); fail(`${q.do} went wrong`); }
    const list = s.repos[q.repo]?.runners, on = (status) => list?.filter((r) => r.name === q.name).forEach((r) => (r.status = status));
    if (q.do === "status") { save(); return print(q.folders.map((folder) => ({ folder, there: !!s.machine[folder], running: false, busy: false, lastJob: "", ...s.machine[folder] }))); }
    if (q.do === "install" || q.do === "register") {
      s.machine[q.folder] = { ...s.machine[q.folder], running: true };
      s.repos[q.repo].runners = [...list.filter((r) => r.name !== q.name), { id: 100 + list.length, name: q.name, os: "Windows", status: "online", busy: false, labels: ["self-hosted", "Windows", "X64", ...q.labels].map((name) => ({ name })) }];
    }
    if (q.do === "start") { s.machine[q.folder].running = true; on("online"); }
    if (q.do === "stop") { if (s.machine[q.folder].busy) fail("busy: a job is running"); s.machine[q.folder].running = false; on("offline"); }
    if (q.do === "remove") delete s.machine[q.folder];
    save();
    return print({ ok: true });
  }
  // gh
  if (argv[0] === "repo") return print(Object.keys(s.repos).map((nameWithOwner) => ({ nameWithOwner })));
  const post = argv[1] === "-X" ? argv[2] : "GET", path = argv.at(-1);
  if (path === "user") return print({ login: s.login });
  const m = path.match(/^repos\/([^/]+\/[^/?]+)(?:\/actions\/(.*))?$/), key = m && Object.keys(s.repos).find((k) => k.toLowerCase() === m[1].toLowerCase());
  if (!key) fail("gh: Not Found (HTTP 404)");
  const r = s.repos[key], rest = m[2];
  if (!rest) return print({ full_name: key, private: r.private, default_branch: r.default_branch, owner: { login: key.split("/")[0] } });
  if (rest === "runners/registration-token" && post === "POST") return print({ token: TOKEN });
  if (rest === "runners/downloads") return print([{ os: "win", architecture: "x64", download_url: "https://example.test/runner.zip", sha256_checksum: "ab12" }]);
  if (post === "DELETE") { r.runners = r.runners.filter((x) => String(x.id) !== rest.split("/")[1]); return save(); }
  if (rest.startsWith("runners?")) return print({ runners: r.runners });
  const runs = r.runs ?? [];
  if (rest.startsWith("runs?")) return print({ workflow_runs: runs.filter((x) => x.status === rest.match(/status=(\w+)/)[1]) });
  return print({ jobs: runs.find((x) => String(x.id) === rest.split("/")[1]).jobs });
}
