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

## Verdict

**Option 1 works. The TypeScript CLI can run the hub with no dependencies.**
A self-signed ECDSA P-256 certificate, built by hand in DER from
`crypto.generateKeyPairSync` and `crypto.sign`, is served by `node:https` on
every supported runtime. A pinning client in TypeScript or Rust accepts it,
and a wrong pin fails before any request byte leaves. TLS-PSK was not needed.
D13 stands.

Ran on 2026-12-21, Linux x86_64, bound to 127.0.0.1 only.

| Runtime | Version | Source |
|---|---|---|
| Node | v22.20.0 | the engines floor, official tarball (SHASUMS256 checked) unpacked in the scratchpad |
| Node | v24.14.1 | nvm |
| Node | v26.13.1 | Homebrew |
| Bun | 1.4.5 | |
| Rust | rustc 1.100.0, rustls 0.23.49 with aws-lc-rs 1.20.0 (the versions in `rust/Cargo.lock`) | |
| OpenSSL CLI | 4.1.0, used only for the `x509 -text` and `verify` checks | |

nvm's v20.20.0 is below the floor and was not tested.

**Matrix:** every pair passed in both directions, under TLS 1.2 and TLS 1.3
forced separately, with the right pin (got `200 ok`) and a wrong pin (got
`PIN_MISMATCH`, and the server logged 0 application bytes).

| Hub ↓ / client → | node22 | node24 | node26 | bun | rust |
|---|---|---|---|---|---|
| node22, node24, node26 (`node:https`) | ✓ | ✓ | ✓ | ✓ | ✓ |
| bun (`node:https`) | ✓ | ✓ | ✓ | ✓ | ✓ |
| node22, node24, node26, bun (raw `node:tls` byte logger) | ✓ | ✓ | ✓ | ✓ | ✓ |
| rust (rustls server) | ✓ | ✓ | ✓ | ✓ | ✓ |

That is 180 core cases, all passing. Run: `node $SPIKE/matrix.mjs`, which
printed `failures: 0`. The output is in `$SPIKE/matrix.out`.

**Key type:** ECDSA P-256 with ecdsa-with-SHA256. Every runtime accepted it,
so Ed25519 was not tried.

**Certificate layout:** the same layout in both builders.
- v3, a 16-byte positive random serial.
- Issuer = subject = `CN=hashstack hub`.
- notBefore is now − 1 day, as UTCTime. notAfter is `99991231235959Z`, as
  GeneralizedTime: RFC 5280's "no expiry", because the pin is the trust
  anchor and no client checks dates.
- The SPKI comes from `publicKey.export({type:'spki'})` in TypeScript, and
  from aws-lc-rs `as_der()` in Rust.
- One extension: a non-critical SAN for IP 127.0.0.1 and DNS `localhost`.
- Lifetime and SAN are delegated: slice 03 may drop the SAN, since nothing
  checks names.

**Checks on the DER itself:**
- `new crypto.X509Certificate(pem)` parses it and `x.verify(x.publicKey)` is
  true on all four JS runtimes.
- `openssl x509 -text` decodes it and `openssl verify -CAfile c.pem c.pem`
  returns OK.
- rustls's webpki parses it: the Rust client's signature check runs on it.

**Sizes, to carry into slice 03:**
- `ts/cert.ts` is 48 lines (the DER builder plus `makeIdentity`), with
  `node:crypto` only.
- `rs/src/cert.rs` is 68 lines, a port of the same builder on aws-lc-rs,
  sha2 and getrandom. It adds no new crate to `rust/Cargo.lock`: rustls and
  aws-lc-rs are already there through ureq, and only become direct
  dependencies. Checked in a copy of `rust/Cargo.toml` and `Cargo.lock`,
  adding these two lines:
  - `rustls = { version = "0.23", default-features = false, features = ["aws_lc_rs", "std", "tls12"] }`
  - `aws-lc-rs = { version = "1", default-features = false, features = ["aws-lc-sys"] }`

  The lock diff was two lines in hashstack's own dependency list and no new
  `[[package]]`.
- aws-lc-rs must have `default-features = false`. Its defaults pull in a
  second `untrusted` (0.7.1).
- rcgen is the alternative: `default-features = false` with
  `aws_lc_rs,pem` adds 8 crates (rcgen, yasna, pem, time, time-core,
  deranged, num-conv, powerfmt). The hand builder is smaller.
- The pinning clients:
  - TypeScript `client.ts` is 19 lines.
  - In Rust, the pin verifier is about 20 lines inside `main.rs`, which is 99
    lines including server and client.
- The `node:https` hub is 20 lines.

**How the pin is checked before any request byte:**
- **TypeScript client:**
  - `tls.connect({rejectUnauthorized: false})`, and nothing is written.
  - On `secureConnect`, compare SHA-256 of `getPeerCertificate().raw` with
    the pin.
  - On a mismatch, `destroy()`. On a match, hand the socket to
    `http.request({createConnection: () => sock})`.
  - This works the same on Node 22, 24, 26 and Bun.
- **Rust client:**
  - A custom `ServerCertVerifier` compares SHA-256 of the end-entity DER.
  - `verify_tls12_signature` and `verify_tls13_signature` delegate to
    rustls's real verification with the provider's algorithms.
  - The client drives `complete_io` until `!is_handshaking()` before it
    writes anything.
  - **A replayed certificate fails by construction, untested.** Because the
    signature checks delegate to rustls, a server that replays the pinned
    certificate without its key fails the handshake signature. No test
    exercised this.

**How that was proven:**
- Every hub logs the decrypted application bytes it received on each
  connection.
- **Positive control:** right pin gave more than 0 bytes (52 from the pinning
  clients).
- **Negative control:** `leaky.ts` writes the request right after
  `tls.connect`, before its pin check. With a wrong pin, every measured hub
  logged 52 bytes, so the logger does see leaked requests.
- **The real clients:** with a wrong pin they logged 0 on every measured hub.
  That covers all three Node hubs, the Rust hub, and all four raw-`node:tls`
  hubs, Bun's included.

**Caveats for slice 03**
- **Bun's `https` server is not measured.** It does not feed decrypted
  bytes to a `data` listener added on `secureConnection`. Its byte count is
  therefore marked "not measured", and the zero-bytes proof for Bun as hub
  comes from the raw `node:tls` hub running in Bun. Clients against Bun's
  `https` hub still got `200` with the right pin and `PIN_MISMATCH` with a
  wrong one.
- **A wrong-pin TypeScript client aborts after the handshake.** It finishes
  the TLS handshake first: the server sees "socket hang up" under TLS 1.3,
  and a completed handshake then a close under TLS 1.2. It sends no
  application data.
- **A wrong-pin Rust client aborts inside the handshake** with alert 40
  (handshake_failure).
- **The naive shape is not safe to rely on.** `naive.ts` is
  `https.request({rejectUnauthorized:false})` with the pin checked on
  `secureConnect`. It did not leak with a wrong pin: 0 bytes in 32 of 32
  measured cases, plus 4 on Bun's unmeasured `https` hub. Observed: the
  `secureConnect` listener destroyed the socket before the queued request
  went out. That rests on undocumented ordering, so slice 03 should use the
  explicit shape: connect, check, then request.
- **Not tested:** Windows and macOS, Node 20 (below the floor), Ed25519.

**Commands.** `$SPIKE` is the session scratchpad's `tls-spike/` folder. Nothing
was added to the repo.

```sh
# Node 22.20.0, the engines floor, unpacked locally, not installed
curl -fsSLO https://nodejs.org/dist/v22.20.0/node-v22.20.0-linux-x64.tar.xz   # SHASUMS256 checked
node --version; ~/.nvm/versions/node/v24.14.1/bin/node --version; bun --version; rustc --version
# DER sanity on each runtime, and openssl
for n in <node22> <node24> <node26> bun; do $n $SPIKE/ts/check.ts; done
openssl x509 -in sample.pem -noout -text; openssl verify -CAfile sample.pem sample.pem
# Rust: rustls =0.23.49 (aws_lc_rs, std, tls12), aws-lc-rs =1.20.0 (no default features, aws-lc-sys), sha2, getrandom
CARGO_TARGET_DIR=$SPIKE/rs/target cargo build --release --manifest-path $SPIKE/rs/Cargo.toml
# The matrix: 9 hub variants x 5 pinning clients + 4 control clients x TLS 1.2/1.3 x right/wrong pin
node $SPIKE/matrix.mjs     # -> failures: 0
# Lock delta for the hand builder, in a copy of rust/Cargo.toml and Cargo.lock with the two direct deps added
cargo tree --offline -e normal && diff <repo>/rust/Cargo.lock Cargo.lock   # only hashstack's own dep list grows
# rcgen dependency delta, in another copy
cargo add rcgen --no-default-features -F aws_lc_rs,pem && cargo tree -e normal
```
