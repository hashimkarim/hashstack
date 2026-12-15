# 02 · Manifest model, `stack/manifest.json`, pin check

## Contract unlocked
A typed, validated manifest with real pinned and credited content, including
the Design alternatives and their dated check notes.

## Seam
- `src/manifest.ts`:
  - types `Manifest`, `Source`, `Offer`, `Category`, `Preset`, `Requirement`,
    `Check`, `Conflict`, `SkillRef`
  - `parseManifest(json): Manifest | string[]`
  - `loadManifest(root)`
  - `refOf(source, name)` and `splitRef(ref)`

  Shapes and rules are in [data.md](../data.md).
- `stack/manifest.json`: added next to `bundles/bundles.json` (the old file is
  deleted in slice 08). Categories: Design, Coding workflow, Hardware,
  Academic, Scraping, Release (coming soon). Design presets:
  - `frontend-design + unslop` (recommended)
  - `open-design (subset)`
  - `astryx`
  - `ui-ux-pro-max`
  - `stitch`
  - plus the greyed "Open Design app" listing
- `scripts/curate.ts`: a maintainer tool that reads a source at its pin
  through the recorded or real `-l` listing and prints offers and description
  bytes.
- `scripts/check-pins.ts` iterates manifest sources and checks:
  - every offer name exists in `-l` at the pin, matched by frontmatter name;
  - the licence file exists;
  - the HEAD drift report keeps using the GitHub API.

## Curation work in this slice
- Read each open-design candidate in research.md at the pin. Keep only
  originals that work without the Open Design app.
- Write each preset's `check.note`: neutral, fresh, at most two sentences,
  stating requirements and conflicts. Never copy private notes.
- Add the `conflicts` entries for the collisions listed in research.md.
- Convert today's `manual` entries to `skills-cli` wherever the pinned CLI
  installs them: probe kicad-happy, wokwi, thesis-skills and Scrapling with
  `-l` and a temp-HOME install. Keep the rest as `manual` sources (see
  data.md), including the connectors' manual entries.
- Add the plugin conflict for `frontend-design@claude-plugins-official`.

## Human can run
- `node -e "import('./src/manifest.ts').then(m=>console.log(m.loadManifest('.')))"`
- `node scripts/check-pins.ts`

## Verification
- `tests/manifest.test.ts` covers:
  - every rule in data.md, with one failing fixture per rule;
  - the real `stack/manifest.json` validates;
  - Stitch's `::` names survive the round trip;
  - `requires` can't hold a value.
- `check-pins` passes against recorded listings in tests and the real network
  in CI.

## Delegated decisions
- Category and preset ids, titles and order.
- The exact open-design subset, within the "standalone original" rule.

## Must stay green
The old bundle model is untouched; everything still reads `bundles.json`.

## Outcome (2026-12-15)
Done. Curation results are in [research.md](../research.md#curation-slice-02-read-at-the-pins);
calls in [decisions.md](../decisions.md).

## Feedback that would change this
The user wants a different recommended preset, or more alternatives per
category.
