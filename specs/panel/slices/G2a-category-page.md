# G2a: gpui category page

The gpui twin of W2. Starts after the web lane is on `main` (D9). Depends on G0 and W2, 04, 06, 09. Unblocks G2b.

## Contract unlocked

gpui offers what W2 offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`).

## API seam

- `desktop/gpui/src/category.rs` (new): choices as a radio list, skill rows with one switch, Enable all / Disable all as W2 sends them (BW2f), needs line from `Health.needs`, Compare as an optional dialog.
- Choices and switches add `Intent`s to `desktop/gpui/src/unsaved.rs` (G1); the G0 spike's `stack set` stand-in is deleted here.
- As W2: when the page shows a source whose `CardSource.listing` is `notCached`, it runs `sources <id> --all --json` once for that source, then re-reads `status` (status never fetches).
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): category page behaves as W2 does in the web
panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `a_choice_adds_one_choose_intent`, `enable_all_adds_the_skills_shown`, `the_needs_line_reads_health_needs`, `an_uncached_source_is_listed_once` (`fresh` scenario). They mirror W2's behaviour tests
  (same scenario, same intents or actions, asserted on the CLI calls the
  fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), this view at 1400 dark and 1400 light → `specs/panel/assets/shots/G2a/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W2 (`assets/shots/W2/`) and, for layout intent, mockup C2's Design page (`assets/target/category-design-*`). **Slice
   variable:** the choice list and skill rows. **Crop/mask:** the same crop W2 used. **Out of scope:**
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

## Human checkpoint H4, gpui category page (non-blocking)

Open the gpui and web shots side by side with the preview-shots skill;
wait about 5 minutes; if silent, decide on the evidence, record it in
decisions.md, close the previews and continue.
