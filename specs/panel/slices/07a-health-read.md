# 07a: Health read and the attention list (local facts)

Split from the canonical 07 into the health seam with local facts (07a),
needs met (07b, its own module) and Claude plugin facts (07c, the only
part that starts `claude`). Depends on 02. Unblocks 07b, 07c, W1b, G1.

## Contract unlocked

`hashstack health --json` answers "what needs me?" with one fix per item,
without slowing `status`.

## API seam

- `src/health.ts` (new): `health(read, deps): Health` per
  [data.md](../data.md). Pure over a read plus ports (`Runner`, plugin
  port, needs), so tests inject fakes.
- Attention kinds in this slice: `unfinishedApply`, `rulesNotSetUp`,
  `reenabledByPlugin` (from rows already marked `reenabled`),
  `updateAvailable`, `testedVersionMoved`, `brokenLink`, `configNotice`.
  `needMissing` arrives in 07b and `pluginConflict` in 07c; the JSON
  shape is fixed now, so W1b renders whatever kinds exist.
- Each `Attention.title`/`detail` comes from a `src/words.ts` template;
  each `fix` names an `ActionId` from `src/actions.ts` with its body, or a
  docs link.
- `checks[]` carries the old doctor lines (lockfile present, personal
  rules path, agents found).
- `src/cli.ts`: `health [--json]`; the text form prints the attention
  list, then the checks.
- `src/ui.ts`: `GET /api/health` runs `health --json`.

## What the human can run or see

`node src/cli.ts health` in the `interrupted` scenario lists "Apply didn't
finish: 2 steps left" with its fix; `--json` shows the same as data.

## Verification

- New: `tests/health.test.ts`, one test per kind: "an interrupted apply is
  one attention item whose fix is stack-apply", "an agent without rules
  set up …rules-refresh", "skills with updates are one item whose fix is
  skill-update-all", "a moved tested version is info with no fix", "a
  broken link's fix is skill-remove", "the config notice has no fix".
- New: "every fix names an action in ACTIONS".
- New: "health never fetches" (the fetch guard from 06 or a fetcher that
  throws).
- New: "status stays Claude-free" (fake `claude` logs any call; status
  makes none).
- Goldens: `health.json` in every scenario.

## Delegated decisions

Attention order within a severity; the exact template words (from
words.md terms).

## Must stay green

All standing gates.

## Feedback that would change it

If the human wants more than one fix per item, the contract changes in
data.md first (today: exactly one, by design).
