# 00: Spec, words, contracts and before shots

Docs only. Depends on nothing. Unblocks 01.

## Contract unlocked

The behaviour contracts every later slice implements, written before code:
[words.md](../words.md), [data.md](../data.md),
[decisions.md](../decisions.md), and the before shots every visual slice
compares against.

## Status

Written on 2026-12-15 and revised on 2026-12-17: README, words, data,
decisions, research, every slice file, and the gap-to-slice table at the
end of [inventory.md](../inventory.md). Done: steps 1 to 5 (before shots
and gpui shots in `assets/before/`, targets in `assets/target/`, the
superseded-names line in the closed spec, and a "Superseded" line at the
top of mockup C2's header comment). H1 (step 6) ran on 2026-12-17: no veto,
defaults taken. The slice is done.

## API seam

None in code. The seam is the docs: `words.md` (labels and renames),
`data.md` (shapes and owners). Slices point at them instead of restating.

## What the human can run or see

- The spec folder, and `visualizations/mockup-c2.html` open in a browser.
- The before shots under `specs/panel/assets/before/`.

## Steps

1. Build a populated demo HOME and open today's panel. Use a temp HOME with
   `isolatedEnv()`/`fakeBin()` from `tests/helpers.ts` (the scenario
   producer arrives in 01; for now reuse the setup in `tests/ui.test.ts`),
   then `node src/cli.ts ui --no-open --port 4173`.
2. Capture the old shell at 1400 px dark, 1400 px light and 400 px dark:
   `before/agents-<w>-<theme>.png`, `before/stack-…`, `before/skills-…`,
   `before/skill-sheet-…`, `before/connectors-…`, `before/deploy-…`,
   `before/setup-…`, `before/compare-…`.
3. Capture the gpui window: `before/gpui-1400-dark.png`,
   `before/gpui-1400-light.png`, with `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json cargo test --test screenshots -- <out-dir>` in `desktop/gpui` (the harness in `desktop/gpui/Cargo.toml`; local only, it needs Vulkan).
4. Capture mockup C2's views as targets at the same sizes. Its views
   (`id="view-…"` in the file): home, cat-design, cat-hardware, cat-coding,
   cat-academic, cat-scraping, cat-release, skills, plugins, connectors,
   agents, profiles, deploy, setup, updates, health. Save
   `target/home-…`, `target/category-design-…`, `target/category-hardware-…`,
   `target/all-skills-…`, `target/plugins-…`, `target/connected-apps-…`,
   `target/agents-…`, `target/profiles-…`, `target/deploy-…`,
   `target/setup-…`, `target/updates-…`, `target/health-…`, plus the
   overlays opened over a view: `target/drawer-…`, `target/details-…`,
   `target/palette-…`, `target/compare-…`.
5. Add one line under the title of `specs/done/stack/README.md`:
   "Superseded names: see specs/panel/words.md."
6. Run H1 (below).

## Verification

- Every file named in steps 2 to 4 exists.
- The private-name check (README, "Standing gates") is empty over
  `specs/panel`.
- Each slice file answers the slice contract (a reviewer reads them).

## Delegated decisions

- The demo HOME's exact skills, as long as it shows a category on, one in
  your own mix, a disabled skill and a removed one.
- Shot tool (Playwright, Chromium headless, or the existing scratch
  scripts) as long as the sizes and themes match.

## Must stay green

Everything: no code changes.

## Feedback that would change it

A veto at H1 of a words.md row that isn't one of the user's binding
wording calls (words.md, "Binding"), or of a decisions entry: update
words.md, data.md and decisions.md first, then the affected slices, before
02 starts.

## Human checkpoint H1 (non-blocking)

Open words.md, the decisions ledger and mockup C2 for the user with the
preview-shots skill if it is installed; otherwise open the files with the
system viewer (`xdg-open` or the platform's equivalent) and close them
afterwards. Give about 5 minutes. If the user is silent, the
defaults stand: record "H1: no veto, defaults taken" with the date in
decisions.md, close the opened previews, and start 01.
