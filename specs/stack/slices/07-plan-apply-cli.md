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

## Outcome

Built as specified, beside the bundle model. Tests run against the shipped
`stack/manifest.json`; synthetic stand-ins for `anthropics/skills`,
`heydamir/unslop` and `nexu-io/open-design` sit in
`tests/fixtures/stack/sources/`, so the "Human can run" steps are the
end-to-end test.

**Kill test:** the simple model holds. A process killed between a move and
its record update is finished by the next apply, with one copy of every
skill. Two gaps had to close for it, and both closed within the simple model:
- An install is recorded before the skills CLI runs (see data.md, "Install
  record"). Without that, a kill after the folder landed left it "present,
  not managed" forever.
- The planner reads each park's status from the park store (`parkStatus`),
  so a park that stopped after its move (with a link and a lockfile entry
  left behind) is parked again.

The dead process's `writer.lock` is reported, as designed. The rerun works
once it is deleted.

Calls where the slice was silent (for decisions.md):
- **The install op carries `refs`** next to `names`. The record is keyed by
  SkillRef, and the adapter shouldn't re-read the manifest. data.md is
  updated.
- **A drifted folder key:** park and unpark drop the parked copy when the two
  copies are identical, and refuse when they differ. The planner turns
  "differ" into a warning, so the rest of the apply runs. data.md is updated.
- **Nothing is installed over a live skill of the same folder name in any
  global root**, not only `~/.agents/skills`. The skills CLI writes links
  into agents' folders too.
- **A folder held by a different ref's park blocks the install.** So does
  the second of two picks that install into one folder. Each gives a warning.
- **`stack adopt <id>`** takes the id `hashstack skills` prints (or
  `agents:<folder>`). It needs the skill's skills-lockfile entry: the entry's
  repo picks the offer, and its commit is recorded. Without an entry, adopt
  refuses.
- **What may be parked:** managed skills nobody selects, config `parked`,
  and every park already in the store.
- **A key in config `parked` wins over a selection**, with a warning. The
  CLI's `park` doesn't write config `parked` (the explorer and profiles own
  that, slices 09 and 11), so a `hashstack park` of a selected skill is
  undone by the next `stack apply`.
- **Same-folder swap:** two refs that share a folder can't be swapped by
  apply. The unselected one is parked, and its park then blocks the other's
  install until it is deleted. Slice 10 should keep this in mind.
- **A moved pin doesn't reinstall a live managed skill.** That is slice 12.
- **`hashstack skills` and `park <id>` now see the configured project
  folders** (checked by `checkProjectDir`), so project keys work from the
  CLI.
- **`plugin on|off` records into config `plugins`.** `stack apply` switches a
  plugin back when Claude's state drifts. Plugin steps are planned only where
  Claude's list was asked for: `status` doesn't start `claude`, so its plan
  preview has no plugin steps.
- **Manual sources:** set and pick print a manual step only when a manual
  source's selection changes, so `stack apply` doesn't repeat it.
- **`rules` isn't in the `Op` type yet.** Profiles add it (slice 11).
- **Declining isn't an error:** exit code 0, as for `park`.
- **`stack/` ships** in `package.json` `files` and the Tauri and gpui
  resources, because `status --json` now reads the manifest. The cli test's
  package-layout copy follows `package.json` `files`.
- **An unreadable park `meta.json`, or one whose key has the wrong shape,** is reported by `status`, `stack` and
  `status --json` (`stack.notices`) and otherwise ignored.
- **Config projects that fail `checkProjectDir`** are skipped with a notice.
  No command adds projects yet (Try, slice 10).
