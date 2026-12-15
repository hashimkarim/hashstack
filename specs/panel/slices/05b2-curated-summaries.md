# 05b2: Curated summaries (stack/summaries.json)

Split from the canonical 05b. Depends on 05b1. Unblocks 06 (summaries
appear when present; 06 can start before the review lands).

## Contract unlocked

A short plain summary for skills whose own description is missing or
unclear, written at curate time and reviewed by a human, so users never
pay tokens for it (user decision 4, D3).

## API seam

- `stack/summaries.json` per [data.md](../data.md); `parseSummaries` in
  `src/manifest.ts`, loaded by `src/stack-files.ts` `loadSummaries(root)`.
- `scripts/curate.ts --summaries`: for each current pin, lists skills
  whose listing description is empty, shorter than a threshold, or not a
  sentence, and writes candidate entries with empty strings for an agent
  to fill.
- `scripts/check-pins.ts`: fails on a key that isn't a current
  `repo@ref`, or a name the listing at that pin lacks.
- `package.json` `files` already ships `stack/`; nothing to add.

## What the human can run or see

`node scripts/curate.ts --summaries` prints the candidates;
`stack/summaries.json` is readable and short.

## Verification

- New: `tests/manifest.test.ts` "summaries parse, and every key is a
  current pin" and "a stale key fails check-pins" (recorded listings).
- New: `tests/manifest.test.ts` "a summary is one sentence of at most 140
  characters".

## Delegated decisions

The "unclear" threshold in `--summaries`; the agent prompt used to fill
candidates (kept in the script's header comment).

## Must stay green

All standing gates; `pins` job.

## Feedback that would change it

The human's review at H3 may reject or rewrite summaries; the file only
holds approved text.

## Human checkpoint H3 (blocking for the commit of summaries only)

The filled `stack/summaries.json` is shown to the user (preview-shots or
as a diff) before it is committed. The rest of the slice (parser,
script, check-pins) does not wait: it lands with an empty `summaries`
object, and the reviewed text lands when the user answers. If the user is
silent, the file stays empty and the ledger records it.
