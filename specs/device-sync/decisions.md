# Device sync decisions

| # | Decision | From |
|---|---|---|
| D1 | Sync a setup across computers | User, 2026-12-21 |
| D2 | Sync is granular and controlled: each computer chooses which items it follows, and which profiles | User, 2026-12-21: "certain devices sync this, certain profiles etc" |
| D3 | Without the optional relay add-on, sync runs on the local network or over Tailscale, not through git | User, 2026-12-21: "I was thinking local, or secure over tailscale" |
| D4 | Follow the patterns the user's other apps use without that add-on. usagestat's remote hub is the model: a code that works once, a pinned self-signed certificate, a token the joining computer makes and the hub stores as a hash, an ordered list of addresses | User asked; research of 2026-12-21 |
| D5 | Clashing edits keep both versions, and a person picks one. Nothing is merged silently | User, 2026-12-21: "yes" |
| D6 | Management permissions, including managing computers that aren't yours, opt-in and needing approval | User, 2026-12-21: "add management permissions and allow managing more devices than just your own but make it be opt in/needing auth" |
| D7 | Deploy profiles can sync, as an item a computer opts into. They hold secret references, never values | User, 2026-12-21: "nah this would be nice to have" (reversing my "never sync") |
| D8 | Project folders, backups, install records, the disabled store, Claude's settings and sign-in files never sync | Proposed |
| D9 | A hub model: one computer, or a hub-only server, holds the shared copy, and the others only make outgoing calls | *Provisional.* Copied from usagestat. The alternative, every computer listening, opens a port on every laptop |
| D10 | Received changes wait for a yes with a preview. Applying by itself is opt-in, per computer and per item | Proposed; the user didn't object |
| D11 | Scopes are `receive`, `send` and `manage`. They only shrink, and raising one needs a new code | *Provisional* |
| D12 | A manage grant over someone else's computer is confirmed on that computer by its owner, is shown there, logs each change, and can be dropped locally at any time | *Provisional.* "Needing auth" read as the owner's approval at the machine, since there are no accounts without the add-on |
| D13 | Both CLIs implement sync, with the same tests (TypeScript stays the reference) | Slice 01, 2026-12-21: a hand-built P-256 certificate works on Node 22.20, 24, 26, Bun and Rust, pinned both ways |
| D14 | The public spec doesn't name the relay add-on or the user's private apps | Standing rule: hashstack is public |
| D15 | The `rules` item holds your personal rules and each rule file's own lines. hashstack's own lines (the core and overlay imports, the marked block) are left out, because they name this computer's paths, and each computer writes them itself. Any line shaped like a core import (`@<folder>/core/AGENTS.md`) is left out too, even another copy's, so a bundled app and a checkout on one computer agree | *Provisional*, slice 02. The alternative, syncing whole files, would carry one computer's paths to the others |
| D16 | An item's hash is the sha256 of its body as canonical JSON (keys sorted), with `connected` and `disabled` sorted, since they are sets. A rule file with no lines of its own counts as absent | Slice 02, so two computers that differ only in order or in hashstack's own lines agree |
