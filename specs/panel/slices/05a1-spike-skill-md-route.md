# 05a1: Spike: where each SKILL.md lives at the pin

Split from the canonical 05a (which bundled three unrelated spikes).
Depends on 02. Parallel early. Unblocks 05b1.

## Contract unlocked

Proof that a curate-time `path` per offer plus a raw fetch at the pinned
commit gives the same SKILL.md a real install gives (D2), or the switch to
the fallback.

## API seam

Throwaway, under the scratchpad, not in `src/`: a script that for every
skills-cli source in `stack/manifest.json` and `stack/connectors.json`
fetches the tree at `ref` (research R2), finds each offer's folder by
frontmatter name, fetches its SKILL.md raw (R1), and compares the folder
with the `skillPath` that a real `skills add` writes into a throwaway
project's lockfile.

## What the human can run or see

A table in [research.md](../research.md) under a new heading "R7. SKILL.md
route": source, offer, tree path, lockfile `skillPath`, match, raw status,
bytes.

## Verification

- Pass: every curated offer matches and every raw fetch is 200.
- Record the tree call count and remaining rate limit.
- Network only; run it once, never in CI. No real HOME: the throwaway
  project and HOME live in the scratchpad.

## Delegated decisions

Script language and shape (it is thrown away). Which project folder the
throwaway install uses.

## Must stay green

Nothing in the repo changes except research.md.

## Feedback that would change it

Any mismatch: record it, switch D2 to the `skills add -p` fallback in
decisions.md, and reslice 05b1 and 06 before they start. H2 below.

## Human checkpoint H2, SKILL.md part (non-blocking)

Show the R7 table with the preview-shots skill (or as text). Wait about 5
minutes. If silent, the evidence decides: a full match keeps D2; record the
outcome in decisions.md and continue.
