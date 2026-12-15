# 08 · Cutover: the bundle model is deleted everywhere

## Contract unlocked
hashstack has one model. Categories replace bundles in the CLI, panel, setup,
gpui app, e2e, packaging and docs. It reads as designed this way: no bundle
names, no compatibility layer.

## Docs first
README:
- "Why"
- "Commands"
- "Installing for someone": the `status --json` → `stack set` flow
- "Bundles & credits" becomes "Categories & credits", with licence per source
  and per offer
- the control panel paragraph
- the badge for the category count

## Seam
- **Deleted:**
  - `bundles/bundles.json`
  - `enable` and `disable` (commands and panel actions)
  - the `bundles` key in `status --json`
  - the old config fields
- **Moved:** `bundles/connectors.json` → `stack/connectors.json`. Connectors
  run through `apply`'s install step as a fixed selection.
- **Packaging:** `package.json` `files`, `desktop/tauri/tauri.conf.json`
  resources, `desktop/gpui/Cargo.toml`, `scripts/badges.ts`,
  `assets/badges/*`.
- **Panel** (`web/`):
  - `components/stack.tsx` replaces the Bundles tab. One card per category:
    - a **native select** (CSP) with presets, Custom (when derived) and Off;
      the recommended preset is badged
    - the checklist of the category's curated skills grouped by source, with
      credit, licence, requirements and a parked chip
    - the conflict callout (same-name pairs act as radios)
    - the check note in a Collapsible
    - greyed "listed" rows
    - manual sources shown as steps to copy, as today
  - Changes are drafted in the card, then **Apply**. The confirm shows the
    plan preview: install, park, unpark.
  - `setup.tsx`'s `bundlesStep` becomes `categoriesStep`: per category, the
    recommended preset or Off.
  - The sidebar layers group by category.
- **`src/ui.ts`:** the `stack-set`, `stack-pick` and `stack-apply` actions,
  validated against the manifest. Refs come from offers only until slice 10.
- **gpui:** `model.rs` reads `stack`, and the UI shows title and mode with a
  recommended/Off switch. `tests/fixtures/state.json` is regenerated from a
  temp-HOME `status --json`, and `tests/cli.rs` uses `stack set`.
- **Tauri e2e:** the wizard's categories step. Then set Academic's preset
  through the select, confirm, wait for "Finished", and assert the select
  shows the preset and the skill shows as installed. The CSP-violation check
  stays.
  - **No network in CI:** the e2e process puts `tests/fixtures/bin` (the
    fake `npx` from slice 01) first on PATH. The app's bundled CLI inherits
    it, and the fake materialises a synthetic skill for the requested repo.
  - gpui's `tests/cli.rs` does the same.
  - The real-network path stays in the opt-in network e2e.

## Human can run
`hashstack ui` in a temp HOME: setup, the Stack tab, swap Design between two
presets, Custom by ticking, Off.

## Verification
- All the standing gates.
- `grep -rn "bundles.json\|cmdEnable\|\"enable\"" src web/src desktop scripts`
  finds nothing.
- Visual:
  - Brave shots `stack-dark`, `stack-light`, `stack-narrow`, `setup-categories`
    and `stack-apply-confirm`, plus the Tauri shots.
  - Save before shots of today's Bundles tab into `assets/` first. Run the
    `compare-screenshots` skill (before vs after), then `screenshot-critique`
    as the last check.
  - Non-blocking human review: show the shots, wait about 5 minutes, then
    decide and log it.

## Delegated decisions
Card density and the order of controls inside a card, using the existing
shadcn components.

## Must stay green
Connectors, deploy targets, rules, profiles (still rules-only), the CSP
check, and gpui CLI tests (rewritten for `stack`).

## Feedback that would change this
The user finds the select-plus-checklist card too busy. The fallback is the
select only, with the checklist behind "Customise".
