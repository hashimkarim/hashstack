# 03a: Every write previews, and the server enforces it

Depends on 02. Parallel with 03b, 04, 05a*, 07a, 08, G0. Unblocks W3, W6a–e.

## Contract unlocked

User decision 5 at the seam: every writing action has a `--dry-run --json`
that prints `Steps` and changes nothing, and the server won't run an
action whose preview wasn't fetched.

## API seam

- `src/steps.ts` (new, one owner of step text): `Steps`, `Step`,
  `StepKind` per [data.md](../data.md). `toSteps(ops, origin)` replaces
  `preview()` in `src/stack-state.ts` and `describe`/`stepText` callers;
  non-plan writes (rule files, backup, deploy target, config flag,
  restore) build `Step`s here too. `lines` and `order` leave the JSON.
- `src/actions.ts` (new): `ACTIONS: Record<ActionId, ActionSpec>` per
  data.md, moved out of `planAction` in `src/ui.ts`. Each spec has
  `args`, a required `preview` and `destructive`.
- `src/ui.ts`: `/api/preview` runs `preview(body)` and records a hash of
  `(action, body)` for this server session; `/api/action` refuses (409)
  without a matching record.
- CLI: add `--dry-run --json` where missing: `backup`, `rules refresh`,
  `rules setup`, `profile split`, `profile save|new|remove`, `deploy add`
  (including the DEPLOY.md pointer line and rule refresh it causes),
  `deploy remove`, `init --done`, `agents install`, `skill update`,
  `remove`, `restore`, `stack manage`, `plugin update`, `projects add`.
- Old panel: the five actions that write without a confirm today
  (Back up now, deploy save, Setup "Back up and wire/merge" and "make
  profiles", Setup "Turn on N categories", setup-done) go through the
  existing confirm in `web/src/components/overlays.tsx`, which shows
  `steps`. No new component: the old shell is deleted by W1a, whose
  `confirm-steps.tsx` is the one owner of confirms after.
- `ACTIONS` covers the actions that exist when 03a lands; 04 and 08 add
  their own ids with previews (data.md "Actions").

## What the human can run or see

`node src/cli.ts backup --dry-run --json` (and every other action) prints
numbered steps; in the old panel every write asks first, including deploy
save, which now lists the rule refresh it causes.

## Verification

- New: `tests/actions.test.ts` "every action has a preview" (enumerates
  `ACTIONS`).
- New: `tests/actions.test.ts` "every preview leaves HOME byte-identical"
  (hash every file under a populated temp HOME before and after each
  preview; uses `tests/panel-fixture.ts`).
- New: `tests/actions.test.ts` "a preview prints exactly one Steps object
  and exits 0".
- New: `tests/ui.test.ts` "an action without a fetched preview is refused"
  and "a preview for another body doesn't unlock an action".
- Update: `tests/ui.test.ts` "a stack change is previewed by the CLI
  without saving, then runs as one command" reads `steps`, not `lines`.
- Goldens: `steps-*.json` per action in `populated`.

## Delegated decisions

- Step text wording, from words.md terms, kept short.
- Whether `preview` reuses `args` with flags appended or builds its own
  list, per action.
- The hash function for the preview record.

## Must stay green

All standing gates. The firewalls: previews never spawn `skills remove`,
never write `~/.claude/settings.json`; `tests/stack-isolation.test.ts`.

## Feedback that would change it

If a CLI write can't be previewed honestly (its effect depends on an
external tool's answer, as `agents install` does), its preview says what
will run, as a `run` step, rather than predicting the result.
