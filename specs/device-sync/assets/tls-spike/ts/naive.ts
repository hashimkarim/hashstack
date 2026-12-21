// Negative control: the naive shape (https.request + pin check on secureConnect). The request is queued before the check.
import https from "node:https";
import { createHash } from "node:crypto";
import type { TLSSocket } from "node:tls";
const [port, pin, ver] = [Number(process.argv[2]), process.argv[3]!, process.argv[4]];
const v = ver === "1.2" ? "TLSv1.2" : "TLSv1.3";
const req = https.request({ host: "127.0.0.1", port, path: "/ping", rejectUnauthorized: false, minVersion: v, maxVersion: v });
req.on("socket", (s) => s.once("secureConnect", () => {
  const got = createHash("sha256").update((s as TLSSocket).getPeerCertificate().raw).digest("hex");
  if (got !== pin) { console.log("PIN_MISMATCH"); req.destroy(); process.exitCode = 2; }
}));
req.on("response", (r) => { r.resume(); r.on("end", () => console.log("OK")); });
req.on("error", () => {});
req.end();
