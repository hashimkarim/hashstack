import { X509Certificate, createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { makeIdentity } from "./cert.ts";
const id = makeIdentity();
const x = new X509Certificate(id.certPem);
console.log(process.version ?? "", x.subject, x.validTo, x.subjectAltName, "selfVerify:", x.verify(x.publicKey), "pinOK:", createHash("sha256").update(x.raw).digest("hex") === id.pin);
if (process.argv[2]) writeFileSync(process.argv[2], id.certPem);
