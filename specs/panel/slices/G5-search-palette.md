# G5: gpui search palette (Ctrl K)

The gpui twin of W5. Starts after the web lane is on `main` (D9). Depends
on G0 and W5, 08 (`skills --search`), and G1 (the top bar the palette
opens from). Unblocks 10.

## Contract unlocked

gpui offers what W5 offers, from the same JSON and the same actions: no
gpui-side rule, label or step text (labels from the generated
`desktop/gpui/src/words.rs`, steps from the CLI's `Steps`). Ctrl K finds
any skill, category, page or action by name and description, and opens
it.

## API seam

- `desktop/gpui/src/palette.rs` (new): the palette on gpui-component's
  command widget (research R5). Items: pages (from G1's rail), categories
  (`Status`), skills (from `skills --json --search <text>`, run through
  `Cli::json`; gpui does no matching of its own), and actions that need
  no argument (Refresh rules, Back up now, Check for updates). Picking a
  skill opens its details view (G3a); picking an action opens the one
  confirm-steps view (G1); it never runs directly.
- Every write goes through `Cli::preview` then `Cli::run` (G0), shown in
  gpui's one confirm-steps view (built in G1).

## What the human can run or see

`cargo run` in `desktop/gpui` with `HOME` from `node tests/panel-fixture.ts
<scenario>` (`populated` unless noted): Ctrl K anywhere, type "front",
pick frontend-design, and its details open, as W5 does in the web panel.

## Verification

- New in `desktop/gpui/tests/ui.rs`: `ctrl_k_opens_the_palette`,
  `search_runs_skills_search`, `an_action_opens_confirm_steps_first`.
  They mirror W5's behaviour tests (same scenario, same query, asserted
  on the CLI calls the fake records), named after the web ones.
- `cargo test --locked --lib --test model --test cli --test ui`.
- Slice 10's parity scenarios for this surface pass for gpui.

## Visual gates (in this order; screenshot-critique is last)

gpui shots are local only (no GPU in CI): declared, not skipped.

1. Shots: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan), the palette open with a query at 1400 dark and 1400 light → `specs/panel/assets/shots/G5/`.
2. Run the compare-screenshots skill: candidate vs the accepted web shots
   of W5 (`assets/shots/W5/`) and, for layout intent, mockup C2's palette
   (`assets/target/palette-*`). **Slice variable:** the palette: width,
   result rows, grouping, highlight. **Crop/mask:** the same crop W5 used
   (the palette only). **Out of scope:** the page behind; native widget
   styling differences (focus rings, scrollbars, font rendering).
   **Permitted differences:** D20 to D23 cuts.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

gpui-component widget choice and module layout; result grouping order
and max results shown (match W5's unless the widget forces otherwise);
keyboard shortcuts that match platform norms.

## Must stay green

All standing gates; the gpui test command above.

## Feedback that would change it

H2's budget call: if gpui moves to a second wave, this slice moves with it.
If gpui-component's command widget can't do what W5 does, fall back to a
dialog with a plain list, as 05a2's fallback does for the web; the slice
variable and the target stay the same.
