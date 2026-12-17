# W6e: Updates and the health check

Split from the canonical W6 (agents, profiles, deploy, setup and updates
are five pages with five targets). Depends on W1a, 07a and 08. Unblocks G4e.

## Contract unlocked

Two pages under "Upkeep" in the rail (W1a): Updates, with skills that have an update (Update, Update all) and hashstack itself only after "Check for updates" (D22); and Health check, its own page, with the full health check (the old doctor lines from `health.checks`, and `health.needs`).

## API seam

- `web/src/components/updates.tsx` (new): rows with `updateAvailable` from `skills --json`; actions `skill-update`, `skill-update-all`, `hashstack-update` (after `update --check --json` says a newer version exists), all through confirm-steps.
- `web/src/components/health.tsx` (new): the Health check page, `health.checks` and `health.needs` as a read-only list.

## What the human can run or see

`node tests/panel-fixture.ts populated --serve` → Updates: Update all previews each skill; Check for updates runs only on click.

## Verification

- New: `tests/ui.test.ts` "Check for updates is the only call that reaches update --check" (API log).
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: both pages at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W6e/`.
2. Run the compare-screenshots skill: candidate vs `assets/target/updates-*` and `assets/target/health-*` (mockup C2's updates and health views).
   **Slice variable:** the update list and the health check page. **Crop/mask:** the page body. **Out of scope:**
   the rail badge count styling (W1a). **Permitted differences:** D20 to D23 cuts; real data.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Order of checks on the Health check page (attention items stay on Home).

## Must stay green

All standing gates.

## Feedback that would change it

If the human wants a background update check, D22 is vetoed; that is a network decision for the human.
