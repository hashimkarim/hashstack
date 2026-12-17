# G3a: gpui skill details view

The gpui twin of W4a. Starts after the web lane is on `main` (D9). Depends on G0 and W4a, 06. Unblocks G3b.

## Contract unlocked

gpui offers what W4a offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`).

## API seam

- `desktop/gpui/src/details.rs` (new): `skills show <id|ref> --json`; SKILL.md as plain text in a read-only text view (never rich text); actions from `SkillDescription.actions`.
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): skill details view behaves as W4a does in the web
panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `skill_text_is_plain_text`, `an_uninstalled_skill_shows_an_estimate`, `remove_previews_before_it_runs`. They mirror W4a's behaviour tests
  (same scenario, same intents or actions, asserted on the CLI calls the
  fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), this view at 1400 dark and 1400 light → `specs/panel/assets/shots/G3a/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W4a (`assets/shots/W4a/`) and, for layout intent, mockup C2's details (`assets/target/details-*`). **Slice
   variable:** the details dialog hierarchy and text legibility. **Crop/mask:** the same crop W4a used. **Out of scope:**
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

