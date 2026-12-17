# W6a: Agents and rules

Split from the canonical W6 (agents, profiles, deploy, setup and updates
are five pages with five targets). Depends on W1a, 03a and 08. Unblocks G4a.

## Contract unlocked

One page for agents and their rules: each agent with one status (from `rulesLabel`), sign-in state and Install where the catalog has an installer, Refresh rules and Set up rules (each previews), and hashstack's rules and Your personal rules viewable read-only with their paths (D8). Rule-file backups live on Profiles and backups (W6b, D38).

## API seam

- `web/src/components/agents.tsx` (new): `status.agents`, `agents --json` (catalog, sign-in), `status.personalRules`.
- Rules text: a read-only `<pre>` from `GET /api/rules?which=core|personal`, which runs `rules show <which> --json` (08; the server reads no file itself); an "Open the file" line shows the path to copy (the panel never writes rule text).
- Actions: `rules-refresh`, `rules-setup`, `rules-profiles`, `agent-install`, all through confirm-steps.
- The per-agent "Wire" button that rewired every agent goes; one page-level Refresh rules says it covers every agent.

## What the human can run or see

`node tests/panel-fixture.ts populated --serve` → Agents and rules: refresh rules with a preview, view personal rules.

## Verification

- New: `tests/ui.test.ts` "/api/rules runs rules show and refuses any other name".
- Tauri e2e: "Refresh rules previews, then runs".
- Panel freshness.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: the page at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W6a/`.
2. Run the compare-screenshots skill: candidate vs `assets/target/agents-*`.
   **Slice variable:** agent rows and the rules block: one status per agent, block hierarchy. **Crop/mask:** the page body; mask rail and top bar. **Out of scope:**
   the rules text block beyond legibility. **Permitted differences:** D20 to D23 cuts; real data.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check.

## Delegated decisions

Order of blocks on the page.

## Must stay green

All standing gates.

## Feedback that would change it

If the human wants personal rules editable in the panel, D8 is vetoed and this slice gains an editor; data.md first.
