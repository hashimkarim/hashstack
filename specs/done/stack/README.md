# Stack: categories, presets, the skill explorer and stack profiles

Superseded names: see [specs/panel/words.md](../../panel/words.md).

Closed record. The code is the source of truth for *how*; this file holds the
*why*, the rules that must keep holding, and where to look. Companion docs:

- [data.md](data.md): every stored or served shape. It is the behaviour
  contract the code's comments point at.
- [decisions.md](decisions.md): the final ledger of every call the
  implementation made where the plan was silent or wrong, with confidence and
  what it would take to change each one. Read its "Needs your call" and
  "Provisional" sections first.
- [research.md](research.md) and [assets/probes.md](assets/probes.md): what
  the real tools were seen doing. The design rests on this evidence.

## Overview

The old bundles are **categories**. In each category the user picks a curated
**preset** (Design: "frontend-design + unslop"), turns it **Off**, or ticks
any skills from the category's sources, which makes it **Custom**. Skills
turned off are **parked**: moved where no agent reads them, so switching back
is instant and offline. **Delete** is a separate, explicit action that backs
up first, and **restore** undoes it.

The **explorer** (the panel's Skills tab, `hashstack skills`) lists every
skill any agent can see: where it came from, what it costs in always-loaded
tokens, and which agents read it. It parks, unparks, deletes, restores and
updates any of them, including the user's own skills and single skills inside
Claude plugins. Claude plugins themselves switch on and off there.

**Show everything upstream** lists every skill a source offers at its pinned
commit, so Custom can pick what the curator skipped. **Compare** puts a
category's presets side by side, and **Try** installs one preset (or a mix of
refs from the CLI) into a single project folder; global choices, global
skills and the global lockfile stay untouched, and hashstack only records the
folder and the trial in its own config.
**Profiles** save the whole stack: rule files, category choices, hand parks
and plugin switches. Switching a profile re-applies all of it. One example
ships: **Minimal**: every category and connector off and hand parks
released; it names no Claude plugin, so plugins stay as they are.

**Update when behind** reinstalls a managed skill at its source's current
pin, updates a lock-tracked skill of the user's own through the skills CLI,
and updates a plugin through Claude. `hashstack update` only counts what is
behind.

## The reason

**Versions move only when the manifest moves.** Every source in
`stack/manifest.json` and `stack/connectors.json` that the skills CLI
installs is pinned to a 40-hex commit (`parseManifest` refuses anything else);
manual sources are a link and a note you install by hand. Skills
install from upstream at that commit and are never vendored into the repo.
An install, an apply and a managed update all call `add <tree URL at the pin>
-s <name>`; none of them call `skills update`, which follows the lockfile's
ref instead. So a user's skills change only when a hashstack release changes
a pin and the user asks to update. Floating to upstream HEAD would let a
third-party change land unreviewed in every agent's context.

**Parking, not deleting.** Turning a skill off moves it, with everything
needed to put it back, to `~/.config/hashstack/parked/<parkId>/`, where no
agent reads. Deleting on every switch would make switching back slow and need
the network; only recording the choice would mean switching doesn't really
switch. Delete exists, but as its own confirmed action that moves the whole
park into `backups/skills/` so restore lands the skill where it was.

**Park takes the lockfile entry out; hashstack never calls `skills remove`.**
Moving the folder alone is undone by `skills update -g`, which reinstalls at
the locked ref. The obvious fix, `skills remove -g <name>` after the move,
was probed and **deletes independent same-name folders in other agents'
roots** (`~/.gemini/skills/<name>`, `~/.cursor/skills/<name>`), which is user
data loss ([probes](assets/probes.md)). So park removes the skill's entry
from the skills lockfile and keeps it verbatim (with its index) in the park's
`meta.json`; unpark puts it back byte for byte. The edit is guarded: an
unknown lockfile version or entry shape refuses before anything moves.

**The panel only runs the CLI.** `src/ui.ts` binds loopback only, with a Host check, a launch token in the URL
fragment, no CORS, one action at a time, and a fixed CSP. Every stack action
is an addition to its allowlist that shells out to the same CLI command a
terminal user runs. The server checks a request's shape (ids, refs, a bounded
path string) and that its names exist in `status --json`; whether a pick is allowed is decided by the CLI's own dry run.
So there is one implementation of every rule, and the panel can't drift from
the terminal. The panel and the gpui window show what `status --json` and
`skills --json` say; they don't work it out. The only shared code is the pure
`picksOf`, `displayMode`, `toggle` and `sameSet` from `src/selection.ts`, which the
panel bundles for its drafts instead of copying.

**CSP `style-src 'self'`, and SKILL.md is never rendered as HTML.** Skills
are third-party text that every agent loads. The explorer shows a SKILL.md
fetched as plain text in a `<pre>` as a React text node, capped at 256 KB,
and its errors are fixed strings. Other refusals pass the CLI's message
through, which names a path, never a file's contents. Skill text never
reaches a markdown renderer, an HTML path or a style; the only inline styles
are React style props (a colour, a flex-grow), which the CSP allows.

**No backward compatibility, by the user's choice.** The old bundle format
had no users, so the cutover was hard: a config without `"version": 2` reads
as empty with one notice, and the first save drops the old fields. There is
no migration code.

**Crash safety from the order of writes, not a journal.** Config holds the
*desired* state and is written first; apply is a diff that stops at the
first failure; running it again finishes the job. A move falls back to copy,
verify, then remove, so one complete copy always exists. An install is
recorded before the skills CLI runs, so a kill after the folder lands still
owns it. The kill tests pass under this model, so the transaction journal
held in reserve was never built.

**Presets install through the skills CLI only.** That reaches every agent
with one install path. Claude plugins are listed and switched in the
explorer, never inside presets.

## Principles and invariants

- **Never call `skills remove`.** Park and delete go through `src/park.ts`.
- **Nothing is ever installed over another skill.** A live folder or link of
  the same folder name in any global root blocks an install with a warning;
  a skill found in `~/.agents/skills` is "present, not managed" until `stack
  adopt` records it from its lockfile entry.
- **Apply parks only what it owns.** What may be parked: managed skills
  nobody selects, the keys in config `parked`, and parks already in the
  store. A user's own skill is touched only by an explicit action.
- **Only a real folder in the skills CLI's root (`CLI_ROOT`, `.agents`) is
  managed or matched to a lockfile entry.** A same-name folder elsewhere stays
  the user's.
- **Park never follows a link it doesn't own.** A linked skill root, a linked
  parent of the park store, or a folder without `SKILL.md` refuses.
- **Explorer actions keep categories consistent.** After a park or delete, and
  after an unpark that re-ticks a pick, `stack apply --dry-run` has nothing to
  do: parking a pick unticks it in every category that picks it (each becomes
  Custom); unparking a managed unpicked skill re-ticks it when exactly one
  category offers it, and otherwise says the next apply will park it again;
  deleting a pick or a connected connector's skill is refused.
- **A hand park wins over a selection, with a warning.**
- **Whether a skill is parked comes from the park store, never from a row's
  state**, so an interrupted move reads as unfinished, not as drift.
- **A folder has one park slot.** A park id hashes the folder's key, so a
  park id is also the explorer row's id, and every command that takes an id
  relies on that.
- **Plugins:** on/off goes only through `claude plugin`; hashstack never
  writes `~/.claude/settings.json`, `installed_plugins.json` or marketplaces.
  Parking a plugin skill moves that skill's folder (or lone `SKILL.md`) only.
  A plugin Claude reads from its marketplace folder (`readFromFolder`), or
  whose state is unknown, can't be parked per skill. A plugin update that
  brings a parked skill back is drift, re-parked on the next apply; there is
  no background daemon.
- **One writer at a time.** Every command that writes skills, the stack
  config or stack profiles holds `~/.config/hashstack/writer.lock`; rule-file
  rewiring, backups and deploy targets are outside it. A dead holder's lock is
  reported with its path, never taken over.
- **Projects added by `projects add` and `try` pass `checkProjectDir`;** a
  project in a stored park key must be an absolute path to an existing
  folder. A project path reaches the skills CLI only as its working directory.
- **Every skill name passed to the skills CLI passes `SKILL_NAME`**, and a
  new show-all pick must also be in the cached listing at the pin; once
  installed, its install record keeps it valid.
- **Every stack JSON write hashstack owns is atomic** (config, install
  record, parks, profiles, cache; `writeJson`: a `.part` file and a rename),
  and a user file that fails to parse is reported by its path only. Deploy
  targets and the shipped `stack/` files are outside this rule.
- **No secrets stored.** A requirement such as Stitch's API key is a label
  and a docs link. Deleted skills are kept in `backups/skills/`,
  apart from rule-file backups, whose fixed allowlist is `BACKED_UP` in
  `src/profiles.ts`.
- **Rule wiring is a firewall.** `wireRules` and its markers are reused, not
  forked, which is why Minimal's rule files include the user's overlay.
- **The CLI keeps zero runtime dependencies**, fixture skills are
  synthetic, and the recorded upstream listings hold upstream skill names and
  descriptions only, never skill bodies.

## Pointers into the code

| Concept | Owner | Rule |
|---|---|---|
| Manifest and connector types and validation (`parseManifest`, `parseConnectors`); skill identity (`SkillRef`, `SKILL_NAME`, `splitRef`, `folderOf`); `offerOf`, `allSources` | `src/manifest.ts` | Pure, no Node imports |
| Reading the shipped stack files | `src/stack-files.ts` | `loadManifest`, `loadConnectors`; validation stays in `manifest.ts` |
| Choices to desired skills, who selects each ref, preset detection, conflicts (`resolve`, `picksOf`, `displayMode`, `toggle`, `sameName`) | `src/selection.ts` | Pure, no Node imports; the panel bundles it |
| Where each agent reads skills (`ROOTS`, `READERS` with a confidence per agent, `USER_ROOTS`, `PROJECT_ROOTS`, `CLI_ROOT`) | `src/readers.ts` | Data only |
| What is on disk (`scan`, `tokenBill`, `tokensOf`, `skillDirs`, `frontmatter`, near-duplicates via `NEAR`); disk identity (`ParkKey`, `Scope`, `idOf`, `keyOf`) | `src/inventory.ts` | Read-only |
| Running the skills CLI (`SKILLS_CLI`, `install`, `rawListing`, `parseListing`, `updateTracked`) and its lockfiles (`lockOf`, `takeLockEntry`, `putLockEntry`) | `src/skills-cli.ts` | Every `npx skills` call goes through it |
| Upstream listing cache; `isPickable` | `src/upstream.ts` | Keyed by commit, cached forever |
| `park`, `unpark`, `remove` (delete with backup), `restore`, `swap`, `parkStatus`, `isParkKey`, `pluginParkRefusal` | `src/park.ts` | Never follows a link it doesn't own |
| What hashstack installed (`managed`, `managedIn`, `record`, `forget`) | `src/install-record.ts` | Global set plus Try's `projects`, kept apart |
| Claude plugins (`installed`, `setEnabled`, `update`) | `src/plugins.ts` | Only through `claude plugin` |
| The stack read model: one read per command (`readState`) and every view derived from it (`planOf`, `stackState`, `layers`, `preview`, `compareState`, `sourceListings`, `deleteRefusal`, `parkRefusal`) | `src/stack-state.ts` | Read-only; `cli.ts` parses, confirms and prints |
| Desired-state config (`load`, `save`, `releasing`); `checkProjectDir`, `projectDirs` | `src/stack-config.ts` | One file, `version: 2` |
| hashstack's own files: `configDir`, `parseJson`, `writeJson`, `stampId` | `src/store.ts` | Atomic writes; path-only parse errors |
| Writer lock (`acquireLock`) | `src/lock.ts` | Held by every command that changes skills, stack config or profiles |
| Desired vs actual to steps (`plan`, `planInto` for Try); `recordKey`, `slotKey`; `STEP_ORDER`, `stepText`, `describe` | `src/plan.ts` | No I/O of its own |
| Running steps (`apply`, `adapters`) | `src/apply.ts` | Effects only through the adapters; stops at the first failure |
| Stack profiles (`stackSnapshot`, `profileConfig`, `useProfile`, `example`) beside the rule-file profiles | `src/profiles.ts` | `stack.json` beside the rule files |
| Panel API | `src/ui.ts` | Runs the CLI; checks each request's shape and that its names exist in `status --json` |
| Panel screens | `web/src/components/` `stack.tsx`, `explorer.tsx`, `upstream.tsx`, `compare.tsx` | Show the CLI's JSON |

The dependency direction is
`cli.ts → {apply, stack-state} → {plan, adapters} → {selection, inventory} → {manifest, readers}`.
Modules stay flat in `src/`, because `scripts/build.ts` rewrites only
`./name.ts` imports. `skill update` lives in `cli.ts` (`updateManaged`)
rather than in `apply()`; see Dead ends.

**Tests that pin the behaviour** (titles are greppable):

- Park mechanics: `tests/park.test.ts` ("an independent same-name folder in
  another agent's root survives park, unpark and delete", "turning a category
  off parks its skills, never runs skills remove", "an unknown lockfile
  version or entry shape refuses before anything moves").
- Planning: `tests/plan.test.ts` ("unselecting parks, never removes…",
  "skills hashstack didn't install are left alone, and nothing is installed
  over one", "two picks for one folder swap…", "an interrupted swap is
  finished first whatever is selected now…").
- Crash safety and the CLI: `tests/stack-cli.test.ts` (the two "kill test:"
  cases, "a failure mid-apply keeps the saved choice…", "a config without
  version 2 reads as empty with one notice…").
- Explorer consistency: `tests/explorer.test.ts` ("parking a category's pick
  unticks it there (Custom)…", "explorer actions take ids only, never
  addresses or paths", "a skill's SKILL.md is served as plain text by id…").
- Plugins: `tests/plugins.test.ts`. Upstream, Compare and Try:
  `tests/stack-upstream.test.ts`. Profiles: `tests/profile-cli.test.ts`.
  Update: `tests/update.test.ts`. Manifest rules: `tests/manifest.test.ts`.
  Resolver: `tests/selection.test.ts`. Panel posture: `tests/ui.test.ts`,
  `tests/ui-errors.test.ts`.
- The fakes: `isolatedEnv()` and `fakeBin()` in `tests/helpers.ts`, fake
  `npx` and `claude` in `tests/fixtures/bin/`, pinned to the probes by
  `tests/stack-isolation.test.ts`. The weekly real-network run is
  `tests/stack-network.e2e.ts`.

## Where the build diverged from the plan

- **Park keeps the lockfile entry instead of calling `skills remove`.** All
  three planning drafts chose `remove` after the move; the first probe showed
  it deletes other agents' same-name folders, and the design switched.
- **Same-folder pairs swap.** First built as a blocked case (the unselected
  pick's park blocked the other's install until deleted), then replaced by a
  `swap` step: the first switch parks the old pick and installs the new one,
  and switching back trades them offline in the folder's one park slot,
  crash-safe through `incoming.json`. An interrupted swap is finished first,
  whatever is selected now. Turning the pair Off while the slot is full only
  warns and names the park to delete (provisional; see decisions.md).
- **Of two records for one folder, the skills lockfile's source says which
  is in place**; Compare gives the parked partner no cost.
- **Profile switches release hand parks through config `releasing`.** A key
  the old config parked by hand and the target doesn't is unparked; pending
  keys are saved with the target config before any step runs, so a switch
  whose unpark failed is finished by any later apply.
- **No `rules` plan step.** The rule-file swap happens beside the config
  write, before the steps; as a step after the config write, a crash between
  them would save the target's choices into the profile being left.
- **Minimal includes the user's overlay rules.** The plan said "core rules
  only"; rule wiring is a firewall, so Minimal reuses `wireRules(true, true)`.
- **Try installs are recorded apart** (`installed.json` `projects`), because
  one ref keyed once couldn't hold a skill in HOME and in projects, and apply
  would have parked every trial. Apply never plans them, and `skill update`
  doesn't offer them.
- **"Show everything upstream" is a view toggle, not saved state.** A
  show-all pick is valid by cache membership (or, once installed, by its
  install record), so the planned config `showAll` field was never built.
- **The `modified` skill state was never built.** hashstack doesn't track
  local edits; `skill update` reinstalls at the pin and its confirm says edits
  are lost.
- **The stack read model moved out of `cli.ts`** into `src/stack-state.ts`,
  and hashstack's own file I/O into `src/store.ts`, in the whole-spec review.
- **`skillDirs` lives in `inventory.ts`, not `plugins.ts`**, so park moves
  exactly what inventory lists without inventory importing an adapter.
- **`scan` takes who selects each ref from its caller** instead of loading
  the manifest, keeping the dependency direction; `pins` and `tracked` are
  passed in the same way.
- **The token bill leaves out Claude plugin skills**, so `status` never
  starts `claude` (a "Needs your call" entry in decisions.md).

## Dead ends

- **`skills remove` after the move:** deletes other agents' same-name
  folders. See The reason.
- **GitHub's tree API for the upstream list:** lists files the CLI won't
  install (open-design has 562 `SKILL.md` files; the CLI's `-l` sees 170) and
  needs rate limits handled. The list parses the pinned CLI's `add <url> -l`
  output instead; `-l` can't be combined with `--json`.
- **Plugin picks inside presets:** reach only Claude and need a second
  install path.
- **A transaction journal with compensation steps:** unnecessary; the kill
  tests pass with write ordering alone.
- **Moving `skill update` into `apply()`:** tried in the review and backed
  out. Apply records an install before running it; update records only after
  success, so a failed update keeps the old commit and still shows as behind.
- **A park slot per pick:** would remove the full-slot warning, but a park id
  would stop being the row id. Not taken.
- **One big cutover:** unreviewable. The new commands landed beside the old
  bundle model first, then the bundle model was deleted everywhere in one
  step; the overlap was never tagged.

## Visual provenance

No external inspiration images were used. Every image under `assets/` is a
capture of the real panel (`hashstack ui` under a temp HOME with the fake
skills CLI), at a 1400 px viewport (dark and light) and at 400 px; some are
crops of one element. The numbered folders are named after the build slice
that made the change. Each `before-*` set is the baseline taken before a
visual change;
the matching `after-*` set is the result that was judged against it, with the
compare-screenshots skill (for the bundles, explorer, upstream and update
sets) and unprimed screenshot critiques.

| Before | After | What was judged |
|---|---|---|
| [assets/before/](assets/before/) (the bundle model's Bundles tab and setup step) | [assets/after/](assets/after/) | The redesign from bundles to category cards: Stack tab, setup categories step, the apply confirm and its result. Accepted as the intended redesign; only the setup step was pixel-comparable. |
| [assets/before-09/](assets/before-09/) | [assets/after-09/](assets/after-09/) | The explorer (table, reader sheet, park and delete confirms, drift banner) and the knock-on fixes to the tab row and category swatches. Only the tab row and swatch changed on the Stack tab. |
| [assets/before-10/](assets/before-10/) | [assets/after-10/](assets/after-10/) | "Show everything upstream", the Compare dialog and the Try preview. Only the intended links differ on the Stack tab. |
| [assets/before-11/](assets/before-11/) | [assets/after-11/](assets/after-11/) | The profile menu, the switch preview and the Minimal example. |
| [assets/before-12/](assets/before-12/) | [assets/after-12/](assets/after-12/) | Update when behind: the "Update available" filter and chip, the Version fact and Update button in the sheet, and the update confirms. |

Tauri screenshots were taken and reviewed outside the repo and aren't
committed, because they list the agents installed on the capturing machine.

## Known gaps

- Whether agents stop loading a parked skill is probed only for Gemini CLI's
  user roots. Claude Code and Codex rest on their docs; Antigravity, Cursor
  and Codex's `~/.codex/skills` are unconfirmed. The explorer shows each
  reader's confidence (`READERS`).
- Windows parking (junctions, copies) is unverified. Per-push CI is
  Ubuntu-only; the release workflow runs the tests on Windows and macOS only
  on a tag or a manual run, and no such run is recorded.
- Plugin layouts other than `skills/<name>/`, and hashstack's own
  `claude plugin update` call, have met only the docs and the fake `claude`.
- Minimum Claude Code version is the probed 2.1.346.

decisions.md carries the full list with what each would take to close.
