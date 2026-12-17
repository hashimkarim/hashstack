# G1: gpui Home

The gpui twin of W1b. Starts after the web lane is on `main` (D9). Depends on G0 and W1b, 07a. Unblocks G2a.

## Contract unlocked

gpui offers what W1b offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`).

## API seam

- `desktop/gpui/src/home.rs` (new): `Status.layers` as the ruler (`tokens` from the JSON), `Health.attention` with one fix each (the first four `act` items shown, every other item folded under "N more", as W1b), agents with `rules_label`, category tiles; health fetched after first paint.
- `desktop/gpui/src/confirm.rs` (new, the one confirm-steps view in gpui),
  rendering the CLI's `Steps`. The transitional scaffolding in
  `desktop/gpui/src/model.rs` (`confirm_text`, `verb`, `state_label`,
  `command`, `Entry`, `Kind`, kept with reworded strings by 02) is deleted
  here, with the old list that used it.
- `desktop/gpui/src/unsaved.rs` (new, gpui's one unsaved store, holding
  `Intent`s only; the top bar shows its count).
- The old single-window list in `desktop/gpui/src/ui.rs` is replaced by a rail and pages (same pages as W1a).
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): Home behaves as W1b does in the web
panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `home_renders_the_ruler_by_owner`, `a_fix_previews_before_it_runs`, `health_arrives_after_first_paint`, `the_unsaved_count_shows_in_the_top_bar`, `attention_shows_four_act_items_and_folds_the_rest`.
- `model.rs` no longer defines `confirm_text`, `verb`, `state_label`, `command`, `Entry` or `Kind` (grep in the slice's review). They mirror W1b's behaviour tests
  (same scenario, same intents or actions, asserted on the CLI calls the
  fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), this view at 1400 dark and 1400 light → `specs/panel/assets/shots/G1/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W1b (`assets/shots/W1b/`) and, for layout intent, mockup C2's Home (`assets/target/home-*`). **Slice
   variable:** Home's composition and density. **Crop/mask:** the same crop W1b used. **Out of scope:**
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

