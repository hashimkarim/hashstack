# G3c: gpui Claude plugins and Connected apps

The gpui twin of W4c. Starts after the web lane is on `main` (D9). Depends on G0 and W4c, 04, 07c. Unblocks G4a.

## Contract unlocked

gpui offers what W4c offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`).

## API seam

- `desktop/gpui/src/plugins.rs`, `desktop/gpui/src/connected_apps.rs` (new): plugin and connector intents; plugin Update immediate; cost from `Health.plugins`.
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): Claude plugins and Connected apps behaves as W4c does in the web
panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `a_plugin_switch_adds_a_plugin_intent`, `a_connector_switch_adds_a_connector_intent`, `plugin_cost_comes_from_health`. They mirror W4c's behaviour tests
  (same scenario, same intents or actions, asserted on the CLI calls the
  fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), this view at 1400 dark and 1400 light → `specs/panel/assets/shots/G3c/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W4c (`assets/shots/W4c/`) and, for layout intent, mockup C2's plugins and connected-apps views. **Slice
   variable:** list layout and facts line. **Crop/mask:** the same crop W4c used. **Out of scope:**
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

