# 10 · Show everything upstream, Compare, Try in one project

## Contract unlocked
- Pick any skill a source has at its pin, not just curated ones.
- Compare presets side by side.
- Install a preset or a custom mix into one project only, leaving the global
  setup untouched.

## Seam
- **Upstream listing:** `src/skills-cli.ts` `listAvailable` plus
  `src/upstream.ts` `cachedAvailable(home, repo, ref)`. The cache file is
  keyed by commit and never expires. `parseList(text)` is pure and tested on
  slice 01's recordings.
  - States: loading, cached, partial or failed (the curated pool still
    works), empty.
  - `hashstack sources [<id>] [--all] [--json]`.
- **Custom accepts show-all refs** only when the name passes `SKILL_NAME`
  **and** is in the cached listing for that source at the pinned commit.
  Both the server and the CLI check this.
- **Compare:**
  - `hashstack compare <cat> [presets…] [--json]` gives, per preset: skills,
    count, tokens (known sum, plus the count of skills with unknown cost),
    requirements, licence and credit, check date and commit, note, and
    conflicts against your current picks.
  - Panel: a Compare dialog from each category card, as a responsive table.
    Each column has [Use this] and [Try in a project…].
- **Try:**
  - `hashstack try <cat> <preset|ref…> --project <dir> [--yes]` runs an
    `install` op with `scope: {project}`, recorded in `installed.json` with
    that scope, and adds the folder to `config.projects`.
  - `checkProjectDir` (owned by `src/stack-config.ts`): absolute path, an existing directory, not HOME
    itself, not inside an agent's config folder or `~/.config/hashstack`,
    at most 1024 characters, no NUL. The path is passed only as `cwd`.
  - The panel takes a typed folder path plus recent folders. There is no
    native picker; the CSP and WebKit allow none.
  - The global category state and global lock are untouched.
  - Removing a trial is a park or delete of those project rows in the
    explorer.

## Human can run
`hashstack ui` in a temp HOME:
- open open-design's full list
- tick one non-curated skill next to a curated one from another source:
  Custom
- Compare two Design presets plus the greyed app entry
- Try one in a fixture project
- see it in the explorer under that project
- the global Design state is unchanged

## Verification
- **Tests:**
  - `parseList` on all recordings, including ANSI and `::` names
  - forged and unlisted names refused at the server and the CLI
  - `checkProjectDir` cases
  - a project install leaves HOME and a sibling project byte-identical
    (fake CLI, plus the network e2e)
  - compare output fields
- **Visual:**
  - Brave shots `source-all`, `compare-wide`, `compare-narrow` and
    `try-preview`, plus the Tauri shots.
  - `screenshot-critique` as the last check.
  - Non-blocking human review.

## Delegated decisions
- Row order in Compare.
- How many recent projects are remembered.

## Must stay green
The CSP check, the shell-safety tests and the Stack tab.

## Feedback that would change this
The user wants trials to expire or to undo with one click. That would be a
`try --undo` follow-up.
