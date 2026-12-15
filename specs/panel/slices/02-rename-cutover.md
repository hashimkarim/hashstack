# 02: Hard rename cutover

Serial and atomic: nothing else runs while it is open. Depends on 01.
Unblocks 03a, 03b, 04, 05a1, 05a2, 05a3, 07a, 08, G0.

## Contract unlocked

Every surface speaks [words.md](../words.md). One vocabulary owner exists,
and a test fails on any old word.

## API seam

- `src/words.ts` (new): every label, per data.md "Labels". Pure: no
  imports.
- `scripts/words.ts` (new): renders `desktop/gpui/src/words.rs` from
  `src/words.ts`. gpui's `agent_label`, `rules_label`, `verb`,
  `state_label` and `confirm_text` use it; their hand-kept strings go.
- `src/contract.ts`: renamed values and keys per words.md, plus the
  sibling labels (`rulesLabel`, `label` on agents and conflicts).
- Commands per words.md "CLI commands": `disable`, `enable`, `remove`,
  `plugin enable|disable`, `stack manage`, `stack enable|disable`,
  `connector on|off`, `rules refresh`, `rules setup`, `health` (today's
  doctor output, renamed; the JSON comes in 07a), `skills
  --disabled|--updates|--duplicates`. The old names fall through to the
  usage text with exit 1.
- On disk per words.md: `disabled/` store, config `version: 3` with
  `disabled` and `ownMix`, stack profile `version: 2`,
  `stack/profiles/minimal.json` rewritten. `stack-config.ts` `notice()`
  wording covers "older than version 3".
- Code names per words.md "Code names": `git mv src/park.ts
  src/disable.ts`, `git mv tests/park.test.ts tests/disable.test.ts`, and
  every identifier listed.
- `web/src` labels come from `src/words.ts` (import as a module: it is
  pure); `AGENT_NAMES` and `RULES_TEXT` are deleted.
- README.md (repo root) command list and help text in `src/cli.ts` `USAGE`.
- Goldens regenerated (`HASHSTACK_UPDATE_GOLDEN=1`), then reviewed as a
  diff: only renames, no other change.

## What the human can run or see

`node src/cli.ts --help` and `node src/cli.ts skills --disabled` in a demo
HOME; the old panel with new words (`node tests/panel-fixture.ts populated
--serve`). Behaviour is unchanged.

## Verification

- New: `tests/words.test.ts` "no old word in source" scanning the paths
  in words.md "Code names" with the old words as its own fixture
  (`park`, `parked`, `parking`, `unpark`, `rewire`, `wired`, `doctor`,
  `drifted`, `adopt`, `managed-unselected`, `parkRefused`,
  `deleteRefused`, `--dupes`, `--behind`, `"custom"`, `Gemini CLI`,
  `Antigravity` as an agent label).
- New: `tests/words.test.ts` "every old command prints the usage and
  exits 1".
- New: `tests/words.test.ts` "a version 2 config reads as empty with the
  notice" and "a version 1 stack profile is refused with 'save it again'".
- New: CI step in the `desktop` job or `test` job: `node scripts/words.ts
  && git diff --exit-code desktop/gpui/src/words.rs`.
- gpui: `words_and_commands_match_the_web_panel` now asserts against the
  generated words; `confirm_text` no longer contains "parked".
- Tauri e2e: rename `#skill-park`/`#skill-unpark` and the button text it
  matches; the shell rewrite is W1a's.
- Every existing test, renamed, passes: `tests/disable.test.ts`
  "a folder skill disables with its links and lockfile entry, stays
  disabled through update, and enables byte for byte", and the rest.

## Delegated decisions

- Order of edits inside the slice; whether to land it as one commit or a
  short stack that only goes green together (it lands together either
  way).
- Wording of help lines, as long as every term is from words.md.

## Must stay green

All standing gates, with the goldens' only diff being renames. Firewalls:
`BACKED_UP` unchanged; never `skills remove`; plugins only through
`claude plugin`.

## Feedback that would change it

A veto at H1 changes words.md first; this slice follows the table. A
rename that the forbidden-words test can't express (a word that is also
ordinary English in some file) is narrowed in the test's fixture with a
comment, never by skipping a file.
