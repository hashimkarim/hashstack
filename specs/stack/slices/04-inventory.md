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

## Outcome

Shipped `src/readers.ts` (`ROOTS`, `READERS` with a confidence per agent and
root) and `src/inventory.ts` (`scan`, `tokenBill`, `idOf`, `keyOf`, the
read-only `PluginPort` with an empty default), and `hashstack skills`.
`status`, `status --json` and `doctor` count through `tokenBill`; the
existing fixtures' totals are pinned in `tests/inventory.test.ts`.

Where the slice was silent or collided with itself:

- **`bytes` is the UTF-8 size of the frontmatter block**, not name +
  description. That is what `status` always counted, so its totals hold;
  data.md says so. Non-ASCII text now counts bytes, not characters.
- **`tokenBill` counts each folder name once**, first in scan order (Claude's
  folder, then `.agents`, then the rest), active and drifted rows only. That
  is the old rule extended to every root, so existing totals hold.
- **`scan` takes `selected: Record<SkillRef, category>` instead of the
  manifest.** Nothing in the listed inputs says which category selects a
  ref, and importing `selection.ts` would break the dependency direction.
  The caller (slice 07) passes it from `resolve()`.
- **Parked keys:** a key with nothing on disk becomes a thin row (0 bytes, no
  readers, state `parked`); a key that matches any entry of a skill on disk
  (its folder or a link to it) marks that row `drifted`, since apply must
  park it again.
- **Only a real folder in `.agents` can be managed.** An install-record entry
  matches a row by `dir` and scope only when the row is a real folder (not a
  link) in the `agents` root; a same-name folder in `.gemini`, `.codex` or `.cursor`
  stays "yours" (the slice 01 data-loss case).
- **Row ids are `idOf(keyOf(row))`**: data.md's parkId formula
  (`sha256(JSON of the key with sorted keys).slice(0, 12)`) over the row's
  ParkKey, so they are stable across temp HOMEs. That they equal slice 05's
  park ids holds only if park.ts uses the same function; check at
  integration.
- **Reader roots** cover every user root research.md lists inside HOME,
  including Antigravity's two and `~/.claude/skills/synced`; `/etc/codex/skills`
  is outside HOME and not scanned. Physical identity is the `realpath` of
  every entry, so a root folder behind a link doesn't split a skill in two. Antigravity is unconfirmed everywhere,
  since its docs are disputed.
- **Disabled plugins give no rows**: no agent reads them. Enabled plugins'
  rows count in `tokenBill` (data.md: the count is over active rows), so the
  totals grow once slice 06 passes a real port; the README's panel paragraph
  ("plugin skills aren't counted") changes then.
- **Near-duplicates**: Jaccard over word-pair shingles of descriptions, at
  0.5; same-name pairs are left to `duplicates`. The fixture set's only
  paraphrase scores 0.56, the closest same-topic pair 0.19.
- **`connector` owners and `modified` state** aren't produced yet: connectors
  join the manifest in slice 08, and modified needs the hashes slices 05 and
  12 keep.
- **`skills` scans no project folders yet**: `config.projects` arrives with
  config v2 (slice 07). `scan` already takes `projects`.
- **`ParkKey` and the install record's shape are declared in `inventory.ts`**
  as the shapes it reads; slice 05 owns them, and the integrator should make
  one module import the other's.
