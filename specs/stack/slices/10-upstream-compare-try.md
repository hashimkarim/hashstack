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

## Outcome

Shipped: `src/upstream.ts` (the listing cache), `hashstack sources`,
`compare` and `try`, show-all refs in Custom (checked by the CLI and the
server), the panel's "Show everything upstream", Compare dialog and Try
dialog, and the slice 07 open item: two picks that share a folder now swap
through apply.

Calls the slice didn't make:
- **Project installs are recorded apart:** `installed.json` gains `projects`
  (by folder, then ref); `skills` stays the global managed set. One ref keyed
  once couldn't hold a skill in HOME and in projects, and apply parked every
  trial as "managed, unselected". `plan()` sees global records only.
- **Same-folder swap:** the first switch parks the old pick and installs the
  new one in one apply; switching back is a new `swap` step, offline, that
  moves the pick in place into the folder's one park slot and brings the
  parked one back (crash-safe through `incoming.json` in the slot). Turning
  the pair off while the slot already holds the other's park can't keep a
  second parked copy: the plan warns and names the park to delete, and the
  live pick stays in place. A leaving pick's folder frees a new pick only when
  the same plan parks it (or nothing of it is live), so nothing is installed
  over a live copy the plan can't park.
  Of two records for one folder, the lockfile's source says which is in place:
  `skills` lists the folder as that pick, and Compare gives the parked partner
  no cost.
  *Provisional:* a park slot per pick would remove that warning, at the cost
  of park ids no longer being row ids.
- **Show everything is a view toggle in the page, not saved:** nothing reads
  config `showAll` (a show-all pick is valid by cache membership, not by the
  toggle), so this slice doesn't write it. Slice 11's profiles copy the field
  as it is; a profile with a show-all pick that shares a folder switches by a
  swap, offline (tested).
- **The cache holds the parsed listing;** `curated` is added when served. A
  cleared cache doesn't drop an installed show-all pick: its install record
  vouches for it. A new pick needs the cache.
- **Compare:** rows are skills, always-on cost, needs, licence and credit,
  checked, note, conflicts with your picks; columns follow the manifest with
  the current choice marked. A cost is known only for a skill on disk.
- **Recent projects:** the last five of config `projects`; nothing is evicted.
- **Try in the panel is per preset** (from Compare); the CLI also takes a mix
  of refs. Try skips a folder already in any project skill root, and a skill
  parked in that project.
- **`status --json` gains `curated` on each card skill;** Try's recent folders
  come from the top-level `projects` slice 09 added. `sources --json` serves each
  skill's `dir`, so the page has no copy of the folder rule.
- **Plan tests:** "a folder held by another parked skill" now covers an
  unmanaged park; "isn't offered for adoption" asserted the blocked swap (the
  open item) and was replaced by the swap test, and its "already holds a
  skill" assertion now covers the case where the plan can't park the live copy.
- **A synthetic `frontend-design` was added to the open-design fixture source**
  for the same-folder tests.

Verified after merging main (slices 09 and 11): `node --test "tests/*.test.ts"`,
the panel bundle check, `scripts/build.ts`, Tauri `cargo build`, `cargo test`
and e2e, the gpui `cargo test` set CI runs, `check-pins --recorded`,
compare-screenshots (before-10, shot from main, vs after-10: only the intended
links differ) and two unprimed screenshot critiques. Fixed from them: dialog
stacking, path wrapping, header alignment, narrow link placement, the confirm's
centred step list on a phone, continued skill names (now indented), split
licences, and the current column's tint in dark. Left as is: the repeated
"Show everything upstream" link per source; "Your choice" reads like a
disabled button; the confirm's one-bullet install line and its narrow
subtitle (shared with Apply's confirm); no scroll hint at the foot of the
upstream list and the narrow Compare. Not run: the network e2e (its
project-install case now also checks a sibling project) and the Tauri
screenshots.
