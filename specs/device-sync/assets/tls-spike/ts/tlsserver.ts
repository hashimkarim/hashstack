// Byte-logging hub on raw node:tls (minimal HTTP by hand), so every JS runtime is measured the same way.
import tls from "node:tls";
import { makeIdentity } from "./cert.ts";
const v = process.argv[2] === "1.2" ? "TLSv1.2" : "TLSv1.3";
const id = makeIdentity();
const server = tls.createServer({ key: id.keyPem, cert: id.certPem, minVersion: v, maxVersion: v }, (s) => {
  let got = Buffer.alloc(0);
  s.on("data", (c: Buffer) => {
    got = Buffer.concat([got, c]);
    if (got.includes("\r\n\r\n")) {
      const body = "ok " + got.toString().split("\r\n")[0]!.split(" ").slice(0, 2).join(" ");
      s.end(`HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
    }
  });
  s.on("error", () => {});
  s.on("close", () => console.log(JSON.stringify({ event: "closed", appBytes: got.length })));
});
server.on("tlsClientError", (e: Error) => console.log(JSON.stringify({ event: "closed", appBytes: 0, tlsError: e.message.split("\n")[0] })));
server.listen(0, "127.0.0.1", () => {
  const a = server.address();
  console.log(JSON.stringify({ port: typeof a === "object" && a ? a.port : 0, pin: id.pin }));
});
