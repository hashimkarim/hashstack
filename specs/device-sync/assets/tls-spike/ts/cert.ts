// Self-signed ECDSA P-256 certificate, built by hand in DER, node: built-ins only.
import { generateKeyPairSync, sign, createHash, randomBytes } from "node:crypto";

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const b: number[] = [];
  while (n > 0) { b.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | b.length, ...b]);
}
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const hex = (h: string) => Buffer.from(h, "hex");

const ECDSA_SHA256 = seq(hex("06082a8648ce3d040302")); // parameters absent
const NAME = seq(tlv(0x31, seq(hex("0603550403"), tlv(0x0c, Buffer.from("hashstack hub")))));

function utcTime(d: Date): Buffer {
  const s = d.toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"; // YYMMDDHHMMSSZ
  return tlv(0x17, Buffer.from(s));
}

export function makeIdentity(): { keyPem: string; certPem: string; pin: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x40; // positive, nonzero, minimal
  const san = seq(seq(hex("0603551d11"), tlv(0x04, seq(hex("87047f000001"), tlv(0x82, Buffer.from("localhost"))))));
  const tbs = seq(
    tlv(0xa0, hex("020102")),
    tlv(0x02, serial),
    ECDSA_SHA256,
    NAME,
    seq(utcTime(new Date(Date.now() - 86_400_000)), tlv(0x18, Buffer.from("99991231235959Z"))),
    NAME,
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, san),
  );
  const sig = sign("sha256", tbs, privateKey); // DER ECDSA-Sig-Value
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), sig));
  const b64 = der.toString("base64").replace(/.{64}/g, "$&\n");
  return {
    keyPem: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`.replace("\n\n", "\n"),
    pin: createHash("sha256").update(der).digest("hex"),
  };
}
