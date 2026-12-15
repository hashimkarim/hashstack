# 01: Contract types and generated golden fixtures

No behaviour change. Depends on 00. Unblocks 02.

## Contract unlocked

One owner of every wire type, and goldens generated from the real CLI, so a
rename or shape change that misses a consumer fails a build instead of
shipping.

## API seam

- `src/contract.ts`: every type in [data.md](../data.md) that crosses the
  CLI boundary (`Status`, `CategoryView`, `CardSkill`, `SkillRow`, the
  current preview shape, plugin list rows, `compare` and `sources` JSON).
  In this slice it describes today's shapes with today's names; 02 renames
  them. It imports nothing from Node (research F4): no `NodeJS.*`, no
  `node:` imports, no import from `src/inventory.ts` or
  `src/stack-state.ts`. Those modules import their output types from
  `contract.ts`, not the reverse.
- `tests/panel-fixture.ts`: the one scenario producer. `build(scenario)`
  returns `{ home, env }` from `isolatedEnv()`/`fakeBin()`. Run as a
  script, `node tests/panel-fixture.ts <scenario> --serve` builds the HOME
  and starts `hashstack ui --no-open` under it, printing the URL: the
  playable demo every visual slice uses.
- Scenarios: `fresh`, `populated`, `conflicts`, `interrupted`, `offline`,
  `protected` (data.md "Golden fixtures").
- `tests/panel-contract.test.ts`: runs `status --json`, `skills --json`,
  `plugin list --json`, `compare … --json` and the existing `--dry-run
  --json` previews per scenario; compares to
  `tests/fixtures/panel/scenarios/<scenario>/*.json`; rewrites them with
  `HASHSTACK_UPDATE_GOLDEN=1`. Paths normalised to `~`, timestamps to a
  fixed value.
- `web/src/lib/hashstack.ts` drops its hand-copied types and imports them
  with `import type … from "../../../src/contract.ts"`.
- `desktop/gpui/tests/model.rs` parses the goldens with `include_str!`;
  `desktop/gpui/tests/fixtures/state.json` is deleted.

## What the human can run or see

`node tests/panel-fixture.ts populated --serve` opens today's panel on a
demo HOME. The goldens are readable JSON per scenario.

## Verification

- New: `tests/panel-contract.test.ts` "every scenario's outputs match the
  goldens", "a golden that differs names the file and the first differing
  path".
- New: `tests/contract.test.ts` "contract.ts and words.ts import nothing"
  (reads the files and asserts no `import` line other than `import type`
  from each other).
- `cd web && npx tsc -b` passes with the imported types.
- gpui: `parses_status_json` reads `scenarios/populated/status.json`; add
  `parses_every_scenario`.
- CI: add a golden freshness step to the `test` job
  (`HASHSTACK_UPDATE_GOLDEN=1 node --test tests/panel-contract.test.ts &&
  git diff --exit-code tests/fixtures/panel`).

## Delegated decisions

- File layout inside a scenario folder; helper names inside the producer.
- How timestamps and temp paths are normalised, as long as goldens are
  byte-stable across Node 22.20, 24 and 26.

## Must stay green

All standing gates. `tests/ui.test.ts` "state is the CLI's status --json".
No output byte changes except the goldens being added.

## Feedback that would change it

If gpui can't load a golden as-is (serde mismatch), the golden stays the
truth and `model.rs` changes; never hand-edit a golden.
