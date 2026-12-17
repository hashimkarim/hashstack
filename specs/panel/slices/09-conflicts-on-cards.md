# 09: Conflict indicators with fixes, on the data

Depends on 06 (descriptions before install), 07c (plugin facts) and 04
(each fix is an intent). Unblocks W2, W4b, G2a.

## Contract unlocked

Where the user is choosing, the data says: "These two can't both be on"
(same-folder pairs), "Similar to X" (before install too), "Installed
twice", and plugin conflicts, each with one fix (user decision 6).

## API seam

- `src/stack-state.ts`: `CardSkill.similar` (the one `Similar` shape that
  `SkillRow.similar` and `SkillDescription.similar` share, data.md) from
  the existing near-duplicate check (`NEAR` in `src/inventory.ts`) run
  over listing descriptions as well as disk rows; `CardSkill.installedTwice` from
  `SkillRow.duplicates`; `ConflictView` per [data.md](../data.md) with
  `label` and `fix`.
- One similarity owner: the near-duplicate function in
  `src/inventory.ts` gets an input type that both disk rows and listing
  entries satisfy; no second implementation.
- Pairs: `categories[].pairs` (exists) marks both rows; the fix is
  "keep this one" as a skill intent for the other.
- Plugin conflicts are never in `status` (D31): the clients merge
  `health.plugins.conflicts` (07c) after first paint, keyed by ref. Their
  one fix is to disable the plugin (a `plugin` intent, `on: false`), as
  mockup C2 shows.

## What the human can run or see

In the `conflicts` scenario, `node src/cli.ts status --json` shows each
indicator with its fix; `node src/cli.ts stack` prints them under the
category.

## Verification

- New: `tests/inventory.test.ts` "similar works over listing descriptions
  before install" and "the same function judges disk rows" (one owner).
- New: `tests/stack-cli.test.ts` "a same-folder pair marks both skills and
  offers keep-this-one", "installed twice lists both row ids".
- New: `tests/health.test.ts` "a plugin conflict carries a
  disable-the-plugin fix" (one `plugin` intent, `on: false`) and "status
  never lists a plugin conflict".
- Goldens: `status.json` in `conflicts`.

## Delegated decisions

Similarity threshold stays `NEAR`; wording of each label, from words.md.

## Must stay green

All standing gates; `tests/explorer.test.ts` duplicate tests.

## Feedback that would change it

If "Similar to X" is noisy on real listings, raise the threshold for
before-install only, recorded in the ledger.
