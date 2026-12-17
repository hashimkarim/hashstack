# G2b: gpui unsaved-changes drawer and Apply

The gpui twin of W3. Starts after the web lane is on `main` (D9). Depends on G0 and W3, 04. Unblocks G3a.

## Contract unlocked

gpui offers what W3 offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`).

## API seam

- `desktop/gpui/src/drawer.rs` (new): a sheet listing intents, each labelled with the CLI's `Steps.intents` label (the drawer previews when it opens and after each Discard, as W3; D40), Discard per intent, Apply changes → `stack apply --changes - --dry-run --json` in confirm-steps, then run with `--yes`.
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): Unsaved-changes drawer and Apply behaves as W3 does in the web
panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `apply_previews_the_whole_batch`, `intent_labels_come_from_the_preview`, `discard_drops_one_intent`, `apply_runs_stack_apply_changes_once`. They mirror W3's behaviour tests
  (same scenario, same intents or actions, asserted on the CLI calls the
  fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), this view at 1400 dark and 1400 light → `specs/panel/assets/shots/G2b/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W3 (`assets/shots/W3/`) and, for layout intent, mockup C2's drawer (`assets/target/drawer-*`). **Slice
   variable:** the drawer and the numbered step list. **Crop/mask:** the same crop W3 used. **Out of scope:**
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

