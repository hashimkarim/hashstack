# 07b: Needs met

Split from the canonical 07. Depends on 07a, 05b1 (requires.check) and
05a3 (desktop PATH wording). Unblocks W2's needs line, W1b's needs items.

## Contract unlocked

"Needs Python 3, which you have" / "which isn't installed" / "check this
yourself", from a real check, never from secrets.

## API seam

- `src/needs.ts` (new): `needs(sources, locate, run): NeedResult[]` per
  [data.md](../data.md). `locate()` moves here from `src/agents.ts`
  (where 07a put it; D25, D33); `src/agents.ts` imports it from
  `needs.ts`, so there is one PATH owner.
- Version probes run through the `Runner` with a short timeout; the first
  `x.y[.z]` in the output is compared with `min`.
- `src/health.ts` adds `needs` and the `needMissing` attention kind
  (fix: docs link).

## What the human can run or see

`node src/cli.ts health` with a fake `python3` on PATH says "Needs Python
3, which you have"; without it, the item appears in the attention list.

## Verification

- New: `tests/needs.test.ts` "every bin found is met", "a missing bin is
  notFound", "a version below min is notFound and says which version was
  found", "by-hand and no-check are cantCheck", "an env var in a label is
  never read" (the test sets a token variable and asserts no output or
  probe mentions it), "the desktop-PATH wording from 05a3 is used when PATH
  is a desktop default".
- `tests/cli.test.ts` agent detection tests pass with `locate()` moved.
- Goldens: `health.json` `needs` in `populated` (fake bins) and `fresh`.

## Delegated decisions

Probe timeout; version regex details.

## Must stay green

All standing gates. Secrets never stored or read.

## Feedback that would change it

A requirement that can only be checked by reading an env var stays
`cantCheck`; changing that is a firewall question for the human.
