# 02 The sync model as pure functions, with shared vectors

**Unlocks:** every later slice agrees on what an item, a version, a clash, a
follow and a grant are, before any network exists.

**Seam:** `src/sync/model.ts` and `rust/src/sync/model.rs`. Pure, with no I/O:
- `itemsOf(home-state) -> Item[]`: `stack`, `rules`, `profile:<name>`,
  `deploy:<name>`, each with a canonical JSON body and a content hash. Fields
  that never sync are left out here, in one place (D8).
- `edit(item, baseVersion, hubState) -> accepted(version) | clash(theirs, mine)`.
- `pending(followed, hubState, localState) -> Change[]`: what a computer would
  receive, given its follows and directions.
- `allowed(grant, action) -> bool` and `grantOf(asked, codeLimit)`: scopes only
  shrink (D11).

**Vectors:** `tests/fixtures/sync/*.json`, read by a TS test and a Rust test.
The cases are: a clean edit, a stale edit that clashes, both sides choosing
the same body (no clash), a follow with receive only, a send from a computer
without `send`, a grant asked beyond its code, and an item a computer doesn't
follow.

**Playable:** `hashstack sync items --json` prints this computer's items and
hashes, with no network. It joins the parity soak's command list.

**Stays green:** every suite in the README.

**Delegated:** canonical JSON rules (as long as both languages hash the same
bytes), internal type names.
