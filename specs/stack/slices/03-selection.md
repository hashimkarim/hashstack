# 03 · Selection resolver (pure)

## Contract unlocked
Given the manifest and the config's category choices, it gives exactly which
skills are wanted, how each category should display (preset, Custom or Off),
and which conflicts to warn about.

## Seam
`src/selection.ts`, with no fs and no spawn:
- `resolve(manifest, categories, {plugins?, listed?}) → { desired: { ref, repo, pin, name }[], modes: Record<cat, {preset} | "custom" | "off">, manual: {category, source}[], warnings, ignored: string[] }`.
  `ignored` names choices that point at something the manifest no longer has
  (a renamed preset, an unoffered ref); they select nothing.
- `displayMode(catChoice, category)`: a custom list equal to a preset's picks
  shows as that preset.
- `toggle(catChoice, category, ref, on)`: any tick or untick turns the choice
  into `{custom}`, starting from the current picks.
- `sameName(desired)`: picks whose `dir` collides become a `same-name`
  warning. `toggle` treats them as a radio pair: ticking one unticks the
  other, and both stay visible.

## Human can run
Unit tests only. This is the engine the panel's checkboxes call later.

## Verification
`tests/selection.test.ts` covers:
- preset → desired
- custom mixing across sources (1 of 65 from one source plus picks from
  another)
- Off
- a custom list equal to a preset shows as that preset
- a manifest conflict gives a warning, not a block
- a plugin conflict warns only when the plugin is enabled (the plugin state
  is passed in)
- manual sources show as "selected (manual)"
- the same-name radio pair
- show-all refs in Custom are accepted only when flagged as listed (slice 10
  passes that in)

## Delegated decisions
Internal naming.

## Must stay green
Everything. This is a new module with nothing wired to it yet.

## Feedback that would change this
The user wants conflicts to block, or same-name picks to install side by side
with `--rename`.
