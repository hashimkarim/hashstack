# Decisions ledger

Seeded on 2026-12-15 from the synthesis of four independent drafts (A
fewest slices, B risk first, C seam quality, D cross-surface parity, the
last on a second model family). Every entry is **taken; the user may veto
at H1** (a non-blocking checkpoint after slice 00: with no answer within
the window, the default proceeds). Implementing passes append below
"Added during the build", one entry per decision a slice had to make that
the spec did not.

No copy of the four drafts for this feature was found when the spec was
written; where they disagreed is recorded here only as far as the
synthesis states it, under "Where the drafts split".

Binding user decisions (not up for veto here) are in the README under
"What the user decided".

## Taken

### D1. One vocabulary, renamed everywhere in one cutover
- **Decision:** the words table in [words.md](words.md), applied to UI,
  CLI, JSON, on-disk names and code identifiers in slice 02.
- **Why:** labels already disagree across surfaces (web "Gemini /
  Antigravity" vs gpui "Gemini CLI"; gpui `confirm_text` says "parked").
  The user asked for one common lingo and a hard cutover.
- **Alternative:** rename only user-facing strings and keep `park` in code
  and JSON.
- **Verdict:** taken; user may veto at H1.

### D2. SKILL.md before install: recorded path plus an allowlisted fetch
- **Decision:** curate-time `path` per offer; runtime fetch from
  `raw.githubusercontent.com/<repo>/<commit>/<path>` through the `Fetcher`
  port in `src/fetch.ts`; the GitHub tree API only for non-curated
  entries, once per repo@commit; cache under `~/.cache/hashstack/skill-md/`,
  256 KB cap, plain text.
- **Why:** the skills CLI listing has name and description but no path;
  raw fetches cost no API quota and answered in ~220 ms (research R1, R2).
- **Alternative:** a throwaway `skills add -p` into a cache project and
  read `skills-lock.json` `skillPath` (slow, runs the skills CLI, writes a
  project). Kept as the fallback if spike 05a1 fails.
- **Verdict:** taken; user may veto at H1 or H2.

### D3. Descriptions: live listing plus curated summaries
- **Decision:** a skill's own description comes from the cached listing
  at the pin (loaded per source when visible; status never fetches). A
  curated one-line summary lives in `stack/summaries.json`, keyed by
  repo@sha, written by an agent at curate time and reviewed before commit.
- **Why:** user decision 4; users never pay tokens; a pin move hides a
  stale summary.
- **Alternative:** summaries keyed by ref only (they would silently
  outlive the text they summarise).
- **Verdict:** taken; user may veto at H1.

### D4. Token cost before install is an estimate
- **Decision:** "about N tokens" from the listing description; exact once
  the SKILL.md frontmatter is on disk or cached.
- **Why:** the description is what loads into every session; the
  frontmatter is unavailable before install without a fetch.
- **Alternative:** fetch every SKILL.md to show exact numbers (network on
  every category page).
- **Verdict:** taken; user may veto at H1.

### D5. Plugin skills appear in "Loaded into every session"
- **Decision:** a separate labelled segment of the ruler, filled from
  `health --json`.
- **Why:** closes the closed spec's "needs your call" on the plugin-blind
  token bill without making `status` start `claude`.
- **Alternative:** keep them out (the closed spec's provisional call).
- **Verdict:** taken; user may veto at H1.

### D6. Remove stays an immediate action
- **Decision:** Remove has its own destructive confirm and is not an
  unsaved change.
- **Why:** it is not desired state, and rerunning apply can't finish it.
- **Alternative:** put Remove in the drawer with everything else.
- **Verdict:** taken; user may veto at H1.

### D7. Unfinished apply shows remaining steps only
- **Decision:** Home shows the steps `stack apply --dry-run` would still
  take; no "2 of 5 done".
- **Why:** the closed spec decided against a progress journal; the plan
  recomputes what is left.
- **Alternative:** a journal of done steps.
- **Verdict:** taken; user may veto at H1.

### D8. Personal rules are view-only in the panel and gpui
- **Decision:** show the file read-only with an "open the file" pointer.
- **Why:** editing belongs in the user's editor; the panel never writes
  rule text.
- **Alternative:** an in-panel editor.
- **Verdict:** taken; user may veto at H1.

### D9. gpui reaches full parity in this spec, with a budget spike
- **Decision:** each gpui slice follows its web twin. G0 builds one
  category page end to end; if it costs more than about 2.5 times the web
  slice, the human may move gpui to a second wave (H2, non-blocking,
  default continue).
- **Why:** user decision 2; the cost is the biggest unknown.
- **Alternative:** gpui after the whole web lane.
- **Verdict:** taken; user may veto at H1 or H2.

### D10. Rule-backup restore never writes `~/.claude/settings.json`
- **Decision:** `BACKED_UP` in `src/profiles.ts` stays as is; `restore()`
  skips `.claude/settings.json` in both the present and absent branches,
  and the preview lists it under `excluded`.
- **Why:** today's restore copies or deletes it, which breaks the standing
  firewall (research F1).
- **Alternative:** drop it from `BACKED_UP` (the firewall says
  `BACKED_UP` is unchanged).
- **Verdict:** taken; user may veto at H1.

### D11. A profile naming an uninstalled plugin warns and skips
- **Decision:** `profileConfig` adds one warning per saved plugin that is
  no longer installed.
- **Why:** closes the closed spec's second "needs your call".
- **Alternative:** stay silent.
- **Verdict:** taken; user may veto at H1.

### D12. Remaining command names
- **Decision:** `delete` → `remove`; `restore` stays; `stack adopt` →
  `stack manage`; `stack pick --add/--drop` → `stack enable|disable`;
  `connect`/`disconnect` → `connector on|off`; `rewire` → `rules refresh`
  and `rules setup`; `doctor` → `health`; `--behind` → `--updates`;
  `--dupes` → `--duplicates`; `sources --all` stays.
- **Why:** match the UI words; `health` because `check` is taken by
  `presets[].check` and `check-pins`.
- **Alternative:** `doctor` → `check`; keep `connect`.
- **Verdict:** taken; user may veto at H1.

### D13. The batch is `stack apply --changes`
- **Decision:** one apply command; without `--changes` it converges as
  today.
- **Why:** one writer path; no second "apply" verb.
- **Alternative:** a new `hashstack changes` command.
- **Verdict:** taken; user may veto at H1.

### D14. JSON enums are camelCase, with sibling labels
- **Decision:** multi-word enum values become camelCase (`ownMix`,
  `notChosen`, `setUp`, `notSetUp`, `projectLevel`, `samePlace`,
  `outsideHashstack`, `notInstalled`); each rendered enum ships a label
  from `src/words.ts`.
- **Why:** today mixes spaces ("not wired"), kebab (`project-level`,
  `managed-unselected`) and single words; one style, and no client label
  maps.
- **Alternative:** rename only the words the table forces.
- **Verdict:** taken; user may veto at H1.

### D15. On-disk store and config keys follow the words
- **Decision:** `parked/` → `disabled/`, config `parked` → `disabled`,
  choice `custom` → `ownMix`, config version 3, stack profile version 2;
  `connected` and `releasing` stay. Nothing old is read.
- **Why:** user's standing choice (no migration); nothing is stranded on
  the maintainer's machine (R6).
- **Alternative:** keep on-disk names and translate at the edges.
- **Verdict:** taken; user may veto at H1.

### D16. Code identifiers are renamed too
- **Decision:** `src/park.ts` → `src/disable.ts`, `ParkKey` →
  `DisableKey`, and the rest of words.md "Code names".
- **Why:** the forbidden-words test can then scan source, not only
  strings, so a missed rename fails a build. The end state reads as
  designed today.
- **Alternative:** scan only user-visible strings.
- **Verdict:** taken; user may veto at H1.

### D17. One label for Gemini
- **Decision:** "Gemini".
- **Why:** the agent id is `gemini`; "Gemini CLI" names a binary and
  "Gemini / Antigravity" a reader pair that the readers table already
  shows.
- **Alternative:** "Gemini / Antigravity".
- **Verdict:** taken; user may veto at H1.

### D18. Connected apps keep `connector` in the CLI and `connected` on disk
- **Decision:** UI label "Connected apps"; CLI `connector on|off`;
  config key `connected` unchanged.
- **Why:** "connected" already reads right for the UI label; renaming the
  key buys nothing.
- **Alternative:** `connectors` as the config key.
- **Verdict:** taken; user may veto at H1.

### D19. Rules states
- **Decision:** `wired` → `setUp`, `not wired` → `notSetUp`, `missing`
  stays, `project-level` → `projectLevel`.
- **Why:** D14 and the words table.
- **Verdict:** taken; user may veto at H1.

### D20. "You've edited it" is cut
- **Decision:** no modified-skill state.
- **Why:** the closed spec dropped the never-built "modified locally"
  wording; there is no source.
- **Verdict:** taken; user may veto at H1.

### D21. Plugin "Update available" is cut
- **Why:** Claude reports no latest version for a plugin.
- **Verdict:** taken; user may veto at H1.

### D22. "hashstack: newer version" only after "Check for updates"
- **Decision:** `hashstack update --check` (network) is the only source;
  never checked in the background.
- **Why:** no runtime network call without a user action.
- **Verdict:** taken; user may veto at H1.

### D23. "Tested version moved" is info, enforced in CI
- **Decision:** a preset `check.commits` that differs from the source ref
  shows as info on Home; `scripts/check-pins.ts` and
  `tests/manifest.test.ts` fail on it.
- **Why:** it is a curator fault, not a user action.
- **Verdict:** taken; user may veto at H1.

### D24. Requirements get an optional machine check
- **Decision:** `requires[].check = { bin[], version? } | "by-hand"`;
  three states met / not found / can't check here; env vars and secrets
  never probed.
- **Why:** user decision 7 (needs met) without storing or reading secrets.
- **Verdict:** taken; user may veto at H1.

### D25. PATH lookup reuses `locate()` (contradiction with the synthesis)
- **Decision:** move `locate()` from `src/cli.ts` into `src/needs.ts` and
  use it for both agent detection and needs.
- **Why:** the synthesis said "PATH scan in-process, no spawn", but the
  code already finds programs with `which`/`where`, including the Windows
  rule that skips npm's extensionless shim. Two PATH lookups would be two
  owners. Health is allowed to spawn.
- **Alternative:** an in-process PATH scan used by both.
- **Verdict:** taken; user may veto at H1.

### D26. Each preset carries one plain sentence (`about`)
- **Decision:** add `about` to presets in the manifest.
- **Why:** mockup C2's choice rows show a sentence per preset
  ("choice-say"); the manifest has only `title`. The synthesis missed this
  field.
- **Verdict:** taken; user may veto at H1.

### D27. The server requires a fetched preview before an action
- **Decision:** `/api/action` refuses unless `/api/preview` ran for the
  same action and body in this session.
- **Why:** user decision 5 enforced at the seam, not by each component.
- **Alternative:** rely on each UI to confirm.
- **Verdict:** taken; user may veto at H1.

### D28. Category choices, switches, connectors and plugins go only through the drawer
- **Decision:** they are intents for `changes-apply`; there is no
  immediate per-switch action left in `ACTIONS`.
- **Why:** mockup C2: every switch and choice becomes an unsaved change.
- **Verdict:** taken; user may veto at H1.

### D30. The web lane is built on one branch and lands together
- **Decision:** W1a to W6e commit on one branch; it lands on `main` when
  W6e is done (not in the synthesis: added by the spec writer).
- **Why:** W1a deletes the old pages; landing slice by slice would leave
  `main` with a panel missing pages, or need old components mounted in the
  new shell (a transitional mix the invariants forbid).
- **Alternative:** keep each old page mounted in the new shell until its
  slice replaces it, named as scaffolding removed by W6e.
- **Caveat:** CI runs on `push` to `main` and on `pull_request`, so a
  branch without a pull request gets no CI. Each slice runs the standing
  gates locally and declares it; CI judges when the lane lands (or on a
  pull request if the human opens one).
- **Verdict:** taken; user may veto at H1.

### D31. Plugin conflicts come from health only
- **Decision:** `status --json` reports manifest conflicts that need no
  Claude answer (pairs, same-place); plugin conflicts appear only in
  `health.plugins.conflicts`, merged by the clients after first paint.
- **Why:** status never asks Claude, and the config's plugin record shows
  only switches made through hashstack, so it can't say whether a plugin
  is on.
- **Alternative:** report a plugin conflict in status when the config
  records the plugin enabled (partial and misleading).
- **Verdict:** taken; user may veto at H1.

### D29. Inventory gaps deliberately not done
- **Decision:** no CLI equivalent for a total skill count, jumping from
  the bill to a card, the panel opening by itself on first run, or a
  remembered tab; the panel's deploy edit keeps replacing (merge stays a
  CLI convenience); editing personal rules stays in the editor (D8).
- **Why:** each is navigation or presentation with no CLI meaning, or a
  convenience the other surface doesn't need. User decision 2 asks for CLI
  equivalents "where missing" for capabilities, not for UI state.
- **Alternative:** a CLI flag per item.
- **Verdict:** taken; user may veto at H1.

## Where the drafts split

The synthesis kept which calls the four drafts agreed on and the
alternative each decision beat. It did not keep a per-draft record of who
argued for what, so this table attributes no positions to single drafts.

**All four agreed** (firm ground): the CLI owns every rule, label and step,
and clients only render JSON and send intents; `status --json` stays fast
and Claude-free, with Claude- and PATH-dependent facts in a separate
`health --json`; one batch seam behind the drawer, with Enable all and
Disable all expanded in the CLI; one atomic rename before parallel work,
guarded by a forbidden-words test, with contract types and goldens first;
a `--dry-run --json` preview for every write, proven read-only by a test;
SKILL.md before install needs a recorded path; web and gpui read the same
generated fixtures.

**Alternatives that lost:**

| Question | Taken | Lost, and why |
|---|---|---|
| Where Claude-dependent facts live | `health --json`, fetched after first paint | in `status --json`: every status would start `claude` |
| How Enable all reaches the CLI | source-level intents expanded in the CLI | the panel sending ref lists: the server caps them at 64 and open-design lists about 170 |
| `doctor` becomes | `health` | `check`: collides with `presets[].check` and `check-pins` |
| SKILL.md path | curate-time recorded path, raw fetch | `skills add -p` into a cache project and read `skillPath` (kept as the fallback) |
| gpui timing | full parity, each slice after its web twin, budget spike first | a second wave by default; the spike lets the human choose it at H2 |
| Remove | immediate, with its own confirm | in the drawer: it isn't desired state |
| Unfinished apply | remaining steps only | a progress journal (the closed spec rejected one) |
| Restore and `settings.json` | restore skips it, `BACKED_UP` unchanged | removing it from `BACKED_UP` (firewall) |
| PATH lookup | reuse `locate()` (D25, a code contradiction) | the synthesis's in-process scan |

## Added during the build

(Empty. Append here: decision, why, alternative, slice, verdict.)
