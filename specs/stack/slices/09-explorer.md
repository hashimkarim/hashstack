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
