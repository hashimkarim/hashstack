// Pinning client: TLS handshake first, compare SHA-256(cert DER) to the pin, and only then send HTTP.
import tls from "node:tls";
import http from "node:http";
import { createHash } from "node:crypto";
const [port, pin, ver] = [Number(process.argv[2]), process.argv[3]!, process.argv[4]];
const v = ver === "1.2" ? "TLSv1.2" : "TLSv1.3";
const sock = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false, minVersion: v, maxVersion: v });
sock.on("error", (e) => { console.log(`ERROR ${e.message}`); process.exitCode = 3; });
sock.once("secureConnect", () => {
  const got = createHash("sha256").update(sock.getPeerCertificate().raw).digest("hex");
  if (got !== pin) { console.log(`PIN_MISMATCH ${sock.getProtocol()}`); sock.destroy(); process.exitCode = 2; return; }
  const req = http.request({ createConnection: () => sock, path: "/ping", headers: { host: "hub" } }, (res) => {
    let body = ""; res.setEncoding("utf8");
    res.on("data", (d) => (body += d));
    res.on("end", () => { console.log(`OK ${sock.getProtocol()} ${res.statusCode} ${body}`); sock.end(); });
  });
  req.on("error", (e) => { console.log(`ERROR ${e.message}`); process.exitCode = 3; });
  req.end();
});
