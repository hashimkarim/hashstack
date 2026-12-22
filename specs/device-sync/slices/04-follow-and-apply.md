# 04 Follow, send, receive, preview, apply, clashes

**Unlocks:** the feature itself, from the command line.

**Commands**
- `hashstack sync follow <item> [--receive|--send|--both]` and `sync unfollow <item>`.
- `hashstack sync` with no arguments: talks to the computers it's paired with and shows pending
  changes with the same preview as `stack apply`.
- `hashstack sync apply [<item>] [--yes]`.
- `hashstack sync auto <item> on|off`: per item, on this computer only (D10).
- `hashstack sync clashes` and `sync keep <item> mine|theirs`.

**Contract**
- A computer records its new version before it sends it, so a lost answer
  never gives one version two bodies.
- The one `rules` item becomes one item per chunk of a rule file (D15a,
  D15b), in the model, its vectors and `sync items`, before anything follows
  it. A saved profile's rule files stay whole, inside its own item.
- Sending happens after a command that changed a followed item with send
  on, and on `hashstack sync`. If the hub can't be reached, the change waits
  locally and goes next time. Nothing fails because the hub is down.
- Received changes apply through the existing apply path. A profile item
  updates the saved profile. It's put in place only if that profile is the
  active one, and then with the usual backup.
- A clash keeps both bodies on every computer that saw it until someone
  picks (D5). The pick then replaces both everywhere.

**Playable:** two HOMEs: turn a category on in one, run `hashstack sync` in
the other, see the preview, apply it. Then edit both at once and resolve the
clash.

**Tests:** receive-only never sends; send-only never applies; auto-apply off
by default; an unreachable hub leaves the local setup untouched and queues the
send; a clash never merges; Claude's settings are never written.

**Delegated:** when exactly to send after a command (end of `main()` like
`stampLive`, or a separate step), how long the hub keeps history (at least
the last 20 versions per item).
