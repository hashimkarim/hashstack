# 07 · Planner, executor and `stack` commands (added beside the old model)

## Contract unlocked
- The CLI can set presets, custom picks and Off, and `stack apply` makes the
  disk match.
- `status --json` carries `stack` next to the old `bundles`.

**This overlap is temporary. Slice 08 removes it, and no release tag may be
cut in between.**

## Seam
- `src/stack-config.ts`: `load(home)` and `save(home, cfg)`.
  - **During this slice only,** the old and new models share
    `config.json`. The new fields (`categories`, `showAll`, `parked`,
    `plugins`, `projects`, `version: 2`) sit beside the old `enabled`.
  - Today's `saveConfig` in `src/cli.ts` is changed to keep keys it doesn't
    know.
  - `stack-config` reads its fields whatever the version says.
  - Slice 08 deletes `enabled` and its readers, and turns on the rule that a
    file without `version: 2` reads as empty.
- `src/plan.ts`: `plan(desired, inventory, parked, installRecord) → { ops, warnings }`.
  It is pure; order and rules are in data.md. Only managed skills are parked.
  "Present, not managed" skills are left alone.
- `src/apply.ts`:
  - `apply(ops, adapters, {dryRun, stream})`: takes the writer lock, stops at
    the first failure, returns `{done, failed?, remaining}`.
  - Config is saved before apply.
- Commands:
  - `hashstack stack [--json]`
  - `stack set <cat> <preset|off> [--yes]`
  - `stack pick <cat> <ref>… --add|--drop [--yes]`
  - `stack apply [--dry-run] [--yes]`
  - `stack adopt <id>`

  Each mutator previews the plan and asks before acting, unless `--yes`.
- `status --json` adds `stack`. `update` also runs `stack apply` for categories
  that are set.

## Human can run
In a temp HOME with the fake CLI:
- `stack set design frontend-design-unslop`
- `stack pick design open-design:design-brief --add`, then `stack` shows
  Custom
- `stack set design off` parks both
- `stack set design frontend-design-unslop` unparks offline

## Verification
- `tests/plan.test.ts`, pure:
  - op order
  - unselect becomes park, never remove
  - unmanaged skills untouched
  - batching per repo, ref and scope
  - drift gives park
- `tests/stack-cli.test.ts`:
  - the end-to-end runs above
  - an injected failure mid-apply leaves config saved, a report naming
    what's left, and a rerun that converges
  - concurrent apply refused by the lock
  - no TTY and no `--yes` changes nothing
- Kill test: kill the process between a move and the record update. Rerunning
  converges, and one copy of every skill exists. If this fails, escalate to
  the journal alternative in the README.

## Delegated decisions
Preview wording and layout.

## Must stay green
The panel, gpui and e2e still use `bundles`; nothing user-visible changes yet.

## Feedback that would change this
None expected; this is plumbing.
