# 03 Hub, pairing and networks

**Unlocks:** two computers trust each other and can talk, over the LAN or the
tailnet, with no outside server.

**Commands** (both CLIs, wording in specs/panel/words.md first):
- `hashstack sync hub [--hub-only]`: accepts connections, in the foreground.
  Any computer may run it, not only one per group (D9). Running it
  as a service is documented per OS, not built in.
- `hashstack sync pair [--may receive,send,manage] [--name N]`: prints the code.
- `hashstack sync join <code>`, `hashstack sync devices`, `hashstack sync remove <device>`.
- `hashstack sync networks [lan] [tailscale] [--address A]...`: chooses where
  the hub listens. The default is `lan tailscale`.

**Contract**
- A computer can be paired with more than one other. What they exchange is
  the same whether or not one of them is a hub.
- Each computer counts its edits under a random ID made at its first `pair`
  or `join`. If another computer shows a higher count under that ID than its
  own record has, the record is an old one (a restored disk, say), so it
  takes a new ID before it sends anything. Otherwise its next edits would
  look old and be ignored.
- Code: `hashstack-pair:` + base64url of `{v, secret, pin, addresses, may}`.
  It works once, for 10 minutes.
- Addresses: found by routing towards a public address and towards
  `100.100.100.100` (only 100.64.0.0/10 counts as Tailscale), never by
  listing interfaces. Clients try the last address that worked first, then
  the rest, 3 s each.
- The hub binds only to the allowed addresses. Its routes are only `/v1/sync/`.
- The joining computer makes its own token, and the hub keeps only its
  SHA-256. A computer's ID is separate from its token.
- The port opens at the first `pair` and closes when no computer or code is
  left.
- Files go under `~/.config/hashstack/sync/`, with mode 600 for anything
  holding a token or key.

**Playable:** two HOMEs on one computer, the hub on 127.0.0.1 (`--address`).
Then two real computers over the tailnet, cleaned up afterwards.

**Tests:** a wrong pin sends nothing; a used code and an expired code are
refused; joining again after a lost answer works; two computers sync directly with no hub; a restored record takes a new ID; a removed computer is
refused at once; a hub with no codes or computers has no open port.

**Blast radius:** this is the first network listener in hashstack. If it's
wrong, a computer on the same network could reach it. Hence the pin, tokens,
the bind list, and the review in slice 10 before any release.

**Delegated:** the default port (not 6738 or 6739, which usagestat uses),
file names, log wording.
