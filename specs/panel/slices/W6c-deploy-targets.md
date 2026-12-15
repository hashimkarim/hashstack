# W6c: Deploy targets

Split from the canonical W6 (agents, profiles, deploy, setup and updates
are five pages with five targets). Depends on W1a, 03a and 08. Unblocks G4c.

## Contract unlocked

Deploy targets listed, shown as agents read them (`deploy show --json`), added, edited and removed; save previews every write, including the DEPLOY.md pointer line in Your personal rules and the rules refresh it causes (inventory: an unasked side effect today). Secrets by reference only, as today.

## API seam

- `web/src/components/deploy-targets.tsx` (new; the old `deploy.tsx` was deleted in W1a): `status.deploy`, `status.deployRules`, actions `deploy-save`, `deploy-remove` through confirm-steps.
- The page-side secret checks keep using `deployRules`; the server re-checks with `checkProfile` (unchanged).

## What the human can run or see

`node tests/panel-fixture.ts populated --serve` → Deploy targets: save a target and see the pointer-line and refresh steps first.

## Verification

- Existing: `tests/ui.test.ts` "deploy targets: a secret-shaped value in any field is refused, never echoed or saved" stays green.
- New: `tests/ui.test.ts` "saving a target previews the personal-rules line and the refresh".
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: the page at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W6c/`.
2. Run the compare-screenshots skill: candidate vs `assets/target/deploy-*`.
   **Slice variable:** the target list and the form. **Crop/mask:** the page body and the form dialog. **Out of scope:**
   the rendered DEPLOY.md typography. **Permitted differences:** D20 to D23 cuts; real data.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Form layout at 400 px.

## Must stay green

All standing gates.

## Feedback that would change it

None expected; the secrets rules are a firewall.
