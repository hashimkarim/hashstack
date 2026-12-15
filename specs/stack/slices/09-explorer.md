# 09 · Explorer in the panel

## Contract unlocked
One place to see and manage every skill: search, filters, read SKILL.md,
duplicates, park and unpark, delete and restore, plugin on/off, drift.

## Seam
- **`web/src/components/explorer.tsx`, a new Skills tab:**
  - a table of `SkillRow`s: name, owner chip, readers (agent logos with
    confidence), tokens, state
  - search over name and description
  - filters for agent, owner kind, state (active, parked, drifted, modified)
    and duplicates only
  - the project scope from `config.projects`, with an "Add project folder"
    text field validated by the CLI
- **Row detail** (shadcn Sheet):
  - the SKILL.md text, rendered as **plain text in a `<pre>`**, never HTML
  - identity, origin path, links, owner, source and pin, licence and credit
  - duplicates, each linking to its row
  - actions: Park/Unpark, Delete (a confirm naming the backup), Restore from
    the backups list, plugin on/off for plugin rows
- **Drift banner:** "Claude Code updated *x*; 1 skill you parked came back",
  with [Park again] and [Keep it].
- **Category members:** parking one from here drops it from its category's
  selection, which becomes Custom. The confirm says so.
- **`src/ui.ts`:**
  - `GET /api/skills`
  - `GET /api/skill?id=`, plain text capped at 256 KB, ids only
  - the `skill-park`, `skill-unpark`, `skill-delete`, `skill-restore` and
    `plugin-set` actions

  Ids are re-validated by the CLI against a fresh scan, and a stale id is
  refused.

## Human can run
`hashstack ui` in a temp HOME with fixture skills (your own, a duplicate, a
fixture plugin):
- search
- open a skill
- park one and unpark it
- delete one and restore it
- switch the plugin off and on
- bump the fixture plugin to see the drift banner

## Verification
- **API tests:**
  - paths and unknown ids are rejected
  - oversized files are capped
  - error payloads leak no file contents beyond the reader
  - the CSP is unchanged
- **e2e:** open the Skills tab, open a skill, park it, check the state chip,
  unpark it. The CSP check stays.
- **Visual:**
  - Brave shots `explorer-dark`, `explorer-light`, `explorer-narrow`,
    `explorer-reader`, `explorer-delete-confirm` and `explorer-drift`, plus
    the Tauri shots.
  - `screenshot-critique` as the last check.
  - Non-blocking human review.

## Delegated decisions
- Column order.
- Whether near-duplicates show inline or as a filter.

## Must stay green
The Stack tab. Every action goes through the same lock and confirm.

## Feedback that would change this
The user wants bulk actions (park all Figma skills), which would be a
follow-up slice.

## Outcome

The Skills tab ships as `web/src/components/explorer.tsx`. It is a table
(name, owner, the agents that read it, tokens, state) with search, filters
for agent, owner, state and duplicates, a folder scope, and "Add project
folder". A row opens a Sheet that shows SKILL.md in a `<pre>` as a React
text node. Below the table are Claude's plugins, each with a switch, and the
deleted skills, each with Restore. A drift banner appears per plugin.

New CLI surface:
- `skills show <id> [--json]`: a bounded read of 256 KB; a cut is reported
  out of band.
- `plugin list [--json]`: lists plugins that are off too.
- `projects [add <folder>]`.
- `skills --json` rows carry `parkRefused`, which comes from `pluginParkRefusal`
  in `src/park.ts`, the same check park runs.
- `status --json` gains `home`, `projects` and `deleted`.

Explorer actions agree with apply. After each one, `stack apply --dry-run`
is empty (tested):
- Parking a category's pick unticks it (Custom).
- Unparking a managed, unpicked skill ticks it again when exactly one
  category offers it.
- Deleting a pick, or a skill a connector brings, is refused.

Calls this slice made where the spec was silent:
- **Column order:** name, owner, read by, tokens, state. Read by and tokens
  hide below 640 px.
- **Near-duplicates:** shown inline, as "Similar" in the row and in the
  sheet's Duplicates list. The "Duplicates only" filter includes them, like
  `skills --dupes`.
- **A parked skill's text isn't shown.** The reader says "unpark it to read
  it", and the CLI refuses parked rows. Reading from the park store would
  need a second reader path.
- **`project-add {dir}` is the one action that takes a path.** The slice asks
  for the field. The server checks only that it is an absolute string of at
  most 1024 characters. The CLI runs `checkProjectDir`, which slice 10 is
  extending.
- **Plugins get their own list.** Disabled plugins have no rows, so without
  it a plugin switched off could never be switched on again.
- **The Sheet closes when an action is confirmed,** so the activity panel
  isn't hidden behind it.
- **Pre-existing panel issues, fixed:**
  - The tab row wraps under 768 px instead of clipping.
  - `main` gains bottom room while the activity panel is open.
  - Each category gets its own shade in the token bar.
