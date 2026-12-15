# W4a: Skill details view

Split from the canonical W4 (details, All skills, plugins and connectors
were four surfaces). Depends on W1a and 06. Unblocks W4b,
G3a.

## Contract unlocked

One details view for any skill: description (own and curated summary,
labelled), licence, tested version, tokens ("about" when estimated), who
reads it, its actions, and the full SKILL.md as plain text, before install
and while disabled.

## API seam

- `web/src/components/details.tsx` (new): a Dialog over `/api/skill?id=`
  or `?ref=` returning `{ description, text }` per data.md. Text renders
  in a `<pre>` with text content only; never `innerHTML`, never markdown
  rendering (firewall).
- Actions come from `SkillDescription.actions`: Enable/Disable add an
  intent to the unsaved store (W2); Remove, Restore, Update and "Let
  hashstack look after it" are immediate, through confirm-steps.
- The one sentence about disabling ("kept on disk where no agent reads it,
  so enabling it again is instant") appears here and nowhere else.

## What the human can run or see

From a category page, click an uninstalled skill: its SKILL.md text, an
"about" token figure, the tested version.

## Verification

- Tauri e2e: "a skill's SKILL.md with HTML in it is shown as text" (the
  existing e2e skill fixture with `<b>Shown as text.</b>`), now through
  the details view.
- New: `tests/ui.test.ts` "/api/skill returns JSON text for an id and for
  a ref".
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: details for an installed, a disabled and an uninstalled skill
   at 1400 dark, 1400 light, 400 dark → `specs/panel/assets/shots/W4a/`.
2. Run the compare-screenshots skill: candidate vs
   `assets/target/details-*`. **Slice variable:** the details dialog's
   hierarchy: facts block, text block legibility, action row.
   **Crop/mask:** the dialog only. **Out of scope:** the page behind.
   **Permitted differences:** D20 ("You've edited it" cut).
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Font for the text block (the existing mono token); fact order.

## Must stay green

All standing gates; CSP; plain text only.

## Feedback that would change it

If the human wants the text in a side sheet instead of a dialog, that is
W4a-only.
