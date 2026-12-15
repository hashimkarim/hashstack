# 05b1: Shipped data: offer path, preset about, requires.check

Split from the canonical 05b (which bundled manifest fields with the
summaries file and its human review). Depends on 05a1. Unblocks 05b2, 06,
07b.

## Contract unlocked

The manifest carries what the panel needs that it lacks today: where each
offer's SKILL.md lives at the pin, one plain sentence per preset, and a
machine check per requirement ([data.md](../data.md) "Manifest
additions").

## API seam

- `src/manifest.ts`: `Offer.path` (required for skills-cli offers),
  `Preset.about` (required, ≤ 140 characters), `Requirement.check`
  (optional), validated in `parseManifest` and `parseConnectors`. `path`
  must match the safe-path rule (no `..`, no leading `/`).
- `stack/manifest.json`, `stack/connectors.json`: every offer gets
  `path` from 05a1's table; every preset gets `about` (the mockup C2
  sentences are the starting copy); requirements get `check` where a
  program can be found (Python 3, wokwi-cli 0.29, the Astryx CLI,
  scrapling) and `"by-hand"` where only a person can tell (a Stitch
  account and MCP server).
- `scripts/curate.ts <repo> <sha> --paths`: prints each listed skill's
  folder from the tree plus frontmatter-name match, for the curator to
  paste.
- `tests/stack-network.e2e.ts` (weekly): asserts each offer's `path`
  equals the `skillPath` in a real install's lockfile.
- `status --json` passes `about` and `requires[].check` through in
  `PresetView` (data.md).

## What the human can run or see

`node src/cli.ts stack --json` shows `about` per preset; `node
scripts/curate.ts <repo> <sha> --paths` lists folders.

## Verification

- New: `tests/manifest.test.ts` "every skills-cli offer has a safe path",
  "every preset has an about sentence of at most 140 characters",
  "a check names at least one program or is by-hand", "a path with .. is
  refused".
- New: `tests/manifest.test.ts` "a preset's check.commits equals its
  sources' refs" (D23; fails CI on a moved tested version).
- Update: `tests/stack-network.e2e.ts` "offer paths match a real
  install's skillPath".
- `node scripts/check-pins.ts --recorded tests/fixtures/stack/upstream`
  passes.
- Goldens regenerated: only the new fields differ.

## Delegated decisions

The exact `about` sentences (plain, sentence case, no jargon from the old
words); version probe args per tool.

## Must stay green

All standing gates; `node scripts/check-pins.ts` in the `pins` job.

## Feedback that would change it

A curator who finds `about` redundant with `title` for one-skill presets
may propose letting `about` be optional there; that changes data.md first.
