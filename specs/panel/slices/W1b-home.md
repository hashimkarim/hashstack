# W1b: Home

Split from the canonical W1. Depends on W1a and 07a (07b and 07c fill
their parts when they land; the shape is fixed). Unblocks G1.

## Contract unlocked

Home answers "what is loaded into every session?" and "what needs me?":
the ruler by owner, the attention list with one fix each, agents with one
status each, category tiles.

## API seam

- `web/src/components/home.tsx` (new): renders `status.layers` as the
  "Loaded into every session" ruler (segments size with flex-grow classes,
  no inline styles), plus the plugin segment from `health.plugins.cost`
  when present (D5); segment sizes and figures from `layers[].tokens`;
  `health.attention` as "Needs your attention", each row with its one fix
  (`Fix.action` goes through `/api/preview` then `/api/action`; a docs fix
  opens the link; an info item with no fix has no button). The first four
  `act` items show, in the CLI's order; every other item (further `act`
  items and all `info` items) folds under "N more", as in mockup C2. `status.agents` with `rulesLabel`; one tile
  per category with `modeTitle`.
- Fixes confirm through `confirm-steps.tsx` (W1a).
- Health is fetched after first paint; Home shows a quiet "Checking…"
  row until it answers.
- No client logic beyond rendering: titles, fixes and labels come from the
  CLI.

## What the human can run or see

`node tests/panel-fixture.ts interrupted --serve` and `conflicts --serve`:
Home with real attention items and fixes that preview before they run.

## Verification

- New: `tests/ui.test.ts` "Home's fix runs only after its preview" (API
  level).
- Tauri e2e: add "Home lists an unfinished apply and its fix previews"
  and "only the first four act items show; the rest fold under N
  more".
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: Home in `populated`, `interrupted`, `conflicts` at 1400 dark,
   1400 light, 400 dark → `specs/panel/assets/shots/W1b/`.
2. Run the compare-screenshots skill: candidate vs `assets/target/home-*`.
   **Slice variable:** Home's composition and density: ruler, attention
   list, agents row, tiles, and the space between them. **Crop/mask:** the
   page body; mask the rail and top bar (W1a). **Out of scope:** category
   pages, the drawer. **Permitted differences:** D20 to D23 cuts; real
   counts and names; staged mockup items (plugin update, two updates)
   appear only when the scenario has them; the installed-twice item has no
   "Compare them" button (D39).
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Segment colours from the existing shadcn tokens; empty-state wording from
words.md terms.

## Must stay green

All standing gates; CSP `style-src 'self'`.

## Feedback that would change it

The human may want fewer attention kinds on Home; the CLI keeps them and
Home filters by `severity`, recorded in the ledger.

## Human checkpoint H4, Home (non-blocking)

Open the shots for the user with the preview-shots skill; wait about 5
minutes; if silent, decide on the compare and critique evidence, record
the decision in decisions.md, close the previews and continue.
