# W3: Unsaved-changes drawer and Apply with numbered steps

Depends on W1a (the unsaved store and confirm-steps), 04 and 03a. Can be
built beside W2. Unblocks W6d, G2b.

## Contract unlocked

Nothing is written until "Apply changes", which lists the steps the CLI
will take, numbered, and asks.

## API seam

- `web/src/components/drawer.tsx` (new): a Sheet listing the unsaved
  intents, with "Discard" per intent and "Apply changes". Each intent's
  plain label is the CLI's: the drawer previews `changes-apply` when it
  opens and after each Discard, and shows `Steps.intents[i].label` beside
  intent `i` (D40); it composes no prose. Apply shows that preview's
  `Steps` in the confirm, then posts `/api/action`, streaming output.
- Reuses `web/src/components/confirm-steps.tsx` (created by W1a, the one
  owner of confirms) and adds what the batch needs: `kept` lines ("These
  two can't both be on: kept X").
- After apply, `useStatus` and `useHealth` refetch; the store clears only
  the intents that applied.

## What the human can run or see

Make three changes on a category page, open the drawer, Apply: numbered
steps, then the run, then fresh state.

## Verification

- New: `tests/ui.test.ts` "the drawer's apply is one changes-apply
  action" and "a changes-apply preview labels each intent".
- Tauri e2e: complete "choose a preset on the Academic page and apply it
  through the drawer" and assert the activity command is
  `hashstack stack apply --changes - --yes`.
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: drawer open with three intents, then the confirm with steps, at
   1400 dark, 1400 light, 400 dark → `specs/panel/assets/shots/W3/`.
2. Run the compare-screenshots skill: candidate vs
   `assets/target/drawer-*`. **Slice variable:** the drawer and the
   step list: hierarchy, numbering, spacing, destructive marking.
   **Crop/mask:** the sheet and the dialog; mask the page behind.
   **Out of scope:** the page underneath. **Permitted differences:** D7
   (remaining steps only, no "done" steps).
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Drawer width; whether the confirm replaces the drawer or stacks on it.

## Must stay green

All standing gates.

## Feedback that would change it

If the human wants per-intent apply, that is a new action in data.md
first.
