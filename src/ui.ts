/**
 * `hashstack ui`: a local control panel over the CLI.
 *
 * The page never changes anything itself. Every action runs the same CLI
 * command a person would type, in a child process, one at a time, and the
 * page shows its output. An action runs only after its dry run (POST
 * /api/preview) succeeded for the same body in this session, so every write
 * shows its steps first (src/actions.ts lists the actions). State comes only from `hashstack status --json`,
 * `agents --json`, `health --json`, `skills --json` (with its search, sort, state and scope flags), `plugin list --json`,
 * `skills show <id> --json`, `rules show core|personal --json`, `deploy show <name> --json`, `profile show <name> --json`,
 * `backup list --json` and, when a person asks, `update --check --json`.
 *
 * Exposure is limited to this user's browser: the server binds 127.0.0.1,
 * rejects any other Host header (DNS rebinding), requires a per-launch token
 * on every API call (cross-site requests can't send it), sends no CORS
 * headers, and the page loads nothing from the network except agent logos,
 * as images (which can't run script) from one CDN.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionOf } from "./actions.ts";
import { NAME as DEPLOY_NAME } from "./deploy.ts";
import { DISABLED_ID } from "./disable.ts";
import { MANIFEST_ID, SKILL_NAME, splitRef } from "./manifest.ts";
import { PROFILE_NAME } from "./profiles.ts";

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

type SourceState = { id: string; repo?: string };
type CategoryState = { id: string; comingSoon: boolean; presets: { id: string }[]; sources: SourceState[] };
async function readState(): Promise<{ stack: { categories: CategoryState[] }; connectors: { source: SourceState }[] }> {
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

/** JSON with every object's keys sorted, so one body hashes the same however its keys were ordered. */
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v) ?? "null";
/** What a preview record holds: a hash of the whole body (the action is in it), never the body itself, which may hold a pasted value. */
const bodyHash = (body: Record<string, unknown>) => createHash("sha256").update(canonical(body)).digest("hex");

/** The `skills --json` flags `/api/skills` passes through (D37). */
const SKILL_FILTERS = ["search", "sort", "state", "scope"] as const;

export type UiOptions = { port?: number; open?: boolean; quiet?: boolean };

export async function startUi(opts: UiOptions = {}): Promise<{ server: Server; url: string; token: string; port: number }> {
  const token = randomBytes(24).toString("base64url");
  const tokenBuf = Buffer.from(token);
  let port = 0;
  let busy = false;
  // Bodies whose preview succeeded in this session, by hash; each unlocks one run of that action.
  const previewed = new Set<string>();
  // A test seam (D41): the Tauri e2e reads what the page sent from here. Unset, nothing is written.
  const requestLog = process.env.HASHSTACK_UI_REQUEST_LOG;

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
        const { stack: { categories }, connectors } = await readState();
        let args: string[];
        if (path === "/api/upstream") {
          const source = q.get("source");
          if (![...categories.flatMap((c) => c.sources), ...connectors.map((c) => c.source)].some((s) => s.id === source && s.repo)) return send(res, 400, "unknown source\n");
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
        // Only these four reach the CLI, as its own flags (it reads each value as a value, never as a flag); the CLI does every match and sort.
        const q = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
        const filters = SKILL_FILTERS.flatMap((f) => (q.get(f) ? [`--${f}`, q.get(f)!] : []));
        const { stdout, code } = await runCli(["skills", "--json", ...filters]);
        if (code !== 0) return filters.length ? send(res, 400, "unknown filter value\n") : send(res, 500, "couldn't list skills\n");
        return send(res, 200, JSON.stringify({ skills: JSON.parse(stdout) }), "application/json");
      }
      if (req.method === "GET" && path === "/api/plugins") {
        const { stdout, code } = await runCli(["plugin", "list", "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 500, "couldn't list plugins\n");
      }
      if (req.method === "GET" && path === "/api/deploy") {
        // One target as agents read it: references only, as a JSON string, never HTML.
        const name = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("name") ?? "";
        if (!DEPLOY_NAME.test(name)) return send(res, 400, "unknown deploy target\n");
        const { stdout, code } = await runCli(["deploy", "show", name, "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 404, "no such deploy target\n");
      }
      if (req.method === "GET" && path === "/api/skill") {
        // `skills show --json` as is: SKILL.md travels as a JSON string, never as HTML; errors are fixed strings, so nothing read from disk leaks through them.
        const q = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
        const id = q.get("id");
        const ref = q.get("ref");
        const which = id !== null && ref === null && DISABLED_ID.test(id) ? id : ref !== null && id === null && ref.includes(":") && MANIFEST_ID.test(splitRef(ref).source) && SKILL_NAME.test(splitRef(ref).name) ? ref : undefined;
        if (!which) return send(res, 400, "unknown skill\n");
        const { stdout, code } = await runCli(["skills", "show", which, "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 404, "no such skill\n");
      }
      if (req.method === "GET" && path === "/api/rules") {
        // Rule text as a JSON string, from the CLI: the server reads no file itself.
        const which = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("which");
        if (which !== "core" && which !== "personal") return send(res, 400, "unknown rules\n");
        const { stdout, code } = await runCli(["rules", "show", which, "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 500, "couldn't read the rules\n");
      }
      if (req.method === "GET" && path === "/api/profile") {
        // What a saved profile or a shipped example holds: names and choices, never a rule file's text.
        const name = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("name");
        if (name === null || !PROFILE_NAME.test(name)) return send(res, 400, "unknown profile\n");
        const { stdout, code } = await runCli(["profile", "show", name, "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 404, "couldn't read that profile\n");
      }
      if (req.method === "GET" && path === "/api/backups") {
        const { stdout, code } = await runCli(["backup", "list", "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 500, "couldn't list backups\n");
      }
      if (req.method === "GET" && path === "/api/agents") {
        const { out, code } = await runCli(["agents", "--json"]);
        return code === 0 ? send(res, 200, out, "application/json") : send(res, 500, "couldn't list agents\n");
      }
      if (req.method === "GET" && path === "/api/update-check") {
        // The one route that reaches a remote (git or npm, through the CLI): the page asks only on a press (D22).
        const { stdout, code } = await runCli(["update", "--check", "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 500, "couldn't check for updates\n");
      }
      if (req.method === "GET" && path === "/api/health") {
        // What needs you, asked after first paint: slower than status, and never part of it.
        const { stdout, code } = await runCli(["health", "--json"]);
        return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 500, "couldn't check health\n");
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
        if (requestLog) appendFileSync(requestLog, `${JSON.stringify({ path, body })}\n`);
        // Nothing runs until the body's shape passes; what its names mean is the CLI's dry run to check.
        const spec = actionOf(body.action);
        if (!spec) return send(res, 400, "unknown action\n");
        const args = spec.args(body);
        const preview = spec.preview(body);
        if ("error" in args) return send(res, 400, `${args.error}\n`);
        if ("error" in preview) return send(res, 400, `${preview.error}\n`);
        const hash = bodyHash(body);
        if (path === "/api/preview") {
          // Read-only: the CLI prints the steps and saves nothing. Not while an action writes.
          if (busy) return send(res, 409, "another action is running\n");
          const { out, stdout, code } = await runCli(preview, undefined, spec.input?.(body));
          if (code === 0) previewed.add(hash);
          // The CLI's refusal is the answer here (a folder it won't use, say); config and JSON errors name only the path, never the content.
          return code === 0 ? send(res, 200, stdout, "application/json") : send(res, 400, out);
        }
        // Every write shows its steps first: an action runs only once its preview has, for this same body.
        if (!previewed.has(hash)) return send(res, 409, "preview this action first\n");
        // One at a time: the skills lockfile and rule files are not safe to write concurrently.
        if (busy) return send(res, 409, "another action is running\n");
        previewed.delete(hash);
        busy = true;
        try {
          res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/x-ndjson" });
          res.write(JSON.stringify({ command: `hashstack ${spec.shown?.(body) ?? args.join(" ")}` }) + "\n");
          const { code } = await runCli(args, (out) => res.write(JSON.stringify({ out }) + "\n"), spec.input?.(body));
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
