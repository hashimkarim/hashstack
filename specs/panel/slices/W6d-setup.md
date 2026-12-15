# W6d: First-run setup

Split from the canonical W6 (agents, profiles, deploy, setup and updates
are five pages with five targets). Depends on W1a, W3 (the drawer's apply) and 03a. Unblocks G4d.

## Contract unlocked

The first-run flow in the new words: agents (install, sign in), rules (Set up rules with a backup), categories (choices as on W2, collected as intents and applied through the drawer's preview, never written without a confirm), connected apps (a new step; the inventory notes connectors were missing from setup), and a ready summary. Skip works at every step.

## API seam

- `web/src/components/setup.tsx` (new; the old one was deleted in W1a): opens when `status.setup.done` is false; categories and connected apps add intents to the unsaved store and finish through `changes-apply`; `setup-done` previews like every action (one step).
- Setup ids (`#setup`, `#setup-title`, `#setup-actions`) keep their names so the e2e stays readable.

## What the human can run or see

`node tests/panel-fixture.ts fresh --serve` opens setup; every write in it asks first.

## Verification

- Tauri e2e: the setup steps rewritten for the new titles; "turning on categories in setup shows the steps first".
- Tauri e2e: "setup's category step sends one changes-apply" (request log from W1a).
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: the page at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W6d/`.
2. Run the compare-screenshots skill: candidate vs `assets/target/setup-*` (mockup C2's setup view) and the before shot `assets/before/setup-*`.
   **Slice variable:** readability and calm of each step; one primary action per step. **Crop/mask:** the setup dialog. **Out of scope:**
   the pages behind. **Permitted differences:** D20 to D23 cuts; real data.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Step order (agents, rules, categories, connected apps, ready) may change if a step is empty.

## Must stay green

All standing gates.

## Feedback that would change it

If the human wants setup to apply per step instead of once at the end, that is recorded and each step gets its own `changes-apply`.
