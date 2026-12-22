# 02 The sync model as pure functions, with shared vectors ✅

**Unlocks:** every later slice agrees on what an item, a version, a clash, a
follow and a grant are, before any network exists.

**Seam:** `src/sync-model.ts` and `rust/src/sync/model.rs`. Pure, with no I/O:
- `itemsOf(home-state) -> Item[]`: `stack`, `rules`, `profile:<name>`,
  `deploy:<name>`, each with a canonical JSON body and a content hash. Fields
  that never sync are left out here, in one place (D8).
- `meet(mine, theirs) -> take | keep | same | clash(mine, theirs)`, the same
  for a hub and for two computers directly (D9, D17). `copyOf(record)` is
  the copy a computer holds, and `pick` ends a clash.
- `pending(device, followed, theirs, local) -> Change[]`: what a computer would
  receive, given its follows and directions.
- `allowed(grant, action) -> bool` and `grantOf(asked, limit)`: a grant is
  cut down to what the approver allows (D11, D12).

**Vectors:** `tests/fixtures/sync/*.json`, read by a TS test and a Rust test.
The cases are: a clean edit, a stale edit that clashes, both sides choosing
the same body (no clash), a follow with receive only, a send from a computer
without `send`, a grant asked beyond its limit, and an item a computer doesn't
follow.

**Playable:** `hashstack sync items --json` prints this computer's items and
hashes, with no network. It joins the parity soak's command list.

**Stays green:** every suite in the README.

**Delegated:** canonical JSON rules (as long as both languages hash the same
bytes), internal type names.

## Verdict (2026-12-21): done

- `src/sync-model.ts` and `rust/src/sync/model.rs` pass the same vectors
  (`tests/fixtures/sync/vectors.json`): `tests/sync-model.test.ts` and the
  `sync::model` cargo tests. The canonical text in the vectors was written
  by hand and hashed separately, so the vectors don't just echo the code.
- The two readers (`homeState` in `src/cli.ts`, `home_state` in
  `rust/src/cli/sync.rs`) strip rule files with the existing `withoutOurs`
  (D15, D16). `tests/sync-cli.test.ts` runs against both CLIs and checks
  that project folders, setup done and hashstack's own rule lines don't
  change a hash.
- `sync items` joined the parity soak (`tests/rust-parity.test.ts`).
- The one canonical JSON function now lives in `src/store.ts` and
  `rust/src/store.rs`, shared with the panel's request hashes.
- 2026-12-22: versions became counts per computer (D17), before anything
  stored one, so there is nothing to migrate.
- `meet`, `pending` and the grant functions have no caller yet, so the Rust
  module allows dead code until slice 06 lands (stated at the top of the
  file).
