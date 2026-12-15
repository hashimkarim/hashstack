# W5: Search palette (Ctrl K)

Depends on W1a, 05a2 (the palette route under the CSP) and 08
(`skills --search`). Unblocks nothing (G4 mirrors it in G1's shell work if
gpui keeps a palette).

## Contract unlocked

Ctrl K finds any skill, category, page or action by name and description,
and opens it.

## API seam

- `web/src/components/palette.tsx` (new): the component chosen in 05a2.
  Items: pages (from the rail), categories (`status`), skills
  (from `/api/skills?search=`, i.e. `skills --search`),
  and actions that need no argument (Refresh rules, Back up now, Check for
  updates). Picking an action opens confirm-steps; it never runs directly.

## What the human can run or see

Ctrl K anywhere, type "front", pick frontend-design: its details open.

## Verification

- The palette does not match on its own: it calls `/api/skills?search=`,
  which runs `skills --search`, so there is one match rule (no client
  copy).
- New: `tests/ui.test.ts` "/api/skills?search= returns what skills
  --search returns".
- Tauri e2e: "Ctrl K opens the palette and finds a skill".
- Panel freshness; CSP test.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: palette open with a query, at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W5/`.
2. Run the compare-screenshots skill: candidate vs
   `assets/target/palette-*`. **Slice variable:** the palette: width,
   result rows, grouping, highlight. **Crop/mask:** the palette only.
   **Out of scope:** the page behind.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Result grouping order; max results shown.

## Must stay green

All standing gates.

## Feedback that would change it

If 05a2 forced the fallback listbox, the slice variable is the same and
the target stays mockup C2.
