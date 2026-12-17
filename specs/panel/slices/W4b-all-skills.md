# W4b: All skills

Split from the canonical W4. Depends on W4a, 04 (disk intents), 08
(search, sort, state and scope filters) and 09 (indicators). Unblocks G3b.

## Contract unlocked

Every skill any agent sees, in one table: search, sort by tokens or name,
filter by state and folder, one switch per skill, indicators (Installed
twice, Similar to X, Re-enabled by a plugin update, Disabled by hand,
Update available), and the removed skills with Restore.

## API seam

- `web/src/components/all-skills.tsx` (new): renders `skills --json` rows
  (typed from `src/contract.ts`). Search, sort and the state and folder
  filters call `/api/skills?search=&sort=&state=&scope=` (08, D37), which
  runs `skills --json --search/--sort/--state/--scope`; the page does no
  matching or sorting of its own. The switch adds a `disk` or `skill`
  intent; a row opens W4a.
- Removed skills: `status.removed` with Restore (immediate, confirm-steps).

## What the human can run or see

`node tests/panel-fixture.ts populated --serve` → All skills: search,
sort, switch, restore.

## Verification

- New: `tests/ui.test.ts` "/api/skills with sort, state and scope returns
  what skills --json with the same flags returns".
- Tauri e2e: "the switch on a skill Added by you sends a disk intent"
  (request log from W1a).
- Tauri e2e: replace the old Skills-tab steps with "find your own skill in
  All skills, read it, disable it through the drawer, enable it again".
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: All skills in `populated` and `conflicts` at 1400 dark, 1400
   light, 400 dark → `specs/panel/assets/shots/W4b/`.
2. Run the compare-screenshots skill: candidate vs
   `assets/target/all-skills-*`. **Slice variable:** the table: row
   density, one control per row, indicator placement, filter bar.
   **Crop/mask:** the page body; mask rail and top bar. **Out of scope:**
   details dialog, drawer. **Permitted differences:** D20 to D23; real
   rows.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Column set at 400 px (which columns collapse); default sort (tokens,
largest first).

## Must stay green

All standing gates.

## Feedback that would change it

If the human wants bulk select here, it becomes a list of `disk` intents
through the same store, recorded first in data.md.
