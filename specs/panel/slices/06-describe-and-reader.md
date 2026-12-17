# 06: Describe and read any skill

Depends on 05b1 (paths) and 05b2 (summaries parser). Unblocks 09, W2, W4a,
G3a.

## Contract unlocked

Any skill, installed, disabled or only offered, has a description, a token
figure and readable SKILL.md text, from one command.

## API seam

- `src/fetch.ts` (new): the `Fetcher` port and URL allowlist per
  [data.md](../data.md). `HASHSTACK_FETCH_BASE` accepts loopback only.
- `src/describe.ts` (new): `describe(read, idOrRef): SkillDescription`
  and `text(read, idOrRef, fetcher): Promise<SkillText>`.
  - Text order: on disk → the disabled store (today `skills show` refuses
    disabled skills; the folder is there) → `~/.cache/hashstack/skill-md/`
    → fetch by `path` (curated) or by the cached tree (non-curated).
  - Plain text only, 256 KB cap, `truncated` set past it.
  - Tokens: exact from frontmatter when on disk or cached, else the
    listing-description estimate (D4).
  - Two sync exports, `own(…)` (the own description: disk frontmatter,
    else the cached listing at the pin) and `tokensFor(…)` (a `Tokens`
    value), built on `frontmatter()` and `tokensOf()` from
    `src/inventory.ts`. They are the one description rule and the one
    token rule; `describe` uses them too.
- `src/cli.ts`: `skills show <id|ref> [--json]` replaces `cmdSkillShow`'s
  body with `describe` and `text`.
- `src/stack-state.ts`: `cardSource` (which builds each `CardSkill`)
  calls `own` and `tokensFor`, so `CardSkill` gains `id`, `description`,
  `summary`, `tokens`, `updateAvailable` from disk rows and the cached
  listing only (status never fetches), and each skills-cli `CardSource`
  gains `listing: "cached" | "notCached"` so W2 knows when to ask for the
  listing; `PresetView.tokens` is the sum of
  `tokensFor` over the picks. `compareState`'s presets carry the same
  `Tokens` sum, and its `{ known, unknown }` shape and local `tokensOf`
  go (`compare --json` changes in data.md).
- `src/ui.ts`: `/api/skill?ref=` or `?id=` runs `skills show … --json`.

## What the human can run or see

`node src/cli.ts skills show anthropic-skills:frontend-design` prints its
description, "about N tokens", tested version and the full SKILL.md as
plain text, before it is installed. A disabled skill reads the same way.

## Verification

- New: `tests/describe.test.ts` "a disabled skill's text is read from the
  store", "an offered skill is fetched once, then read from the cache",
  "text over 256 KB is cut and marked truncated", "an estimate is marked
  not exact; frontmatter on disk is exact", "a summary for another commit
  is not shown".
- New: `tests/stack-cli.test.ts` "a card skill, its preset and compare
  --json report the same tokens" (one token rule).
- New: `tests/fetch.test.ts` "only the raw and tree URL shapes are
  allowed", "the base override accepts loopback only", "no request leaves
  loopback during the suite" (a guard that fails any non-loopback socket).
- New: `tests/ui.test.ts` "a SKILL.md with HTML is served as JSON text,
  never as HTML" (closed-spec invariant: never rendered).
- Goldens: `show-*.json` in `populated` and `offline` (offline: cached
  text works, uncached reads `unavailable`).

## Delegated decisions

Cache file naming inside the folder beyond data.md; error wording for
`unavailable`.

## Must stay green

All standing gates; `tests/stack-isolation.test.ts`; the CSP test.

## Feedback that would change it

If 05a1 switched to the fallback, the fetch step becomes "install into a
cache project, read the file, delete the project"; this slice is resliced
before it starts.
