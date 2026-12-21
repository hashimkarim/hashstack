# Device sync: one setup across your computers, chosen item by item

Keep hashstack setups in step across computers on your own network or your
tailnet, with no account and no outside server. Each computer chooses what it
follows (the stack, a profile, the rule files) and in which direction. A
change from elsewhere waits for a yes and a preview before it applies. With
permission, and only if the other side opts in, you can also manage computers
that aren't yours.

Not to be confused with [live-sync](../live-sync.md), which tells running
agent sessions on *one* computer that their skills changed.

## Next Agent Prompt

**Status, 2026-12-21:** slices 01 and 02 are done. The TypeScript CLI can
host a hub with no dependencies (verdict in [01](slices/01-tls-spike.md)),
so D13 stands. Both CLIs share a pure sync model held to one set of vectors,
and `hashstack sync items` prints what a computer can sync
([02](slices/02-sync-model.md)). The decisions marked *provisional* in
[decisions.md](decisions.md) are open for the user to change.

**Next pickup:** [slice 03](slices/03-hub-and-pairing.md), the hub, pairing
and networks. Start from the spike's code in `assets/tls-spike/` and its
caveats (connect, check the pin, then send; never rely on `https.request`
ordering). Pairing tokens are credentials, so nothing from 03 on ships
before the security review in slice 10.

**Warnings**
- hashstack is public. Never name the user's private projects in this
  folder (run the private-name grep before every commit). The optional
  relay add-on stays unnamed here until it is public.
- Pairing tokens are credentials. Nothing from slice 03 on ships in a
  release before the security review in [slice 10](slices/10-security-review.md).
- Sync never writes `~/.claude/settings.json` (only `hook install` and
  `hook uninstall` may) and never carries anything outside the profile
  allowlist (`BACKED_UP` in `src/profiles.ts`, unchanged).
- Every command exists in both CLIs. Sync tests live in `tests/` and run
  against TypeScript and, with `HASHSTACK_TEST_BIN`, against Rust
  ([rust-cli](../rust-cli/README.md)).

**TODO**
- [x] 01 TLS spike, verdict for a TypeScript hub → [01](slices/01-tls-spike.md)
- [x] 02 the sync model as pure functions plus shared vectors → [02](slices/02-sync-model.md)
- [ ] 03 hub, pairing, networks → [03](slices/03-hub-and-pairing.md)
- [ ] 04 follow, send, receive, preview, apply, conflicts → [04](slices/04-follow-and-apply.md)
- [ ] 05 Sync page in the web panel and native app → [05](slices/05-sync-page.md)
- [ ] 06 permissions: scopes, managers → [06](slices/06-permissions.md)
- [ ] 07 managing other people's computers, opt-in → [07](slices/07-other-peoples-devices.md)
- [ ] 08 local exceptions → [08](slices/08-local-exceptions.md)
- [ ] 09 deploy profiles as an opt-in item; `hashstack://` join links → [09](slices/09-deploy-and-links.md)
- [ ] 10 security review, then release → [10](slices/10-security-review.md)

Update this section before you end your pass.

## How it works

- **The hub is the computer the others reach.** It might be your desktop,
  or a home server running in hub-only mode. It keeps the shared copy of
  every item and a short history. Other computers only make outgoing
  calls, so laptops open no port. The hub's port stays closed until the
  first `hashstack sync pair`, and it closes again when no computer or code
  is left. One hub per sync group.
- **Networks.** The hub listens only on the networks you allow: `lan` (the
  address on the default route), `tailscale` (its 100.64.0.0/10 address)
  and any addresses you add. An address is a way to reach the hub. It
  never proves who someone is: TLS with a pinned certificate and a token
  do that, on the tailnet too.
- **Pairing.** `hashstack sync pair` on the hub prints a code that works
  once, for 10 minutes. It holds the hub's addresses, its certificate pin,
  a secret, and the most the joining computer may do. `hashstack sync join
  <code>` on the other computer checks the pin before it sends anything.
  Then it sends a token it made itself, which the hub stores only as a
  hash. Running a join again after an answer was lost does no harm. This
  is the pattern usagestat's remote hub proved (public:
  `usagestat/crates/usagestat-core/src/hub/{pairing,address,link}.rs`).
  hashstack copies the pattern, not a dependency.
- **Items are what syncs:** `stack` (categories, connected apps, plugin
  switches), `rules` (the three rule files in place), `profile:<name>` (a
  saved profile's choices and rule files) and, if you opt in,
  `deploy:<name>` (a deploy target, which holds secret references only).
  Never synced: project folders, backups, install records, the disabled
  store, `live.json`, Claude's settings, sign-in files.
- **Each computer follows items, in a direction:** receive, send, or both.
  The default for a new computer is to follow nothing until you choose.
- **Nothing applies silently.** A received change waits as *pending*.
  `hashstack sync` shows it, the same preview `stack apply` gives,
  and applies it after a yes. Per computer, and per item, you may turn on
  applying by itself.
- **Clashes.** Every edit names the version it started from. If the hub has
  moved on since, nothing is merged: both versions are kept and you pick
  one, on any computer that follows the item.
- **Permissions are named scopes that only shrink:** `receive`, `send`,
  `manage`. A grant is what was asked for, cut down to what the code allows.
  Raising a grant needs a new code. Lowering one never asks. `manage` lets
  a computer change what others follow and send them changes. Those changes
  still wait for a yes on the receiving computer unless it chose
  otherwise.
- **Other people's computers.** You can manage a computer that belongs to
  someone else only if its owner opts in on that computer. The owner
  accepts a manage grant from a code you gave them, and confirms it there,
  never remotely. That computer shows who manages it and what they may do,
  and keeps a record of every change they sent. Leaving always works,
  locally, even if the hub is down.
- **Later, a second way to connect.** An optional relay add-on, for when
  computers can't reach each other directly, may follow once it is public.
  It must stay optional: sync works fully without it, and removing it
  breaks nothing.

## Slice graph

```
01 TLS spike ─► 03 hub + pairing ─┐
02 sync model (pure) ─────────────┴─► 04 follow/apply ─► 05 Sync page ─┬─► 06 permissions ─► 07 others' computers
                                                                       ├─► 08 local exceptions
                                                                       └─► 09 deploy items, join links
                                      03..09 ─► 10 security review ─► release
```

01 and 02 can run in parallel. 08 and 09 don't depend on 06 or 07.

## Contracts that stay green

- `node --test "tests/*.test.ts"` and the same with `HASHSTACK_TEST_BIN`.
- `cd rust && cargo test --locked`; `cd desktop/gpui && cargo test --locked`.
- The parity soak in `tests/rust-parity.test.ts`. Sync commands join its
  command list once they run without a network, from slice 02 on.
- Without a single `sync` command run, hashstack behaves exactly as today:
  no port, no new files, no network.

## Visual work

Slices 05, 07 and 08 change what the panel and native app show. Each runs
the screenshot harness, compares against the page before it with
compare-screenshots, and ends with an unprimed screenshot-critique.
