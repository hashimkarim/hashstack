# W6b: Profiles and backups, projects and Try in one project

Split from the canonical W6 (agents, profiles, deploy, setup and updates
are five pages with five targets). Depends on W1a, 03a, 03b (the restore
exclusion) and 08. Unblocks G4b.

## Contract unlocked

The "Profiles and backups" page (mockup C2's rail item and view): profiles listed with what each holds (`profile show`), Use (previewed, with the uninstalled-plugin warning from 07c), Save, New from current without activating, Remove; rule-file backups listed with Back up now and Restore (previewed; `excluded` shows the settings.json line from 03b; D38); project folders listed with Add and Remove; Try in one project with a preset or single skills (the CLI already takes refs: research F12).

## API seam

- `web/src/components/profiles.tsx` (new): `profile list`, `profile show <name> --json`, `backup list --json`, actions `profile-use`, `profile-save`, `profile-new`, `profile-remove`, `backup`, `backup-restore`.
- `web/src/components/projects.tsx` (new): `projects --json`, actions `projects-add`, `projects-remove`, `try` (body: category, preset or refs, project).
- All through confirm-steps.

## What the human can run or see

`node tests/panel-fixture.ts populated --serve` → Profiles and backups: see what a profile holds, preview a switch, restore a backup with its exclusion line; Projects: try two single skills in a project.

## Verification

- New: `tests/ui.test.ts` "try with single refs previews then runs" and "projects-remove previews then runs" (server-level: the test posts the bodies itself).
- Tauri e2e: "Try in one project with two single skills sends their refs" (request log from W1a).
- Tauri e2e: "restoring a backup shows the settings.json exclusion before it runs".
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: the page at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W6b/`.
2. Run the compare-screenshots skill: candidate vs `assets/target/profiles-*`.
   **Slice variable:** the profile list, the what-it-holds block and the backups block. **Crop/mask:** the page body. **Out of scope:**
   projects list styling beyond legibility. **Permitted differences:** D20 to D23 cuts; real data.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Whether projects and Try share the Profiles page or get their own route.

## Must stay green

All standing gates.

## Feedback that would change it

If the human wants profiles switchable from the top bar, that is a W1a change recorded in the ledger.
