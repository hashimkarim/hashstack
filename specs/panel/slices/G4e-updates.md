# G4e: gpui updates and the health check

The gpui twin of W6e. Starts after the web lane is on `main` (D9). Depends on G0 and W6e, 07a, 08. Unblocks G5.

## Contract unlocked

gpui offers what W6e offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`).

## API seam

- `desktop/gpui/src/updates.rs` (new): skills with updates, Update all, Check for updates only on click.
- `desktop/gpui/src/health.rs` (new): the Health check page, its own rail item as in W6e: `Health.checks` and `Health.needs` read-only.
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): Updates and the health check behaves as W6e does in the web
panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `check_for_updates_runs_only_on_click`, `update_all_previews_each_skill`, `the_health_check_page_lists_checks_and_needs`. They mirror W6e's behaviour tests
  (same scenario, same intents or actions, asserted on the CLI calls the
  fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), this view at 1400 dark and 1400 light → `specs/panel/assets/shots/G4e/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W6e (`assets/shots/W6e/`) and, for layout intent, mockup C2's updates and health views (`assets/target/updates-*`, `assets/target/health-*`). **Slice
   variable:** the update list and the health check page. **Crop/mask:** the same crop W6e used. **Out of scope:**
   native widget styling differences (focus rings, scrollbars, font
   rendering). **Permitted differences:** D20 to D23 cuts.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

gpui-component widget choice and module layout; keyboard shortcuts that
match platform norms.

## Must stay green

All standing gates; the gpui test command above.

## Feedback that would change it

H2's budget call: if gpui moves to a second wave, this slice moves with it.

