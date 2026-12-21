// node:https hub. Logs, per connection, the decrypted application bytes it received.
import https from "node:https";
import type { TLSSocket } from "node:tls";
import { makeIdentity } from "./cert.ts";
const v = process.argv[2] === "1.2" ? "TLSv1.2" : "TLSv1.3";
const id = makeIdentity();
const server = https.createServer({ key: id.keyPem, cert: id.certPem, minVersion: v, maxVersion: v }, (req, res) => {
  res.setHeader("connection", "close");
  res.end(`ok ${req.method} ${req.url}`);
});
server.on("secureConnection", (s: TLSSocket) => {
  let bytes = 0;
  s.on("data", (c: Buffer) => { bytes += c.length; });
  s.on("close", () => console.log(JSON.stringify({ event: "closed", appBytes: bytes })));
});
server.on("tlsClientError", (e: Error) => console.log(JSON.stringify({ event: "closed", appBytes: 0, tlsError: e.message })));
server.listen(0, "127.0.0.1", () => {
  const a = server.address();
  console.log(JSON.stringify({ port: typeof a === "object" && a ? a.port : 0, pin: id.pin }));
});
