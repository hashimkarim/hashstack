# G4b: gpui profiles and backups, projects and Try

The gpui twin of W6b. Starts after the web lane is on `main` (D9). Depends on G0 and W6b, 03b, 08. Unblocks G4c.

## Contract unlocked

gpui offers what W6b offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`).

## API seam

- `desktop/gpui/src/profiles.rs`, `desktop/gpui/src/projects.rs` (new): profile show/use/save/new/remove, rule-file backups with Back up now and Restore (excluded line shown; D38), projects add/remove, Try with a preset or single refs.
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): Profiles and backups, projects and Try behaves as W6b does in the web
panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `profile_use_previews_before_it_runs`, `profile_show_lists_what_it_holds`, `restore_shows_the_excluded_line`, `try_sends_single_refs`. They mirror W6b's behaviour tests
  (same scenario, same intents or actions, asserted on the CLI calls the
  fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), this view at 1400 dark and 1400 light → `specs/panel/assets/shots/G4b/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W6b (`assets/shots/W6b/`) and, for layout intent, mockup C2's profiles view. **Slice
   variable:** the profile list and what-it-holds block. **Crop/mask:** the same crop W6b used. **Out of scope:**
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

