# 04 · Readers table and inventory scanner (read-only)

## Contract unlocked
One honest list of every skill any agent can see, with owner, readers, token
cost, duplicates and state. The token count moves here.

## Seam
- `src/readers.ts`: `READERS: Record<AgentId, { user: string[]; project: string[]; confidence }>`
  from research.md, marked with slice 01's probe results.
- `src/inventory.ts`:
  - `scan(home, { projects, manifest, installRecord, parked, plugins }): SkillRow[]`
    (shape in data.md). It walks each reader root once, uses
    `lstat`/`realpath` to group links to one physical skill, parses
    frontmatter (reusing the CRLF-safe regex from `contextBill`), and
    computes `bytes` as UTF-8.
  - `tokenBill(rows)` replaces `contextBill()` in `src/cli.ts`.
- Plugin rows come from a read-only `PluginPort.installed()`, stubbed here and
  implemented in slice 06.
- Near-duplicates use word shingles over descriptions with a conservative
  threshold, backed by fixtures. They are advisory only.
- `hashstack skills [--json] [--agent a] [--owner o] [--parked] [--dupes]` is
  added as a new read-only command.

## Human can run
`hashstack skills` on a temp HOME built from fixtures, and on the real HOME
(it's read-only).

## Verification
- `tests/inventory.test.ts` over the fixture homes:
  - a canonical folder with a `.claude` link is one row with two readers;
  - a link into a git checkout is owned by "yours";
  - the same name in two roots gives duplicates;
  - dangling links are reported as missing;
  - a skills-dir plugin is treated as a plugin;
  - CRLF and non-ASCII descriptions;
  - the park folder is never scanned.
- `status` token totals for the existing fixtures are unchanged.
- `status` writes nothing (snapshot the HOME tree before and after).

## Delegated decisions
The near-duplicate threshold, within "few false positives on the fixture set".

## Must stay green
`status --json` keeps its current keys. `skills` is additive.

## Feedback that would change this
The user wants project folders discovered automatically. The current rule is
no crawling: only `config.projects`.
