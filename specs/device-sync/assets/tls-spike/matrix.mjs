import { spawn, execFileSync } from "node:child_process";
import readline from "node:readline";
const S = import.meta.dirname;
const N22 = `${S}/runtimes/node-v22.20.0-linux-x64/bin/node`, N24 = `${process.env.HOME}/.nvm/versions/node/v24.14.1/bin/node`, N26 = "/home/linuxbrew/.linuxbrew/bin/node";
const BUN = `${process.env.HOME}/.bun/bin/bun`, RS = `${S}/rs/target/release/tls-spike`;
const rt = {
  node22: { srv: [N22, `${S}/ts/server.ts`], cli: [N22, `${S}/ts/client.ts`] },
  node24: { srv: [N24, `${S}/ts/server.ts`], cli: [N24, `${S}/ts/client.ts`] },
  node26: { srv: [N26, `${S}/ts/server.ts`], cli: [N26, `${S}/ts/client.ts`] },
  bun:    { srv: [BUN, `${S}/ts/server.ts`], cli: [BUN, `${S}/ts/client.ts`] },
  rust:   { srv: [RS, "server"], cli: [RS, "client"] },
};
// Each JS runtime also serves through node:https (the real hub shape) and through the raw node:tls byte logger.
for (const k of ["node22", "node24", "node26", "bun"]) rt[k + "-tls"] = { srv: [rt[k].srv[0], `${S}/ts/tlsserver.ts`] };
const clientsOf = Object.entries(rt).filter(([, v]) => v.cli);
const extraClients = {
  "naive-node26": [N26, `${S}/ts/naive.ts`], "naive-bun": [BUN, `${S}/ts/naive.ts`],
  "leaky-node26": [N26, `${S}/ts/leaky.ts`], "leaky-bun": [BUN, `${S}/ts/leaky.ts`],
};
const rows = []; let fail = 0;
for (const ver of ["1.2", "1.3"]) for (const [sname, s] of Object.entries(rt)) {
  const p = spawn(s.srv[0], [...s.srv.slice(1), ver], { stdio: ["ignore", "pipe", "inherit"] });
  const lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  const { port, pin } = JSON.parse((await lines.next()).value);
  const clients = { ...Object.fromEntries(clientsOf.map(([k, v]) => [k, v.cli])), ...extraClients };
  for (const [cname, c] of Object.entries(clients)) for (const right of [true, false]) {
    const usePin = right ? pin : pin.replace(/^./, (ch) => (ch === "0" ? "1" : "0"));
    let out; try { out = execFileSync(c[0], [...c.slice(1), String(port), usePin, ver], { encoding: "utf8", timeout: 10000 }).trim(); }
    catch (e) { out = (e.stdout || "").trim() || `EXIT ${e.status}`; }
    const log = JSON.parse((await Promise.race([lines.next(), new Promise((r) => setTimeout(() => r({ value: '{"appBytes":"none"}' }), 3000))])).value);
    const measured = !(sname === "bun"); // Bun's https server doesn't expose decrypted bytes to a secureConnection listener
    const ok = cname.startsWith("naive") ? true
      : cname.startsWith("leaky") ? (!measured || log.appBytes > 0) // the logger must see the leak
      : right ? out.startsWith("OK") && (!measured || log.appBytes > 0) : out.startsWith("PIN_MISMATCH") && (log.appBytes === 0 || log.appBytes === "none");
    if (!ok) fail++;
    rows.push(`${ok ? "PASS" : "FAIL"}  TLS${ver}  ${sname.padEnd(10)} <- ${cname.padEnd(13)} ${right ? "right" : "wrong"}-pin  client:"${out}"  server appBytes=${log.appBytes}${log.tlsError ? ` (${log.tlsError})` : ""}`);
  }
  p.kill();
}
console.log(rows.join("\n")); console.log(`failures: ${fail}`);
process.exit(fail ? 1 : 0);
