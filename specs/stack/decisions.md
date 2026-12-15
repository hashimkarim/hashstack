# Decisions ledger

Calls made during implementation where the spec was silent or the evidence
overruled it. Newest slice last. Verdicts: **sound** (keep), **provisional**
(revisit where noted), **user** (the user may want a say; the provisional call
stands until they answer).

## Slice 01

- **The park recipe changed: lockfile entry out, never `skills remove`.**
  *Sound.* The same-name probe showed `skills remove -g <name>` deletes the
  user's independent folders in `~/.gemini/skills` and `~/.cursor/skills`.
  The README named the lock-entry alternative for exactly this case, guarded
  by a lock-version check; design call 1, data.md and slice 05 now say so.
- **Plugins with `readFromFolder` can't park single skills.** *Provisional,
  revisit in slice 06.* Claude reads them from the marketplace folder, so a
  cache move doesn't hide the skill, and moving files in the marketplace clone
  dirties a checkout Claude updates. The explorer offers "turn the plugin off"
  instead. Only one plugin here is like this; the official ones aren't.
- **Fakes are `.mjs` scripts; `fakeBin()` writes the `npx`/`npx.cmd`
  wrappers beside a copy of Node.** *Sound.* The slice named
  `tests/fixtures/bin/npx` and `npx.cmd`, but `withOwnNodeFirst()` runs the
  npx beside the CLI's own Node, so a fake only wins there (the existing
  `enable` test already worked this way). The Node copy is made once per
  Node version in the temp folder and hard-linked per test. No product code
  changed.
- **`isolatedEnv(home, { only?, prepend? })` also clears `XDG_DATA_HOME`.**
  *Sound.* A desktop session sets it; clearing it costs nothing. `only`
  replaces PATH for the tests that keep real agents out of sight.
- **`run()` in `tests/cli.test.ts` always uses a temp HOME.** *Sound.* One test
  ran `status` against the real HOME.
- **Raw `-l` recordings are committed as fixtures.** *Sound.* They hold skill
  names and one-line descriptions, no `SKILL.md` bodies, and the slice 10
  parser needs the real format (spinner frames, box drawing). Every other
  fixture skill is synthetic.
- **The `add -p` HOME check ignores `~/.npm` and `~/.local/state/gh`.**
  *Sound.* npm's cache and the `gh` CLI's device id change on any run; neither
  is skill state. Everything else in HOME must be byte-identical.
- **"Does update move past the pin?" uses `dzhng/skills`, whose HEAD is ahead
  of the coding pin, instead of a fixture repo.** *Provisional.* A GitHub tree
  URL can't point at a local repo. If upstream HEAD ever equals the pin
  again, that assertion proves nothing until the pin moves.
- **The fake `remove` reproduces the data loss.** *Sound.* The fakes follow
  the recorded behaviour, so a slice that calls `remove` by mistake fails its
  own tests.
- **The fake `add -p` makes `.agents` folders with `.claude` links.**
  *Sound.* That matches `-g` and research.md. The real CLI writes a plain
  `.claude/skills` folder only when `-a claude-code` is the sole target, and
  hashstack never passes `-a`.
- **The network e2e runs only on the weekly schedule.** *Sound.* The `pins`
  job also runs on every push, where a slow network test would only add
  flakiness.

## Slice 02

- **open-design's subset is three skills.** *Sound.* The strict "works
  without the app" rule excludes the two that end in the app's `<artifact>`
  wrapper, even though their HTML works standalone. Easy to add back.
- **Manifest conflicts list only offered skills; upstream collisions are
  caught by folder.** *Sound.* The spec asked for conflict entries for the
  research collisions, but none of them is between offered skills, and the
  validator requires conflict refs to be offered. Show-all picks that collide
  get the resolver's same-name warning instead. The one curated conflict is
  the frontend-design plugin.
- **Hardware has three presets, the third combining kicad-happy, Wokwi and
  the board debugger (manual).** *Sound.* It keeps everything the old bundle
  offered reachable in one choice.
- **`SKILL_NAME` lives in `src/manifest.ts`; `src/skills-cli.ts` enforces it
  and holds `SKILLS_CLI`, `treeUrl` and `parseListing`.** *Sound.* Identity
  rules are data-model rules; the adapter imports them. The pin moved out of
  `cli.ts` so there is one copy.
- **`parseListing` checks the CLI's own "Found N skills" line.** *Sound.* A
  format change fails loudly instead of returning a short list.
- **check-pins licence rule: a licence file at the root or in a skill's
  folder.** *Sound.* anthropics/skills has only per-skill licences.
- **check-pins still reads connectors from `bundles/connectors.json`.**
  *Provisional, removed in slice 08* when connectors move into `stack/`.
- **Unknown keys are refused everywhere in the manifest.** *Sound.* It is how
  "`requires` can't hold a value" is enforced, and it catches typos.
- **`stack/` isn't in package.json `files` yet.** *Provisional, slice 08*:
  nothing in the shipped CLI reads it before then.

## Slice 03

- **Custom may pick any offered skill, not only the category's sources.**
  *Sound.* data.md's own config example puts an open-design skill in Coding;
  the resolver checks that the ref is offered, nothing more.
- **`resolve` also returns `manual` and `ignored`.** *Sound.* Manual sources
  need to show as "selected (manual)", and a stale choice (renamed preset,
  removed offer) has to be visible rather than silently dropped.
- **An empty Custom list displays as Off.** *Sound.* Nothing is selected.
- **The install folder is predicted with the CLI's sanitising rule
  (`folderOf`).** *Sound.* Collisions must be known before installing;
  slice 05 still records the folder that actually appears.
- **A curated conflict suppresses the computed same-name warning for the
  same pair.** *Sound.* One warning, in the curator's words.

## Slice 04

- **A parked key that matches a skill on disk marks it `drifted`, not
  `parked`.** *Sound.* Parking moves the folder out, so a match means it came
  back (a plugin or `skills update`). A parked key with nothing on disk is a
  zero-byte `parked` row, so `--parked` still lists it.
- **`bytes` is the UTF-8 size of the frontmatter block, not name +
  description.** *Sound.* It keeps today's `status` totals exactly; data.md
  says so.
- **`tokenBill` counts each folder name once, first in scan order, active and
  drifted rows only.** *Sound.* The old rule, extended to every root.
- **`scan` takes `selected` (which category picks each skill) rather than the
  manifest.** *Sound.* Keeps inventory below selection in the dependency
  order; slice 07 passes `resolve()`'s result.
- **Only a real folder in `.agents` can match the install record.** *Sound.*
  A same-name folder elsewhere stays "yours" (the slice 01 data-loss case).
- **Every user root inside HOME is scanned, including Antigravity's and
  `~/.claude/skills/synced`; `/etc/codex/skills` isn't.** *Sound.*
- **Disabled plugins produce no rows.** *Sound.* No agent reads them.
- **Near-duplicates: word-pair similarity of descriptions, threshold 0.5.**
  *Provisional.* One synthetic paraphrase scores 0.56, the closest unrelated
  pair 0.19; real-world false positives unmeasured.
- **`connector` owner and `modified` state aren't produced yet.**
  *Provisional:* connectors join in slice 08, `modified` needs the hashes
  slice 12 keeps.

## Slice 05

- **Delete = park, then move the park folder into `backups/skills/<stamp>-<parkId>/`
  with its install record; restore reverses it.** *Sound.* One mechanism, a
  byte-identical round trip.
- **`lockEntry.index` keeps the entry's position, and the file's indent and
  final newline are preserved.** *Sound.* Park then unpark leaves the
  lockfile byte-identical. data.md updated.
- **Only a real folder in the `agents` root is matched against the lockfile
  (`folderOf(name) === dir`).** *Sound.* Parking a same-name folder elsewhere
  must not take the skills CLI's entry.
- **An unknown lockfile version refuses every `agents`-root park**, even of
  untracked skills. *Sound.* Conservative; the message says why.
- **Park refuses when a skill root, or any folder between HOME and the park
  store, is a link.** *Sound.*
- **After an install, a folder that already existed counts only if the
  lockfile now records this repo and commit for it.** *Sound.* The CLI skips
  unknown names and still exits 0.
- **`enable` keeps its own npx call.** *Provisional, removed in slice 08* with
  `enable`.
- **The writer lock holds `{pid, command, startedAt}`; a dead holder is
  reported with the path to delete, never taken over.** *Sound.*
- **Plugin keys are refused until slice 06; project keys work in the module
  but not the CLI until `checkProjectDir` (slice 07).** *Provisional.*
- **Every park operation takes `env`**, because the lockfile location follows
  `XDG_STATE_HOME`. *Sound.* Modules never read `process.env` themselves.

## Integrating 04 and 05

- **`ParkKey`, `Scope` and `idOf` live in `src/inventory.ts`; `park.ts` and
  `skills-cli.ts` import them. `ROOTS` lives only in `src/readers.ts`.**
  *Sound.* Both slices had declared copies; the fixed dependency direction
  (adapters → inventory → readers) decides the owner. `park.ts` now knows all
  eight roots, so links in Antigravity's and synced roots are found too.
- **`park <id>` accepts the id `hashstack skills` prints, or `<root>:<folder>`.**
  *Sound.* A row's id is its park id, so `unpark` and `delete` take the same id.
- **`disable` now suggests `hashstack park agents:<folder>` instead of
  `npx skills remove -g …`.** *Sound.* The old hint pointed users at the
  command that deletes other agents' same-name folders. Found by the slice 05
  agent; outside slice 05's brief, fixed at integration.

## Slice 06

- **`skillDirs` lives in `inventory.ts`, not `plugins.ts`.** *Sound.*
  Inventory must list plugin skills and can't import an adapter; park moves
  exactly what inventory lists, so one implementation sits in the lower
  module.
- **No `installed_plugins.json` means no plugins, and `claude` isn't
  started.** *Provisional.* Keeps tests and `status` from launching the real
  `claude`; a relocated Claude config folder (`CLAUDE_CONFIG_DIR`) shows no
  plugins.
- **`claude` missing or failing falls back to `installed_plugins.json` with
  `enabled: "unknown"`;** those plugins' skills are listed but not parkable
  (the file has no `readFromFolder`). *Sound.*
- **Skills under a manifest-declared folder park as their folder; a declared
  skill path or a root `SKILL.md` parks as the file alone.** *Provisional.*
  Follows Claude's docs; only `skills/<name>/` was probed.
- **Unpark targets the current plugin version, with three outcomes**
  (restore, "moved or removed upstream", drop the older copy). *Sound.*
  Claude ignores an orphaned version folder. data.md updated.
- **One record per plugin id; an enabled record wins** (a plugin in several
  scopes shares one cache). *Sound.*
- **Deleting a parked plugin skill re-parks it first,** so a copy an update
  brought back is deleted too. *Sound.*
- **`plugin on|off` asks first and holds the writer lock;** recording the
  toggle in config waits for config v2 (slice 07). *Sound.*
- **`status` reads the park store (for drift),** so a corrupt park
  `meta.json` breaks `status`. *Provisional:* slice 07 should report a bad
  meta instead of throwing.
- **Minimum Claude Code version: 2.1.346**, the probed one. *Sound.*
- Open for later: a drifted *folder* key still throws "occupied" (slice 07's
  apply); `skills --json` has no "not parkable" marker (slice 09).

## Slice 07

- **The kill test passed; no journal.** *Sound.* A process killed between a
  move and its record update (install, park or unpark) is finished by the
  next `stack apply`, one copy of every skill. Two gaps were closed to get
  there: an install is recorded before the skills CLI runs, and the planner
  reads each park's status so a half-finished park is completed.
- **A killed process leaves `writer.lock`; the next run reports it and the
  user deletes it.** *Sound.* Matches slice 05's "never steal a lock".
- **A skill both in place and parked: identical copies drop the parked one;
  different copies refuse, and the planner warns and carries on.** *Sound.*
  Settles slice 06's open "occupied" item.
- **No install over another skill: a live same-folder skill in any global
  agent folder, or another pick's park, blocks it.** *Sound.*
- **`stack adopt <id>` requires a skills-lockfile entry naming the source repo
  and commit.** *Sound.*
- **Explicit parks win over selection, with a warning.** *Sound.*
- **`hashstack park|unpark|delete` record the key in config `parked`.**
  *Sound, fixed at integration:* without it, the next apply undid a CLI park
  of a selected skill.
- **Plugin toggles are recorded in config `plugins`, and apply switches a
  drifted plugin back.** *Sound.* `status` doesn't start `claude`, so its plan
  preview has no plugin steps.
- **The install op carries `refs`; `plan` takes the current plugin records.**
  *Sound.* Without them a rerun can never show an empty plan. data.md updated.
- **Manual steps print only when their selection changes.** *Sound.*
- **Declining a confirm exits 0.** *Sound.* Matches `park`.
- **Tests run against the shipped manifest, with synthetic stand-ins for the
  sources it names; the fake `npx` gained `HASHSTACK_FAKE_FAIL_REPO` and
  `HASHSTACK_FAKE_KILL_PARENT`.** *Sound.* No test hooks in `src/`.
- **`stack/` ships now (package.json `files`, Tauri and gpui resources),
  pulled forward from slice 08.** *Sound.* `status --json` reads the
  manifest. Desktop builds verified in slice 08.
- **The package-layout test copies package.json `files` instead of a fixed
  list.** *Sound.* It follows the real layout; not weakened.
- Open for later: two picks for the same folder can't be swapped by apply
  (the old one's park blocks the new one) — slice 10. A moved pin doesn't
  reinstall a managed skill — slice 12.

## Slice 08

- **The e2e and gpui tests run the CLI through a copy of Node with the fake
  npx beside it,** not just the fake first on PATH. *Sound.* The CLI runs the
  npx beside its own Node (slice 01's finding).
- **The fake npx makes up a synthetic skill for a pinned repo without a
  fixture,** so any category installs offline. *Sound.*
- **Apply shows the real plan first: `stack … --dry-run [--json]` and
  `POST /api/preview`.** *Sound.* The confirm lists exactly what will run.
- **`stack pick` takes adds and drops in one call.** *Sound.* One card edit is
  one apply.
- **`stack/connectors.json` reuses the manifest's source shape and may not
  repeat a manifest source id.** *Sound.*
- **Each skill in `status --json` carries a state (installed, parked,
  unmanaged, absent); `skills` names the owning category or connector.**
  *Sound.*
- **Saving config writes only version 2 fields;** an old config's keys
  disappear on first save. *Sound.* The user chose no compatibility.
- **`init` asks per category, then shows one preview and runs one apply.**
  *Sound.*
- **The skill checklist is always visible in each card** (card density was
  delegated). *User:* the slice's fallback is select-only with the checklist
  behind "Customise", if the card reads as too busy.
- **gpui's switch turns on the recommended preset or Off; coming-soon
  categories get no button; its confirm text wraps.** *Sound.*
- **The categories badge counts every manifest category, coming-soon
  included.** *Sound.*
- **The grep gate keeps one known hit: `claude plugin enable` in
  `src/plugins.ts`.** *Sound, changed at integration:* the agent had split
  the literal to dodge the grep; a gate is not something to code around.
- **Tauri shots aren't committed:** the e2e keeps the real PATH, so they show
  which agents this machine has installed. *Sound.*
- **Visual review (non-blocking):** the after shots were checked at
  integration and by an unprimed critique (fixes landed in the slice). The
  human review window is the handback; accepted on the evidence meanwhile.
  Pre-existing panel issues the critique raised (narrow tab row clips
  "Deploy targets", the activity panel covers the last card, one colour for
  every category in the token bar) are left for the explorer slice.

## Slice 11: stack profiles (integration)

- **A preset in a profile's `stack.json` keeps its resolved picks**
  (`{preset, picks}`). *Sound.* Without them the "fall back to Custom with the
  saved picks" rule has nothing to fall back to.
- **The rule-file swap is not an executor op; it runs before the steps, next
  to the config write.** *Sound.* As a step after the config write, a crash
  between the two would save the target's choices into the profile being left.
- **Using the active profile again re-applies its saved choices without saving
  the live stack first.** *Sound.* That is how a failed switch converges
  without overwriting either profile.
- **A switch unparks hand parks the target doesn't list** (`Want.released`),
  unless something else still parks them. *Sound.*
- **"Back up, as today" means the existing first-write backup;** a switch does
  not back up every time. *Sound.*
- **`profile use` has no confirmation prompt;** the CLI prints the plan,
  `--dry-run [--json]` previews, the panel confirms from that preview.
  *Sound.* Matches the old command and its tests.
- **A profile made with `--empty` has no `stack.json` and switches rule files
  only.** *Sound.* Otherwise `profile split` would park the whole stack.
- **A save records config's plugin switch first, then the live state, and
  leaves out unknown states; a plugin no longer installed is skipped without a
  warning on switch.** *Provisional:* a silent skip may surprise someone whose
  saved profile turns a since-removed plugin off; revisit in the whole-spec
  review.
- **Minimal's rules come from `wireRules(true, true)`,** so they include the
  user's overlay if one exists. *Sound.* Rule wiring is a firewall.
- **`status --json` gains `rules.profiles.examples`;** `ui.ts` accepts example
  names only for `profile-use`. *Sound.*
- **`profile save|new|remove` also take the writer lock.** *Sound.*
- **Visual review (non-blocking):** before/after shots in `assets/before-11/`
  and `assets/after-11/`, compared and critiqued unprimed in the slice, fixes
  landed. Accepted on the evidence. Tauri shots don't reach the profile menu
  (the e2e captures setup only).

## Slice 09: explorer (integration)

- **Explorer and CLI park/unpark/delete keep categories consistent with the
  next apply:** parking a picked skill unticks it (the category turns
  Custom); unparking a hashstack-installed skill ticks it again when exactly
  one category offers it; deleting a picked or connector-brought skill is
  refused. Home rows only; project rows act directly. *Sound.* Without this
  the next `stack apply` would undo the explorer's action; each case is
  tested by an empty `stack apply --dry-run` afterwards.
- **`skills --json` rows carry `parkRefused`** from the same check park uses
  (closes the "no not-parkable marker" open item). *Sound.*
- **Parked skills can't be read** in the sheet or by `skills show`; the sheet
  says "unpark it to read it". *Sound.* Reading the park store would need a
  second reader.
- **`project-add {dir}` is the only panel action that takes a path;** the
  server checks it is an absolute string of at most 1024 characters, the CLI
  runs `checkProjectDir`. *Sound.*
- **Claude plugins get their own switch list** (`plugin list`), since an off
  plugin has no skill rows to switch from. *Sound.*
- **Near-duplicates show inline as "Similar" and count for "Duplicates
  only",** matching `skills --dupes`. *Sound;* the threshold itself stays
  provisional.
- **The unpark confirm is hedged** ("if exactly one category offers it…") and
  the CLI output says what happened. *Sound.*
- **Column order: name, owner, read by, tokens, state;** read-by and tokens
  hide under 640 px. The sheet closes on a confirmed action so the activity
  panel shows. *Sound* (layout was delegated).
- **The three pre-existing panel issues are fixed here** (tab row wraps under
  768 px, room below the activity panel, one shade per category). *Sound.*
- **The server decodes CLI output as a stream** (a multibyte split bug
  surfaced). *Sound.*
- **Visual review (non-blocking):** before/after shots in `assets/before-09/`,
  `assets/after-09/`; compared and critiqued unprimed (two passes), fixes
  landed. Accepted on the evidence.

## Slice 10: upstream, Compare, Try in one project (integration)

- **Turning a same-folder pair Off when the park slot already holds one
  pick's copy leaves the live pick in place; the planner warns and names the
  park to delete.** *Provisional:* one park slot per pick would remove the
  warning but break "park id = row id". Rare (needs a hand park plus a swap).
- **A pick that is leaving frees its folder only when the same plan parks it
  or nothing of it is live;** otherwise apply would install over a live
  folder. The lockfile decides which pick owns a swapped folder. *Sound;*
  repro tests fail without the fix.
- **"Show everything upstream" is a view toggle, not saved state.** A
  show-all pick is valid because it is in the cached listing (or the install
  record vouches for it). *Sound.*
- **The listing cache never expires;** refresh is explicit. *Sound.*
- **Project (trial) installs are recorded under `projects` in
  `installed.json`,** so apply never parks a trial. *Sound.*
- **Compare shows a token cost only for skills on disk.** *Sound.*
- **Try in the panel works per preset from Compare;** the CLI also takes a
  mix of refs. Recent folders: the last five shown, none dropped. *Sound.*
- **`checkProjectDir` refuses agents' and hashstack's own folders under HOME
  (real path) and paths over 1024 characters.** *Sound.*
- **`sources --json` carries each skill's folder name,** so the page has no
  copy of the folder rule. *Sound.*
- **One plan test that asserted the old same-folder blocking was replaced by
  the swap test;** its remaining check moved to the "can't park the live
  copy" case. *Sound:* the contract it pinned is the one this slice changes.
- **Visual review (non-blocking):** shots in `assets/before-10/`,
  `assets/after-10/`; compared and critiqued unprimed twice, fixes landed.
  Leftovers (repeated "Show everything upstream" link, "Your choice" reads
  as disabled, the shared confirm groups installs in one bullet, no scroll
  hint) are left for the whole-spec review. Accepted on the evidence.

## Slice 12: update when behind (integration)

- **A managed skill updates by `add <tree URL at the manifest pin> -s
  <name>`, never `skills update`;** a failed install keeps the old commit so
  it still shows behind. *Sound;* argv asserted.
- **A parked managed skill is unparked, reinstalled and parked again under
  one writer lock.** *Sound.*
- **Your own skill updates with `skills update -g <name> -y` only when the
  lockfile names a source; otherwise "upstream unknown".** *Sound.*
- **A plugin updates with `claude plugin update <id>` without `-y`,** and
  parked skills that come back are parked again. *Sound:* `-y` accepts a
  marketplace-declared command, which is the person's call.
- **`hashstack update` prints a count only** (delegated; slice default). *Sound.*
- **"Update available" counts managed skills behind their pin; plugins always
  offer Update** (no offline way to tell). *Sound.*
- **Project (Try) installs are never offered or shown as behind.** *Sound.*
- **Pins come from the ref's source (manifest or connector),** so show-all
  picks show behind too (bug caught by the shared-folder test). *Sound.*
- **The `modified` state slice 04 deferred is not built;** no slice names it.
  *Provisional:* left out of v1.
- **Visual review (non-blocking):** shots in `assets/before-12/`,
  `assets/after-12/` (incl. `explorer-update`); three unprimed critiques,
  fixes landed. Accepted on the evidence.

## Whole-spec review: correctness fixes

- **A writer lock that names no holder (empty or half written) is busy, not
  left behind,** with the path to delete if nothing runs. *Sound:* a lock is
  created before its holder writes its pid, so that window looked abandoned;
  of the two fixes (link a complete temp file into place, or read an
  unnamed lock as busy) this is the one a test can pin.
- **A switch's pending unparks live in config `releasing`,** saved with the
  target before any step and pruned under the lock once each park is gone.
  *Sound:* the release list was computed from the old config, which the
  switch overwrites, so a blocked or failed unpark was never retried. The
  other fix, unparking any store park that isn't in `parked` or a managed
  unselected record, was rejected: it would unpark a hand park whose config
  write was interrupted, contradicting "what may be parked".
- **Panel reads answer failures with fixed strings; a failed preview still
  returns the CLI's refusal,** and every JSON file hashstack reads reports a
  syntax error by its path only, through one helper (`src/json-file.ts`). *Sound:*
  the preview's refusal is the reason a person needs (and a test pins the
  folder check's), while the parser's message was what quoted a file.
- **Parking a skill picked in several categories unticks it in each.**
  *Sound.* The review also asked to refuse a category pick that a connector
  selects too; refs are `<source>:<name>` and connector ids are apart from
  manifest source ids, so one ref can't be both, and no such guard is added.
