# 01 TLS spike: can the TypeScript CLI run a hub with no dependencies?

**Question:** hashstack's TypeScript CLI has no runtime dependencies, and Node
can't create an X.509 certificate. Can it serve HTTPS with a self-signed
certificate it makes itself, which a Rust client pins, and the other way round?

**Seam:** `src/sync/cert.ts` and `rust/src/sync/cert.rs` (names delegated):
`makeIdentity() -> {keyPem, certPem, pin}`, where `pin` = SHA-256 of the certificate's DER.

**Try in this order**
1. A self-signed ECDSA P-256 certificate built by hand in DER (a few fixed
   ASN.1 templates around `crypto.sign`), served by `node:https`.
2. If 1 fails on any supported Node (22.20, 24, 26) or in Bun: TLS-PSK.
3. If both fail: the hub runs only in Rust and the TypeScript CLI is a client
   only. Record that as the verdict. It changes D13 and needs the user's word.

**Run it:** a script in the scratchpad (not committed) that starts each hub and
calls it from each client: TS↔TS, TS↔Rust, Rust↔TS, Rust↔Rust. Each client
checks the pin before it sends anything, and a wrong pin must fail before any
byte of the request leaves.

**Verdict:** write it at the bottom of this file, with the commands and
versions. Slice 03 starts from it.

**Delegated:** key type (P-256 or Ed25519, whichever all runtimes take),
certificate lifetime, file layout.

**Feedback that changes it:** the user dropping the "both CLIs" rule (D13).
