# 08: CLI gap commands

One seam (the CLI's command table) with several rows of the same kind, so
one slice. Depends on 02 and 03a (each write has a preview). Parallel with
04, 05a1 to 05b2 and 06. Unblocks 07a (its `updateAvailable` fix is
`skill-update-all`), W4b, W5, W6a–e.

## Contract unlocked

Every capability the new panel offers has a CLI command a person can type
(user decision 2: panel-only things get CLI equivalents).

## API seam: the table

| Command | New or extended | Why (inventory gap) | Notes |
|---|---|---|---|
| `projects remove <folder>` | new | project folders can be added, never removed | writer lock; preview; refuses a folder a disabled key still names, with the key |
| `projects --json` | extended | panel lists projects | |
| `profile show <name> [--json]` | new | can't see a profile before switching | rule files present, categories, connected, disabled, plugins |
| `backup list --json` | extended (`backup list` exists) | rule-file backups listed only as "latest" | id, created, files |
| `skill update --all` | new | no bulk update anywhere | updates every row with `updateAvailable`; preview lists each |
| `skills --search <text>` | new | search was panel only | names and descriptions, case-insensitive |
| `skills --sort tokens\|name` | new | sort was missing | |
| `skills --scope global\|<project>` | new | the folder filter was panel only | `--state <state>` already exists from 02 (D36); there is no `--disabled` |
| `GET /api/skills` in `src/ui.ts` | new | W4b's filters and W5's search need one route (D37) | runs `skills --json`, passing only `search`, `sort`, `state` and `scope` through as the CLI flags; no matching in the server or the page |
| `deploy show <name> --json` | extended (`deploy show` exists) | the rendered target was never shown in the panel | |
| `update --check [--json]` | new | "newer version" needs an explicit check (D22) | network through external tools only, via the `Runner`: `git ls-remote` for a clone, `npm view hashstack version` for an installed package; `src/fetch.ts`'s allowlist is not widened; nothing written |
| `profile new <name>` from current, without activating | exists | was CLI only | panel action in W6b only |
| `rules show core\|personal [--json]` | new | hashstack's rules and Your personal rules could not be viewed | `RulesText` in data.md; read-only; the panel's `/api/rules` and gpui run it |
| `status --json` `personalRules` | extended | the overlay path was in data but never shown | path, exists, bytes (data.md) |
| `update --dry-run --json` | extended | `hashstack-update` needs a preview like every action | steps: pull (clone only), rules refresh, stack apply |

Try with single refs already exists (`try <c> <ref…> --project`); its gap
is the panel control, owned by W6b (research F12).

## What the human can run or see

Each command above in a demo HOME; `--help` lists them in words.md terms.

## Verification

- New, in `tests/cli.test.ts` unless noted: "projects remove forgets the
  folder and its preview changes nothing", "projects remove refuses a
  folder a disabled key names", "profile show prints what a profile
  holds", "backup list --json lists every backup", "skill update --all
  updates every skill with an update and previews each", "skills --search
  matches names and descriptions", "skills --sort tokens orders by
  tokens", "skills --scope filters by folder", "deploy show --json returns
  the rendered target", "update --check writes nothing" (temp HOME hash).
- `tests/update.test.ts`: "update --check reports a newer commit for a
  clone" with a fake `git`; "update --dry-run --json lists its steps and
  writes nothing".
- `tests/cli.test.ts`: "rules show personal prints the file as text",
  "rules show refuses any other name".
- `tests/ui.test.ts`: "/api/skills passes only search, sort, state and
  scope to skills --json" and "/api/skills?search= returns what skills
  --search returns".
- This slice adds `projects-remove`, `skill-update-all` and
  `hashstack-update` to `src/actions.ts` with their previews.
- `tests/actions.test.ts` (from 03a) covers each new write's preview.

## Delegated decisions

Text output layout; JSON field names not in data.md, which must then be
added to data.md in the same change.

## Must stay green

All standing gates. `update --check` must not run in tests against the
network: fake `git` and a fetcher that refuses.

## Feedback that would change it

If a panel slice needs a command this table lacks, add the row here first,
then build it.
