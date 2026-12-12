/**
 * `hashstack ui`: a local control panel over the CLI.
 *
 * The page never changes anything itself. Every action runs the same CLI
 * command a person would type, in a child process, one at a time, and the
 * page shows its output. State comes only from `hashstack status --json`.
 *
 * Exposure is limited to this user's browser: the server binds 127.0.0.1,
 * rejects any other Host header (DNS rebinding), requires a per-launch token
 * on every API call (cross-site requests can't send it), sends no CORS
 * headers, and the page loads nothing from the network.
 */
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const HERE = dirname(SELF);
// cli.ts from source, cli.js from the built package.
const CLI = join(HERE, `cli${extname(SELF)}`);
const PAGE: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
};
const NEEDS_NAME: Record<string, "bundles" | "connectors"> = {
  enable: "bundles",
  disable: "bundles",
  connect: "connectors",
  disconnect: "connectors",
};
const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

type Running = { out: string; code: number };

function runCli(args: string[], onOut?: (chunk: string) => void): Promise<Running> {
  return new Promise((resolve) => {
    // Argument array, no shell: names are validated against the manifest, but
    // nothing here is ever interpreted by a shell either way.
    const child = spawn(process.execPath, ["--no-warnings", CLI, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const take = (b: Buffer) => {
      const s = b.toString();
      out += s;
      onOut?.(s);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("close", (code) => resolve({ out, code: code ?? 1 }));
  });
}

async function readState(): Promise<{ bundles: { name: string }[]; connectors: { name: string }[] }> {
  const { out, code } = await runCli(["status", "--json"]);
  if (code !== 0) throw new Error(out);
  return JSON.parse(out);
}

function readBody(req: IncomingMessage, limit = 2048): Promise<string> {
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
        return code === 0 ? send(res, 200, out, "application/json") : send(res, 500, out);
      }
      if (req.method === "POST" && path === "/api/action") {
        if (!String(req.headers["content-type"]).startsWith("application/json")) return send(res, 415, "expected JSON\n");
        const { action, name } = JSON.parse(await readBody(req));
        const list = typeof action === "string" && Object.hasOwn(NEEDS_NAME, action) ? NEEDS_NAME[action] : undefined;
        if (!list && action !== "rewire") return send(res, 400, "unknown action\n");
        if (list) {
          const names = (await readState())[list].map((e) => e.name);
          if (typeof name !== "string" || !names.includes(name)) return send(res, 400, "unknown name\n");
        }
        // One at a time: the skills lockfile and rule files are not safe to write concurrently.
        if (busy) return send(res, 409, "another action is running\n");
        busy = true;
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/x-ndjson" });
        const args = list ? [action, name, "--yes"] : ["rewire", "--yes"];
        res.write(JSON.stringify({ command: `hashstack ${args.join(" ")}` }) + "\n");
        const { code } = await runCli(args, (out) => res.write(JSON.stringify({ out }) + "\n"));
        busy = false;
        return res.end(JSON.stringify({ exit: code }) + "\n");
      }
      return send(res, 404, "not found\n");
    } catch (err) {
      busy = false;
      if (!res.headersSent) return send(res, 400, `${(err as Error).message}\n`);
      res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
  // The token rides in the fragment, which browsers never send to the server or in a Referer.
  const url = `http://127.0.0.1:${port}/#t=${token}`;
  if (!opts.quiet) console.log(`hashstack ui: ${url}\nCtrl+C to stop.`);
  if (opts.open) {
    const opener = process.platform === "darwin" ? "open" : process.platform === "linux" ? "xdg-open" : null;
    if (opener) spawn(opener, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  }
  return { server, url, token, port };
}
