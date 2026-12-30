# Decisions ledger

Seeded on 2026-12-15 from the synthesis of four independent drafts (A
fewest slices, B risk first, C seam quality, D cross-surface parity, the
last on a second model family). Every entry is **taken; the user may veto
at H1** (a non-blocking checkpoint after slice 00: with no answer within
the window, the default proceeds). Implementing passes append below
"Added during the build", one entry per decision a slice had to make that
the spec did not.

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
- **Verdict:** the user's own wording calls bind and are not up for veto:
  Enabled / Disabled with Enable / Disable for skills and Claude plugins,
  On / Off for categories and connected apps, `park` → `disable`,
  `unpark` → `enable`, `plugin on|off` → `plugin enable|disable`, JSON
  `parked` → `disabled`, and the CLI renamed to match ("yes rename the
  cli too"). The other words.md rows and the code identifiers are taken;
  the user may veto those at H1.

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
  outlive the text they summarise). Rejected by the user when asked:
  (a) the curate script copies descriptions into the manifest, which
  works offline but is static (the user asked for "a dynamic way"; the
  cost of the chosen route is that a source whose listing isn't cached
  shows no description offline); (b) a Summarise button that runs the
  user's own agent (costs the user tokens and needs a signed-in agent);
  (c) the live listing only, with no curated summaries.
- **Verdict:** binding (user chose "Live upstream + agent at curate
  time").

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

### D9. gpui reaches full parity in this spec, after the web lane, with a budget spike
- **Decision:** G0 (foundation and the one-page budget spike) lands on
  `main` any time after 02. G1 to G5 start after the web lane has landed
  on `main`; from then each gpui slice lands on `main` by itself. If G0
  costs more than about 2.5 times W2 (measured when W2 is done on the
  web-lane branch), the human may move G1 to G5 to a second wave (H2,
  non-blocking, default continue).
- **Why:** user decision 2; the cost is the biggest unknown. Each gpui
  slice copies a finished web page and its tests, and the web pages reach
  `main` only when the lane lands (D30), so starting G1 earlier would
  build against a branch.
- **Alternative:** each gpui slice right after its web twin, beside the
  next web slice (the earlier plan; it would follow pages that aren't on
  `main` yet).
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
- **Decision:** "Gemini" for the `gemini` agent id; `agy` keeps
  "Antigravity". Both live in `WORDS.agent` (D32), and the catalog's setup
  list reads them from there.
- **Why:** the agent id is `gemini`; "Gemini CLI" names a binary and
  "Gemini / Antigravity" a reader pair that the readers table already
  shows. The `gemini` row in `status` also covers an installed `agy`
  (both read `~/.gemini/GEMINI.md`), so the shorter name fits it better.
- **Alternative:** "Gemini / Antigravity"; or the catalog's current
  "Gemini CLI".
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
  use it for both agent detection and needs (it passes through
  `src/agents.ts` in 07a on the way, D33).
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

### D29. Inventory gaps deliberately not done
- **Decision:** no CLI equivalent for a total skill count, jumping from
  the bill to a card, the panel opening by itself on first run, or a
  remembered tab; the panel's deploy edit keeps replacing (merge stays a
  CLI convenience); editing personal rules stays in the editor (D8); no
  select all per category on any surface (a category's choices, a preset
  or Off, already cover it; select all per source is 04 and W2).
- **Why:** each is navigation or presentation with no CLI meaning, or a
  convenience the other surface doesn't need. User decision 2 asks for CLI
  equivalents "where missing" for capabilities, not for UI state.
- **Alternative:** a CLI flag per item.
- **Verdict:** taken; user may veto at H1.

### D30. The web lane is built on one branch and lands together
- **Decision:** W1a to W6e commit on one branch; it lands on `main` when
  W6e is done (not in the synthesis: added by the spec writer). The gpui
  lane waits for it: G0 may land on `main` any time after 02, but G1 to G5
  start only after the web lane has landed, and then each gpui slice lands
  by itself (D9).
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

### D32. One agent id set, owned by the catalog
- **Decision:** the agent ids are the catalog's in `src/agents.ts`
  (`claude`, `codex`, `agy`, `gemini`, …). `src/readers.ts` drops its own
  `AgentId` (which spelled `antigravity`) and `src/cli.ts`'s `AGENTS`
  keys stay a subset of the catalog ids. `WORDS.agent` has one label per
  catalog id and `catalog()` reads its labels from it. The union is
  written once as `AgentName = keyof typeof WORDS.agent`, and `catalog()`
  is typed `Record<AgentName, AgentSpec>`, so the compiler keeps the two
  key sets equal. Slice 02 makes the switch; the forbidden-words fixture
  never lists a `WORDS.agent` value.
- **Why:** three id lists disagreed (`antigravity` in the readers table,
  `agy` in the catalog, four ids in `AGENTS`). `contract.ts` may import
  types only from `words.ts` and `manifest.ts`, and `web/` can't import
  `src/agents.ts` (it imports Node), so the union has to be spelled where
  both can reach it.
- **Alternative:** declare `AgentName` in `src/agents.ts` (unreachable from
  `contract.ts` and `web/`); or keep a separate readers id list mapped at
  the edge.
- **Verdict:** taken; user may veto at H1.

### D33. Agent detection moves to `src/agents.ts` in 07a, PATH lookup to `src/needs.ts` in 07b
- **Decision:** 07a moves `AGENTS`, `detectAgents`, `rulesState` and the
  helpers they need (`locate`, `locateAgent`, `importOf`,
  `checkoutWiredIn`, the hashstack begin/end markers) out of `src/cli.ts`
  into `src/agents.ts`; they take the home and core paths as arguments
  instead of reading `cli.ts`'s module constants. `RULE_FILES` moves from
  `src/profiles.ts` into `src/agents.ts` as the one rule-path table:
  `AGENTS[id].rules` is derived from it, and `profiles.ts` imports it
  (`BACKED_UP` unchanged). 07b then moves `locate` into `src/needs.ts`,
  which `src/agents.ts` imports.
- **Why:** `state()` and `health()` both need detection, and
  `src/agents.ts` can't import `src/cli.ts`. Moving `locate` with
  detection in 07a, then once more into its final owner in 07b, keeps
  07a from pulling 07b's module forward. D25 still holds.
- **Alternative:** create `src/needs.ts` early in 07a just to hold
  `locate`.
- **Verdict:** taken; user may veto at H1.

### D34. What replaces the client rule copies
- **Decision:** slice 01 ships `agents[].rulesOk`, `profileRules.name`
  (the pattern's source, like `deployRules`), a `<field>Display` sibling
  for each path a client shows (from `tilde()` in `src/inventory.ts`) and
  `layers[].tokens` (from `tokensOf`), and deletes web `rulesOk`,
  `PROFILE_RE`, `tilde` and `tokens()` and gpui `rules_ok` and
  `model::tokens`. The secret-source wording (web `SOURCES`: each kind's
  short label, long label and placeholder, and `sourceLabel`) moves to
  `WORDS.secret` in 02, because `src/words.ts` doesn't exist before 02.
- **Why:** the CLI owns every rule and label; each copy is a second owner.
- **Alternative:** move the secret labels in 01 into the status JSON, then
  again into `words.ts` in 02 (two moves).
- **Verdict:** taken; user may veto at H1.

### D35. Step text: one function, the whole line
- **Decision:** `stepText(op, origin)` moves from `src/plan.ts` to
  `src/steps.ts` and absorbs `plan.ts`'s `describe` (which only added the
  verb). `Step.text` is the whole line, verb included; the CLI's plan
  printout and the apply stream print it. `STEP_ORDER` is deleted.
- **Why:** with `order` gone from the JSON (03a) and steps numbered in run
  order, nothing groups by kind; a verb-less text plus a verb added by
  each printer would be two text owners. The `describe` name is freed for
  `src/describe.ts`.
- **Alternative:** keep `STEP_ORDER` in `steps.ts` and group steps by kind
  in previews.
- **Verdict:** taken; user may veto at H1.

### D36. `skills --state` arrives with the rename; there is no `--disabled`
- **Decision:** slice 02 replaces `skills --parked` and the listing form of
  `park` with `skills --state <state>`, which filters on any
  `SkillRow.state`. Slice 08 adds `--search`, `--sort` and `--scope`.
- **Why:** one filter flag, not a shorthand beside it; adding `--disabled`
  in 02 and replacing it in 08 would rename a rename.
- **Alternative:** `--disabled` in 02, `--state` in 08 with `--disabled`
  kept as shorthand (the earlier plan).
- **Verdict:** taken; user may veto at H1.

### D37. `GET /api/skills` belongs to slice 08
- **Decision:** 08 adds `GET /api/skills` to `src/ui.ts`; it runs
  `skills --json` and passes only `search`, `sort`, `state` and `scope`
  through as the CLI flags. W4b (filters and sort) and W5 (palette search)
  call it; gpui runs the command directly.
- **Why:** W4b and W5 both need it and neither depends on the other; the
  route is a thin shell over 08's flags.
- **Alternative:** W5 or W4b creates it, and the other gains a dependency.
- **Verdict:** taken; user may veto at H1.

### D38. Rule-file backups sit on "Profiles and backups"
- **Decision:** the rail follows mockup C2 verbatim, so rule-file backups
  (list, Back up now, Restore with its exclusion line) move from W6a to
  W6b ("Profiles and backups") and from G4a to G4b. W6a keeps agents,
  sign-in, rules actions and the read-only rules text.
- **Why:** C2 puts backups on that page and names it so; a page labelled
  "Profiles and backups" with the backups elsewhere would mislead.
- **Alternative:** keep backups on Agents and rules and rename the rail
  item.
- **Verdict:** taken; user may veto at H1.

### D39. Two more attention kinds from facts the CLI already has
- **Decision:** `installedTwice` (info, no fix) from the rows the existing
  same-name check in `src/inventory.ts` marks, and `disabledByHand` (info,
  fix: a `disk` intent with `on: true`) from the chosen-but-disabled check
  `src/plan.ts` already warns about. `installedTwice` arrives in 07a;
  `disabledByHand` arrives in 07c, because its fix is a `changes-apply`
  body and 07c already depends on 04 (07a doesn't). Mockup C2's
  "Compare them" button on the installed-twice item is a permitted
  difference: a `Fix` is an action or a docs link, never navigation.
- **Why:** mockup C2's Home shows both; neither needs a new scan. The
  `disk` intent already edits the hand-disable list.
- **Alternative:** cut both as permitted differences; or add a navigation
  variant to `Fix`.
- **Verdict:** taken; user may veto at H1.

### D40. The drawer's intent labels come from the CLI
- **Decision:** a `changes-apply` preview carries `Steps.intents`, one
  plain label per intent in the order sent. The drawer previews when it
  opens and after each Discard, and renders those labels; it never
  composes prose.
- **Why:** the CLI owns every label; the client would otherwise template
  words over intent fields.
- **Alternative:** the drawer renders labels from `src/words.ts`
  templates itself (client prose).
- **Verdict:** taken; user may veto at H1.

### D41. W1a's request log is a named test seam
- **Decision:** with `HASHSTACK_UI_REQUEST_LOG=<file>` set, `src/ui.ts`
  appends each `/api/preview` and `/api/action` body to that file. Unset,
  nothing is logged. The Tauri e2e reads it to assert what the page sent.
- **Why:** `web/` has no test runner and the server test can't see what a
  page sends; the name doesn't clash with the `HASHSTACK_FAKE_*`
  test variables.
- **Alternative:** read the activity stream (it shows commands, not the
  bodies the page sent).
- **Verdict:** taken; user may veto at H1.

### D42. Every config change goes through `intend`
- **Decision:** `stack set`, `stack enable|disable`, `disable|enable <id>`,
  `connector on|off`, `plugin enable|disable`, and `init`'s category step
  build intents and call `intend`; `pickOne` and the per-command
  `changeStack` lambdas are deleted, so `changeStack` takes only intents.
  `src/cli.ts` parses the `Changes` shape; `intend` owns every meaning
  check and reports it in `refused`.
- **Why:** one resolver; `init` was the one caller left that would keep a
  lambda-shaped second path.
- **Alternative:** leave `init` on its own lambda.
- **Verdict:** taken; user may veto at H1.

## Where the drafts split

Where single drafts stood out:

- **A (fewest slices)** proposed about five slices: a docs slice to settle
  the remaining names, one CLI slice for every rename, new command and
  JSON change, one web slice and one gpui slice in parallel, and a small
  content slice for the summaries. The synthesis
  split far finer: this spec wrote 43 slice files (G5 was added after, for
  44), because each of A's slices hid several seams and crops.
- **D (cross-surface parity)** had the CLI decide everything (choices,
  available actions, conflicts, health findings, numbered steps), with
  gpui starting early on the typed JSON in parallel with the web panel.
  It found that rule-backup restore writes `~/.claude/settings.json`
  (D10, research F1).
- **C (seam quality)** asked for one wording owner feeding the CLI, JSON,
  panel and gpui (D1, `src/words.ts`), and for a probe of both SKILL.md
  routes before choosing one (spike 05a1, D2).
- **A and C disagreed** on whether the maintainer's machine has a disabled
  store on disk, which decides whether renaming the store strands
  anything. Research R6 settled it: there is none (D15).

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
| gpui timing | full parity in this spec: G0 any time, G1 to G5 after the web lane lands, budget spike first (D9) | each gpui slice beside its web twin: the twins aren't on `main` until the lane lands; a second wave by default: the spike lets the human choose it at H2 |
| Scope | web panel, gpui and CLI (user decision 2) | the web panel only, the option recommended when scope was asked: rejected by the user |
| Which writes ask first | every write shows its steps and asks (user decision 5) | only destructive ones: rejected by the user |
| Design direction | mockup C2 | the recommended B+C combination, A and B (too dense); see README "Visual provenance" |
| Remove | immediate, with its own confirm | in the drawer: it isn't desired state |
| Unfinished apply | remaining steps only | a progress journal (the closed spec rejected one) |
| Restore and `settings.json` | restore skips it, `BACKED_UP` unchanged | removing it from `BACKED_UP` (firewall) |
| PATH lookup | reuse `locate()` (D25, a code contradiction) | the synthesis's in-process scan |

## Added during the build

(Append here: decision, why, alternative, slice, verdict.)

### H1. Checkpoint H1: no veto, defaults taken (2026-12-17)
- **Decision:** the words table, ledger and mockup C2 stand as written;
  01 starts.
- **Why:** the user read the summary of the spec and its decisions and
  said "run the checks then start building"; both checks (a shape review
  and a scrollback audit) ran and their fixes landed before this entry.
- **Alternative:** hold 01 for a line-by-line read of words.md: the
  user can still veto any non-binding row later, before 02 lands.
- **Slice:** 00. **Verdict:** taken.

### B01a. Contract names are today's; the scan row and the listed row are two types
- **Decision:** `src/contract.ts` uses today's names (`State`, `Category`,
  `Preview`, `Compared`, `SourceListing`…), which 02 renames. The scan row
  keeps the name `SkillRow` (what `src/inventory.ts` produces); the row
  `skills --json` prints, with display paths and refusals, is `ListedRow`.
  The web panel's old hand-copied `SkillRow` (the listed shape) became
  `ListedRow`.
- **Why:** the slice says "today's shapes with today's names", and src
  uses `SkillRow` for the scan row in six modules and two tests.
- **Alternative:** call the listed row `SkillRow` (data.md's future name)
  and rename the scan row now; that is 02's rename, done early.
- **Slice:** 01. **Verdict:** taken.

### B01b. The contract owns every type its shapes reach into
- **Decision:** `Choice`, `Mode`, `Warning` (from `selection.ts`), `Op`
  (`plan.ts`), `Scope`, `ParkKey`, `Owner`, `SkillRow` (`inventory.ts`),
  `ReaderRoot`, `AgentId`, `Confidence` (`readers.ts`), `Layer` and
  `SourceListing` (`stack-state.ts`) moved into `contract.ts`; those modules
  and their importers import them from there, with no re-export.
  `ReaderRoot` is spelled as a literal union in the contract and `ROOTS`
  is typed `Record<ReaderRoot, string>` (it was `keyof typeof ROOTS`).
  Producers annotate their returns with contract types (`state(): State`,
  `listedRow(): ListedRow`, `preview(): Preview`, `stackState`,
  `compareState`, `cardSource`, plugin list, `skills show`).
- **Why:** `contract.ts` may import only `manifest.ts`; the wire shapes
  contain these types. Nothing type-checks `src/` today, so the
  annotations document; the goldens and the web `tsc` enforce.
- **Alternative:** keep them where they were and declare look-alikes in
  the contract (a second owner).
- **Slice:** 01. **Verdict:** taken.

### B01c. `projectsDisplay` and the listed row's display paths
- **Decision:** `status --json` `projects` (a list of strings) gets the
  parallel list `projectsDisplay`; `deleted[]` gets `originDisplay`; the
  listed row gets `where.pathDisplay`, `where.linkDisplay` and
  `where.scope.projectDisplay`. data.md was amended first.
- **Why:** the web explorer showed `tilde(projects[i])` too, which data.md's
  list missed; `skills --json` is where the row paths live.
- **Alternative:** change `projects` to objects (a shape change of an
  existing field).
- **Slice:** 01. **Verdict:** taken.

### B01d. Scenario contents where data.md was silent
- **Decision:** PATH in every scenario holds only the fakes and `dirname`,
  so agent detection reads the HOME alone. `populated` mirrors the old
  gpui `state.json` (Design on its recommended preset, Coding Custom with
  two picks, `android-agent-lab` connected) plus own skills (one twice,
  one deleted), an empty project folder, and the fixture plugins,
  including the one Claude reads from its marketplace folder: that plugin
  lives here, not in `protected`, because one HOME can't have both
  `readFromFolder` (needs `claude` to answer) and an unknown state (needs
  `claude` absent). `protected` is the linked `~/.claude/skills` root and
  unknown plugin states. `offline` sets a new fake lever,
  `HASHSTACK_FAKE_OFFLINE`, for the HOME's every command (the fake skills
  CLI had no way to fail a listing). No scenario has skills inside a
  project, because project row ids hash the temp path. Each scenario
  writes `status`, `skills`, `plugins`, `sources`, `compare-design`,
  `steps-apply`; `populated` adds five previews, `offline` a failed
  `sources --all`.
- **Why:** goldens byte-stable across Node 22.20, 24 and 26 (checked) and
  on any machine.
- **Alternative:** failing a listing by deleting its recorded fixture.
- **Slice:** 01. **Verdict:** taken.

### B01e. The web build can't type-check a golden import
- **Decision:** data.md's "the web build type-checks a typed import of one
  golden per contract" is dropped; the web build checks against
  `contract.ts`, and the goldens are checked by the CLI producers' output
  and gpui's parse of every scenario.
- **Why:** TypeScript widens an imported JSON file's string literals to
  `string`, so `populated/status.json` is not assignable to `State`
  (probed: `rules: string` vs `RulesState | null`).
- **Alternative (open):** generate `const x = <golden> satisfies State`
  TypeScript from the goldens and type-check it in the `panel` job; this
  would also check `contract.ts` against real output, which nothing does
  automatically now.
- **Slice:** 01. **Verdict:** taken; the alternative is worth a later slice.

### B01f. Ruler total is the sum of the layers' tokens
- **Decision:** web and gpui show `Σ layers[].tokens` as the total, not
  `tokensOf(Σ bytes)`, per data.md.
- **Why:** the CLI owns the count. The two can differ by rounding (a few
  tokens); on the `populated` scenario they are equal (963), so no shot
  changed.
- **Slice:** 01. **Verdict:** taken.

### B02a. `stack enable` and `stack disable` take the opposite list too
- **Decision:** `hashstack stack enable <c> <refs…> [--disable <refs…>]`
  and `hashstack stack disable <c> <refs…> [--enable <refs…>]`; disables
  apply first. The panel's `stack-pick` action (one card edit that ticks
  some skills and unticks others) maps to one of them. words.md amended.
- **Why:** words.md split `stack pick … --add / --drop` into two commands,
  but the panel's own-mix edit is one change with one preview and one
  confirm; two commands would show two plans and could stop halfway.
- **Alternative:** run `stack disable` then `stack enable` from the panel
  (two previews), or wait for slice 04's `stack apply --changes`.
- **Slice:** 02. **Verdict:** taken; transitional until 04's batch
  replaces the panel's call. Flagged for the user at the next checkpoint.

### B02b. Every conflict kind carries a label, and the label groups follow the JSON enums
- **Decision:** `Warning` carries `label` for all three kinds
  (`conflict`: "These two conflict", `plugin`: "Conflicts with a Claude
  plugin", `samePlace`), so compare's conflicts carry it too. `WORDS`
  also holds `card`, `owner`, `layer` and `step` groups keyed by their JSON
  values, and the gpui copy is one function per group (`words::rules`),
  one per field for record groups (`words::secret_label`).
- **Why:** words.md listed a label only for `samePlace`; the panel
  showed all three kinds, so all three need a word from one owner.
- **Alternative:** a label for `samePlace` only, with the panel keeping
  its own text for the other two.
- **Slice:** 02. **Verdict:** taken.

### B02c. The store's `meta.json` keys are renamed too, with no reader for old ones
- **Decision:** `parkId`, `parkedAt` and `deletedAt` in the disabled
  store's and skill backups' `meta.json` became `disabledId`,
  `disabledAt` and `removedAt`. words.md amended.
- **Why:** they are code names the forbidden-words test scans, and the
  user chose no migrations (R6: no park store on the maintainer's
  machine).
- **Alternative:** keep the old keys on disk behind a mapping (a
  compatibility layer, which the user ruled out).
- **Slice:** 02. **Verdict:** taken. Risk: a skill backup made by `delete`
  before 02 can't be restored by hashstack; move it back by hand.

### B02d. Panel action ids follow the commands
- **Decision:** `rewire` → `rules-refresh`, `rules-merge` → `rules-setup`,
  `connect`/`disconnect` → `connector-on`/`connector-off`,
  `skill-park`/`skill-unpark`/`skill-delete` → `skill-disable`/
  `skill-enable`/`skill-remove` (also the button ids the e2e clicks).
  `plugin-set`, `stack-pick` and `rules-profiles` keep their ids and run
  `plugin enable|disable`, `stack enable|disable` and `profile split`.
- **Why:** the ids name a command; the three kept ones name a panel
  gesture that maps to more than one command.
- **Alternative:** keep every old id (old words in `src/ui.ts`, which the
  forbidden-words test scans).
- **Slice:** 02. **Verdict:** taken.

### B02e. A skill command without an id prints the usage and the ids, and exits 1
- **Decision:** `disable`, `enable`, `remove` and `restore` with no id
  print their usage, then the disabled and removed ids, and exit 1.
  `skills` refuses an unknown flag or `--state` value with the usage and
  exit 1. The listing itself is `skills --state disabled`, per words.md.
- **Why:** `park` with no id was a list; without a listing form the bare
  command is a usage error, but the ids are what the user came for.
- **Alternative:** a bare usage line (the user then runs `skills --state
  disabled`, which doesn't show removed backups).
- **Slice:** 02. **Verdict:** taken.

### B02f. Reworded outputs where words.md was silent
- **Decision:** the plan's plugin step reads `plugin   disable <id>` (was
  `<id> off`); the disable line reads `disabled <path> as <id>`; the
  "behind" text reads "update available" / "tested version"; the stack
  message reads "takes it out there, so <category> becomes your own mix";
  the connector refusal says "turn off <connector> first"; the status
  total reads "loaded into every session"; gpui's connector state reads
  "On" and its verbs "Turn on" / "Turn off"; README's "Connectors"
  section is "Connected apps". Golden file names (`steps-disconnect`,
  `steps-pick-coding`) stay.
- **Why:** each is the words.md row applied to a sentence the table didn't
  quote; renaming golden files would only churn the fixtures.
- **Alternative:** leave sentences with old verbs where the word wasn't
  on the forbidden list.
- **Slice:** 02. **Verdict:** taken.

### B02g. The forbidden-words test narrows two stems
- **Decision:** the test forbids `drifted`, not `drift` (scripts/
  check-pins.ts reports "drift" of a pin behind upstream, plain English),
  and `wire`/`wired`/`wires`/`wiring`/`rewire` as whole words. Goldens
  are scanned with `description` and `credit` stripped, like the
  manifest.
- **Why:** words.md retires the skill state "drifted" and the verb
  "wire", not the English words around them.
- **Alternative:** reword check-pins' output too (outside the panel's
  vocabulary).
- **Slice:** 02. **Verdict:** taken.

### B05a3-1. The desktop apps already do a login-shell lookup, for Node
- **Decision:** record, not change: `desktop/common/node.rs` asks
  `$SHELL -ilc` for its PATH when the app's own PATH has no Node 22.20+,
  and hands that PATH to the CLI. data.md's "there is no login-shell
  lookup" holds for `needs.ts` (the CLI adds none of its own), not for
  the desktop apps. 07b words needs for the PATH the CLI is given and
  doesn't add a second lookup.
- **Why:** R9 measured both branches: with a new-enough Node on the bare
  PATH the CLI got the bare PATH and missed every home-folder tool; without
  one it got the login shell's PATH and found them.
- **Alternative:** drop the lookup in `node.rs` to match the data.md
  sentence (breaks nvm-only machines launched from a menu), or run it for
  every launch (a 4 to 35 s login shell on every start, measured).
- **Slice:** 05a3. **Verdict:** taken; the data.md sentence is for the
  owner of 07b to reword when it moves `locate()`.

### B05a3-2. `notFound` stays; a desktop-default PATH turns it into `cantCheck`
- **Decision:** a need whose `bin` isn't found reads `notFound`, unless
  PATH looks like a desktop default, in which case it reads `cantCheck`
  with the words.md reason "This app may not see your terminal's PATH;
  check this in a terminal". "Looks like a desktop default" is one check:
  no PATH entry is inside the home folder (`os.homedir()`, after
  resolving). A found `bin` reads `met` whatever the PATH.
- **Why:** the slice's trigger for making every desktop need `cantCheck`
  ("misses common tools on every OS") isn't met: the one OS measured
  (Linux, GNOME) gives a menu app the login shell's PATH and missed
  nothing. The bare PATH that does miss tools (R9's systemd-default run)
  has no home entry, and every tool it missed lived under home or
  Homebrew. The reason doesn't say the tool is absent.
- **Alternative:** `cantCheck` for every miss when launched from the
  desktop (needs a "launched from the desktop" signal the CLI doesn't
  have, and hides real misses on the machine measured); or detect known
  default PATH strings per OS (brittle, and macOS and Windows are
  unmeasured).
- **Slice:** 05a3. **Verdict:** taken; revisit when macOS or Windows is
  measured (a Homebrew-only Mac launched by launchd fits the check).

### B05a3-3. R9 summarises PATHs instead of quoting them
- **Decision:** R9 names PATH entries by kind with `~` and leaves out the
  maintainer's full PATH.
- **Why:** the repo is public and the raw PATH lists every tool and
  folder on the maintainer's machine; the finding only needs which kinds
  of entry were there and which tools were found.
- **Alternative:** quote the PATHs verbatim.
- **Slice:** 05a3. **Verdict:** taken.

### B05a1-1. D2 kept for the fetch; the curated path comes from the CLI, not from a name match
- **Decision:** keep D2's runtime route (raw fetch from a recorded `path`
  at the pin). Change where 05b1's curated `path` comes from:
  `scripts/curate.ts --paths` reads each offer's `skillPath` from a
  throwaway `skills add -p` lockfile at curate time, the same source the
  weekly `stack-network.e2e.ts` checks against. It does not derive the
  path from tree plus frontmatter name. For slice 06's non-curated entries,
  the duplicate-name case is open. The proposal for the 06 reslice: serve
  text only when a name has one candidate, or when every candidate has the
  same blob sha. That would leave 7 open-design skills with no text before
  install; whether that is acceptable is a product call for 06, not this
  spike.
- **Why:** research R7. Raw fetch by path passed everywhere: 716 GETs all
  200, and every fetched offer body matches its tree blob sha. Name matching found the
  install's folder for 47 of 52 offers. The other 5 are ambiguous, never
  wrong, and their SKILL.md copies are identical. In open-design, 7 listed
  names have differing copies. The CLI is the one owner of which copy
  wins. Reimplementing its container priority (`findSkillMdPaths`, which
  covered 50/50) in hashstack would be a second owner that drifts with
  CLI versions.
- **Alternative:** the slice's literal rule ("any mismatch: switch D2 to
  the `skills add -p` fallback"), applied at runtime. Rejected because it
  replaces the half that passed (the fetch) to fix the half that failed
  (path discovery), and it runs the skills CLI and writes a project on
  every preview. This departs from the slice's wording, so the user may
  overrule it.
- **Slice:** 05a1. **Verdict:** taken. H2 (SKILL.md part) was not shown to
  the user; under the coordinator's non-blocking override it was decided
  on the evidence, and this entry is that decision. 05b1 (`--paths`
  source) and 06 (duplicate-name rule) need reslicing before they start.

### B05a1-2. No real `skills add` over the network in the spike
- **Decision:** the lockfile side of R7 comes from real-install lockfiles
  where one exists (11 rows from the maintainer's global lock, read only;
  1 recorded probe at the same pin) and otherwise from the pinned CLI 1.11.0's own
  discovery code, run offline over a checkout rebuilt from the tree
  (`unshare -rn`, scratch HOME). It is calibrated against those 12 rows and
  the recorded `add -l` counts.
- **Why:** a pinned `skills add` always clones from github.com, and its
  telemetry, audit and `gh` fallbacks reach other hosts. The spike was
  allowed only raw.githubusercontent.com and api.github.com.
- **Alternative:** a real `-p` install per source over the network. It is
  still worth running once to confirm the 5 tie-breaks; 05b1's weekly
  `stack-network.e2e.ts` does exactly that.
- **Slice:** 05a1. **Verdict:** taken.

### B04a. Intent types live in the contract; `changes.ts` owns everything they mean
- **Decision:** `Intent`, `Changes` and `Kept` are in `src/contract.ts`.
  `src/changes.ts` owns the shape check `changesOf` (the CLI and the
  server both call it, and nothing else checks shape), `intend`,
  `intentsFor` (what `disable|enable <id>` send), `labelsOf`
  (`Steps.intents`) and `commit` (the locked part of a batch: one read,
  at most one config write, one plan, run). `intend` returns a new config.
- **Why:** B01b: the contract owns every type that crosses the boundary;
  the panel and gpui send intents. `commit` takes its io as an argument so
  "one write, one plan" is tested by counting, not by reading code.
- **Alternative:** types in `changes.ts` (the panel would import a module
  with Node-side imports, if type-only).
- **Slice:** 04. **Verdict:** taken.

### B04b. A disk intent releases through `releasing`; some enables are refused now
- **Decision:** `disk` `on: false` records the key in config `disabled`
  and the plan disables it; it is refused only for a plugin skill that
  can't be disabled and for a category's pick that a connected app also
  brings (as before). `on: true` drops the key from `disabled` and lists
  the store entry in `releasing`, so the plan enables it and
  `settleReleasing` forgets it once it is back. A skill hashstack
  installed that nothing chooses is refused ("enable it in a category
  instead") unless exactly one category offers it, in which case
  `enable <id>` sends a `skill` intent there (plus the disk release if it
  was disabled by hand), as `pickOne` did.
- **Why:** the plan never enables a store entry that config doesn't
  release, and `releasing` is the persisted release the profile switch
  already uses, so an interrupted enable is finished by `stack apply`.
  The old direct `enable` of an unchosen managed skill left a state the
  next apply undid (it printed a note saying so).
- **Alternative:** keep `disable|enable <id>` moving folders directly
  (a second path beside the batch, which D42 rules out).
- **Slice:** 04. **Verdict:** taken. A behaviour change worth the user's
  eye: `enable <id>` of a managed skill no category chooses now refuses.

### B04c. B02a's opposite-list flags are dropped; the old panel sends `changes-apply`
- **Decision:** `stack enable|disable <c> <refs…>` take one list. The old
  panel's own-mix edit sends `changes-apply` with skill intents (disables
  first), replacing the `stack-pick` action. `changes-apply` lives in
  today's `planAction` in `src/ui.ts` (03a moves it into `ACTIONS`); the
  server passes the batch on the CLI's stdin and reads bodies up to
  128 KiB (500 intents).
- **Why:** the README's warning: drop the flags once nothing uses them;
  the batch is the one way to send a mixed edit.
- **Alternative:** keep `stack-pick` and the flags until W1a deletes the
  old panel (two mixed-edit paths until then).
- **Slice:** 04. **Verdict:** taken.

### B04d. Every config command runs the whole plan and prints the batch
- **Decision:** `disable|enable <id>`, `connector on|off`,
  `plugin enable|disable`, `stack set|enable|disable` and `init` print
  "N changes:" with the numbered intent labels, then the plan, and after
  confirming run the whole plan (any pending step too, as `stack set`
  already did). Their own messages ("disabled X as <id>", "already
  disabled", "plugin X is disabled", "takes it out there, so … becomes
  your own mix") are gone; the plan stream says what ran. `disable|enable
  <id>` and `plugin enable|disable` gained `--dry-run [--json]`. A refused
  batch prints one reason per line on stderr and exits 1, under
  `--dry-run --json` too.
- **Why:** one resolver and one plan means one way to report; the
  identical-Steps test needs every single command to preview.
- **Alternative:** keep per-command messages beside the plan output.
- **Slice:** 04. **Verdict:** taken. Tests that matched the old messages
  now match the plan stream; what each pins is unchanged, except
  `plugins.test.ts`, which now also asserts that a later config change
  switches a plugin turned on outside hashstack back off.

### B04e. Same-folder pairs: the last switched on is kept, and every Enable reports it
- **Decision:** a `source` intent toggles the source's offers, then the
  other names in its cached listing (never fetched), through
  `selection.toggle` in that order, so the last one on wins, as single
  switches do. `kept` names every pick an Enable (skill or source)
  switched off for a same-folder partner, with the `sameName` reason. A
  manual source is refused.
- **Why:** "resolve exactly as single toggles do" (data.md).
- **Alternative:** prefer the pick already chosen (differs from a single
  switch).
- **Slice:** 04. **Verdict:** taken.

### B04f. Intent labels and the interim preview fields
- **Decision:** labels read "Design: Off", "Design: Your own mix",
  "Design: <preset title>", "Enable <ref> in <category>", "Enable all
  from <source> in <category>", "Turn on <connector>", "Disable the
  Claude plugin <id>", "Disable <path>"; verbs come from a new `verb`
  group in `src/words.ts`. Until 03a's `Steps`, today's `Preview` carries
  optional `kept` and `intents`, present on every preview made from
  intents and absent from `stack apply`'s.
- **Why:** the CLI owns the prose (D40); optional fields keep every other
  golden unchanged until 03a reshapes the preview.
- **Slice:** 04. **Verdict:** taken; when 03a lands, `toSteps` should
  emit `kept: []` and the changes path its labels.

### B04g. One config write per batch; settling a release is bookkeeping
- **Decision:** `commit` writes config at most once, before the plan
  runs. After the run, `settleReleasing` (unchanged) may write again to
  forget a released skill that is back.
- **Why:** the release has to stay recorded until the enable has really
  happened, or an interrupted batch couldn't be finished.
- **Alternative:** release without persisting (an interrupted enable
  would then be lost).
- **Slice:** 04. **Verdict:** taken.

### B05a2-a. The palette tried first is shadcn Command (cmdk); no fallback run
- **Decision:** the spike tried shadcn's Command (cmdk 1.1.1) inside its
  `CommandDialog`. It passed in both engines (R8), so the fallback
  (shadcn Dialog plus a plain listbox) was not built.
- **Why:** it is the spec's named first choice, it reuses our `dialog.tsx`
  (so the same `react-remove-scroll` alias covers it), and it brings
  filtering and arrow-key selection for free.
- **Alternative:** the fallback listbox, which W5 would have to give
  filtering and keyboard selection by hand.
- **Slice:** 05a2. **Verdict:** taken.

### B05a2-b. WebKitGTK measured through MiniBrowser under broadway; the Tauri shell not
- **Decision:** the WebKitGTK half of the check ran in
  `webkit2gtk-4.1` 2.54.3 MiniBrowser, driven by `WebKitWebDriver` under
  GTK's headless broadway backend, with clicks by `el.click()` and
  violations read from a `securitypolicyviolation` listener. Shots come
  from Chromium only. The Tauri window itself stays unmeasured.
- **Why:** no Xvfb here, and a window on the live desktop session would
  interrupt the user. Broadway runs the same engine Tauri links on Linux,
  but reports `devicePixelRatio` -1/96, so its layout and screenshots
  can't be trusted. CSP enforcement and keyboard focus don't depend on
  layout, and an injected `<style>` showed the listener hears violations
  there.
- **Alternative:** declare WebKitGTK wholly unmeasured; or run the Tauri
  e2e under Xvfb in CI (still worth doing when W1a rewrites it).
- **Slice:** 05a2. **Verdict:** taken.

### B05a2-c. The fixture stays off the branch; the checks carry two positive controls
- **Decision:** the fixture page, the cmdk dependency and the shadcn
  `command.tsx` / `input-group.tsx` / `textarea.tsx` were not committed;
  only research.md (R8), this entry and the shots land. Each run also
  injected a `<style>` element and, separately, built without the
  `react-remove-scroll` alias, and both had to report violations.
- **Why:** the slice says nothing merges but the findings and shots; W5
  adds the palette with `npx shadcn add command` when it builds the real
  thing. A "no violation" result only counts if the same harness reports
  one when it should.
- **Alternative:** keep the fixture as a dev page in `web/` (a second
  entry the server would have to serve or ignore).
- **Slice:** 05a2. **Verdict:** taken.

### BG0a. gpui models every golden today, and only goldens
- **Decision:** `model.rs` types every output that has a golden (`Status`,
  `ListedRow`, `PluginListed`, `SourceListing`, `Compared`, and today's
  `Preview` for `steps-*`), each checked by writing it back and comparing
  to the golden (`parses_every_golden`). A golden file with no type fails
  the test. `Health`, `SkillDescription`, `SkillText` and 03a's `Steps`
  wait for their goldens (07a, 06, 03a), which turn the test red until
  `model.rs` follows.
- **Why:** a type with no golden can't be checked, and data.md's draft
  shapes would change before those slices land; the test makes the
  follow-up impossible to forget.
- **Alternative:** write those types from data.md now (unchecked).
- **Slice:** G0. **Verdict:** taken.

### BG0b. Unknown fields are ignored at runtime; the test catches drift
- **Decision:** no `deny_unknown_fields`. Missing or retyped fields fail
  to parse; extra fields are ignored by the app and caught by the
  round-trip in `parses_every_golden`. Values only shown (agent, rules,
  card and row states, conflict and step kinds) stay the CLI's keys as
  `String`, labelled through `words`; values the code branches on
  (`Mode`, `Choice`, `Op`, `CardSource`, `Owner`, `LayerKind`) are enums.
- **Why:** parallel slices add status fields; a strict app would break on
  each one, while the test still names the field.
- **Alternative:** strict parsing everywhere.
- **Slice:** G0. **Verdict:** taken.

### BG0c. The home view reads the typed `Status`
- **Decision:** the home screen's `State`/`Entry` view (02's scaffolding)
  is built from the typed `Status` (`State::from`); the `serde_json::Value`
  reader is gone, and the view's `Layer` is the contract's.
- **Why:** one parser of `status --json`, not two.
- **Alternative:** keep the `Value` reader beside the typed model until G1.
- **Slice:** G0. **Verdict:** taken.

### BG0d. `Cli::preview` and `Cli::run` take the same arguments
- **Decision:** `preview(args, input)` runs `args --dry-run --json` and
  parses stdout; the caller runs `args --yes` with the same input through
  `run`, which still joins stdout and stderr for the output panel. `input`
  goes to the CLI's stdin (a `--changes -` batch). `json` parses stdout
  only; a non-zero exit's error is stderr.
- **Why:** one argument list per action, as `ACTIONS` will have; the
  existing home switches keep their `--yes` arguments untouched until G1.
- **Alternative:** `run` appends `--yes` itself (changes every caller now).
- **Slice:** G0. **Verdict:** taken.

### BG0e. Four shared labels for the spike
- **Decision:** `WORDS.ui` = Home, Pick my own, Apply changes, Cancel
  (words.md gained the Home and Cancel rows), so the page uses `words.rs`
  only; the panel bundle was rebuilt because it imports `WORDS` whole.
- **Why:** the slice forbids label literals in the spike page.
- **Alternative:** reuse "Your own mix" for the radio and skip Cancel and
  Home (wrong words, no way back).
- **Slice:** G0. **Verdict:** taken; merging another slice that edits
  `src/words.ts` means re-running `node scripts/words.ts` and the panel build.

### BG0f. The page sends one batch; how the page is reached
- **Decision:** `category::draft_changes` is the one place a draft
  becomes a `Changes` batch: a choice is one `choose` intent, switches are
  one `skill` intent each, disables first (as the old panel's own-mix
  edit, B04c). The batch goes to `stack apply --changes -` on stdin,
  previewed with `--dry-run --json`, whose `intents` labels and `kept`
  reasons the page shows above the numbered steps. 04 landed before G0
  merged, so the slice's `stack set` stand-in was replaced, not kept.
  Home's category titles open the page; a Home button in the header goes
  back. The page is generic over the category id.
- **Why:** D42: every config change goes through `intend`; the batch is
  what G2a/G2b's drawer sends.
- **Alternative:** a separate window or an env var to open Design.
- **Slice:** G0. **Verdict:** taken.

### BG0g. Tests that change the environment take turns
- **Decision:** `tests/common::isolate` holds a process-wide lock for the
  test's life; each test passes its own name.
- **Why:** `tests/ui.rs` and `tests/cli.rs` now hold two tests each, and
  HOME and PATH are the process's.
- **Alternative:** one test per binary.
- **Slice:** G0. **Verdict:** taken.

### BG0h. H2, gpui part: ratio pending, default continue
- **Decision:** the spike's cost is in research.md R10 (page about 0.6 h
  and about 530 lines, one pass). W2 has not run, so the ratio can't be
  computed; gpui continues in this spec (the default) until it is.
  The shots' only critique notes were low-contrast unselected radios in
  dark and no visible scrollbar; both are gpui-component defaults and
  G2a's to judge.
- **Why:** H2 is non-blocking; the comparison needs W2's numbers.
- **Alternative:** hold G1 to G5 until the ratio exists (they already wait
  for the web lane).
- **Slice:** G0. **Verdict:** taken; recompute when W2 is done.

### B05b1-1. An offer's `path` is the lockfile `skillPath` verbatim
- **Decision:** `Offer.path` holds the repo-relative path of the skill's
  `SKILL.md` exactly as the skills CLI's lockfile records it
  (`skills/kicad/SKILL.md`), not its folder. The rule is
  `SKILL_PATH` in `src/manifest.ts`: segments of `[\w.@-]`, no `.` or
  `..` segment, no leading `/`, ending in `SKILL.md` in any case (a
  root `SKILL.md` is allowed). data.md changed first.
- **Why:** D2's fetch URL is `<repo>/<commit>/<path>` and the weekly e2e
  compares `path` with `skillPath` for equality. Storing the folder would
  need a filename added back and a guess at its case in both places.
- **Alternative:** the folder, as data.md first said.
- **Slice:** 05b1. **Verdict:** taken.

### B05b1-2. The shipped paths come from R7's lockfile column; 5 tie-breaks unconfirmed
- **Decision:** all 52 offer paths (50 manifest, 2 connector) were
  copied by script from research R7's lockfile column and checked 52/52.
  12 rows come from real installs: 11 from the maintainer's global lock
  (all of `dzhng/skills`) and 1 from the recorded probe
  (`ui-ux-pro-max`). The other 40 come from the pinned CLI's own
  discovery run offline (38 C, plus 2 A for `android-agent-lab`). No
  real install has confirmed 5 of them, where the name has two
  candidates: open-design `design-brief` and `pptx-html-fidelity-audit`
  (`skills/` over `plugins/_official/examples/`), and ui-ux-pro-max
  `design-system`, `ui-styling` and `banner-design` (`.claude/skills/`
  over `cli/assets/skills/`). Both copies are byte-identical in each
  case, so the text served is right either way. The weekly
  `tests/stack-network.e2e.ts` "offer paths match a real install's
  skillPath" is the first real check of them; it was not run here.
- **Why:** no networked `skills add` on this machine (B05a1-2).
- **Alternative:** run `curate.ts --paths` against a real `-p` install
  per source before landing. That is the curate flow from now on.
- **Slice:** 05b1. **Verdict:** taken.

### B05b1-3. `curate.ts --paths` reads a lockfile it is given and runs no install
- **Decision:** `node scripts/curate.ts <repo> <sha> --paths
  <skills-lock.json>` reads a project lockfile (version 2) through
  `skillPaths()` in `src/skills-cli.ts`, the one lockfile owner. It
  prints a pasteable `{ "name", "path" }` line per skill. It fails if
  any entry is from another repo or commit, if a path breaks
  `SKILL_PATH`, or if a skill the stack offers from that repo is
  missing. The usage comment gives the throwaway `skills add -p`
  command. The e2e uses the same reader.
- **Why:** B05a1-1 makes the CLI the owner of which copy wins. Running
  the install inside the script would need network access and a skills
  CLI in its tests. A lockfile path keeps the script testable with a
  fixture (`tests/fixtures/stack/skills-lock-v2.json`).
- **Alternative:** the script runs the throwaway install itself.
- **Slice:** 05b1. **Verdict:** taken.

### B05b1-4. Requirement checks, and which program the version probe runs
- **Decision:** `version` probes the first `bin` (data.md). `bin` names
  match a program-name rule with no path separators. The shipped
  checks:
  - Astryx: `{ bin: ["astryx"] }`. The name is taken from the
    `@astryxdesign/cli` npm metadata, whose `bin` maps `astryx`.
  - UI UX Pro Max: `{ bin: ["python3"] }`, with no version, since the
    name already says 3.
  - Stitch: `"by-hand"`.
  - Wokwi: `wokwi-cli` with `--version`, min `0.29`.
  - Scrapling: `["python3", "scrapling"]` with `python3 --version`, min
    `3.10`.
- **Caveats:** the probe arguments were not run here (nothing is
  installed on this machine). On Windows, Python is often `python`, not
  `python3`; 07b may widen the check.
- **Why:** 07b needs one meaning for `version` when `bin` lists several
  programs. Env vars and tokens are never checked (D24).
- **Alternative:** a version per bin. That is more shape than any
  shipped requirement needs.
- **Slice:** 05b1. **Verdict:** taken.

### B05b1-5. Preset `about`, `requires` on the wire, and D23 as a test
- **Decision:** the 11 `about` sentences are mockup C2's choice lines.
  For "kicad-happy + Wokwi + board debugger", C2's "Both of the above"
  became "kicad-happy and Wokwi together", so the sentence stands alone.
  `status --json` / `stack --json` presets now carry `about` and
  `requires`, the union over the preset's sources that `compare` already
  computed; both now call one `requiresOf()` in `src/stack-state.ts`.
  `compare` does not gain `about`. D23 ("check.commits equals the
  sources' refs") is a test over the shipped manifest, not a
  `parseManifest` rule. As a rule, a moved pin would stop the stack
  loading, and 07a's "tested version moved" info could never show.
- **Alternative:** a parse rule for D23; `requires` left to the card's
  sources.
- **Slice:** 05b1. **Verdict:** taken.

### B03a1. `ops`, `lines` and `order` leave the JSON; `Steps` is the whole preview
- **Decision:** every `--dry-run --json` prints one `Steps`; the plan's
  `ops`, the formatted `lines` and the grouping `order` are gone from it,
  and `StackView.plan` is a `Steps` too. `STEP_ORDER`, `plan.ts`'s
  `stepText` and `describe` are deleted; `src/steps.ts` owns every step's
  text, and the dry-run printout and the apply stream print the same
  `Step.text`. Slice 04's `Preview.kept` and `intents` move onto `Steps`;
  `kept` is always present (`[]` when nothing was kept), `intents` on every
  preview made from intents (single-switch commands included).
- **Why:** one shape for every write (D35); a client that read `ops` would
  re-derive prose the CLI owns (D40).
- **Alternative:** keep `ops` beside `steps` for the old panel (two
  sources of the same truth until W1a).
- **Slice:** 03a. **Verdict:** taken. The single-switch test in
  `tests/changes.test.ts` now compares the Steps without `action` and
  `title`, since each command is its own action.

### B03a2. Actions check shape only; a preview of the same body unlocks one run
- **Decision:** `ACTIONS` (src/actions.ts) checks a body's shape (names
  match their patterns, paths are absolute, a batch passes `changesOf`);
  what a name means is the CLI's dry run to refuse. The server records a
  SHA-256 of the body's JSON with keys sorted when `/api/preview` exits 0,
  and `/api/action` runs only a body with a record (409 otherwise), using
  the record up. `ActionSpec.input` carries `changes-apply`'s stdin to both
  the preview and the action.
- **Why:** the server no longer reads `status --json` to check names, so
  the CLI is the one judge; a hash keeps a pasted value out of memory.
- **Alternative:** the server keeps its own name checks (a second copy of
  the CLI's rules).
- **Slice:** 03a. **Verdict:** taken.

### B03a3. `plugin update <id>` is a command
- **Decision:** `hashstack plugin update <id>` runs `claude plugin update`
  (the code `skill update` already used for a plugin's skill), with a
  dry run; `plugin-update` maps to it.
- **Why:** the action needs a command with a preview; a plugin id isn't
  a skill id.
- **Slice:** 03a. **Verdict:** taken.

### B03a4. The old panel's per-switch ids stay in `ACTIONS` until W1a
- **Decision:** `stack-set`, `connector-on`, `connector-off`,
  `skill-disable`, `skill-enable` and `plugin-set` are `ACTIONS` entries
  with previews, as the old panel still sends them; `stack-pick` is gone
  (04's `changes-apply` replaced it). `project-add` is renamed
  `projects-add`, after its command (B02d).
- **Why:** D28: the old shell keeps working until W1a deletes it.
- **Slice:** 03a. **Verdict:** taken.

### B03a5. Where a preview needed more than a dry-run flag
- **Decision:** a step title per action lives in `WORDS.action`; the old
  panel's confirms list the previews' steps numbered (`#steps`, one `li`
  per step with `data-kind`), several bodies in one confirm when one
  button runs several actions (setup's categories, "Disable again"); the
  profile switch's one-line summary is dropped, the steps say it. `profile
  use` previews its backup-if-none and rule-file switch before the plan;
  `try` notes that only the project changes; `agents install` is one `run`
  step naming the installer; `restore` of a rule-file backup refuses
  `--dry-run` until 03b. `deploy remove|show` and `stack set` look names
  up with `Object.hasOwn`, so `constructor` is not a target or category.
  `populated` gains a disabled skill, two saved profiles and a deploy
  target, so every action has a body it can preview (`ACTION_BODIES`).
- **Why:** each is the smallest change that gives that action an honest
  preview.
- **Slice:** 03a. **Verdict:** taken.

### B05b2-1. What `--summaries` calls unclear
- **Decision:** a listing description is a candidate when it is empty,
  under 40 characters, or not an English sentence: it must start with a
  capital letter or a digit and end in `.`, `!` or `?` (a closing quote
  or bracket may follow). A description written in Chinese fails the
  first rule on purpose: the panel is in English. Length is not a
  criterion: the 500 to 1000 character descriptions (kicad-happy) are
  long but clear, so they are not candidates. Every skill listed at a
  pin is scanned, not only the offered ones, because a source can show
  everything it has at its pin.
- **Why:** at the pins today this gives 9 candidates, of which 2 are
  offered (Stitch `design-md` and `stitch-loop`, which only lack a full
  stop). A 40-character floor keeps clear short lines such as dzhng's
  `retro` (44) out.
- **Alternative:** a "longer than N" rule so rows get a short line for
  the long descriptions too. That widens the slice's three rules, so it
  is left to the human at H3.
- **Slice:** 05b2. **Verdict:** taken; the human may widen it at H3.

### B05b2-2. Candidates go to stdout; the file holds approved text only
- **Decision:** `curate.ts --summaries [--recorded <dir>]` prints a
  `stack/summaries.json`-shaped object with empty strings on stdout and
  one line per candidate on stderr. It never writes the file.
  `parseSummaries` rejects an empty string, so a half-filled file can't
  ship. It checks shape only (key `<owner/repo>@<40-hex>`, skill name, one
  sentence of at most 140 characters). A key for an old commit still
  parses; `check-pins` fails on it, just as B05b1-5 kept D23 out of the
  parser.
- **Why:** the file is reviewed text (H3). Writing placeholders into it
  would mix candidates with approved lines.
- **Alternative:** write candidates into the file and allow empty
  strings. Rejected because an empty string would then be valid on a
  user's machine.
- **Slice:** 05b2. **Verdict:** taken.

### B05b2-3. `check-pins --summaries <file>` as the test seam
- **Decision:** `check-pins` reads `stack/summaries.json`, or the file
  `--summaries` names. The tests use the flag with a temp file keyed to a
  real recorded pin, so "a stale key fails check-pins" runs the real
  script without touching the shipped file. The name check runs in both
  recorded and live modes, on the listing the offer check already reads.
- **Why:** the shipped file is empty until H3, so testing it alone would
  prove nothing.
- **Alternative:** a pure `summaryProblems()` export tested directly.
  That would leave the script's wiring untested.
- **Slice:** 05b2. **Verdict:** taken.

### B05b2-4. H3 outcome
- **Decision:** `stack/summaries.json` lands with an empty `summaries`
  object. The 9 proposed summaries, each written from the SKILL.md at
  the pin, wait for the user's review at H3. If the user stays silent,
  the file stays empty.
- **Slice:** 05b2. **Verdict:** pending H3.

### B03b1. The rule-backup restore preview lists the exclusion always, and each path it changes
- **Decision:** `restore <rule-backup-id> --dry-run --json` prints the
  fresh backup the restore makes first, one `restore` step per path it
  puts back ("Put back ~/.claude/CLAUDE.md from the backup") and one
  `remove` step per rule file it deletes ("Remove … : it didn't exist when
  the backup was made"), both destructive. `excluded` always holds
  "~/.claude/settings.json is backed up but never restored: hashstack
  doesn't write Claude's settings", whether or not this backup has the
  file. `profiles.ts` `restorePlan` is the one owner of what a restore
  touches; `restore()` runs it and the preview prints it. The body is
  `{ backup: <id> }`, as `skill-restore`'s; its title is "Put back this
  backup?". The human dry run prints `excluded` as `skipped` lines.
- **Why:** the rule holds for every rule-file backup, so saying it every
  time is true and tells the person where the file went; one plan for both
  run and preview keeps them from drifting.
- **Alternative:** list it only when this backup holds the file, or when
  the live file exists (one more condition to get wrong, for the same
  line); one step for the whole restore (hides which rule files it
  deletes).
- **Slice:** 03b. **Verdict:** taken.

### B03b2. gpui reads `Steps`, the shape 03a gave every dry run
- **Decision:** `desktop/gpui/src/model.rs` `Preview` (ops, lines,
  order, op-keyed steps) becomes `Steps` as data.md "Steps" has it; the
  Design page's bar prints each step's whole line and lists `excluded`
  with warnings and notices. `Op`, `DisableKey`, `Scope` and
  `PreviewStep`, read only by the old `Preview`, are gone.
- **Why:** since 03a, `status --json`'s `plan` and every `steps-*` golden
  are `Steps`, so `parses_every_golden`, the `cli` and `ui` tests were red
  on main; 03b's new golden could not be checked until gpui read the shape.
- **Alternative:** leave gpui red for a later slice (G1), and add 03b's
  golden unchecked.
- **Slice:** 03b. **Verdict:** taken.

### B08-1. `/api/skills` keeps its `{ skills, plugins }` answer until W1a
- **Decision:** the route passes `search`, `sort`, `state` and `scope`
  (and nothing else) to `skills --json` and answers `{ skills, plugins }`
  as before; `skills` is exactly that command's output. A CLI refusal of
  a filter value is a 400 with a fixed string.
- **Why:** the old explorer reads both lists from this route until W1a
  deletes it; a bare array would break the old shell before the web lane
  lands.
- **Alternative:** answer the bare `skills --json` array and add a
  `/api/plugins` route, changing the old explorer now.
- **Slice:** 08. **Verdict:** taken; W1a or W4c may split it.

### B08-2. A flag's value is never read as a flag in `skills`
- **Decision:** `skills` parses its valued flags (`--search`, `--sort`,
  `--scope`, `--agent`, `--owner`, `--state`) by position, so
  `--search --updates` searches for the text "--updates". The server
  needs no check of its own on values.
- **Why:** `/api/skills` passes user text through; before, a value such as
  `--updates` also switched that filter on.
- **Slice:** 08. **Verdict:** taken.

### B08-3. `--scope` takes `global` or a listed project folder; `--sort tokens` is largest first
- **Decision:** a `--scope` folder must be one `projects` lists (matched
  by its real path), else the command refuses it; `--sort tokens` puts
  the largest first, `--sort name` A to Z, and without `--sort` the scan's
  order stays.
- **Why:** a folder that isn't listed has no rows, so silence would hide a
  typo; largest first is how `status` and `health` already list the bill.
- **Slice:** 08. **Verdict:** taken.

### B08-4. `projects remove` matches config's own string and checks hand-disabled keys
- **Decision:** the folder is matched as config holds it (or by real
  path when both exist), so a folder that was deleted can still be
  removed. It refuses while config `disabled` or `releasing` holds a key
  in that folder, naming each with its plan label. The step is a `write`,
  not destructive: the folder and its skills stay.
- **Why:** the slice's refusal; once the folder is unlisted, a skill
  disabled in it could never be enabled from hashstack.
- **Alternative:** resolve through `checkProjectDir` (fails for a folder
  that no longer exists); also consult the disabled store (hand disables
  are already in config).
- **Slice:** 08. **Verdict:** taken.

### B08-5. `skill update --all`: one preview, one question, one lock, and the rest go on after a failure
- **Decision:** the rows with `updateAvailable` in the global scope,
  resolved to their install-record ref the way `skill update <id>` does
  and de-duplicated by ref; project rows are named in `notices`. Each
  update runs under one writer lock; a failure is printed and the others
  still run, and the command exits 1. A pick disabled in a shared
  folder's slot has no row of its own, so it isn't updated (as with
  `skill update <id>`). `updateManaged` split into `pinUpdate`
  (planning), `pinStep` and `installAtPin` (running) so both commands
  share them.
- **Why:** a bulk update with a confirm per skill would defeat the point;
  stopping at the first failure would leave the rest behind for no reason.
- **Slice:** 08. **Verdict:** taken. Its test lives in
  `tests/update.test.ts` beside the other update tests and their
  helpers, not in `tests/cli.test.ts`. 07a: count only global rows for
  the `updateAvailable` attention, or a project row keeps it open after
  the fix ran.

### B08-6. What `update --check` calls newer, and how it fails
- **Decision:** `src/update-check.ts` (new, takes a `Runner`). A clone:
  `git rev-parse HEAD` and `git ls-remote origin HEAD` run in the checkout
  (as the working directory, never a `-C` argument), and newer only when
  origin's commit isn't in the local history (`merge-base
  --is-ancestor`), so a checkout ahead of origin is up to date. A package:
  `npm view hashstack version` against `package.json`, numeric x.y.z.
  20 s per tool, `GIT_TERMINAL_PROMPT=0`; a failure says which tool failed
  in a fixed string, never what it printed. `--json` exits 0 with
  `latest: null` and `why`; the text form exits 1.
- **Why:** the checkout this spec is built in is ahead of origin; a
  differing sha alone would say "newer". Tool output can quote a remote
  URL holding a token.
- **Alternative:** compare shas for equality; echo stderr.
- **Slice:** 08. **Verdict:** taken. `src/fetch.ts` doesn't exist yet
  (06), so the slice's "a fetcher that refuses" has nothing to bind to:
  tests use a fake `git` (`tests/fixtures/bin/git.mjs`, which fails any
  other command, so no pull can run) and a fake `Runner` for npm. "update
  --check writes nothing" lives in `tests/update.test.ts` beside that
  helper, not in `tests/cli.test.ts`.

### B08-7. `update --dry-run` plans with the hashstack you have now
- **Decision:** steps are the pull (a clone only; its text names no path,
  so goldens match on every machine), the rules refresh's steps, then the
  stack plan as `stack apply` would make it now, with a notice that a
  newer hashstack may plan more. `update` is no longer an exception to
  "every write takes --dry-run" in the usage text.
- **Why:** the pull can change the manifest, and the preview can't run it.
- **Slice:** 08. **Verdict:** taken.

### B08-8. `rules show core` is the file agents import; byte counts are UTF-8 bytes
- **Decision:** `core` reads `CORE` (the checkout's `core/AGENTS.md`, or an
  installed package's copy, which may not exist yet), not the package's
  shipped file. `RulesText.bytes` and `status.personalRules.bytes` are
  UTF-8 bytes; `core.overlayBytes` (characters) is unchanged.
- **Why:** the panel's "Open the file" line should name what agents read;
  the field is called bytes.
- **Slice:** 08. **Verdict:** taken.

### B08-9. `profile show` covers shipped examples and labels disabled keys
- **Decision:** a shipped example not created yet shows with `example:
  true` and no rule files; `stack.disabled` pairs each key with its plan
  label, so clients don't format keys. No goldens are added for the new
  read commands (`projects`, `profile show`, `backup list`, `deploy show`,
  `rules show`, `update --check`); their types are in `src/contract.ts`
  and data.md, and gpui models them when a G slice reads them.
- **Why:** `profile use` accepts examples, so show should too; a golden
  needs a gpui type, which no gpui slice reads yet.
- **Slice:** 08. **Verdict:** taken.

### B06-1. A non-curated skill's SKILL.md: folder name, then frontmatter
- **Decision:** for a skill in a source's listing but not in its offers,
  `src/describe.ts` reads the GitHub tree at the pin once (cached as
  SKILL.md path → blob sha), takes the SKILL.md files in a folder named
  like the skill (`folderOf(name)`, or of the part after `::`), fetches
  one file per distinct blob, and keeps those whose frontmatter `name` is
  the skill's. A truncated tree reads `unavailable`. data.md's tree cache
  row changed from "name → path" to "path → blob sha".
- **Why:** the tree has paths and blob shas, not names. Fetching every
  SKILL.md to learn its name costs 562 requests in open-design (R7).
  Narrowing by folder costs one or two. The blob sha tells identical
  copies apart without a second fetch.
- **Alternative:** a name → path map built by fetching every SKILL.md
  in the tree once. Rejected: hundreds of requests for one read. A skill
  whose folder isn't named like it is missed and reads `unavailable`,
  with its description and estimate still from the listing.
- **Slice:** 06. **Verdict:** taken.

### B06-2. Differing copies of one name read `unavailable`
- **Decision:** the B05a1-1 proposal. A non-curated name with one
  candidate, or several candidates with the same blob sha, is served.
  Copies that differ return `{ unavailable }` with a fixed sentence that
  says which copy installs is the skills CLI's call, so the text can be
  read once it is installed. The description and the "about" token
  figure still come from the cached listing. Today this leaves the 7
  open-design names R7 lists without text before install.
- **Why:** B05a1-1 makes the skills CLI the one owner of which copy wins.
  Copying its container priority into hashstack would be a second owner
  that drifts with CLI versions. Showing a copy that may not be the one
  installed would be a wrong answer presented as a right one.
- **Alternative:** show the first copy, or the copy under `skills/`.
  Rejected for the reasons above.
- **Slice:** 06. **Verdict:** taken.

### B06-3. Cache naming, and a cut text is never cached
- **Decision:** cached SKILL.md text lives at
  `skill-md/<owner>__<repo>@<sha>/<encodeURIComponent(name)>.md`. Names
  are checked against `SKILL_NAME` first, and `::` can't be in a Windows
  file name. A text over the 256 KB cap is served cut (`truncated`, with
  `bytes` the whole size) and is not cached, so a cached file is always
  whole and its frontmatter exact.
- **Why:** a cut file in the cache would lose `bytes` and `truncated` on
  the next read, or need a sidecar file. The biggest curated SKILL.md is
  81 KB (R7), so a refetch past the cap is rare.
- **Alternative:** a JSON cache entry holding `text`, `bytes` and
  `truncated`. That is more shape than a case no curated skill hits.
- **Slice:** 06. **Verdict:** taken.

### B06-4. The one token rule, and what a sum is
- **Decision:** `tokensFor` returns, in order:
  - exact, from the row on disk;
  - exact, from the disabled copy's frontmatter;
  - exact, from the cached SKILL.md;
  - an estimate from the cached listing, `tokensOf` of the bytes of
    `name: <name>\ndescription: <description>` (the frontmatter lines
    that load);
  - otherwise `null`.

  A preset's sum (status and compare) is `null` when any pick is `null`,
  and exact only when every pick is exact. Compare's `skills[].tokens`
  became `Tokens` too, so a card, its preset and compare give the same
  figure (`tests/stack-cli.test.ts`). A disabled pick now has its own
  exact cost from its stored copy. Compare used to give a disabled
  same-folder partner no cost; it now gives that partner its own cost,
  never the live partner's (`tests/stack-upstream.test.ts`).
  A preset with no picks would sum to `{ value: 0, exact: true }`; no
  shipped preset has none.
- **Why:** D4. One rule for every view. A sum that skips an unknown pick
  would understate the cost under an "about".
- **Alternative:** a sum over the known picks, marked not exact. Rejected
  because it understates.
- **Slice:** 06. **Verdict:** taken.

### B06-5. Card state comes from describe
- **Decision:** `findRef` and `cardState` in `src/describe.ts` replace
  `skillState` in `planOf`. Of two picks that share a folder, the
  disabled entry still says which one is disabled. A recorded pick
  counts as on disk only when the row's owner is that pick, or is
  unknown (compare's old rule). An unrecorded pick counts only when your
  own skill sits in its folder (`outsideHashstack`). `StackPlan` now
  carries its `read`, and `StackRead` carries `summaries`.
- **Why:** the details view, the card and the token figure must agree on
  which row is a ref's. Before this, `skillState` and compare's
  `tokensOfPick` were two copies of that rule.
- **Alternative:** keep `skillState` beside `findRef`. Rejected as two
  owners.
- **Slice:** 06. **Verdict:** taken.

### B06-6. `SkillDescription` fields the spec left open
- **Decision:**
  - `own` is the frontmatter on disk, then the disabled copy's, then the
    cached SKILL.md's at the pin (`ownFrom: "cache"`, added to data.md),
    then the cached listing. `skills show` reads the text before the
    description, so a skill fetched for the first time is described
    from what was just fetched. Without the cache step, a skill whose
    source listing was never fetched would print its SKILL.md but no
    description.
  - `readers` come from the inventory row, and are `[]` when the skill
    isn't on disk.
  - `similar` is `[]` until slice 09.
  - `testedVersion.checked` is the newest preset `check.date` whose
    commits hold the source at its pin now; otherwise it is `null`.
  - `actions`:
    - on disk: `changes-apply` and `skill-remove` (`skill-remove` is
      left out for a plugin's skill), plus `skill-update` when an update
      or a lockfile source exists, or for a plugin's skill;
    - disabled: `changes-apply` and `skill-remove`;
    - a broken link: `skill-remove`;
    - not installed: `changes-apply`.
    Each action's dry run still refuses what doesn't apply (B03a2). The
    old per-switch ids are never offered.
- **Why:** the smallest values that are true now and that W4a can render.
- **Alternative:** compute every refusal here, which would duplicate the
  dry runs.
- **Slice:** 06. **Verdict:** taken.

### B06-7. `/api/skill` serves the CLI's JSON; a disabled skill reads
- **Decision:** `/api/skill?id=<id>` or `?ref=<ref>` (exactly one) runs
  `skills show … --json` and returns its output as `application/json`.
  The fixed errors are `400 unknown skill` for a malformed query and
  `404 no such skill` when the CLI refuses. The old explorer's reader
  parses it and reads disabled skills too. Its unused `live()` helper
  went with that change. The `x-hashstack-truncated` header is gone,
  because `truncated` and `bytes` are in the JSON. `tests/explorer.test.ts`
  asserts the new contract.
- **Why:** the slice's API seam, and the closed-spec invariant: SKILL.md
  travels as a JSON string and is never served as HTML.
- **Slice:** 06. **Verdict:** taken.

### B06-8. The suite's network guard lives in `isolatedEnv`
- **Decision:** `isolatedEnv()` sets `HASHSTACK_FETCH_BASE` to
  `http://127.0.0.1:9`, a port `fetch` refuses to open, so an uncached
  read is always `unavailable`. It also adds
  `--import=tests/fixtures/net-guard.mjs` to `NODE_OPTIONS`, so every
  Node process a test starts throws on a socket to anything but
  loopback. `tests/fetch.test.ts` loads the guard in its own process, and
  proves that it bites there and in a child, for plain and TLS fetches,
  while loopback still works.
- **Why:** `node --test` runs each file in its own process, and the CLI
  runs as a child, so a patch inside one test file would guard nothing
  else. `isolatedEnv` is already the one isolation owner.
- **Alternative:** a guard only in `fetch.test.ts`. That proves nothing
  about the suite.
- **Slice:** 06. **Verdict:** taken.

### B06-9. `unavailable` wording, and the offline golden's cache
- **Decision:** each cause has one fixed sentence (`say` in
  `src/describe.ts`), naming only the repo from the manifest and an HTTP
  status: no connection, a non-200 answer, not found, a cut tree,
  differing copies, a broken link, a missing disabled copy. An error's
  own text never appears, so goldens are the same on every machine and
  nothing from disk leaks. The `offline` scenario seeds one cached
  SKILL.md, as an earlier read would have left it, so `show-cached`
  shows a cached text and `show-uncached` shows `unavailable`. A 200
  answer is kept whatever its content type (`Fetched.type` is not
  checked): the allowlisted URLs only serve a file's bytes at a commit,
  and the text is only ever shown as plain text.
- **Slice:** 06. **Verdict:** taken.

### BW1a-1. The per-switch actions leave `ACTIONS` and `ActionId`; single-switch dry runs say `changes-apply`
- **Decision:** `stack-set`, `connector-on`, `connector-off`,
  `skill-disable`, `skill-enable` and `plugin-set` are gone from
  `ACTIONS`, `ActionId`, `WORDS.action` and the goldens (D28, B03a4). The
  CLI's single-switch commands (`stack set`, `connector on|off`,
  `disable|enable <id>`, `plugin enable|disable`, `init`'s categories) were
  already intent batches through `changeStack`, so their `--dry-run
  --json` now prints `action: "changes-apply"` ("Apply these changes?"),
  and `changeStack` lost its action parameter. The server tests that drove
  the old ids drive the same cases as `changes-apply` intents; a name that
  used to fail the shape check now fails the CLI's dry run (preview 400,
  action 409), since an intent travels on stdin, never on a command line.
- **Why:** data.md's `ActionId` already listed only the panel's actions;
  keeping the six ids as dry-run titles would leave a second action
  vocabulary beside the one the server knows.
- **Alternative:** keep the six as `Steps.action` values under a wider
  type and narrow only `ACTIONS`.
- **Slice:** W1a. **Verdict:** taken.

### BW1a-2. `/api/skills` keeps `{ skills, plugins }`
- **Decision:** unchanged in W1a, though its old reader is deleted.
- **Why:** nothing in the shell reads it; W4b (All skills) and W4c (Claude
  plugins) are its readers and the right place to choose the split
  (B08-1).
- **Slice:** W1a. **Verdict:** taken; W4c decides.

### BW1a-3. At 400 px the rail is C2's one scrolling row, not a menu button
- **Decision:** below 760 px the rail becomes mockup C2's horizontal row
  (group headings hidden, dividers between groups, the current page
  underlined and scrolled into view, also when the window narrows past
  760 px); the slice's "collapses to a menu"
  is read as that.
- **Why:** the rail is verbatim from C2, and the 400 px target is C2's.
- **Alternative:** a menu button opening the rail as a sheet.
- **Slice:** W1a. **Verdict:** taken; the human may prefer a menu.

### BW1a-4. The top bar: brand, search, Unsaved changes, theme; no profile button
- **Decision:** the top bar holds the brand (link to Home), the search
  button (disabled until W5 opens the palette from it, so no "Ctrl K"
  hint yet), "Unsaved changes" with the store's count, always shown as
  in C2 (with nothing unsaved it is disabled and quiet: muted text, a
  plain 0, the label kept at 400 px; with changes the count is C2's
  primary badge and the label hides below 440 px; W3 opens the drawer
  from it), and a 34 px theme button. C2's profile button is left out.
- **Why:** the slice names search and Unsaved changes; W6b says a profile
  switch in the top bar would be a W1a change the human asks for.
- **Alternative:** C2's profile button linking to Profiles and backups;
  hiding Unsaved changes at zero (the unprimed critique still reads the
  quiet 0 as "something pending"; the human may prefer hiding it).
- **Slice:** W1a. **Verdict:** taken; permitted difference against C2.

### BW1a-5. Theme: the system's until the theme button picks one
- **Decision:** `web/src/lib/theme.ts` follows `prefers-color-scheme`
  until the top bar's button picks light or dark, remembered in
  localStorage (`hashstack.theme`). The graphite palette stays; C2's
  navy colours are not adopted.
- **Why:** C2's top bar has the toggle; colours are outside the slice's
  variable (frame geometry, items, type scale). The light theme's
  `--sidebar-accent` is darkened (#e2e2e6) so the current page shows on
  the sidebar grey.
- **Alternative:** system only (the old panel), or C2's palette.
- **Slice:** W1a. **Verdict:** taken.

### BW1a-6. Routes, page ids and what an unknown route shows
- **Decision:** hash routes with no router dependency: `#<page>` for each
  `WORDS.page` key and `#cat-<category>`; rail links are `#nav-<route>`,
  the page is `#page-<route>` with `#page-title`. Anything else (and the
  bare URL after the launch token is read) is Home. `WORDS.page` owns the
  page labels; `WORDS.ui.home` moved there (gpui's Home button reads
  `words::page("home")`), with `WORDS.rail` for the group headings and
  "Later". A category's rail item shows `modeTitle` when it is off and
  "Later" when it is coming soon, as in C2.
- **Why:** delegated; one label owner per page for the panel and G1.
- **Slice:** W1a. **Verdict:** taken.

### BW1a-7. The type scale and margins are C2's "calmer" values
- **Decision:** the shell sets 14.5 px / 1.55 text, page padding 36 px
  40 px 96 px (24 px 16 px 72 px narrow) and pages at most 980 px wide:
  C2's final overrides, not its base rules. Measured against the C2
  render, the top bar, brand, search box, rail width and every rail
  link's box match to the pixel at 1400 px, and at 400 px the top bar
  (93 px), search box and rail row (every link at y 99, 34 px tall) match
  too. The unprimed critique's remaining points (the 400 px row cuts its
  last item without a fade and hides group headings and Off/Later; three
  left edges at 400 px; the search box starting 4 px left of the rail
  border; off categories not dimmed; faint group labels) are all C2's
  own rendering, kept verbatim.
- **Slice:** W1a. **Verdict:** taken.

### BW1a-8. Kept for later pages; the e2e's steps that need pages move with them
- **Decision:** `components/logo.tsx`, the `ui/` primitives and the API
  helpers in `lib/hashstack.ts` stay although the shell doesn't import
  them (W1b, W2, W4a to W6e do); the nine old page files are deleted.
  The activity output moved to `components/activity.tsx`; the confirm
  and its step list to `components/confirm-steps.tsx`, which now also
  lists `excluded`. The Tauri e2e keeps: the window starts, the rail and
  its routes, one change applied through the CLI (posted from the page's
  own origin with its token, and read back from the request log), the
  CSP, navigation and IPC refusals, and the server stopping. The setup
  skip moves to W6d, the skill's text shown as text to W4a, and applying
  from the page to W3.
- **Why:** no transitional mix: those flows have no page in the shell.
- **Slice:** W1a. **Verdict:** taken.

### BW1a-9. The request log records `{ path, body }` before the shape check
- **Decision:** one JSON line per `/api/preview` or `/api/action` body
  that parses as an object, read from `HASHSTACK_UI_REQUEST_LOG` when the
  server starts.
- **Why:** the e2e asserts what the page sent, including bodies the
  server refuses; reading it at start lets one test prove set and unset.
- **Slice:** W1a. **Verdict:** taken.

### BW3-1. The e2e adds its changes through a seeded copy of the panel, until W2
- **Decision:** no page makes an intent yet, so
  `desktop/tauri/test/seeded-panel.ts` builds a throwaway copy of the
  checkout whose `unsaved.ts` ends with one more line (the store on
  `window`), and the e2e runs the app on it through `HASHSTACK_CLI`. The
  e2e does the rest through the page: the rail, the count, the labels,
  Cancel, the steps, the run and the fresh state. With `EXPECT_CLI` (an
  app that must run its own bundled CLI) the drawer's steps are left out.
- **To remove in W2:** click the preset on the Academic page instead of
  calling `window.unsaved.add`, then delete `seeded-panel.ts` and the
  `SEEDED` switch. Until then the e2e needs `npm ci` in `web/`, which CI's
  desktop job doesn't run; the lane lands after W2 (D30).
- **Why:** nothing test-only ships, and the steps stay when the seed goes.
- **Alternative:** a global on the shipped page (test code for users);
  keeping unsaved changes in sessionStorage so a test can write them (a
  feature nobody asked for).
- **Slice:** W3. **Verdict:** taken; removed in W2.

### BW3-2. "Cancel" and "Cancel all", not the slice's "Discard" or C2's "Undo"
- **Decision:** each change has Cancel, the footer has Cancel all, and an
  emptied drawer closes.
- **Why:** words.md already says Cancel drops a change before it is
  applied.
- **Slice:** W3. **Verdict:** taken.

### BW3-3. The drawer shows only the CLI's labels: no category line, token change or total
- **Decision:** one line per change from `Steps.intents`. C2's line above
  each change, its token difference and "Loaded into every session after"
  are left out. When the CLI refuses the batch there are no labels, so each
  row shows its raw id (the ids the error names) and Apply is off.
- **Why:** `Steps` carries no such figures and the client computes none
  (D40).
- **Alternative:** token figures in `Steps.intents` (a data.md change the
  human can ask for).
- **Slice:** W3. **Verdict:** taken; permitted difference against C2.

### BW3-4. Drawer 380 px, full width below 440 px; the confirm stacks on it
- **Decision:** the confirm opens over the drawer, so cancelling it returns
  to the list; confirming closes both and the output shows. Every confirm
  is now C2's dialog: 560 px, round step numbers, divided rows, and a body
  that scrolls past 65% of the window's height (Enable all on a large
  source is one long step).
- **Why:** delegated; the old class never won over the primitive's 384 px.
- **Slice:** W3. **Verdict:** taken.

### BW3-5. Apply previews once more for the confirm
- **Decision:** the drawer previews for its labels and `act` previews
  again when Apply is pressed; the confirm shows that second answer.
- **Why:** `act` is the one owner of preview, ask and run, and the steps
  asked about are read at the moment of asking.
- **Alternative:** hand the drawer's preview to `act` (one request fewer, a
  second path through it).
- **Slice:** W3. **Verdict:** taken.

### BW3-6. A failed run keeps the changes; an apply without steps says so
- **Decision:** the store drops the changes it sent only on exit 0, so
  Apply retries after a failure; changes made while it ran stay. When the
  changes need no step, the confirm says it only saves your choices.
- **Why:** the config and the disk may be half way; applying the same
  changes again finishes them.
- **Slice:** W3. **Verdict:** taken.

### BW3-7. No step of a batch is marked destructive
- **Decision:** the confirm marks a destructive step red and its button
  too, but no plan step sets `destructive`: an Apply disables (kept, can be
  enabled again) and installs. Remove is its own action, not an intent.
- **Why:** the CLI owns the mark; C2's "Remove the copy" row isn't a batch
  change.
- **Slice:** W3. **Verdict:** taken; permitted difference against C2.

### BW3-8. The kept line says what will be on and what off
- **Decision:** "These two can't both be on: X will be on and Y off.", then
  the CLI's reason, in place of the slice's "kept X".
- **Why:** the unprimed critique couldn't tell whether "kept X, not Y" was
  already settled, and X is often only now being installed.
- **Slice:** W3. **Verdict:** taken.

### BW3-9. What else differs from C2's drawer and Apply dialog
- **Decision:** the dialog's title is the CLI's ("Apply these changes?"),
  with no count and no "backs up your rule files" line (a batch doesn't
  write them); a warning is an amber line aligned with the steps, not a
  filled box, as in every confirm; the drawer closes with the shared
  sheet's X; the steps start at the dialog's edge, not C2's leftover list
  indent; at 400 px the dialog's two buttons stack. Skill names aren't in
  monospace, since a step is one line of text.
- **Why:** the CLI owns the words, and the shared primitives own the rest.
- **Slice:** W3. **Verdict:** taken; permitted differences against C2.

### B07a-1. In 07a, `plugins` reads unavailable and `needs` is empty
- **Decision:** `health --json` has the full `Health` shape now, but
  doesn't start `claude` (07c is the only slice that does), so `plugins`
  is `{ state: "unavailable", reason: "Claude plugins aren't checked yet" }`,
  and `needs` is `[]` until 07b. Named scaffolding: 07c replaces the
  `plugins` stand-in, 07b fills `needs`. Health plans without the plugin
  port, so a plugin step `stack apply` would plan isn't counted in
  `unfinishedApply` until 07c passes the port.
- **Why:** the JSON shape is fixed for W1b and gpui now; starting Claude
  here would pull 07c forward.
- **Alternative:** leave `plugins` and `needs` out until their slices
  (changes the contract twice).
- **Slice:** 07a. **Verdict:** taken; removed in 07c (plugins) and 07b
  (needs).

### B07a-2. `GET /api/health` is left to the web lane
- **Decision:** 07a doesn't touch `src/ui.ts`; the route
  (`GET /api/health` runs `health --json`, like `/api/agents`) is added
  on `panel/web` (W1a or W1b), whose W1a owns `src/ui.ts` while 07a runs
  in parallel.
- **Why:** two branches editing `src/ui.ts` at once would conflict; the
  route is four lines with no logic of its own.
- **Alternative:** add it here and merge around W1a's rewrite.
- **Slice:** 07a. **Verdict:** taken; W1b must add the route and a
  `tests/ui.test.ts` case for it.

### B07a-3. Attention order, severity and keys
- **Decision:** `act` items first (`unfinishedApply`, then
  `rulesNotSetUp` per agent in `AGENTS` order), then `info`
  (`configNotice`, `reenabledByPlugin`, `updateAvailable`, `brokenLink`,
  `installedTwice`, `testedVersionMoved`). Severity follows mockup C2's
  marks: its bad and warn items are `act`, its info items `info`; a
  broken link costs nothing and an update can wait, so both are `info`.
  Keys: the kind, plus the agent, row id, skill name or
  `category:preset:source` where one kind can have several items.
  `configNotice` leads the info items because it explains why choices
  look empty.
- **Slice:** 07a (delegated). **Verdict:** taken.

### B07a-4. A re-enabled skill is not also an unfinished apply
- **Decision:** a `reenabled` row gives `stack apply` a disable step, so
  `unfinishedApply` is skipped when every planned step is the re-disable
  of a `reenabled` row; `reenabledByPlugin` carries that fix. Any other
  step still raises `unfinishedApply`, counting every step.
- **Why:** "Apply didn't finish" would be untrue there, and two items
  with the same fix for one finding is noise.
- **Alternative:** show both.
- **Slice:** 07a. **Verdict:** taken.

### B07a-5. `installedTwice` counts only copies an agent loads
- **Decision:** one item per name with two or more `enabled` or
  `reenabled` rows; a disabled copy beside a loaded one is not an item
  (the populated scenario's disabled `release-notes`). Detail lists the
  loaded copies' paths. Mockup C2's "Compare them" stays a permitted
  difference (D39).
- **Why:** a disabled copy isn't loaded, so nothing is loaded twice and
  nothing needs you; `skills --duplicates` still lists every same-name
  row.
- **Alternative:** every row whose `installedTwice` is non-empty (D39's
  wording), which flags a skill you already disabled.
- **Slice:** 07a. **Verdict:** taken.

### B07a-6. `testedVersionMoved` only for chosen presets; checks are informational
- **Decision:** a preset's check commit that differs from its source's
  pin is an item only when that preset is the category's choice now.
  `checks[]`: the skills lockfile and personal rules lines are always
  `ok` (neither file is required; `detail` says where, or "none yet"),
  and each agent's line is `ok` unless it is found with rules
  `notSetUp` or `missing`; its detail is the rules label or "Not
  found". The token bill the old command printed is gone from `health`;
  `status` now points at `skills --sort tokens` for the full list.
- **Why:** a preset you didn't choose doesn't need you; a fresh machine
  shouldn't show red lines for files it doesn't need.
- **Slice:** 07a. **Verdict:** taken.

### B07a-7. The `interrupted` scenario has 1 step left, not 2
- **Decision:** `unfinishedApply`'s count is the number of steps
  `stack apply --dry-run` plans; in the `interrupted` scenario that is
  1 (the kill lands after the first install), so it reads "Apply didn't
  finish: 1 step left". The slice's "2 steps left" was illustrative; the
  test compares with the dry run instead of a fixed number.
- **Slice:** 07a. **Verdict:** taken.

### B07a-8. Attention templates are functions in `words.ts`; `words.rs` skips them
- **Decision:** `WORDS.attention` holds each kind's title and detail as a
  string or a template function, and the fix's label.
  `scripts/words.ts` renders only groups whose values are strings or
  records of strings, so `words.rs` is unchanged: the clients show the
  CLI's finished text.
- **Alternative:** placeholders in strings (`{n}`) filled by health.ts.
- **Slice:** 07a. **Verdict:** taken.

### B07a-9. Detection lives in `src/agents.ts`; the PATH lookup is a port
- **Decision:** per D33, `RULE_FILES`, `AGENTS` (folder, program and
  rule file relative to HOME, `rules` taken from `RULE_FILES`),
  `rulesState`, `detectAgents`, `locate`, `locateAgent`, `importOf`,
  `checkoutSetUpIn` and the markers move to `src/agents.ts`, taking
  `{ home, root, core }` (`RulePaths`) and the environment as arguments.
  `detectAgents` and `locateAgent` take the PATH lookup as an optional
  argument, so `health` tests pass `() => null` instead of seeing the
  machine's PATH. `withoutOurs`/`hasOwnRules` (status's `rules.files`)
  stay in `cli.ts`: D33 didn't list them and only `state()` reads them.
- **Slice:** 07a. **Verdict:** taken.

### B07b-1. Health checks every source's needs; only a source in use raises `needMissing`
- **Decision:** `Health.needs` holds every requirement of every source,
  manifest and connected apps alike. A `notFound` raises a `needMissing`
  item only when the source is in use: a pick (preset or own mix), a
  preset's `manual` source, or a connected app. The item's fix is the
  requirement's `docs` link; without one the item has no fix and is
  `info` (data.md: an act item has exactly one fix).
- **Why:** the category page's needs line (W2, G2a) reads `Health.needs`
  for choices not made yet; Home should not nag about tools for things
  never chosen.
- **Alternative:** check only sources in use (the category page would have
  nothing to say before a choice), or raise every miss.
- **Slice:** 07b. **Verdict:** taken.

### B07b-2. `locate()` walks PATH itself; a probe runs only the found program, with checked args
- **Decision:** `locate(bin, path)` in `src/needs.ts` reads the PATH it is
  given and checks each folder for an executable file (on Windows `.exe`,
  `.cmd`, `.bat`, `.com`), instead of spawning `which` / `where`. A version
  probe runs the path `locate()` found, with the manifest's `args`, through
  the `Runner`. `requires[].check.version.args` must now match
  `^-{0,2}[A-Za-z0-9][\w.-]*$` (`src/manifest.ts` `ARG`), since Windows runs
  the Runner through a shell.
- **Why:** the brief's rule that nothing but the named program runs; the
  panel fixtures' PATH has no `which` on it, so the old lookup never found
  anything there; and health checks PATH from its `Place`, not from this
  process.
- **Alternative:** keep `which` and add it to the fixtures' PATH (still
  starts a second program per lookup, and reads only this process's PATH).
- **Slice:** 07b. **Verdict:** taken. Agent detection now also finds the
  fake `claude` on the fixtures' PATH; no golden changed because of it.

### B07b-3. Probe timeout 5 s; a failed or unreadable probe is `cantCheck`
- **Decision:** a probe gets 5 s. The version is the first `x.y[.z]` on
  stdout, then stderr (Python 2 prints there), compared per part as
  numbers. A probe that exits non-zero, times out or prints no version
  reads `cantCheck` with "check this yourself", keeping `found`. `found`
  is present whenever every `bin` was found; a version below `min` reads
  `notFound` with `found.version` and a `why` naming the version and the
  min (the `needMissing` detail), unless PATH looks like a desktop
  default: then it reads `cantCheck` with the desktop-PATH reason, since a
  terminal may find a newer copy (B05a3-2). Each distinct probe runs once
  per health.
- **Why:** a program that is there but won't say its version isn't
  "not installed"; saying so would be a guess.
- **Alternative:** treat an unreadable probe as `notFound`, or as `met`.
- **Slice:** 07b. **Verdict:** taken.

### B07b-4. On Windows, a `python3` that isn't found is looked for as `python`
- **Decision:** `namesOf()` in `src/needs.ts` tries `python3`, then
  `python`, on Windows only; `found.bin` names the one found. The
  `Requirement` shape is unchanged.
- **Why:** B05b1-4's caveat: python.org's Windows installer puts `python`
  and `py` on PATH, not `python3`. The Microsoft Store's `python3` stub is
  still found as `python3`; with a version probe it prints no version and
  reads `cantCheck`, without one it reads `met` (unmeasured; Windows isn't
  in the measured set).
- **Alternative:** a list of names per bin in the manifest (more shape
  for one case), or no widening.
- **Slice:** 07b. **Verdict:** taken; revisit when Windows is measured.

### B07b-5. Wokwi's token is its own `by-hand` requirement
- **Decision:** the Wokwi source's one requirement ("wokwi-cli 0.29 or
  newer, and a WOKWI_CLI_TOKEN set in your shell for build checks") is
  split into "wokwi-cli 0.29 or newer" (the program check) and "A
  WOKWI_CLI_TOKEN set in your shell, for build checks" (`"by-hand"`).
- **Why:** "Needs <label>, which you have" from a real check would
  otherwise claim the token was checked. Env vars are never read.
- **Alternative:** keep one label and word `met` as "the program is
  there" (the line would still read as covering the token).
- **Slice:** 07b. **Verdict:** taken.

### B07b-6. Need words and the `needMissing` item
- **Decision:** `WORDS.need` holds `met`, `notFound`, `cantCheck` and
  `desktopPath` (static, so `words.rs` gets `need()`).
  `WORDS.attention.needMissing` is "Needs <label>" / "It isn't
  installed." or "<version> is installed; this needs <min> or newer." /
  "How to install". `health` (text) prints a "needs:" section, one
  "Needs <label>, <words>" line each, with a differing `why` in brackets.
- **Slice:** 07b. **Verdict:** taken.

### B07b-7. `populated` has fake need programs under `~/.local/bin`
- **Decision:** the `populated` scenario puts fake `python3` (3.12.3),
  `scrapling` and `wokwi-cli` (0.28.0) in `~/.local/bin` and adds it to
  PATH, so its `health.json` shows met with and without a version,
  notFound by absence and by version, and by-hand. The other scenarios'
  PATH has nothing under home, so their misses read `cantCheck` with the
  desktop-PATH reason.
- **Why:** the paths sit under the scenario HOME, which the goldens write
  as `~`; and a PATH entry under home is what makes a miss `notFound`
  (B05a3-2).
- **Slice:** 07b. **Verdict:** taken.

### B07c-1. When health's plugin facts are unavailable
- **Decision:** `plugins` is `unavailable` when any record the port
  returns has `enabled: "unknown"` (`claude` didn't answer, so the
  records came from `installed_plugins.json`), or when the read wasn't
  made with the port. With no `installed_plugins.json` Claude has no
  plugins: `claude` isn't started and `plugins` is `ok` with empty lists.
  Reason: "`claude plugin list` didn't answer, so plugin conflicts and
  plugin skill costs aren't known; they need `claude` on your PATH"
  (`WORDS.health.pluginsUnavailable`, a static group, so `words.rs`
  carries it too).
- **Why:** `plugins.ts` already folds a failed `claude` into
  `enabled: "unknown"`; a second failure signal on the port would be a
  parallel path. An empty machine has nothing unknown about its plugins.
- **Alternative:** `unavailable` whenever `claude` isn't on PATH, even
  with no plugins installed.
- **Slice:** 07c. **Verdict:** taken.

### B07c-2. `cost` bills enabled plugins on their own rows; `reenabled` holds row ids
- **Decision:** one `cost` row per plugin Claude reports enabled, in
  Claude's order: `tokenBill` over that plugin's own loaded rows, so a
  skill sharing a name with one outside the plugin is still billed to the
  plugin (Claude loads both). A disabled plugin has no row. `reenabled`
  holds the ids of plugin skill rows in state `reenabled`, the ids the
  `reenabledByPlugin:<id>` keys use.
- **Why:** `tokenBill` over all rows dedups by folder name, which drops
  exactly the conflicting copy; the ruler (D5) counts what loads.
- **Alternative:** cost for disabled plugins too (what enabling would
  add), which W4c may want; it would need its own field.
- **Slice:** 07c. **Verdict:** taken.

### B07c-3. A plugin conflict needs a loaded skill, fills `ConflictView.fix`, and hides installed-twice
- **Decision:** `conflicts` are the selection resolver's `plugin`
  warnings narrowed to refs whose skill is loaded (`findRef` row is
  live), not a second loop over `manifest.conflicts`. Each carries the
  same fix as its `pluginConflict` item (one `plugin` intent, `on:
  false`), so 09 needn't fill it. A name with a plugin conflict gets no
  `installedTwice` item: the conflict already says it is loaded twice,
  with a fix. Two picks for one hand-disabled folder are one
  `disabledByHand` item, named for the first.
- **Why:** a chosen skill that is disabled isn't loaded twice; one
  finding, one item (as B07a-4).
- **Alternative:** leave `fix: null` for 09; show both items.
- **Slice:** 07c. **Verdict:** taken.

### B07c-4. Attention wording and order follow mockup C2
- **Decision:** `pluginConflict`: "`<name>` is loaded twice in Claude" /
  "The Claude plugin `<plugin>` provides the same skill as your
  `<choice>` choice." / "Disable the plugin", first among the act items.
  `disabledByHand`: "`<name>` is disabled by hand" / "`<choice>` still
  includes it." / "Enable", info, after `installedTwice` (data.md's
  table order). `<choice>` is the first category bringing the ref, else
  its connector.
- **Why:** the slice says "as mockup C2"; its "loaded twice: the skill and
  the Claude plugin" line was illustrative.
- **Slice:** 07c. **Verdict:** taken.

### B07c-5. Text `health` prints a batch fix with its stdin
- **Decision:** a fix whose action reads stdin (`changes-apply`) prints
  as `echo '<batch json>' | hashstack stack apply --changes - --yes`,
  keeping `--yes` (other fixes print without it, so the command asks).
- **Why:** `hashstack stack apply --changes -` alone can't be run, and
  with stdin taken by the batch the command can't ask, so without
  `--yes` it would refuse; the line is the panel's command.
- **Alternative:** print the nearest single command (`plugin disable`,
  `enable`), which takes a different path than the panel's fix.
- **Slice:** 07c. **Verdict:** taken.

### B07c-6. One chosen-but-disabled predicate; D11's warning text
- **Decision:** `disabledByHand()` in `src/plan.ts` lists chosen skills
  whose slot id (`idOf(slotKey(...))`) is in config `disabled`; `plan()`
  and health both use it. D11's warning: "`<id>` is saved in this profile
  but isn't installed in Claude, so it is skipped"; the profile test that
  asserted the old silent skip now asserts the warning.
- **Slice:** 07c. **Verdict:** taken.

### B09-1. One `Similar` shape across `SkillRow`, `CardSkill` and `SkillDescription`, computed by one `similarPairs`
- **Decision:** `similarPairs<T extends Comparable>` in `src/inventory.ts`
  is the one similarity owner (threshold `SIMILAR = 0.5`). `SkillRow.similar`
  moves to `Similar` (`{ ref, id, name }`), dropping `score`, so
  `SkillRow`, `CardSkill` and `SkillDescription` share one shape (data.md).
  `src/describe.ts` builds a per-read memoized `similarIndex(read)` over
  all offered/picked skills (via `own()`, covering disk, disabled copy,
  cached SKILL.md and cached listing) plus every other disk row, and feeds
  both `CardSkill.similar` and `SkillDescription.similar`.
- **Why:** one similarity implementation and one wire type across all
  three surfaces, working before install as well as on disk.
- **Alternative:** keep `score` on `SkillRow.similar` as a separate shape.
- **Slice:** 09. **Verdict:** taken.

### B09-2. `CardSkill.installedTwice` and card `similar` judge global rows only
- **Decision:** `CardSkill.installedTwice` lists every global row id
  sharing `o.name` when 2+ global rows share it (`[]` otherwise), and
  `similarIndex` includes global disk rows alongside offered/picked
  skills (a project-scoped row's `SkillDescription.similar` reads
  `f.row.similar` from `scan()`).
- **Why:** categories and connected apps are global; `try` installing a
  skill into one project folder must leave the global stack unchanged.
  Listing all duplicate global row ids lets a category card link to both
  copies even when the card skill itself isn't installed yet.
- **Alternative:** copy `f.row?.installedTwice ?? []` (omits `f.row.id`
  and misses duplicates when `notInstalled`), or include project rows
  (breaks the `try` isolation invariant).
- **Slice:** 09. **Verdict:** taken.

### B09-3. Per-ref `keep` fixes on `Category.pairs`, and `ConflictView.fix` on `StackView.conflicts`
- **Decision:** each `Category.pairs` entry carries `label` (`WORDS.conflict.samePlace`)
  and `keep: Record<SkillRef, Fix>`, where `keep[ref]` is `"Keep this one"`
  (`WORDS.ui.keepThisOne`) sending `changes-apply` with a `skill` intent
  (`on: false`) for every other ref in the pair. Each `StackView.conflicts`
  entry is a `ConflictView`: a `plugin` warning disables the plugin; a
  `samePlace` or `conflict` warning keeps `refs[0]` by disabling the other
  ref(s) in every category picking them (`label: "Keep <ref>"`), or `null`
  if none is picked in a category. `status --json` still never starts
  `claude` so it never emits a `plugin` conflict (D31).
- **Why:** on a category card row, "Keep this one" sits on the skill's own
  row and is unambiguous; on a cross-category conflict banner naming both
  refs, "Keep <ref>" says which one stays.
- **Alternative:** leave `pairs` without `keep` fixes, or compute intents in
  the clients.
- **Slice:** 09. **Verdict:** taken.

### LS-1. `hook install` / `hook uninstall` may write `~/.claude/settings.json`
- **Decision:** the "never write `~/.claude/settings.json`" firewall gets
  one exception: `hashstack hook install` and `hook uninstall` append or
  remove hashstack's own live-sync hook entries there, backing the file up
  first and leaving every other key and hook byte for byte. Restore still
  never writes it; `BACKED_UP` is unchanged.
- **Why:** running sessions can only hear about skill changes through
  Claude Code's hooks, which live in that file. The user approved it: "can
  we just have it run hook install? otherwise appending is allowed".
- **Alternative:** print the entries for the user to paste by hand (the
  user asked for `hook install` to do it), or a project-level settings file
  (doesn't reach every session).
- **Slice:** live sync ([../live-sync.md](../live-sync.md)), outside the
  panel slices. **Verdict:** taken.

### ST-1. Release & deploy ships with ci-optimization from its own public repo
- **Decision:** the user's GitHub Actions audit skill is published as a
  standalone public repo (`hashimkarim/ci-optimization`, MIT) and bundled
  as an ordinary pinned `skills-cli` source. It is the recommended (and
  only) preset of Release & deploy, which is no longer coming soon; the
  category now covers CI and release work. No shipped category is coming
  soon after this, so the tests that used `release` as the coming-soon
  example now assert its live behaviour; the gpui model test keeps the
  coming-soon label by flipping the flag on a copy.
- **Why:** the user: "i want it to be a public skill and to be bundled with
  hashstack"; "why not make it a standalone repo? then people who dont
  want hashstack can find it easily".
- **Alternative:** vendor the skill into hashstack (breaks install-never-fork
  and hides it from people who don't use hashstack), or keep Release &
  deploy coming soon and file the skill under Coding workflow.
- **Lost coverage:** the CLI and server refusals for a coming-soon category
  (`changes.ts`, `stack-state.ts`, `cli.ts` try, `ui.ts` compare) no longer
  run end to end, since the CLI only reads the shipped manifest. The
  manifest parser test still covers the `comingSoon` shape.
- **Slice:** outside the panel slices. **Verdict:** taken.

### ST-2. Documents ships with convert-pdfs-to-markdown from its own public repo
- **Decision:** the PDF converter moved out of thesis-skills into a
  standalone public repo (`hashimkarim/convert-pdfs-to-markdown`, MIT),
  bundled as an ordinary pinned `skills-cli` source. A new Documents
  category, after Academic, offers it as its recommended preset.
  thesis-skills is repinned to the commit that drops the converter, and
  its preset no longer picks it, so one skill lives in one category. The
  source needs Python 3.10+ and uv (for `uvx`) as two separate
  requirements, because a version probe reads only the first program.
- **Why:** the user: "the markdown conversion skill i feel like should
  maybe be its own thing cus i truly believe its SO MUCH better than the
  microsoft one". It is useful beyond theses, and nobody looking for a
  PDF converter finds it inside a thesis bundle. The name
  `pdf-to-markdown` was taken by the user's fork of another project, so
  the repo is named after the skill, as ci-optimization is.
- **Alternative:** keep the converter in thesis-skills and file thesis-skills
  under Documents too, or leave both copies.
- **Slice:** outside the panel slices. **Verdict:** taken.

### ST-2a. The converter is called pdf-to-markdown
- **Decision:** the repo and its skill are renamed to `pdf-to-markdown`; the
  user's fork that had the name is archived as `pdf-to-markdown-fork-webapp`.
  The ids of the source and the preset stay `convert-pdfs-to-markdown`.
- **Why:** the shorter name is what people look for. A choice whose preset id is
  gone counts for nothing, so new ids would drop the skill for those who have it.
- **Alternative:** new ids with a migration.
- **Slice:** outside the panel slices. **Verdict:** taken.

### ST-3. Coding workflow offers app-stack outside its preset
- **Decision:** the user's skill for picking an app's UI stack and sharing
  one Rust core across languages is published as a standalone public repo
  (`hashimkarim/app-stack`, MIT) and bundled as an ordinary pinned
  `skills-cli` source. Coding workflow lists it in `category.sources`, so
  it can be ticked on its own and no preset picks it.
- **Why:** the user: "make it a hashstack skill. probably in it's own repo";
  "push it public and add it under coding workflow". It only matters when
  starting or porting an app, so the recommended preset doesn't load it in
  every session.
- **Alternative:** add it to the dzhng/skills workflow preset (loads it for
  everyone), or give it a preset of its own (a category has one choice, so
  picking it would replace the workflow).
- **Slice:** outside the panel slices. **Verdict:** taken.

### ST-4. Release & deploy offers windows-runners from hashstack itself
- **Decision:** the skill for `hashstack runners` lives in this repo and is
  pinned to one of its commits like any other source. No preset picks it.
- **Why:** it only describes a hashstack command, so a repo of its own would
  drift from it. It only matters to someone with a Windows machine to run on.
- **Alternative:** ship it inside the package. Then it would need a second way
  to install a skill.
- **Slice:** outside the panel slices. **Verdict:** taken.

### RI-1. hashstack installs a requirement's program, through npm or uv only
- **Decision:** a requirement may carry an `install` recipe, and `stack
  apply` installs its program as one more previewed step
  ([../requirement-installs.md](../requirement-installs.md)). Only two
  package managers, each with a shipped consumer: npm (the Astryx CLI) and
  uv (the Scrapling CLI). Everything else (Python, uv itself, wokwi-cli,
  tokens, MCP servers) keeps its docs link.
- **Why:** the user wants choosing Astryx or Scrapling to leave a working
  tool, not a "set this up yourself" item.
- **Alternative:** pipx and cargo too (no consumer yet); system package
  managers (need elevation).
- **Slice:** outside the panel slices. **Verdict:** taken.

### RI-2. Install steps come from a need's state at plan time
- **Decision:** `src/stack-state.ts` plans an install step for each
  requirement of a source in use whose need reads `notFound` and whose
  package manager is on PATH; `plan()` stays pure and is handed the steps.
  Never on `cantCheck`. Health's `needMissing` item gets the `stack-apply`
  fix ("Install it") in that case, and a planned install step alone is not
  an unfinished apply (its `needMissing` item says it).
- **Why:** applying again retries a failed install, and stops once the
  program is found; a desktop PATH that can't see your tools must not
  reinstall them on every apply. One item per finding.
- **Alternative:** record installs and replay them (repeats a successful
  install; misses one made by hand).
- **Slice:** outside the panel slices. **Verdict:** taken.

### RI-3. Programs are never uninstalled
- **Decision:** leaving a choice doesn't remove a program hashstack
  installed; nothing about installs is recorded.
- **Why:** other things may use the program.
- **Alternative:** record and remove them with the choice (risks removing
  something the user relies on).
- **Slice:** outside the panel slices. **Verdict:** taken.

### RI-4. The one exception to B07b-2, and to the requirement checker's key list
- **Decision:** "a need starts nothing but the found program's version
  probe" (B07b-2) and "a requirement holds only `label`, `docs` and
  `check`" both still hold, except for an `install` recipe the user
  confirmed in a preview. The recipe is data (package, exact version,
  plain-word follow-up arguments), each field matched whole in
  `src/manifest.ts`, and needs `check: { bin }`; no sudo, no shell string,
  no secret.
- **Why:** installing is the feature; the checks keep a manifest typo or a
  shell metacharacter from ever reaching the package manager, which starts
  through a shell on Windows.
- **Alternative:** a command string per requirement (unreviewable, shell
  injection on Windows).
- **Slice:** outside the panel slices. **Verdict:** taken.

### BW1b-1. `useHealth()` sits beside `useStatus()`; `GET /api/health` is `health --json`
- **Decision:** `lib/panel.tsx` asks `/api/health` after first paint and
  again after each status read, only while a page that needs it is open,
  and keeps the last answer across pages. While a newer answer is on its
  way the old list stays, with its fix buttons disabled. The route is
  B07a-2's.
- **Why:** health may start `claude`; a fixed item must leave the list
  once its action ends; W6e's Health check page reads the same hook.
- **Alternative:** poll, or ask on every page.
- **Slice:** W1b. **Verdict:** taken.

### BW1b-2. The ruler's figure includes Claude plugins once health answers
- **Decision:** the total is the layers' tokens plus
  `health.plugins.cost[].tokens` (one "Claude plugins" segment, D5); data.md
  says so. Until health answers it is the layers alone, so it can grow
  once. When plugin facts are `unavailable`, the CLI's reason shows under
  "What isn't counted". G1 does the same.
- **Why:** a segment in the strip that the figure left out would not add up.
- **Alternative:** the figure from `status` only, the plugin segment after it.
- **Slice:** W1b. **Verdict:** taken.

### BW1b-3. Segment widths are `grow-<n>` classes in 500 steps; the scale follows the figure
- **Decision:** Tailwind's `@source inline("grow-{0..500}")` generates the
  classes (about 12 KB of `app.css`); each segment's edges are rounded on
  the scale, and the gap sits inside the segment, so the marker stays on
  the scale. The scale ends at the first of 1k, 2k, 4k, 6k, 8k, 10k... the
  figure leaves 5% free under.
- **Why:** no inline styles; C2's fixed 4k scale would leave small setups
  as a sliver.
- **Alternative:** SVG rectangles sized by attributes.
- **Slice:** W1b (delegated). **Verdict:** taken.

### BW1b-4. Category colours: `category`, then `chart-1` to `chart-5`
- **Decision:** the theme's unset shadcn `--chart-1..5` get values
  (C2's coding, hardware and scraping colours, plus a blue and a brown);
  a category's colour follows its place in the manifest, the same on its
  tile and in the ruler; the seventh repeats the first. Core, personal
  rules (core at half strength), connected apps and your own skills keep their
  layer tokens; plugins use the muted foreground.
- **Why:** shades of one colour, the old panel's way, read as confusable
  pairs in the unprimed critique; C2 gives each category a colour.
- **Alternative:** the old shades.
- **Slice:** W1b (delegated). **Verdict:** taken.

### BW1b-5. What Home leaves out of mockup C2
- **Decision:** one warning mark and one outline button for every `act`
  item (C2 has red and amber, and filled buttons for red); no "Set up" in
  the agents list; no dots on tiles; no "checked a minute ago"; no
  "3 updates are waiting" line. Only found agents are listed; "All
  agents" opens the rest.
- **Why:** `Attention` has two severities and no category, and the client
  doesn't derive more from `kind`; the rules fix and the updates are
  already attention items, each with its one fix.
- **Alternative:** add a third severity or a `category` to `Attention`.
- **Slice:** W1b. **Verdict:** taken; permitted differences against C2.

### BW1b-6. The fold holds everything after the first four `act` items; a refused fix says so there
- **Decision:** with no `act` item Home says "Nothing needs you." and
  still folds the info items under "N more". A fix whose preview is
  refused shows the CLI's message under the list, not in the panel's
  error line. The confirm's OK button carries the fix's label.
- **Slice:** W1b. **Verdict:** taken.

### BW1b-7. H4 for Home is decided on evidence
- **Decision:** accepted on the comparison with mockup C2's render and the
  unprimed critique. The first critique found the marker off the scale,
  confusable colours and uneven tiles; all three are fixed. Its second look
  found the plugin segment lost beside the marker at 400 px, fixed with a
  greyer segment and a thinner gap. Left as they are: the confirm's long warnings (the CLI's text, W1a's component), the
  last tile alone in its row (seven categories), and a category that is on
  with nothing of its own installed showing no tokens (it has no layer).
- **Why:** no preview-shots skill is installed and nobody was watching, so
  the shots were not opened for the user; the human may still veto.
- **Slice:** W1b. **Verdict:** taken.

### BW4a-1. The details view opens by route: `#<page>/<id or ref>`
- **Decision:** the part of the fragment after `/` is a row id (on disk or
  disabled) or a ref (otherwise): `#cat-design/open-design:design-brief`,
  `#skills/<id>`. `App.tsx` splits the route and mounts `SkillDetails`
  over the page; closing goes back to `#<page>`. W2 and W4b link to it
  with a plain `<a href>`. Ids and refs hold no character that needs
  encoding. Until those pages exist, the e2e opens it by the route.
- **Why:** the pages that will link to it aren't built; a route keeps the
  page behind, works with Back and reload, and needs no scaffolding.
- **Alternative:** a `#skill-<ref>` route (the page behind becomes Home),
  or a context each page calls.
- **Slice:** W4a. **Verdict:** taken.

### BW4a-2. `SkillDescription.toggle`: the CLI says what Enable or Disable adds
- **Decision:** `toggle` holds the `skill` or `disk` intents the button
  adds. It is empty, and `changes-apply` leaves `actions`, when there is
  no switch or `intend` would refuse it. A skill not installed has one
  only when exactly one released category offers it; with more, its
  category page has the switch. The button reads "In Unsaved changes"
  and is disabled once its intents are there (compared as JSON, so a page
  adds them with the same keys in the same order); W3's drawer cancels.
- **Why:** choosing an intent kind and a category is a rule, and the CLI
  owns rules. One refused intent refuses the whole batch at Apply.
- **Alternative:** the panel derives the intent, or adds one that Apply
  refuses later.
- **Slice:** W4a. **Verdict:** taken.

### BW4a-3. "Let hashstack look after it" where it applies; Restore not here
- **Decision:** `actions` holds `stack-manage` only when `stack manage`
  would take the skill: `offerInLock` in `src/stack-state.ts` is the one
  check, moved out of the command. `skill-restore` is never in it: a
  removed skill has no id or row to describe, so Restore belongs to
  W4b's list of removed skills.
- **Alternative:** offer it on every skill added by you and let its dry
  run refuse it.
- **Slice:** W4a. **Verdict:** taken.

### BW4a-4. Layout: C2's order, one scroll, unknown facts left out
- **Decision:** C2's order and sizes (860 px; description, curated summary
  labelled, facts, the sentence about disabling, actions, the text in the
  mono token at 12.5 px / 1.6). The facts and the text share one scroll
  with Close always in view, where C2 nests a second scroll. A fact the
  CLI doesn't know has no row; "Comes from" is the repo. A token figure of
  a skill that isn't enabled says ", once enabled". The sentence about
  disabling shows for an installed or disabled skill that has a switch.
  An immediate action closes the details once confirmed, so its output
  shows.
- **Why:** nested scrolls trap the wheel and leave little text at 400 px.
  The output panel sits under a dialog's overlay.
- **Critique points kept as they are:** Enable on a skill not installed
  (the binding vocabulary; its step says Install), the disabling sentence
  on an enabled skill (words.md), Remove without a warning colour (as C2;
  its confirm marks the step), no Retry when the text can't be read
  (reopening retries), no source row for a skill added by you, the quiet
  Enable button (C2's), and ", once enabled" after a figure under "Loaded
  into every session" (without it, a disabled skill would read as loaded).
  The missing scroll cue is the headless shots': a browser shows its
  scrollbar.
- **Slice:** W4a. **Verdict:** taken.

### BW4a-5. "about" and the text rarely show together
- **Decision:** nothing to build. Reading a SKILL.md caches it, which makes
  the figure exact (B06-4, B06-6), so "about" shows when only the listing
  is known, as when GitHub can't be reached. The shots show both states;
  the uninstalled one has its SKILL.md in the demo's cache.
- **Slice:** W4a. **Verdict:** taken.

### BW2a. A need is one sentence from the CLI, and it says who installs it
- **Decision:** `NeedResult` gains `line` (the whole sentence, from
  `WORDS.needLine`) and `installs` (apply installs it: `notFound`, with a
  recipe whose package manager is on PATH). `src/needs.ts` owns both;
  Home's "Install it" fix reads `installs`, and `hashstack health` prints
  `line`. The page shows "How to set it up" only for a need you must meet
  yourself. Until health answers, the line reads "Needs `<label>`".
- **Why:** a client can't see the recipe or the package manager, and told
  people to install by hand what apply installs.
- **Alternative:** the panel composes the sentence from `state` and `why`.
- **Slice:** W2. **Verdict:** taken. G2a shows `line` as it is.

### BW2b. `CardSkill.toggle`: a card's switch is the details view's
- **Decision:** each card skill carries `SkillDescription.toggle`, or, where
  that is empty (two categories offer the skill, say), this category's own
  `skill` intent. The switch shows the opposite of `toggle[0].on`.
- **Why:** BW4a-2 compares intents as JSON, and a chosen skill disabled by
  hand needs a `disk` intent, which a page can't work out.
- **Alternative:** the page always adds a `skill` intent (does nothing for a
  skill disabled by hand, and the details button never matches).
- **Slice:** W2. **Verdict:** taken.

### BW2c. The page reads unsaved changes back; it never resolves them
- **Decision:** `web/src/lib/category.ts` reads the intents in order: the
  last choice, or "Pick my own" after any switch; a row is on when the last
  intent about it says so (a choice by its `picks`, a source by its name).
  It computes no same-folder pair and no saved mix: those are the CLI's.
  A new choice replaces the category's earlier changes, going back to what
  is saved leaves none, and Disable all replaces that source's switches.
  "Pick my own" chosen after another unsaved choice keeps it, as its start.
- **Why:** a list that ignored the choice above it looked broken, and
  appending every press left "on, off, on" in the drawer.
- **Alternative:** import `src/selection.ts`'s `toggle` and simulate the
  result in the page.
- **Slice:** W2. **Verdict:** taken.

### BW2d. One question, seven quiet cards, no grid
- **Decision:** the page opens with "What do you want from `<category>`?";
  the manifest's "Do you build user interfaces?" is left to setup (W6d).
  No breadcrumb (the rail says where you are). A source is named by its
  repo, since the manifest has no shorter title. A source repeats its needs
  only once one of its skills is on and the need isn't met. Order is the
  manifest's; "Everything this source offers" starts closed.
- **Alternative:** C2's two questions in a row, and every need twice.
- **Slice:** W2. **Verdict:** taken; H4 (the human's look at the shots) is still
  to come.

### BW2e. Listings are read one at a time, each once per window
- **Decision:** opening a category asks `/api/upstream` for its first source
  that isn't cached, re-reads `status`, then asks for the next. A source that
  couldn't be read isn't asked again until the window reloads, and says so.
  The e2e counts the requests in the web view (`performance`), since the
  request log holds only preview and action bodies (D41).
- **Why:** parallel runs of `npx` race on a cold npm cache; the descriptions
  still fill in source by source.
- **Alternative:** log GET requests too (a change to the server for one
  assertion).
- **Slice:** W2. **Verdict:** taken.

### BW2f. Enable all takes only the skills you can see
- **Decision:** with "Everything this source offers" closed, Enable all
  switches each skill shown, as if pressed one by one. With it open, every
  skill is shown, so it sends the one `source` intent (the whole cached
  listing, as in 04). Disable all still covers the whole source.
- **Why:** the user: "only what u can see". It showed 3 skills and
  installed 170.
- **Alternative:** a second "Enable everything" button; opening the list
  already gives that.
- **Slice:** W2. **Verdict:** the user's call.

### BW2g. H2: the category page costs about as much in both apps
- **Decision:** continue gpui (BG0h's default). R10 holds the figures.
- **Slice:** W2. **Verdict:** taken.

### BW2h. Critique points kept as they are
- **Decision:** the badge counts unsaved changes, not the rows they move (one
  choice moves several); a conflict shows on its skill's row and on Home, not
  also at the top of the page; a compared table scrolls sideways at 400 px;
  a choice's skill count is its own, a source's is everything offered; at
  400 px a changed row keeps its blue bar and drops the word "Unsaved"
  (still read out). Changed after the critique: skill names are underlined,
  the same-folder note names both sides, descriptions are wider.
- **Slice:** W2. **Verdict:** taken.

### BW4b-1. `ListedRow` carries its switch and its labels
- **Decision:** `skills --json` rows gain `toggle` (the intents
  `SkillDescription.toggle` holds, from the same `toggleOf`), `ownerLabel`,
  `stateLabel` and `indicators`. A row without a switch (a plugin Claude
  switches only as a whole) shows it locked, with `disableRefused` under its
  status; a broken link has none.
- **Why:** which intent a switch sends, what "Disabled by hand" means and
  how an owner is called are the CLI's to say; G3b reads the same fields.
- **Alternative:** one `skills show` per row, or the page deriving them.
- **Slice:** W4b. **Verdict:** taken.

### BW4b-2. The switch in a row can be put back
- **Decision:** flipping a switch adds its intents; flipping it again
  before Apply drops them (`unsaved.undo`), which is the drawer's Cancel.
  The row says "In Unsaved changes" meanwhile and keeps the status on disk.
  `isUnsaved` in `lib/unsaved.ts` is the one comparison, for the details
  view too.
- **Alternative:** a one-way switch, as the details' button.
- **Slice:** W4b. **Verdict:** taken.

### BW4b-3. Filters: the route's four, and nothing more
- **Decision:** search, Show (the four states), Folder (Global and each
  listed project; hidden when none is listed) and Sort, most tokens first
  by default. C2's "Update available" and "Installed twice" options are
  left out: `/api/skills` passes no such flag (D37). C2's "Project folders"
  list belongs to W6b. The count is of the rows shown, with no "of N".
- **Slice:** W4b. **Verdict:** taken.

### BW4b-4. One CLI run per pause in typing, and no stale answer
- **Decision:** the search is asked 250 ms after the last keystroke; an ask
  that is replaced is aborted and its answer ignored. Until the new answer
  is in, the old rows are dimmed and can't be switched, and the count reads
  "Checking…". The list is asked again after each status read.
- **Slice:** W4b. **Verdict:** taken.

### BW4b-5. Columns, and what 400 px shows
- **Decision:** Skill, Comes from, Tokens, Status and the switch, at fixed
  widths so one long path doesn't squeeze the rest. Below 760 px each row
  is the name and its switch, then source and tokens, then the status; no
  column is dropped. The path shows only under a skill installed twice or
  in a project. A link above the table jumps to Removed skills, which sit
  under a list that can be long; a removed skill is named by its path.
- **Measured against C2:** heading, lede, filter bar, table and cell boxes
  match it to within a few pixels at both widths. What differs is the
  count line above the table (C2's note is below it), the Tokens column and
  switch the slice adds, a third line per row at 400 px for them, and
  Removed skills at full width because Project folders isn't here.
- **Critique points kept as they are:** copies of one name aren't adjacent
  (sorting is the CLI's; Name puts them together), and a disabled skill's
  0 tokens (what it loads now; its details say the figure once enabled).
- **Slice:** W4b. **Verdict:** taken.

### BW4b-6. A disabled skill is found by its description too
- **Decision:** `skills` fills a disabled row's `description` from its
  disabled copy, through `describe`, before it filters. The scan itself
  still gives it none, so similarity never compares disabled skills.
- **Why:** disabling a skill found by a word in its description made it
  vanish from that search.
- **Slice:** W4b (at the merge). **Verdict:** taken.

### BW6a-1. No On/Off control for live sync yet: no read says whether the hooks are on
- **Decision:** Agents and rules has no control for `hook-install` and
  `hook-uninstall`. Neither `status --json` nor `health --json` carries the
  hooks' state. It is a gap for a later slice: a field in `status` (a file
  read, so it stays fast), then one switch here through the confirm.
- **Why:** inferring it from a dry run's `nothingToDo` would be a client
  rule, and that is also true when no agent is found.
- **Slice:** W6a. **Verdict:** taken; reported as a gap.

### BW6a-2. Who is listed, and the one status
- **Decision:** the list holds `status.agents` that are found, then catalog
  agents that are installed and not among them ("hashstack has no rules
  file for it"). The status is `rulesLabel`; the rule file's path and the
  sign-in words are plain text beside it. An agent found only by its folder
  says its program isn't on your PATH, and carries its Install. The other catalog
  agents sit under "More agents you can install": Install for the three with
  an installer, the rest folded with their install guide.
- **Alternative:** C2's "See all in Setup", a page that isn't built yet.
- **Slice:** W6a. **Verdict:** taken.

### BW6a-3. When Set up rules and Make profiles show
- **Decision:** Refresh rules is the page's action and covers every agent
  here; the per-agent button is gone. "Set up rules" (`rules-setup`) ends
  the installable agents, naming the agents whose rule files it can write
  before they are installed, and goes when there are none. "Make profiles" (`rules-profiles`) shows when a
  file holds your own rules (`rules.files[].own`), hashstack's aren't in it
  and no profile is active, as the old setup offered it.
- **Slice:** W6a. **Verdict:** taken.

### BW6a-4. Rules open in the row, as plain text
- **Decision:** Read opens the text under its row with the file's path,
  which a click selects. `GET /api/rules?which=core|personal` is `rules
  show --json`; any other name is a 400 before the CLI runs. C2's Edit
  button goes (D8).
- **Alternative:** a dialog like the skill details.
- **Slice:** W6a. **Verdict:** taken.

### BW6a-5. `components/page.tsx` holds what the list pages share
- **Decision:** the title row, a titled block, the bordered list and its
  row, for Agents and rules, Updates and Health check.
- **Slice:** W6a. **Verdict:** taken.

### BW6a-6. The unprimed critique of the shots
- **Decision:** fixed: which button sets up an agent already listed (the
  lede says it), where "Set up rules" sat and whom it covers, the status
  text 1 px low, the PATH words, and where to edit personal rules. Kept:
  Gemini's logo is Antigravity's (W1b's `logoId`), the 400 px rail cut at
  the edge (BW1a-3), "Unsaved changes 0" (BW1a-4), C2's quiet buttons.
- **Slice:** W6a. **Verdict:** taken.

### BW6e-1. A failed `git pull` stops `hashstack update`
- **Decision:** it says hashstack wasn't updated and that your rules and
  skills weren't touched, exits 1 and runs nothing after the pull. The pull
  goes through the Runner, in the checkout as its working directory.
- **Why:** it went on and exited 0, so the panel would say "Finished" for an
  update that didn't happen.
- **Alternative:** refresh and apply anyway, then exit 1. That mixes the old
  hashstack's plan into a failed update; `rules refresh` and `stack apply`
  do it on request.
- **Tests:** "update applies the categories that are set" ran the real
  `git pull` on this checkout and passed because its failure was ignored.
  It now uses the fake `git`, whose `pull --ff-only` succeeds only when
  `HASHSTACK_FAKE_GIT_PULL` is set.
- **Slice:** W6e. **Verdict:** taken.

### BW6e-2. `GET /api/update-check` is the one route that reaches a remote
- **Decision:** it answers `update --check --json`, and only the "Check for
  updates" button asks it. The answer isn't kept when you leave the page.
  Update shows only for a clone with a newer version; for a package the row
  says to update it the way it was installed.
- **Slice:** W6e. **Verdict:** taken.

### BW6e-3. Updates lists global skills; Update all skills sits by their heading
- **Decision:** rows are `skills --json --scope global` with
  `updateAvailable`, the ones `skill update --all` moves (B08-5). "Update
  all skills" shows from two rows on and doesn't include hashstack, unlike
  C2's "Update all 3": they are two actions. Each name opens its details.
- **Slice:** W6e. **Verdict:** taken.

### BW6e-4. Health check marks a missing need amber only when health raised it
- **Decision:** `health.checks`, then `health.needs`, in the CLI's order. A
  missing need is amber when `attention` holds its `needMissing` item and
  grey otherwise, so a skill you never turned on doesn't read as a problem.
  A program too old shows only its `why`. Nothing here is a fix.
- **Slice:** W6e. **Verdict:** taken.

### BW6e-5. The unprimed critique of the shots
- **Decision:** fixed: Update all's scope, "Checking…" over skills nobody
  asked to check, the unexplained "tested", a too-old program said to be not
  installed, which missing needs matter, and the lede. Kept: the CLI's tick
  beside an agent that isn't found (`checks[].ok` is its answer), no link on
  a warning row (the page stays read-only), no mark for a skill you edited
  (D20), and the 400 px rail (BW1a-3).
- **Slice:** W6e. **Verdict:** taken.
- **Last pass, on the final shots of the three pages:** reworded the row
  for agents not installed yet and the personal rules note. Its other points
  are the ones kept above and in BW6a-6.

### BW6d-1. Setup is a page, not a dialog
- **Decision:** the `#setup` route holds C2's numbered list; the current
  step is open, and any title opens its step. The first run (no page in the
  URL, `setup.done` false) goes to `#setup`, so `setup.done` turning true at
  the first write doesn't close it. The ids `#setup`, `#setup-title` and
  `#setup-actions` stay.
- **Why:** a modal would cover the output of Install and Set up rules, and
  C2 draws a page.
- **Alternative:** the old full-screen dialog.
- **Slice:** W6d. **Verdict:** taken.

### BW6d-2. What is written when
- **Decision:** Install, Set up rules and Make profiles ask and run at
  their step. Categories and apps only collect unsaved changes, applied by
  the last step as one `changes-apply`, with `setup-done` behind the same
  confirm while the first run isn't recorded. Closing the window drops the
  unsaved changes and nothing else. Once rules are set up `setup.done` is
  true (it is derived), so the next start opens Home and the rail's Setup
  continues; every step reads where it stands from status.
- **Alternative:** one `changes-apply` per step (the slice's feedback note).
- **Slice:** W6d. **Verdict:** taken.

### BW6d-3. Skip
- **Decision:** "Skip setup" is on every step: it asks with the one
  `setup-done` step, keeps what was chosen in Unsaved changes and goes Home.
  "Skip this step" shows only on Rules, the one step whose button writes;
  on the others Continue moves on without doing anything.
- **Slice:** W6d. **Verdict:** taken.

### BW6d-4. A category is its own question and one switch
- **Decision:** each row asks the manifest's question (BW2d). On takes the
  recommended choice; "Other choices" opens the category page's own list
  (`Choices`), one category at a time, without "Pick my own", which needs
  that page's skill list. What the choice needs shows once it is on
  (`NeedResult.line`).
- **Alternative:** seven full lists of choices in one step.
- **Slice:** W6d. **Verdict:** taken.

### BW6d-5. Cut from C2's setup view
- **Decision:** "You finished it on 2 December" goes: no date is recorded.
  "Set up rules again" goes too: Refresh rules is on Agents and rules.
- **Slice:** W6d. **Verdict:** taken.

### BW6d-6. The unprimed critique of the shots
- **Decision:** fixed: Ready repeats what is left to you (sign in, an unmet
  need, an app set up by hand), a step with choices made is ticked, Gemini's
  row says Antigravity reads its file, the Rules step says it asks first,
  and the optional steps say to continue. Kept: the steps' wording and
  `repo@commit` (the CLI's, D40), the PATH sentence (BW2a), the 400 px rail
  (BW1a-3), and the rail's "Off" until an apply.
- **Last pass, on the final shots:** reworded the rows to say what a choice
  gives (`presets[].about`) instead of its name, when things are installed,
  and that Set up rules also writes files for agents not installed yet. Its
  other points are the ones kept above, and that a finished setup opens on
  the same page as a first one.
- **Slice:** W6d. **Verdict:** taken.

### BW6d-7. `setup-done` runs after the changes
- **Decision:** the confirm lists the changes first and the mark last, and a
  failed apply stops before the mark. The activity sheet then ends on
  "setup marked done"; a failed apply's output stays on screen.
- **Alternative:** the mark first, so the installs' output stays; the list
  would then open with bookkeeping.
- **Slice:** W6d. **Verdict:** taken.

### BW4c-1. `/api/plugins` is its own read; `/api/skills` answers `{ skills }`
- **Decision:** `GET /api/plugins` answers `plugin list --json`, and
  `/api/skills` drops its `plugins` half.
- **Why:** it settles BW1a-2. Only Claude plugins needs the list, and asking
  Claude is the slow half of the old answer.
- **Alternative:** answer a bare array from `/api/skills`; it changes every
  reader of it for no gain.
- **Slice:** W4c. **Verdict:** taken.

### BW4c-2. One function says whether a skill can be switched, and why not
- **Decision:** `switchOf` gives a skill's switches, or the sentence
  `skills disable` refuses with. `describe`, `skills` and `disableRefused`
  all read it, so a category skill a connected app also brings now gives the
  CLI's reason on its row.
- **Why:** the row had a locked switch with no reason (left open by W4b).
- **Alternative:** write the reason in the panel; rules belong to the CLI.
- **Slice:** W4c. **Verdict:** taken.

### BW4c-3. A connected app's source can be listed before it is on
- **Decision:** `sources <id>` and `/api/upstream` also take a connected
  app's id, so an Off app shows its skills' descriptions and tokens.
  `sources` with no id still lists the manifest's own.
- **Alternative:** names only until the app is on; the choice is made before
  that.
- **Slice:** W4c. **Verdict:** taken.

### BW4c-4. Every connected app has the same On / Off switch
- **Decision:** an app you set up by hand has the switch too, not C2's "I've
  set it up". The row says hashstack installs nothing for it. An app's skills
  show no switch of their own.
- **Why:** both record the same choice through the same plan, and the CLI
  turns an app's skills on or off only together.
- **Slice:** W4c. **Verdict:** taken.

### BW4c-5. What a plugin row shows
- **Decision:** the full id with its marketplace muted; skills and tokens for
  an enabled plugin (health counts no others); the version. A plugin that
  duplicates a category skill shows Home's finding and its fix, which adds
  the disable to Unsaved changes. When Claude doesn't answer, the page says
  why once and the rows have no switch or Update.
- **Slice:** W4c. **Verdict:** taken.

### BW4c-6. The unprimed critique of the shots
- **Decision:** fixed: the duplicate-plugin row had no way out, the lede
  didn't say where a switch goes or that Update asks first, the sentence
  about a plugin's skills went in a circle, and "installs nothing" came last
  in small grey under a lede that contradicted it. Kept: Update on every row
  (D21: no newer version is known before asking), the 400 px rail (BW1a-3)
  and "Unsaved changes 0" (BW1a-4).
- **Slice:** W4c. **Verdict:** taken.

### BW6c-1. The target form sends every field and stays open under the steps
- **Decision:** saving replaces the target, so the form carries all of it.
  It stays open under the confirm: Cancel or a refusal loses nothing. A
  refused field is named and marked; no message repeats its value. Two
  secrets with one name are refused rather than merged.
- **Alternative:** send only what changed and let the CLI merge; a merge can't
  clear a field or drop a secret.
- **Slice:** W6c. **Verdict:** taken.

### BW6c-2. `GET /api/deploy?name=` answers the text agents read
- **Decision:** Read shows `deploy show --json`'s text, plain, in the row. A
  bad name is 400 and an unknown one 404, with fixed sentences.
- **Slice:** W6c. **Verdict:** taken.

### BW6c-3. "Where secrets go" is on the page, not only in the form
- **Decision:** the page names the tools that keep a secret and says never to
  paste one into an AI chat; the form says hashstack can't tell a plain
  password from a name.
- **Why:** the CLI refuses what looks like a secret, and can't catch the rest.
- **Slice:** W6c. **Verdict:** taken.

### BW6c-4. The unprimed critique of the shots
- **Decision:** fixed: the page didn't say agents read it or that hashstack
  deploys nothing, the form didn't say only the name is required, and Notes
  was one line. Kept: a secret row's three fields have names for screen
  readers and placeholders, not visible labels, and Remove looks like its
  neighbours, since its steps show before anything goes.
- **Slice:** W6c. **Verdict:** taken.

### BW-M1. Removing a skill takes its own unsaved switch with it
- **Decision:** once `skill-remove` worked, its `disk` intent leaves Unsaved
  changes. It stayed before, and the CLI refused the whole batch for it.
- **Alternative:** have the CLI skip an intent whose skill is gone; a typo in
  a hand-written batch would then pass in silence.
- **Slice:** merge of W4c and W6d. **Verdict:** taken.

### BW-M2. One hook switches a connected app
- **Decision:** `useAppSwitch` in `connected-apps.tsx` serves its page and
  Setup; switching an app back leaves nothing unsaved in either.
- **Slice:** merge of W4c and W6d. **Verdict:** taken.

### BW6b-1. Project folders and Try share the Profiles and backups page
- **Decision:** a "Project folders" block under the backups lists the
  folders from `status` (no new route), with Try skills and Remove per
  folder and a line to add one. A typed `~/` is expanded with `status.home`.
- **Why:** the rail is mockup C2's, and it has no item for projects.
- **Alternative:** a `#projects` page, which needs a rail item C2 lacks.
- **Slice:** W6b. **Verdict:** taken.

### BW6b-2. Save and Use wait while there are unsaved changes
- **Decision:** both are disabled, and one line says to apply or cancel the
  changes first. Remove, backups, projects and Try stay available.
- **Why:** a switch replaces the choices the changes were made against, and
  a save takes only what is applied. Waiting loses nothing and mixes nothing.
- **Alternative:** drop them on a switch, keep them for the next profile, or
  apply them first; each does something the person didn't ask for.
- **Slice:** W6b. **Verdict:** taken.

### BW6b-3. A switch's steps name the profile it saves and the rule files it writes
- **Decision:** `profile use --dry-run` adds "Save your current setup as the
  profile X" and, for a shipped example, "Set up hashstack's rules in …".
  `profiles.ts` `outgoingName` is the one owner of X. Saving over another
  profile says "replacing what it holds now" and is marked destructive.
- **Why:** the run did all three and the steps said none of them; every
  write previews (03a), and clients don't write step text.
- **Alternative:** say it in the panel only, and again in gpui.
- **Slice:** W6b. **Verdict:** taken.

### BW6b-4. One Save dialog for `profile-save` and `profile-new`
- **Decision:** C2's dialog with a name and a checkbox, "Use this profile
  from now on": on sends `profile-save`, off `profile-new`. `--empty` stays
  in the CLI. The steps open over the form (`components/form-dialog.tsx`), so
  a refusal shows beside what was typed and Cancel returns to it.
- **Slice:** W6b. **Verdict:** taken.

### BW6b-5. The confirm lists what is left alone above the steps
- **Decision:** `excluded` moves from under the steps to above them in
  `confirm-steps.tsx`; only `backup-restore` fills it.
- **Why:** a backup of every file has 14 steps, which pushed the
  settings.json line out of sight before Restore at 400 px. The list's last
  line also fades while there is more to scroll to, in every confirm.
- **Slice:** W6b. **Verdict:** taken.

### BW6b-6. Try offers a category's choices or its listed skills
- **Decision:** single skills are the ones `status` lists for the category,
  each with its repo because two sources may offer one name. The rest of a
  source stays with the CLI. The body's key is `picks`, as `ACTIONS` has it.
- **Slice:** W6b. **Verdict:** taken.

### BW6b-7. `GET /api/profile` and `GET /api/backups`
- **Decision:** they answer `profile show <name> --json` and `backup list
  --json`. Each profile is read when the page opens, so every row says what
  it holds without a press; newest backup first, the profile in use first.
- **Slice:** W6b. **Verdict:** taken.

### BW6b-8. The unprimed critique of the shots
- **Decision:** fixed: a long step list that looked finished, Use and Remove
  without the profile's name, two buttons in a row with one label (a form's
  is now Continue), a folder's Remove that read like deleting it, what using
  an example does to your rules, and the backups' heading. Kept: confirm
  titles per action (words.md), the CLI's step paths and id forms, amber
  notices (W3), the bare count at 400 px (W3), and settings.json named in a
  backup's row, since the backup does hold it.
- **Slice:** W6b. **Verdict:** taken.
- **Last pass, on the final shots:** Restore's sentence now names the backup's
  date and no longer says every file goes back. Its other points are the ones
  kept above and the shared confirm's: a warning after a long list is reached
  by scrolling.

### BW6b-9. Restore failed on any skills folder that holds links
- **Found by:** the Tauri e2e's Restore step. `cpSync` refuses a link that is
  already there (EEXIST on Node 22, 24 and 26), and `~/.claude/skills` is
  mostly links, so a restore stopped partway, with some files put back.
- **Decision:** `copy()` in `profiles.ts` clears the way first: a link is
  removed, never followed, and what is there where the backup has a link, or
  a folder in place of a link, is replaced. The restore backs up the current
  files first; skills added since stay.
- **Alternative:** skip a link that is already there (a link changed since
  wouldn't come back).
- **Slice:** W6b. **Verdict:** taken.

### BW6b-10. What differs from C2's Profiles view
- **Decision:** the same title row, list and backups block, with: "Use"
  for "Switch to it" (the slice's word) and "What it holds" for "What's in
  it"; a summary and the fold on every profile, not only the one in use;
  outlined Restore buttons; full `~/` paths, since two agents have an
  AGENTS.md; full dates, no "Today"; rule files among the facts; the Project
  folders block, which C2 doesn't have.
- **Compared:** 1400 dark and light and 400 dark against the rendered mockup;
  no other layout difference.
- **Slice:** W6b. **Verdict:** taken; permitted differences.

### BW5-1. The palette also finds skills that are only offered
- **Decision:** `skills --search` answers for what is on disk. A skill a
  choice or a connected app offers but nothing installed is found in
  `status`, by name, summary or description, marked "Not installed", and
  opens its details on its own page.
- **Why:** the slice promises "any skill"; without this, typing the name of a
  skill you don't have yet finds nothing.
- **Cost:** one client match, the CLI's own rule (lower-case contains), for
  rows the CLI has no search for.
- **Slice:** W5. **Verdict:** taken.

### BW5-2. "Check for updates" is the Updates page, not an action
- **Decision:** the actions are Refresh rules and Back up now. A check for
  updates reads a remote and shows its answer on Updates, so the palette
  opens that page, whose first button is the check.
- **Alternative:** an action that opens the page and presses its button.
- **Slice:** W5. **Verdict:** taken.

### BW5-3. cmdk moves the highlight and nothing else
- **Decision:** `shouldFilter` is off; pages, categories and actions match by
  title, skills by the CLI. Groups run Pages, Categories, Actions, Skills:
  skills arrive last, so a late answer never moves the row under the
  highlight. Nothing typed shows no skills and runs nothing. `cmdk` is used
  directly in our Dialog, not through shadcn's `command.tsx`, which would
  bring two unused components.
- **Slice:** W5. **Verdict:** taken.

### BW5-4. Ctrl K waits for an open dialog
- **Decision:** it does nothing while a confirm, a form, the details or the
  drawer is open, and closes the palette when that is open.
- **Slice:** W5. **Verdict:** taken.

### BW-R1. Backups and profiles follow a rule file or folder that is a link
- **Decision:** a backup or a profile keeps what the link leads to, and
  putting it back writes through the live link, so a dotfiles setup keeps its
  link. Links inside a skills folder are still kept as links.
- **Why:** a kept link held nothing: a restore left changed text in place, and
  a profile switched back to lost its rules.
- **Alternative:** replace the link with a file on restore; the dotfile would
  keep the text the restore was meant to undo.
- **Verdict:** taken (whole-lane review).

### BW-R2. One `act` at a time, and no switch moves while one writes
- **Decision:** a second press while steps are being read or asked is ignored,
  so a confirm never changes under the pointer. Switches, choices and the
  drawer's Cancel wait while an action runs.
  Presses count again as soon as the last one ends, before the page rereads
  its state: a button that looks ready answers.
- **Alternative:** disable every button while steps are read; the pressed
  button would lose the focus the dialog gives back.
- **Verdict:** taken (whole-lane review).

### BW-R3. Every page reads a skill's switch the same way
- **Decision:** `useSkillSwitch` in `lib/category.ts` gives All skills and the
  details the switch a category's page shows, choices and "Disable all"
  included. Dropping half of a two-part switch drops the other half too.
- **Verdict:** taken (whole-lane review).

### BW-R4. A folder stays on the list while there are unsaved changes
- **Decision:** "Remove from list" waits like Use and Save do: a switch of a
  skill in that folder would name a skill no longer read.
- **Verdict:** taken (whole-lane review).

### BG1-1. One `Panel` entity, one `act`, and a `Page` per built page
- **Decision:** `panel.rs` holds what the web keeps in `lib/panel.tsx`: the
  last status and health, the open page, the unsaved intents and `act`.
  `ui.rs` is the shell; each page is its own view over the panel.
- **Why:** one owner for "one action at a time" and for dropping late
  answers: each read carries its number, and only the newest one counts.
- **Slice:** G1. **Verdict:** taken.

### BG1-2. The app names the command of each action, checked against the CLI's list
- **Decision:** health's fixes name an action of `src/actions.ts`, which only
  the web server turns into a command. `actions.rs` does it for the five
  actions a fix carries today. `every_action_runs_what_the_web_panels_server_runs`
  compares both, and `every_fix_the_cli_offers_has_a_command` fails when
  health starts to offer another. An unknown action gets no button.
- **Alternative:** a CLI command that runs an action by id; a new CLI surface,
  which this slice may not add.
- **Slice:** G1. **Verdict:** taken.

### BG1-3. The category page goes through `act`; its draft stays its own until G2a
- **Decision:** the G0 page lost its own preview, output and status read. Its
  draft isn't in the unsaved count and goes when you leave the page.
- **Alternative:** move it onto `unsaved.rs` now; that is G2a.
- **Slice:** G1. **Verdict:** taken.

### BG1-4. What the old window did that no page does yet
- **Decision:** with the old list gone, a connected app can't be switched
  from this app until G3c. Its page says in one line that it isn't here yet
  and names `hashstack ui`. A HOME that was never set up opens Home, not
  Setup, until G4d. Both are built now; the line and its word are gone.
- **Slice:** G1. **Verdict:** taken.

### BG1-5. The top bar has no search box, and the unsaved count isn't a button
- **Decision:** both would do nothing. G5 brings the search, G2b the drawer.
- **Slice:** G1. **Verdict:** taken.

### BG1-6. The web's colours, following the system's light or dark
- **Decision:** `theme.json` holds the web's palette. The app follows the
  system until the theme button is pressed; that choice isn't kept after the
  app closes, since the app writes no settings of its own.
- **Slice:** G1. **Verdict:** taken.

### BG1-7. Lettered agent marks
- **Decision:** an agent shows the lettered tile the web falls back to, not
  its logo: the app makes no network request. Attention items use a warning
  or info icon where the web draws a diamond.
- **Slice:** G1. **Verdict:** taken.

### BG1-8. The rail stays at every width; the window has a smallest size
- **Decision:** the web hides the rail behind a menu on a phone. A desktop
  window stops at 760 by 480 instead, and Home is one column under 900.
- **Slice:** G1. **Verdict:** taken.

### BG1-9. A kept pair shows the CLI's reason, without the web's sentence
- **Decision:** the web fills the template `batch.kept`. `words.rs` carries
  plain labels, not templates, so the confirm shows `conflict.samePlace` and
  the CLI's `why`.
- **Alternative:** generate templates too; worth it when a second one is
  needed.
- **Slice:** G1. **Verdict:** taken.

### BG1-10. Two word groups for the window
- **Decision:** `window` (reading, unread) and `activity` (running,
  finished, stopped, close). The activity labels repeat what the web's
  activity panel says in its own file, which this lane may not touch.
- **Slice:** G1. **Verdict:** taken.

### BG1-11. Shots come from the CLI's goldens
- **Decision:** the harness runs the real window over a recorder that answers
  with the scenarios' goldens, or else runs the real CLI under a throwaway
  HOME, so a shot can't show a state the CLI doesn't send. `set_*` hooks for screenshots are gone.
- **Slice:** G1. **Verdict:** taken.

### BG1-12. All of model.rs's old reading of `status` went, not only the six names
- **Decision:** `State`, `Agent`, `parse`, `layers`, `skills_of`,
  `agent_label`, `rules_label` and `Cli::state` served only the old list, so
  they went with it. Their tests now ask the same of `Status` itself.
- **Slice:** G1. **Verdict:** taken.

### BG1-13. Health is asked only while Home is open
- **Decision:** after each status read, and on opening Home, if no answer
  covers that read yet. It may start `claude`, and no other page shows it.
  A page that shows it (G2a, G4e) joins the condition in `Panel::check`.
- **Slice:** G1. **Verdict:** taken.
### BW-S1. A switch wherever something is on or off, never the word
- **Decision:** each category has its switch beside its link in the rail and
  on its Home card; both are the one Setup uses (`useCategorySwitch` in
  `lib/category.ts`): on takes the choice in use, or else the recommended
  one, and it waits in Unsaved changes. An off card says what the category
  is for. Switches no longer repeat "On" or "Off" beside them. At 400 px the
  rail keeps links only; the cards have the switches.
- **Why:** the user: "why not add toggle switches for on/off items instead of
  showing off".
- **Verdict:** the user's call. G1's rail and cards must match.

### BG2a-1. `unsaved.rs` is the one twin of `category.ts` and `unsaved.ts`
- **Decision:** pure functions from `Status` and the list of intents to a new
  list, tested on the goldens. Views change the list only through
  `Panel::edit`, which does nothing while an action writes. The G0 page's
  own draft is gone, and with it what BG1-3 said of it.
- **Slice:** G2a. **Verdict:** taken.

### BG2a-2. Shared pieces for the later pages
- **Decision:** `page.rs` (title, heading, card, list, problem, fold, the
  switch), `skill_row.rs` and `dialog.rs` are the twins of the web's
  components of those names. A page is its own file and one line in
  `ui.rs`'s `page`, so `Page` (BG1-1) is now an `AnyView`.
- **Slice:** G2a. **Verdict:** taken.

### BG2a-3. `words.rs` carries the templates the pages need
- **Decision:** `scripts/words.ts` writes a typed Rust function for each
  template in its `TEMPLATES` table and a test of each against what
  `src/words.ts` says for the same values. This replaces BG1-9: the confirm
  now says the web's `batch.kept` sentence.
- **Alternative:** format strings read at run time; a misspelled value name
  would then show on screen instead of failing the build.
- **Slice:** G2a. **Verdict:** taken.

### BG2a-4. Health is asked on every page that shows it
- **Decision:** `Panel::shows_health` lists them: Home, the categories,
  plugins, connected apps, setup and health. Replaces BG1-13.
- **Slice:** G2a. **Verdict:** taken.

### BG2a-5. Choices are reached with Tab, not arrow keys
- **Decision:** each choice is a focusable radio. The web's group moves with
  the arrows; gpui-component's radio group can't hold a card as its label.
- **Slice:** G2a. **Verdict:** taken; arrow keys can be added later.

### BG2a-6. Confirm in the middle, output without its tag
- **Decision:** dialogs are centred as on the web, and the output's code
  block names no language, so it shows no "text" tag.
- **Slice:** G2a. **Verdict:** taken (asked for after G1).

### BG2a-7. Shots with every listing read ask the CLI
- **Decision:** the goldens' sources aren't listed yet, so their skills have
  no description. `tests/shots.ts` builds the same scenarios, reads every
  listing and prints what the CLI then answers. Extends BG1-11. Its PATH has
  no npm, so Apply has one step fewer than in W3's shot.
- **Slice:** G2a. **Verdict:** taken.

### BG2b-1. The drawer's labels come from its own preview
- **Decision:** as W3: opening it previews the batch and so does each
  Cancel; a change has no label until the CLI answers. Apply previews again
  before it asks. The count in the top bar is now its button (BG1-5).
- **Slice:** G2b. **Verdict:** taken.

### BG2b-2. `Panel` says what is open, the window follows
- **Decision:** the drawer and a skill's details are fields of `Panel`;
  `Shell` opens and closes them to match, since gpui-component keeps dialogs
  per window. A yes closes the drawer, so the output shows.
- **Slice:** G2b. **Verdict:** taken.

### BG3a-1. SKILL.md in a text view that parses nothing
- **Decision:** `SelectableText`, in the monospace font: no Markdown, no
  links, no colours. Its last line break isn't drawn.
- **Slice:** G3a. **Verdict:** taken.

### BG3a-2. Details open over any page by a route
- **Decision:** `Panel::open_details(id or ref)`, or the route
  `<page>/<id or ref>`, as the web's hash does. They read the skill again
  after every action. Their Enable and Disable go to Unsaved changes;
  Update, Manage and Remove ask at once, over the details, and a yes closes
  both. Cancel closes the steps alone.
- **Slice:** G3a. **Verdict:** taken.

### BG4a-1. Setup's agent pieces are plain functions
- **Decision:** `agents_list`, `more_agents`, `rules_status` and `own_rules`
  in `agents.rs` take what the CLI said, the panel and what a press does. The
  page that shows them keeps the `agents --json` read and the fold, so Setup
  can use them without the Agents page.
- **Alternative:** one view entity both pages embed; its Install would then
  need to know which page shows the refusal.
- **Slice:** G4a. **Verdict:** taken.

### BG4a-2. The list pages' shots have their own demo computer
- **Decision:** `tests/shots.ts` answers for `populated-more`: the populated
  scenario with two more agents and personal rules, as the web's shots of
  these pages have it. The goldens stay as they are.
- **Slice:** G4a. **Verdict:** taken.

### BG4b-1. `--yes` goes only to the commands that ask
- **Decision:** `Command::confirmed_args` leaves it out where `src/actions.ts`
  says `yes: false`: `backup`, `profile save|new|remove`, `deploy remove` and
  `init --done`. `tests/cli.rs` compares what runs with the web panel's server
  for every action, without exemptions.
- **Slice:** G4b. **Verdict:** taken.

### BG4b-2. A backup's time is written as the web writes it
- **Decision:** "19 December 2026 at 13:41", in this computer's time zone,
  with `chrono`. It and `regex` (the CLI's own patterns) were already locked
  by gpui-kit, so no version changed.
- **Slice:** G4b. **Verdict:** taken.

### BG4c-1. The form refuses with the CLI's rules, before the CLI is asked
- **Decision:** as W6c: `status.deployRules` and the messages of `words`,
  checked in `deploy.rs`, so a value shaped like a secret never reaches a
  command line, where other programs could read it. What the form lets
  through the CLI's dry run checks again; its own message shows in the form.
- **Alternative:** let `deploy add --dry-run` refuse it, which would put the
  value on a command line first.
- **Slice:** G4c. **Verdict:** taken.

### BG4c-2. A refused input's red edge replaces its focus ring
- **Decision:** the refused input has the focus, and gpui-component would
  draw its blue ring over the red edge; the ring is off while it is refused.
- **Slice:** G4c. **Verdict:** taken.

### BG4c-3. A secret of an unknown kind is listed by its name alone
- **Decision:** the web adds "(reference)" from `secretLabel`'s fallback,
  which isn't among the generated words. The CLI stores only the four known
  kinds, so neither shows today.
- **Slice:** G4c. **Verdict:** taken.

### BG4e-1. The update check is the page's own read, made up in tests
- **Decision:** `update --check --json` runs only from its button and its
  answer goes with the page (BW6e-2). Tests and shots answer it, and
  `update --yes`, themselves: the real ones ask a remote and pull.
- **Slice:** G4e. **Verdict:** taken.

### BG4e-2. Two of Health check's marks are drawn, not icons
- **Decision:** the app ships the default icons of its UI kit, which lack
  the web's circled minus and question mark; both are drawn as a small
  circle with a sign in it.
- **Alternative:** ship the whole icon catalog for two marks.
- **Slice:** G4e. **Verdict:** taken.

### BG4d-1. Setup opens once, by the first status
- **Decision:** the first status read opens Setup when `setup.done` is false
  and no page was opened by then. Later reads never move the window, so the
  first write, which turns `setup.done` true, leaves Setup on its step. This
  ends the second half of BG1-4.
- **Slice:** G4d. **Verdict:** taken.

### BG4d-2. Several actions, one question
- **Decision:** `Panel::act_all` previews each action, shows all the steps
  under the first one's title, and runs them in order until one fails, as the
  web's `act` does. The output shown is the last one that ran. `act` is the
  same with one action.
- **Slice:** G4d. **Verdict:** taken.

### BG4d-3. The step is the window's, the open choices are the page's
- **Decision:** `Panel` keeps the step while you look at another page; which
  category's other choices are open goes with the page, as on the web.
- **Slice:** G4d. **Verdict:** taken.

### BG3b-1. All skills is one `list`, not a `virtual_list`
- **Decision:** the head, the table and the removed skills scroll together
  and rows differ in height (a path, a reason, two lines of status), which
  `virtual_list` needs told beforehand. gpui's `list` measures them; only
  what is in sight is drawn.
- **Slice:** G3b. **Verdict:** taken.

### BG3b-2. While an answer is awaited, names still open
- **Decision:** typing rests 250 ms before the CLI is asked. Until the new
  answer is in, the rows are dimmed and their switches locked, but a name
  opens its details. A failed read shows the CLI's own message in their place.
- **Slice:** G3b. **Verdict:** taken.

### BG3b-3. `chrono` writes the local day of a removed skill
- **Decision:** the CLI's time is UTC and the web shows the local day.
  `chrono` was already locked through gpui-component; it is now named in
  `Cargo.toml`, same version.
- **Slice:** G3b. **Verdict:** taken.

### BG3b-4. Under 900 the table is cards
- **Decision:** as the web does on a narrow screen, at Home's own width
  (BG1-8): no headings, each fact under the name.
- **Slice:** G3b. **Verdict:** taken.

### BG3c-1. An app's switch is two functions in `unsaved.rs`
- **Decision:** `app_on` and `turn_app`, the web's `appOn` and
  `useAppSwitch`, so Setup (G4d) uses the same switch (BW-M2).
- **Slice:** G3c. **Verdict:** taken.

### BG3c-2. An app's uncached source rereads the status too
- **Decision:** `Panel::uncached` looked only at the categories' sources. It
  now also looks at the apps', so their skills get their descriptions.
- **Slice:** G3c. **Verdict:** taken.

### BG3c-3. "How to set it up" and a conflict's fix sit on their own line
- **Decision:** gpui can't run a link or a button on at the end of a
  wrapped text as the web does; a short text still has its fix beside it.
  As on the category page.
- **Slice:** G3c. **Verdict:** taken.

### BG3c-4. A changed app's bar ends before the card's corners
- **Decision:** gpui doesn't clip a child to rounded corners, so the bar
  stops short of them at both ends; the web's follows the curve.
- **Slice:** G3c. **Verdict:** taken.

### BG-M1. What the three native lanes had twice
- **Decision:** one owner each. `Ask::body` says the line above the steps
  (`Ask::note` is gone). `Row.title` draws a row's name otherwise, in `list`
  (`page::row` and `Row.shown` are gone). `unsaved::app_on` and `turn_app`
  are the app switch on its page and in Setup. `model::date` and `date_time`
  write the CLI's times. `tests/common/window.rs` drives the window for
  every UI test.
- **Slice:** merge of G3b to G4e. **Verdict:** taken.

### BG-M2. An unreadable answer about a deploy target says only its name
- **Decision:** `actions::saved_target` knows a `deploy add`; the output, and
  the error of a preview that can't be read, name the target without its
  fields. The parser's own message is left out there too, since it quotes
  what was printed.
- **Slice:** merge of G3b to G4e. **Verdict:** taken.

### BG5-1. The palette is a list of our own in our dialog
- **Decision:** not gpui-component's `Command`: its Escape empties the search
  before it closes, and it marks the highlighted row in the theme's accent,
  which hardly shows on the dark popover. Ours closes at once and marks the
  row as the web does. The field's own up and down move the highlight, which
  stays on its line when the CLI's rows come in above it.
- **Slice:** G5. **Verdict:** taken.

### BG5-2. Ctrl K is heard before whatever has the focus
- **Decision:** the window takes it first, so it works from any field and
  with nothing focused. Cmd K on macOS, Ctrl K elsewhere, not both as on the
  web. It leaves an open dialog or drawer alone (BW5-4).
- **Slice:** G5. **Verdict:** taken.

### BG5-3. A refused action says why above the page
- **Decision:** the palette is closed by the time the CLI refuses a preview,
  and the page under it didn't ask. The reason shows over that page until
  another page or the palette opens.
- **Slice:** G5. **Verdict:** taken.

### B10-1. The three-way test is one suite, and the native app joins it
- **Decision:** `tests/panel-parity.test.ts` holds every case and starts the
  native part as a program; the cases come from `ACTION_BODIES` (typed, so a
  new action without one fails to compile) instead of a `parity.json`.
- **Why:** one list and one set of checks. Without the native program the
  suite still compares the command line and the web panel, so it runs on
  every Node version; the desktop job runs all three.
- **Verdict:** sound.

### B10-2. Two actions are shown but not run
- **Decision:** `hashstack-update` and `agent-install` compare their steps
  only: one would pull the checkout under test, the other download a
  vendor's installer.
- **Verdict:** sound; `update.test.ts` and `cli.test.ts` run both against
  stand-ins.

### B10-3. One scenario, and every file compared
- **Decision:** the cases run on `populated` only, not on all six scenarios.
  After each run the whole HOME is compared as well as the status.
- **Why:** the surfaces share the CLI, so what can differ is the request
  each one makes, not what the CLI does with a given HOME; six scenarios
  would cost six times the minute for the same question.
- **Verdict:** sound.

### B10-4. The native app's icons were missing in a real window
- **Decision:** `main.rs` registers the toolkit's icon files, and a test
  runs the app's own setup to load one.
- **Why:** the screenshot harness registered them itself, so every shot had
  icons and the installed app had none. Found by opening a real window.
- **Verdict:** sound.

### B10-5. Only the action's own button says yes
- **Decision:** in the confirm, Enter presses the button that has the focus,
  and Cancel has it first, as on the web. In a form, Enter submits from a text
  field only.
- **Why:** the toolkit's dialog took every Enter as a yes, so Enter on a
  focused Cancel ran the action. Found by the whole-feature review.
- **Verdict:** sound.

### B10-6. A window asked to close waits for the running action
- **Decision:** closing is refused while the CLI runs and the output panel
  says "Running, then this window closes". It closes by itself when the
  action worked and stays open, with the output, when it failed.
- **Why:** closing ended the CLI halfway: the choice was saved and its
  second skill never installed. The web's server outlives its tab.
- **Alternative:** let the CLI go on without the window; nobody would see it fail.
- **Verdict:** taken; unsaved changes are still dropped without a question
  when nothing runs, as on the web.

### B10-7. Node is looked for by the first command, and again until it is found
- **Decision:** the native window opens first; the first CLI call finds Node
  off the main thread, and a failure isn't kept, so "Check again" works after
  installing one. The 5 s limit on the login shell stays, shared with the
  Tauri app, which waits for it before it has a window.
- **Verdict:** sound.

### B11-1. The native app bundles the command line in Rust
- **Decision:** the installers carry one program, `hashstack/hashstack`,
  built from `rust/` by `cargo install` into a folder of its own, in place of
  `dist`, `core`, `stack` and `package.json`. `HASHSTACK_CLI` names a program.
  Node is no longer looked for by the app (B10-7): the command line looks when
  it runs `npx`, so a machine without Node can do everything but install,
  update or list skills from their source. The app still asks the login shell
  for its PATH when its own has no new-enough Node, as `claude` is often only
  on that one.
- **Why:** the user: "bundle native app with the rust backend so we dont rely
  on node". Not built into the app's own executable, so each command and hook
  starts without loading a window's libraries.
- **Not covered:** the skills CLI itself, which is a Node program.
- **Verdict:** the user's decision.
