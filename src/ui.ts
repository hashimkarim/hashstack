/**
 * `hashstack ui`: a local control panel over the CLI.
 *
 * The page never changes anything itself. Every action runs the same CLI
 * command a person would type, in a child process, one at a time, and the
 * page shows its output. State comes only from `hashstack status --json`,
 * `agents --json`, `skills --json`, `plugin list --json` and
 * `skills show <id> --json`.
 *
 * Exposure is limited to this user's browser: the server binds 127.0.0.1,
 * rejects any other Host header (DNS rebinding), requires a per-launch token
 * on every API call (cross-site requests can't send it), sends no CORS
 * headers, and the page loads nothing from the network except agent logos,
 * as images (which can't run script) from one CDN.
 */
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalog } from "./agents.ts";
import { checkProfile, type Profile } from "./deploy.ts";
import { PLUGIN, SKILL_NAME, MANIFEST_ID, splitRef } from "./manifest.ts";
import { DISABLED_ID, SKILL_BACKUP_ID } from "./disable.ts";
import { PROFILE_NAME } from "./profiles.ts";
import { changesOf } from "./changes.ts";
import type { Intent } from "./contract.ts";

const SELF = fileURLToPath(import.meta.url);
const HERE = dirname(SELF);
// cli.ts from source, cli.js from the built package.
const CLI = join(HERE, `cli${extname(SELF)}`);
const PAGE: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
};
const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https://cdn.jsdelivr.net; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

/** `out` is stdout and stderr as they came; `stdout` is stdout alone. */
type Running = { out: string; stdout: string; code: number };

function runCli(args: string[], onOut?: (chunk: string) => void, input?: string): Promise<Running> {
  return new Promise((resolve) => {
    // Argument array, no shell: names are validated against the manifest, but
    // nothing here is ever interpreted by a shell either way. `input` is the
    // command's stdin (a batch of changes); without it, stdin is empty.
    const child = spawn(process.execPath, ["--no-warnings", CLI, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(input ?? "");
    let out = "";
    let stdout = "";
    const take = (s: string) => {
      out += s;
      onOut?.(s);
    };
    // Decoded as streams, so a character split across two chunks stays whole.
    child.stdout.setEncoding("utf8").on("data", (s: string) => {
      stdout += s;
      take(s);
    });
    child.stderr.setEncoding("utf8").on("data", take);
    child.on("close", (code) => resolve({ out, stdout, code: code ?? 1 }));
  });
}

type CategoryState = { id: string; comingSoon: boolean; presets: { id: string }[]; sources: { id: string; repo?: string }[] };
async function readState(): Promise<{
  connectors: { name: string }[];
  deploy: { name: string }[];
  rules: { profiles: { list: { name: string }[]; examples: string[] } };
  stack: { categories: CategoryState[] };
}> {
  const { out, code } = await runCli(["status", "--json"]);
  if (code !== 0) throw new Error(out);
  return JSON.parse(out);
}

function readBody(req: IncomingMessage, limit = 16384): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c: Buffer) => {
      body += c;
      if (body.length > limit) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

/** `preview`: the same command with `--dry-run --json`, for the Apply confirm (POST /api/preview). `input`: what both read on stdin. */
type Plan = { args: string[]; shown: string; preview?: string[]; input?: string } | { error: string };
const str = (v: unknown, max: number): string | undefined | null =>
  v == null || v === "" ? undefined : typeof v === "string" && v.length <= max ? v : null;

/** Up to 64 strings shaped like refs (`<source>:<skill>`), or null. Whether each may be picked is the CLI's rule (see refused). */
function refList(v: unknown): string[] | null {
  const ok = Array.isArray(v) && v.length <= 64 && v.every((r) => typeof r === "string" && MANIFEST_ID.test(splitRef(r).source) && SKILL_NAME.test(splitRef(r).name));
  return ok ? (v as string[]) : null;
}

/** The CLI's dry run of a pick: its refusal (a ref that isn't offered or listed, a folder it won't use), or null. */
async function refused(preview: string[]): Promise<string | null> {
  const { out, code } = await runCli(preview);
  return code === 0 ? null : out.trim();
}

/** Turns a request into CLI arguments, or refuses it. Nothing runs until this passes. */
async function planAction(body: Record<string, unknown>): Promise<Plan> {
  const { action, name } = body;
  if (action === "rules-refresh") return { args: ["rules", "refresh", "--yes"], shown: "rules refresh --yes" };
  if (action === "backup") return { args: ["backup"], shown: "backup" };
  // The setup's two answers for rule files that already hold your own rules.
  if (action === "rules-setup") return { args: ["rules", "setup", "--backup", "--yes"], shown: "rules setup --backup --yes" };
  if (action === "rules-profiles") return { args: ["profile", "split", "--yes"], shown: "profile split --yes" };
  if (action === "profile-use" || action === "profile-remove") {
    const { list, examples } = (await readState()).rules.profiles;
    // A shipped example can be switched to (that creates it), not removed.
    const names = [...list.map((p) => p.name), ...(action === "profile-use" ? examples : [])];
    if (typeof name !== "string" || !names.includes(name)) return { error: "unknown profile" };
    if (action === "profile-remove") return { args: ["profile", "remove", name], shown: `profile remove ${name}` };
    return { args: ["profile", "use", name], shown: `profile use ${name}`, preview: ["profile", "use", name, "--dry-run", "--json"] };
  }
  if (action === "profile-new" || action === "profile-save") {
    if (typeof name !== "string" || !PROFILE_NAME.test(name)) return { error: "profile names are lowercase letters, digits and dashes" };
    const args = action === "profile-save" ? ["profile", "save", name] : ["profile", "new", name, ...(body.empty === true ? ["--empty"] : [])];
    return { args, shown: args.join(" ") };
  }
  if (action === "setup-done") return { args: ["init", "--done"], shown: "init --done" };
  if (action === "stack-apply") return { args: ["stack", "apply", "--yes"], shown: "stack apply --yes", preview: ["stack", "apply", "--dry-run", "--json"] };
  if (action === "changes-apply") {
    // The shape only: what each intent means is the CLI's (`intend`), and its refusal is the preview's answer.
    let intents: Intent[];
    try { intents = changesOf({ version: 1, intents: body.intents }); } catch (e) { return { error: (e as Error).message }; }
    const tail = ["stack", "apply", "--changes", "-"];
    return { args: [...tail, "--yes"], shown: `${tail.join(" ")} --yes`, preview: [...tail, "--dry-run", "--json"], input: JSON.stringify({ version: 1, intents }) };
  }
  if (action === "stack-set") {
    // Checked against the manifest as status --json serves it; refs come from offers only.
    const categories = (await readState()).stack.categories;
    const c = categories.find((x) => x.id === body.category);
    if (!c || c.comingSoon) return { error: "unknown category" };
    const preset = body.preset;
    if (typeof preset !== "string" || (preset !== "off" && !c.presets.some((x) => x.id === preset))) return { error: "unknown preset" };
    const tail = ["set", c.id, preset];
    return { args: ["stack", ...tail, "--yes"], shown: `stack ${tail.join(" ")} --yes`, preview: ["stack", ...tail, "--dry-run", "--json"] };
  }
  if (action === "try") {
    // The project path is checked by the CLI's checkProjectDir and reaches the skills CLI only as its working directory.
    const categories = (await readState()).stack.categories;
    const c = categories.find((x) => x.id === body.category);
    if (!c || c.comingSoon) return { error: "unknown category" };
    const project = body.project;
    if (typeof project !== "string" || project.length > 1024 || project.includes("\0") || !isAbsolute(project)) return { error: "a project folder is an absolute path" };
    const preset = body.preset;
    const picks = preset === undefined ? refList(body.picks) : null;
    if (preset !== undefined && (typeof preset !== "string" || !c.presets.some((x) => x.id === preset))) return { error: "unknown preset" };
    if (preset === undefined && !picks?.length) return { error: "unknown skill" };
    const tail = ["try", c.id, ...(picks ?? [preset as string]), "--project", project];
    const why = picks ? await refused([...tail, "--dry-run", "--json"]) : null;
    if (why) return { error: why };
    return { args: [...tail, "--yes"], shown: `${tail.join(" ")} --yes`, preview: [...tail, "--dry-run", "--json"] };
  }
  if (action === "agent-install") {
    // Only catalog ids with an official installer; the command itself comes from the catalog, never the request.
    const installable = Object.entries(catalog("", "")).filter(([, s]) => s.install).map(([id]) => id);
    if (typeof name !== "string" || !installable.includes(name)) return { error: "unknown agent" };
    return { args: ["agents", "install", name, "--yes"], shown: `agents install ${name} --yes` };
  }
  if (action === "connector-on" || action === "connector-off") {
    const names = (await readState()).connectors.map((e) => e.name);
    if (typeof name !== "string" || !names.includes(name)) return { error: "unknown connector" };
    const tail = ["connector", action.slice("connector-".length), name];
    return { args: [...tail, "--yes"], shown: `${tail.join(" ")} --yes`, preview: [...tail, "--dry-run", "--json"] };
  }
  // The explorer: ids only, never a <root>:<folder> address or a path. The CLI looks each up again in a fresh scan.
  if (action === "skill-disable" || action === "skill-enable" || action === "skill-remove") {
    if (typeof body.id !== "string" || !DISABLED_ID.test(body.id)) return { error: "unknown skill" };
    const cmd = action.slice("skill-".length);
    return { args: [cmd, body.id, "--yes"], shown: `${cmd} ${body.id} --yes` };
  }
  if (action === "skill-restore") {
    if (typeof body.backup !== "string" || !SKILL_BACKUP_ID.test(body.backup)) return { error: "unknown backup" };
    return { args: ["restore", body.backup, "--yes"], shown: `restore ${body.backup} --yes` };
  }
  if (action === "skill-update") {
    if (typeof body.id !== "string" || !DISABLED_ID.test(body.id)) return { error: "unknown skill" };
    return { args: ["skill", "update", body.id, "--yes"], shown: `skill update ${body.id} --yes` };
  }
  if (action === "plugin-set") {
    if (typeof body.id !== "string" || !PLUGIN.test(body.id) || typeof body.enabled !== "boolean") return { error: "unknown plugin" };
    const verb = body.enabled ? "enable" : "disable";
    return { args: ["plugin", verb, body.id, "--yes"], shown: `plugin ${verb} ${body.id} --yes` };
  }
  // The one action that takes a path: its shape here, the rest by checkProjectDir in the CLI.
  if (action === "project-add") {
    const dir = body.dir;
    if (typeof dir !== "string" || dir.length > 1024 || !isAbsolute(dir) || dir.includes("\0")) return { error: "a project folder is an absolute path" };
    return { args: ["projects", "add", dir, "--yes"], shown: `projects add ${dir} --yes` };
  }
  if (action === "deploy-remove") {
    const names = (await readState()).deploy.map((e) => e.name);
    if (typeof name !== "string" || !names.includes(name)) return { error: "unknown deploy target" };
    return { args: ["deploy", "remove", name], shown: `deploy remove ${name}` };
  }
  if (action === "deploy-save") {
    const t = (body.target ?? {}) as Record<string, unknown>;
    const fields = { kind: str(t.kind, 64), host: str(t.host, 255), user: str(t.user, 64), url: str(t.url, 2048), notes: str(t.notes, 4000) };
    if (typeof t.name !== "string" || Object.values(fields).includes(null)) return { error: "malformed target" };
    const port = t.port == null || t.port === "" ? undefined : Number(t.port);
    const secrets: Record<string, string> = {};
    if (!Array.isArray(t.secrets) || t.secrets.length > 32) return { error: "malformed target" };
    for (const x of t.secrets as Array<Record<string, unknown>>) {
      if (typeof x?.key !== "string" || typeof x?.ref !== "string" || x.ref.length > 512) return { error: "malformed target" };
      secrets[x.key] = x.ref;
    }
    const profile: Profile = { secrets };
    for (const [k, v] of Object.entries(fields)) if (v) profile[k as "kind"] = v;
    if (port !== undefined) profile.port = port;
    // Same rules as the CLI, checked before anything reaches a command line.
    const err = checkProfile(t.name, profile);
    if (err) return { error: err };
    const args = ["deploy", "add", t.name, "--replace", "--yes"];
    for (const [k, v] of Object.entries(fields)) if (v) args.push(`--${k}`, v);
    if (port !== undefined) args.push("--port", String(port));
    for (const [k, ref] of Object.entries(secrets)) args.push("--secret", `${k}=${ref}`);
    return { args, shown: `deploy add ${t.name}` };
  }
  return { error: "unknown action" };
}

export type UiOptions = { port?: number; open?: boolean; quiet?: boolean };

export async function startUi(opts: UiOptions = {}): Promise<{ server: Server; url: string; token: string; port: number }> {
  const token = randomBytes(24).toString("base64url");
  const tokenBuf = Buffer.from(token);
  let port = 0;
  let busy = false;

  const tokenOk = (v: string | string[] | undefined) => {
    if (typeof v !== "string") return false;
    const b = Buffer.from(v);
    return b.length === tokenBuf.length && timingSafeEqual(b, tokenBuf);
  };
  const send = (res: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8") => {
    res.writeHead(status, { ...SECURITY_HEADERS, "content-type": type });
    res.end(body);
  };

  const server = createServer(async (req, res) => {
    if (req.headers.host !== `127.0.0.1:${port}`) return send(res, 421, "wrong host\n");
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

    const file = PAGE[path];
    if (req.method === "GET" && file) return send(res, 200, readFileSync(join(HERE, "ui", file[0]), "utf8"), file[1]);
    if (!path.startsWith("/api/")) return send(res, 404, "not found\n");
    if (!tokenOk(req.headers["x-hashstack-token"])) return send(res, 403, "missing or wrong token\n");

    try {
      if (req.method === "GET" && path === "/api/state") {
        const { out, code } = await runCli(["status", "--json"]);
        // Errors are fixed strings: CLI output on failure can quote a file it couldn't read.
        return code === 0 ? send(res, 200, out, "application/json") : send(res, 500, "couldn't read hashstack's state\n");
      }
      if (req.method === "GET" && (path === "/api/upstream" || path === "/api/compare")) {
        // Ids only, checked against status --json before the CLI runs.
        const q = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
        const categories = (await readState()).stack.categories;
        let args: string[];
        if (path === "/api/upstream") {
          const source = q.get("source");
          if (!categories.some((c) => c.sources.some((s) => s.id === source && s.repo))) return send(res, 400, "unknown source\n");
          args = ["sources", source!, "--all", "--json"];
        } else {
          const c = categories.find((x) => x.id === q.get("category"));
          const presets = (q.get("presets") ?? "").split(",").filter(Boolean);
          if (!c || c.comingSoon || !presets.every((p) => c.presets.some((x) => x.id === p))) return send(res, 400, "unknown category or preset\n");
          args = ["compare", c.id, ...presets, "--json"];
        }
        const { stdout, code } = await runCli(args);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 500, path === "/api/upstream" ? "couldn't list that source\n" : "couldn't compare those presets\n");
      }
      if (req.method === "GET" && path === "/api/skills") {
        const [skills, plugins] = await Promise.all([runCli(["skills", "--json"]), runCli(["plugin", "list", "--json"])]);
        if (skills.code !== 0 || plugins.code !== 0) return send(res, 500, "couldn't list skills\n");
        return send(res, 200, JSON.stringify({ skills: JSON.parse(skills.stdout), plugins: JSON.parse(plugins.stdout) }), "application/json");
      }
      if (req.method === "GET" && path === "/api/skill") {
        // Plain text, never HTML; errors are fixed strings, so nothing read from disk leaks through them.
        const id = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("id") ?? "";
        if (!DISABLED_ID.test(id)) return send(res, 400, "unknown skill\n");
        const { stdout, code } = await runCli(["skills", "show", id, "--json"]);
        if (code !== 0) return send(res, 404, "no readable SKILL.md for that id\n");
        const shown = JSON.parse(stdout) as { text: string; bytes: number; truncated: boolean };
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8", ...(shown.truncated ? { "x-hashstack-truncated": String(shown.bytes) } : {}) });
        return res.end(shown.text);
      }
      if (req.method === "GET" && path === "/api/agents") {
        const { out, code } = await runCli(["agents", "--json"]);
        return code === 0 ? send(res, 200, out, "application/json") : send(res, 500, "couldn't list agents\n");
      }
      if (req.method === "POST" && (path === "/api/action" || path === "/api/preview")) {
        if (!String(req.headers["content-type"]).startsWith("application/json")) return send(res, 415, "expected JSON\n");
        let body: Record<string, unknown>;
        try {
          body = JSON.parse(await readBody(req, 131072)); // room for 500 intents
        } catch {
          return send(res, 400, "bad request\n"); // a parse error would quote the body, which may hold a pasted value
        }
        if (typeof body !== "object" || body === null || Array.isArray(body)) return send(res, 400, "bad request\n");
        const plan = await planAction(body);
        if ("error" in plan) return send(res, 400, `${plan.error}\n`);
        if (path === "/api/preview") {
          // Read-only: the CLI prints the steps and saves nothing. Not while an action writes.
          if (!plan.preview) return send(res, 400, "nothing to preview\n");
          if (busy) return send(res, 409, "another action is running\n");
          const { out, code } = await runCli(plan.preview, undefined, plan.input);
          // The CLI's refusal is the answer here (a folder it won't use, say); config and JSON errors name only the path, never the content.
          return code === 0 ? send(res, 200, out, "application/json") : send(res, 400, out);
        }
        // One at a time: the skills lockfile and rule files are not safe to write concurrently.
        if (busy) return send(res, 409, "another action is running\n");
        busy = true;
        try {
          res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/x-ndjson" });
          res.write(JSON.stringify({ command: `hashstack ${plan.shown}` }) + "\n");
          const { code } = await runCli(plan.args, (out) => res.write(JSON.stringify({ out }) + "\n"), plan.input);
          return res.end(JSON.stringify({ exit: code }) + "\n");
        } finally {
          busy = false; // only the request that took the slot frees it
        }
      }
      return send(res, 404, "not found\n");
    } catch (err) {
      if (!res.headersSent) return send(res, 400, "bad request\n");
      res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
  // The token rides in the fragment, which browsers never send to the server or in a Referer.
  const url = `http://127.0.0.1:${port}/#t=${token}`;
  if (!opts.quiet) console.log(`hashstack ui: ${url}\nCtrl+C to stop.`);
  if (opts.open) {
    // Windows has no opener binary; rundll32 hands the URL to the default browser without a shell.
    const [cmd, ...args] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler"] : ["xdg-open"];
    spawn(cmd, [...args, url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  }
  return { server, url, token, port };
}
