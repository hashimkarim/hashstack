# 04: Batch changes (the drawer's one seam)

Depends on 02. Parallel with 03a, 03b, 05a*, 08, G0. Unblocks 07c, 09,
W2, W3, W4b, W4c, G2b.

## Contract unlocked

A set of intents resolves in one read, one config write and one plan under
one writer lock, with numbered steps first. Enable all and Disable all are
source-level intents expanded in the CLI.

## API seam

- `src/changes.ts` (new): `Intent`, `Changes`, and the pure
  `intend(cfg, read, intents)` per [data.md](../data.md). It calls
  `selection.toggle` for skill and source intents, so same-folder pairs
  resolve exactly as single toggles do, and reports `kept`. `intend` owns
  every meaning check (unknown category, ref, source, connector, plugin
  or row id) and reports each in `refused`.
- `src/cli.ts`: `stack apply --changes <file|->` reads `Changes` (from a
  file or stdin) and checks only its JSON shape, then calls `intend` and
  either prints `Steps` (`--dry-run --json`) or saves the config and runs
  the plan (`--yes`). Without `--changes`, `stack apply` is unchanged.
- The preview's `Steps.intents` gives one plain label per intent, in the
  order sent (D40); W3 and G2b render it.
- `src/actions.ts`: `changes-apply` (body `{ intents }`, at most 500,
  validated shape-only; meaning is the CLI's).
- Every command that changes the config builds intents and goes through
  `intend` (D42): `stack set` (`choose`), `stack enable|disable <category>
  <refs…>` (renamed `pick`; `skill`), `disable|enable <id>` (`skill` for a
  chosen skill, else `disk`), `connector on|off` (`connector`), `plugin
  enable|disable` (`plugin`) and `init`'s category step (`choose`).
  `pickOne` and the per-command `changeStack` lambdas are deleted;
  `changeStack` takes intents only. One resolver.

## What the human can run or see

```
echo '{"version":1,"intents":[{"kind":"source","category":"design","source":"open-design","on":true}]}' \
  | node src/cli.ts stack apply --changes - --dry-run --json
```
prints numbered steps and, for a same-folder pair, which skill was kept.

## Verification

- New: `tests/changes.test.ts` "a batch is one config write and one plan"
  (counts writes through an injected writer and plan calls).
- New: "any refused intent refuses the batch with every reason, writing
  nothing" (temp HOME hash unchanged).
- New: "Enable all over a source with a same-folder pair keeps one and
  names it in kept".
- New: "Enable all over a source larger than 64 skills works" (fixture
  source with 170 listed skills; no ref list crosses the server).
- New: "an interrupted batch is finished by stack apply" (fail the plan
  midway with the fake runner, then `stack apply --dry-run` shows the rest).
- New: "a disk intent disables a skill Added by you and records it in
  config disabled".
- New: "each single-switch command previews the same Steps as its intent
  through --changes" (one case each for `stack set`, `stack enable`,
  `stack disable`, `disable <id>`, `enable <id>`, `connector on`,
  `connector off`, `plugin enable`, `plugin disable`).
- New: "an unknown category is refused by intend, not by the shape check"
  and "a changes preview labels every intent".
- New: `tests/ui.test.ts` "changes-apply previews then runs one command".
- Goldens: `steps-changes-*.json` in `populated` and `conflicts`.

## Delegated decisions

- Intent validation order and error wording.
- Whether `intend` returns a new config or a patch, as long as the CLI
  writes once.

## Must stay green

All standing gates; `tests/selection.test.ts`, `tests/plan.test.ts`,
`tests/stack-cli.test.ts` (renamed commands). Closed-spec invariants:
explorer-style actions keep categories consistent; a hand disable wins
over a selection, with a warning.

## Feedback that would change it

If the human wants Remove in the drawer after all (D6), it would become an
intent here; today it is not.
