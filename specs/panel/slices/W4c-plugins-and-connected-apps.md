# W4c: Claude plugins and Connected apps

Split from the canonical W4. Depends on W1a, W2 (the skill row), 04 (plugin
and connector intents) and 07c (plugin cost, conflicts). Unblocks G3c.

## Contract unlocked

Plugins listed with Enabled/Disabled switches, their skill count and cost
(from health), why a plugin's skills can't be disabled one by one
(`disableRefused`), and Update; Connected apps with On/Off, their question,
skills, descriptions and tokens.

## API seam

- `web/src/components/plugins.tsx` (new): `plugin list --json` plus
  `health.plugins.cost`; the switch adds a `plugin` intent; Update is
  immediate (`plugin-update`, confirm-steps). No plugin "Update available"
  (D21).
- `web/src/components/connected-apps.tsx` (new): `status.connectors`;
  the switch adds a `connector` intent; skills render with W2's
  `skill-row.tsx` (one owner of the row).

## What the human can run or see

`node tests/panel-fixture.ts conflicts --serve` → Claude plugins shows the
frontend-design plugin with its cost and the conflict; Connected apps
shows questions and skills.

## Verification

- Tauri e2e: "a plugin switch sends a plugin intent; a connector switch
  sends a connector intent" (request log from W1a).
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: both pages at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W4c/`.
2. Run the compare-screenshots skill: candidate vs the mockup C2 plugins
   and connected-apps views (`assets/target/plugins-*`,
   `assets/target/connected-apps-*`, captured in 00 from the mockup's
   plugins and connectors views).
   **Slice variable:** list layout and the per-item facts line.
   **Crop/mask:** the page body. **Out of scope:** drawer, details.
   **Permitted differences:** D21 (no plugin updates badge).
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Whether plugins and connected apps share one page with two sections or
two routes (the rail lists Connected apps; plugins may sit under All
skills).

## Must stay green

All standing gates; plugins only through `claude plugin`.

## Feedback that would change it

None expected beyond layout taste.
