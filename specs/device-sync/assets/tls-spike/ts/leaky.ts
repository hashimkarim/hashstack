// Negative control for the measurement: writes the request before the pin check, so a wrong pin MUST show bytes at the server.
import tls from "node:tls";
import { createHash } from "node:crypto";
const [port, pin, ver] = [Number(process.argv[2]), process.argv[3]!, process.argv[4]];
const v = ver === "1.2" ? "TLSv1.2" : "TLSv1.3";
const s = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false, minVersion: v, maxVersion: v });
s.write("GET /ping HTTP/1.1\r\nHost: hub\r\nConnection: close\r\n\r\n");
s.on("error", () => {});
s.once("secureConnect", () => {
  const got = createHash("sha256").update(s.getPeerCertificate().raw).digest("hex");
  if (got !== pin) { console.log("PIN_MISMATCH (too late)"); setTimeout(() => s.destroy(), 200); process.exitCode = 2; return; }
  s.resume(); s.on("end", () => console.log("OK"));
});
