# W2: Category page

Depends on W1a, 04, 06, 09 and 07b (the needs line; renders "check this
yourself" until it lands). Unblocks G2a.

## Contract unlocked

A category opens with one question and a calm vertical list of choices:
each preset with its `about` sentence, "N skills · about X tokens", a needs
line only when it has one, and a Recommended mark; "Pick my own" and "Off"
in the same list. Below, skills grouped by source with Enable all /
Disable all and one On/Off switch per skill, each with one line of
description and its conflict indicator.

## API seam

- `web/src/components/category.tsx` (new): renders `CategoryView`,
  `PresetView`, `CardSkill` and `ConflictView` from `status`; needs from
  `health.needs`; Compare opens as an optional dialog over
  `/api/compare` (the existing `compare.tsx` is rebuilt as that dialog,
  not kept beside it).
- Every choice and switch appends an `Intent` to `web/src/lib/unsaved.ts`
  (W1a); the drawer (W3) previews them through the CLI. A switch shows its
  pending state ("Unsaved") until applied.
- `web/src/components/skill-row.tsx` (new, the one skill row: name, one
  line, switch, indicators), reused by W4c and the details links.
- Disable all, and Enable all with the whole list open, add one `source`
  intent. With it closed, Enable all switches only the skills shown (BW2f).
- A skill name opens the details view (W4a) by `CardSkill.id` or `ref`.
- "Everything this source offers" lazy-loads `/api/upstream` when the
  group is expanded (status never fetches).
- When the page shows a source whose `CardSource.listing` is
  `notCached` (data.md), it requests `/api/upstream` once for that source
  and re-reads `status`, so the rows fill in. Status itself never
  fetches.

## What the human can run or see

`node tests/panel-fixture.ts populated --serve` → Design: choose a preset,
switch a skill, Enable all on a source; the top bar counts unsaved changes.

## Verification

- Tauri e2e: "Enable all sends the skills shown" (reads the request log
  from W1a).
- Tauri e2e, `fresh` scenario: "a category whose source isn't cached asks
  /api/upstream once for it, then shows descriptions" (request log).
- Tauri e2e: replace the old `#preset-academic`/`#apply-academic` steps
  with "choose a preset on the Academic page and apply it through the
  drawer" (completes after W3).
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: Design and Hardware pages in `populated` and `conflicts` at
   1400 dark, 1400 light, 400 dark → `specs/panel/assets/shots/W2/`.
2. Run the compare-screenshots skill: candidate vs
   `assets/target/category-design-*`. **Slice variable:** the choice list
   and skill rows: density, spacing, one control per row, the needs line,
   conflict marks. **Crop/mask:** the page body from the question down;
   mask rail, top bar and any open dialog. **Out of scope:** the drawer
   (W3), the details dialog (W4a), Compare's internals. **Permitted
   differences:** D20 to D23 cuts; real descriptions and token figures.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Group order of sources (manifest order unless the human asks); collapsed
or expanded "Everything this source offers" default (collapsed).

## Must stay green

All standing gates; CSP; plain text only for descriptions.

## Feedback that would change it

"The presets UI" taste: the human rejected the side-by-side grid; any
return toward a grid needs the human.

## Human checkpoint H4, category page (non-blocking)

Open the shots with the preview-shots skill; wait about 5 minutes; if
silent, decide on the evidence, record it in decisions.md, close the
previews and continue.
