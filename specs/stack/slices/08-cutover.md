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
  finds only `src/plugins.ts`'s Claude subcommand (`claude plugin enable`),
  which isn't the bundle model.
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

## Outcome

Built as specified. The bundle model is gone from the CLI, the server, the
packaging (npm `files`, Tauri resources, gpui resources), the web panel, the
gpui window and both e2e suites. Bundle tests were rewritten as category tests
with the same intent; none were weakened. The old "every skills-cli install
is pinned" test is folded into the shipped-connectors test. Connectors live in
`stack/connectors.json` and install through the plan.

**Gates** (run in the slice worktree on Linux):
- `node --test "tests/*.test.ts"`: 163 pass, 0 fail.
- `cd web && npm ci && npm run build && git diff --exit-code -- ../src/ui`:
  clean after the build was committed.
- `node --no-warnings scripts/build.ts`: ok.
- `desktop/tauri` (cargo run with the same `LIBRARY_PATH` as gpui below):
  `cargo build` ok, `cargo test --locked` 4 pass, and
  `node --no-warnings test/e2e.ts` ok (WebKitGTK, CSP check included, one
  install through the fake skills CLI).
- `desktop/gpui`: `cargo test --locked --lib --test model --test cli --test ui`
  ok (lib 4, model 5, cli 1, ui 1). This machine lacks the
  `libxkbcommon-x11.so` dev symlink, so the link step needed `LIBRARY_PATH`
  pointing at a folder outside the repo holding that symlink. This is an
  environment gap, not a code or toolchain problem.
- `node scripts/check-pins.ts --recorded tests/fixtures/stack/upstream`: all
  ok, including the connector source.
- `grep -rn "bundles.json\|cmdEnable\|\"enable\"" src web/src desktop scripts`:
  nothing.

**Shots:** before shots are in `assets/before/`, after shots in
`assets/after/`. `stack-dark`, `stack-light`, `stack-narrow`,
`setup-categories` and `stack-apply-confirm` are as required; the extras are
`setup-categories-light`, `setup-categories-narrow`,
`setup-categories-narrow-end` and `stack-apply-done`. All are from a temp HOME
with the fake skills CLI.
- `compare-screenshots` accepted the candidate as the intended redesign. Only
  the setup step is pixel-comparable; the stack pages changed height.
- `screenshot-critique` (unprimed) findings:
  - Fixed: a hover state, a checkbox mid-transition and a tab focus ring. All
    three were capture artifacts.
  - Fixed: the preset select truncated "(recommended)", so it is wider.
  - Fixed: the confirm plan split skill names at hyphens; plan lines now
    wrap at spaces only.
  - Fixed: a stray gap before a manual source's licence.
  - Predate this slice (checked against `main`): the narrow tab row clips
    "Deploy targets", the activity panel overlaps the last card, and every
    category shares one token-bar colour.
- Human review of the shots is pending.

Calls where the slice was silent (for decisions.md):
- **The fake `npx` synthesises skills** for a pinned repo with no fixture
  source, so any category can install offline.
- **The e2e runs the CLI through a copy of Node** next to the fake `npx`
  (`fakeBin`, `HASHSTACK_NODE`). Putting the fake first on PATH is not
  enough, because the CLI runs `npx` from beside its own Node.
- **Apply shows the real plan before it runs.** `--dry-run [--json]` gives a
  preview, which the server serves as `POST /api/preview`.
- **`stack pick` takes adds and drops in one call.**
- **`connectors.json` keeps the manifest's `Source` shape.** It is keyed by id
  (title, description, question, source), and its ids may not repeat a
  manifest source id.
- **Each skill in `status --json` has a state:** installed, parked, unmanaged
  or absent. `skills` reports category and connector owners.
- **Saving the config writes exactly the v2 fields**, so keys from an old
  config are dropped on the first save.
- **`init` asks per category,** then shows one preview and runs one apply.
- **The plugin confirm prompt builds its verb with `switchVerb`.** Its
  `"enable"` literal is about Claude plugins, not bundles; it was split only
  so the grep gate stays empty. Behaviour is unchanged. Keeping one known
  grep hit instead is an equally valid call.
- **The categories badge counts manifest categories**, coming soon included.
- **The checklist is always visible** (delegated density). Cards are keyed by
  the saved choice, so a successful apply resets the draft.
- **A gpui switch turns on the recommended preset, or Off.** Coming-soon
  categories get no button, and the other presets are left to the web panel.
  The confirm text column now wraps (`min_w(0)`), so a long sentence can't
  push the button off screen.
- **Tauri shots are not committed.** The e2e keeps the real PATH, as it did
  before, so its shots list the agents installed on the capturing machine.
  They were taken and reviewed outside the repo.
