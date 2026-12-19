# Words

The one vocabulary for the panel, the gpui app, the CLI, its JSON, the files
on disk and the docs. Slice 02 makes the code match this table in one atomic
cutover; after that, `src/words.ts` owns every label and
`desktop/gpui/src/words.rs` is generated from it. The table is the
contract: change it here first, then in `src/words.ts`.

Decisions behind the table are in [decisions.md](decisions.md) (D1, D12 to
D19).

**Binding (the user's own wording calls, not up for veto):** skills and
Claude plugins are Enabled / Disabled with Enable / Disable; categories and
connected apps are On / Off; `park` → `disable`, `unpark` → `enable`,
`plugin on|off` → `plugin enable|disable`, JSON `parked` → `disabled`; and
the CLI is renamed to match ("yes rename the cli too"). Every other row,
and every code identifier, is a default the user may veto at checkpoint
H1; until then it is taken.

Hard cutover: no aliases, no deprecation messages, no migration. An old
command name is an unknown command and prints the usage. Old state on disk
is not read (see "On disk" below).

## States

| Thing | States (UI label) | Switch verbs |
|---|---|---|
| Skill, Claude plugin | Enabled / Disabled | Enable / Disable |
| Category, connector | On / Off | Turn on / Turn off |
| A whole source on a category page | – | Enable all / Disable all |
| A skill hashstack installed | Update available | Update / Update all |
| A removed skill | Removed (kept as a backup) | Restore |

A disabled skill is kept on disk where no agent reads it, so enabling it
again is instant and works offline. That sentence is said once, in the
details view, not on every row.

"Turn on / Turn off" for skills was tried in mockup C2's first revision
and rejected by the user ("use words like enabled, disabled, on, off");
it stays only for categories and connected apps.

## UI labels (old term → new term)

| Old | New (UI) | Notes |
|---|---|---|
| park / parked | Disable / Disabled | |
| unpark | Enable | |
| plugin on / off | Enable / Disable (Enabled / Disabled) | |
| pick / untick a skill | Enable / Disable | the row control is one On/Off switch |
| select all / none per source | Enable all / Disable all | |
| category Off, connector disconnect | Off / Turn off (On / Turn on) | |
| delete | Remove | help and confirm say "keeps a backup" |
| restore a removed skill | Restore | |
| pin, pinned commit | tested version | |
| behind the pin | Update available | |
| drift, came back | Re-enabled by a plugin update | |
| hand park | Disabled by hand | |
| not managed (same-name folder blocks the install) | Installed outside hashstack | |
| your own skill, unmanaged | Added by you | |
| adopt | Let hashstack look after it | |
| Custom (mode) | Your own mix | the radio choice is "Pick my own" |
| draft, drafts | Unsaved changes | the button is "Apply changes"; the drawer says "Nothing is written until you apply." |
| – | Home | the first page, and the link back to it |
| – | Continue | a form's button, when it opens the steps (`WORDS.ui.continue`, W6b) |
| – | Cancel | drops a change before it is applied; "Cancel all" drops every one |
| no step to take | This saves your choices; no skill is installed, enabled or disabled. | the confirm of an Apply whose changes need no step |
| – | Keep this one | per-skill fix on a same-folder pair (`pairs[].keep[ref].label`) |
| – | Keep `<ref>` | conflict fix on `stack.conflicts` (`ConflictView.fix.label`) |
| plan, dry run, preview | the steps | Apply changes shows them, numbered |
| upstream, show everything upstream | Everything this source offers | |
| same-folder pair | These two can't both be on | on a skill's row: "This and `<ref>` can't both be on." (`WORDS.figure.notBoth`); in the steps: "These two can't both be on: X will be on and Y off." and the CLI's reason |
| near-duplicate | Similar to X | |
| duplicate | Installed twice | |
| token bill, context bill | Loaded into every session | Home's title, over the ruler (`WORDS.home.loaded`) |
| preset | choice | in the UI only; specs and code keep "preset" |
| wire, wired, rewire | Set up rules / Rules set up / Refresh rules | |
| core rules | hashstack's rules | |
| overlay | Your personal rules | |
| connectors | Connected apps | the CLI keeps `connector` |
| Skills tab, skills on disk | All skills | |
| doctor | Health check | |
| manual source | Set up by hand | |
| Listed (not installable) | Also worth knowing | |
| try (trial install) | Try in one project | |
| deploy target | Deploy target | unchanged |
| "Gemini / Antigravity" (web), "Gemini CLI" (gpui) | Gemini | the `gemini` agent's one label, owned by `src/words.ts`; `agy` is "Antigravity" (D17, D32) |
| – (new rail groups) | On this computer, Upkeep | mockup C2's rail headings |
| profiles, backups (two places) | Profiles and backups | one page and rail item (D38) |
| – (the rail's pages) | Home, Agents and rules, All skills, Claude plugins, Connected apps, Profiles and backups, Deploy targets, Updates, Health check, Setup | one label per page route, `WORDS.page` (W1a); a category's page is its title |
| – (rail group) | Categories | mockup C2's rail heading |
| – (a category not released yet, in the rail) | Later | |
| – (top bar) | Search skills, actions and settings | the search button and the palette's field; Ctrl K opens it |
| – (search palette) | Pages, Categories, Actions, Skills; Searching skills…; Nothing matches.; Type to search, then choose with the arrow keys and Enter. | `WORDS.palette` (W5); an action's row is its own page's button: Refresh rules, Back up now |
| – (top bar) | Switch to light theme / Switch to dark theme | the theme button |
| – (Home) | Needs your attention, Agents, All agents, Categories | Home's headings and the link to Agents and rules, `WORDS.home` (W1b); "Categories" is `WORDS.rail.categories` |
| – (Home ruler) | tokens, In every agent, Added after them, What isn't counted, MCP servers and anything else in your rule files aren't counted. | the ruler's figure, the two rule layers' notes and the fold under it (mockup C2); a plugin `unavailable` reason is shown as the CLI wrote it |
| – (Home states) | Checking…, Nothing needs you., Couldn't check, N more, No agents found., Coming later, Profile | while health hasn't answered, an empty attention list, a failed health read, the folded items, no agent found, a category not released yet (its tile), the active profile |
| – (the gpui app's window) | Reading your stack…, Couldn't read your stack, This page isn't in this app yet. Run hashstack ui in a terminal to use it in your browser. | `WORDS.window` (G1): while the first status is read, when it can't be, and a page a later gpui slice builds |
| – (a running action) | Running, Finished, Stopped with exit code N, Close | the output panel of the action that is running or ran last, `WORDS.activity` (G1) |
| – (new need reason) | This app may not see your terminal's PATH; check this in a terminal | a need's `cantCheck` reason when a `bin` isn't found and PATH looks like a desktop default: no entry under the home folder (B05a3-2, research.md R9) |
| – (details view facts) | Status, Comes from, Licence, Tested version, Loaded into every session, Read by, hashstack's summary | the skill details view's fact labels, `WORDS.details` (W4a); a token figure of a skill that isn't enabled is followed by ", once enabled"; a reader the CLI marks `unconfirmed` is followed by "(not confirmed)" |
| – (category page) | What do you want from `<category>`?, Compare choices, Recommended, In use until you apply, Unsaved, Skills, Open a skill to read it before you enable it. | `WORDS.category` and `WORDS.figure` (W2); "In use until you apply" marks the saved choice while another is unsaved |
| – (category page, a source) | `<n>` of `<m>` enabled, Set up by hand, How to set it up, Reading what this source offers…, Couldn't read what this source offers., Nothing else. | "How to set it up" is the docs link of a need you must meet yourself and of a source set up by hand |
| – (Compare) | Compare `<category>` choices, What it gives you, Skills, Loaded into every session, Needs, Licence, Last tested, Notes, Nothing extra, Not known yet | the optional side-by-side dialog |
| token figure | `<n>` tokens / about `<n>` tokens | one template, `WORDS.figure.tokens`, for `skills show` and the clients; "about" when the figure is an estimate (`Tokens.exact` false) |
| – (All skills, a row's source) | the category's or connected app's title / Claude plugin `<name>` / Added by you / Installed by hashstack, not chosen now | `ListedRow.ownerLabel` (W4b) |
| – (All skills, a row's status) | the state's label, or Disabled by hand; then Update available, Installed twice, Similar to X (and `<n>` more) | `ListedRow.stateLabel` and `indicators`; `WORDS.row` (W4b) |
| – (All skills page) | Every skill your agents can see on this computer, including ones you added yourself and ones from Claude plugins.; Search skills; Show, Everything; Folder, Every folder, Global; Sort, Most tokens first, Name; Skill, Comes from, Tokens, Status; No skill matches.; Couldn't list your skills; Removed skills; Restore | `WORDS.skills` (W4b), with "`<n>` skills" from `WORDS.home.skill` and "Removed `<date>`. A backup is kept." from `WORDS.figure.removed`; the Show list's other options are the states' labels |
| – (details view text heading) | SKILL.md, as installed / SKILL.md, from the disabled copy / SKILL.md, at the tested version | by `SkillText.from`, `WORDS.skillmd`; a cut text says "Cut here: the whole file is `<n>` bytes." |
| – (details view buttons) | Enable / Disable, Update, Let hashstack look after it, Remove, Close; "In Unsaved changes" once its switch is there; "Reading its SKILL.md" while it loads; "Nothing to show" and "This skill isn't there any more." when its link is stale | Enable / Disable add to Unsaved changes; the rest ask first, with the steps |
| – (Agents and rules) | The rules, Read / Hide, Refresh rules, Set up rules, Make profiles, Install, Install guide, More agents you can install, Set up their rules before you install them, Keep your own rules apart | the page's headings, rows and buttons, `WORDS.agents` (W6a), which also holds its lede and the rows' notes; an agent's one status is its rules label, and "hashstack has no rules file for it" when it has none |
| – (sign-in) | Signed in. / Signed out: run `<command>` to sign in. / Its program isn't on your PATH. | from `agents --json`; nothing is said when the agent can't tell |
| – (Profiles and backups) | Save current setup, Use this profile from now on, In use, Use, Remove, What it holds, Every category off, Rule files only. Using it leaves your skills as they are., Backups of your rule and settings files, Back up now, Restore | the page's buttons, marks and headings, `WORDS.profiles` (W6b), which also holds its lede, the notes over each action's steps and the line shown while there are unsaved changes |
| – (project folders) | Project folders, Add folder, Remove from list, Try skills, Try in one project, Try in this project, Category, Choice, Skills | `WORDS.projects` (W6b), on the same page; "Pick my own" is the choice for single skills |
| – (Updates) | Skills, Update, Update all skills, Check for updates, A newer version is available., You have the newest version., Every skill is at its tested version., Reading your skills… | the page's headings, states and buttons, `WORDS.updates` (W6e); a skill's row says which version it has and which was tested |
| – (Health check) | What skills and apps need, Checks, Check again, For `<source>`, OK / Needs a look | the page's headings, button, whom a need is for, and the check marks' names, `WORDS.health` (W6e); a need's words are in "Needs" |
| – (first-run setup) | Your agents, Rules, What you work on, Connected apps, Ready; Continue, Back, Skip this step, Skip setup, Finish; Other choices / Hide choices; None | the five steps and their buttons, `WORDS.setup` (W6d), which also holds each step's text; a category's row is the manifest's own question, and the last step's button is "Apply changes" while something is unsaved |
| – (Claude plugins) | Plugins installed in Claude Code. Disabling one stops its skills loading in Claude. A switch goes to Unsaved changes; Update shows its steps, then asks Claude for a newer version.; Version; No skills; Its skills one by one:; Claude didn't say whether it is enabled, so it can't be switched here.; Claude Code has no plugins installed. | `WORDS.plugins` (W4c); the plugin's switch says On or Off as a skill's does, its button is Update, and the reason after "one by one:" is the CLI's `disableRefused` |
| – (Connected apps) | Apps that plug into your agents. A switch goes to Unsaved changes, and its steps show before anything happens.; hashstack installs nothing for this one. Set it up yourself, then turn it on to record that you did. | `WORDS.apps` (W4c); an app set up by hand also has "How to set it up" |
| – (Deploy targets) | Add target, Edit, Save target, Name, Kind, Host, User, Port, URL, Notes, Secrets, Secret name, Where it lives, Name or path, Add a secret, Remove this secret, Where secrets go | `WORDS.deploy` (W6c), which also holds the page's lede and notes and what a refused field says; no message repeats the field's value. Where a secret lives is `WORDS.secret`'s label. Read / Hide are the rules' buttons |

Cut, not renamed (no data source; see decisions D20 to D23): "You've edited
it", plugin "Update available", "N of M steps done".

## CLI commands (old → new)

| Old | New |
|---|---|
| `hashstack park <id>` | `hashstack disable <id>` |
| `hashstack park` (no id: list) | `hashstack skills --state disabled` |
| `hashstack unpark <id>` | `hashstack enable <id>` |
| `hashstack delete <id>` | `hashstack remove <id>` |
| `hashstack restore <id>` | `hashstack restore <id>` (unchanged; help splits skill backups from rule-file backups) |
| `hashstack plugin on\|off <id>` | `hashstack plugin enable\|disable <id>` |
| `hashstack stack adopt <id>` | `hashstack stack manage <id>` |
| `hashstack stack pick <c> <refs…> --add / --drop` | `hashstack stack enable <c> <refs…>` / `hashstack stack disable <c> <refs…>` (a mixed edit is one batch through `stack apply --changes`; B02a's opposite-list flags were dropped in 04, B04c) |
| `hashstack stack set`, `hashstack stack apply` | unchanged; the batch is `hashstack stack apply --changes <file\|->` (slice 04) |
| `hashstack connect <id>` / `disconnect <id>` | `hashstack connector on <id>` / `hashstack connector off <id>` |
| `hashstack connectors` (list) | `hashstack connector` (no subcommand lists) |
| `hashstack rewire` | `hashstack rules refresh` |
| `hashstack rewire --all [--backup]` | `hashstack rules setup [--backup]` (writes rule files for every agent; `--backup` backs up first, as today) |
| `hashstack doctor` | `hashstack health` |
| `hashstack skills --parked` | `hashstack skills --state disabled` (`--state` takes any `SkillRow.state`; there is no `--disabled`, D36) |
| `hashstack skills --behind` | `hashstack skills --updates` |
| `hashstack skills --dupes` | `hashstack skills --duplicates` |
| `hashstack sources <id> --all` | unchanged; help and output say "Everything this source offers" |

`doctor` became `health`, not `check`, because `presets[].check` and
`scripts/check-pins.ts` already use "check".

## JSON values and keys (old → new)

| Where | Old | New | UI label (from `src/words.ts`) |
|---|---|---|---|
| `SkillRow.state` | `active` | `enabled` | Enabled |
| `SkillRow.state` | `parked` | `disabled` | Disabled |
| `SkillRow.state` | `drifted` | `reenabled` | Re-enabled by a plugin update |
| `SkillRow.state` | `missing` | `missing` | Broken link |
| `SkillRow.behind` | `behind: { have, pin }` | `updateAvailable: { have, pin }` | Update available |
| `SkillRow.duplicates` | `duplicates` | `installedTwice` | Installed twice |
| `SkillRow.near` | `near` | `similar` | Similar to X |
| `SkillRow.owner.kind` | `managed-unselected` | `notChosen` | Installed by hashstack, not chosen now |
| `SkillRow.owner.kind` | `yours` | `yours` | Added by you |
| plugin list | `parkRefused` | `disableRefused` | |
| skill row | `deleteRefused` | `removeRefused` | |
| category `mode` | `custom` | `ownMix` | Your own mix |
| category `modeTitle` | `Custom` | `Your own mix` | |
| card skill `state` | `installed` | `enabled` | Enabled |
| card skill `state` | `parked` | `disabled` | Disabled |
| card skill `state` | `unmanaged` | `outsideHashstack` | Installed outside hashstack |
| card skill `state` | `absent` | `notInstalled` | Not installed |
| disabled store status | `parked` | `disabled` | |
| disabled store status | `unfinished`, `back`, `both`, `empty`, `swapping` | unchanged | Unfinished, Back, Both, Empty, Switching |
| plan op | `park` | `disable` | Disable |
| plan op | `unpark` | `enable` | Enable |
| plan op | `swap` | `swap` | Switch skills |
| plan op fields | `parkId` | `disabledId` | |
| `agents[].rules` | `wired` | `setUp` | Rules set up |
| `agents[].rules` | `not wired` | `notSetUp` | Rules not set up |
| `agents[].rules` | `missing` | `missing` | No rules file |
| `agents[].rules` | `project-level` | `projectLevel` | Rules live in each project |
| `layers[].kind` | `core` | `core` | hashstack's rules |
| `layers[].kind` | `overlay` | `overlay` | Your personal rules |
| `status --json` | `deleted: [{ id, origin, deletedAt }]` | `removed: [{ id, origin, removedAt }]` | Removed |
| conflict warning `kind` | `same-name` | `samePlace` | These two can't both be on |
| conflict warning `kind` | `conflict` | `conflict` | These two conflict |
| conflict warning `kind` | `plugin` | `plugin` | Conflicts with a Claude plugin |
| `SkillRow.readers[].agent` | `antigravity` | `agy` | Antigravity (agent ids follow the catalog, D32) |

JSON enums that a UI renders carry a sibling label from `src/words.ts`
(for example `rules` and `rulesLabel`), so no client keeps its own label
map. Multi-word enum values are camelCase from 02 on.

## On disk (old → new)

| Old | New |
|---|---|
| `~/.config/hashstack/parked/` (park store) | `~/.config/hashstack/disabled/` |
| config key `parked` | `disabled` |
| config choice `{ "custom": [refs] }` | `{ "ownMix": [refs] }` |
| config `version: 2` | `version: 3`; a file without `version: 3` reads as empty with the existing notice |
| config key `releasing` | unchanged |
| config key `connected` | unchanged (reads as "Connected apps") |
| stack profile `profiles/<name>/stack.json` key `parked`, `version: 1` | `disabled`, `version: 2`; an older profile reads as "made by an older hashstack, save it again" |
| shipped `stack/profiles/minimal.json` | rewritten to `version: 2` with `disabled` |
| `~/.config/hashstack/backups/skills/` | unchanged (Remove keeps its backups there) |
| store and backup `meta.json` keys `parkId`, `parkedAt`, `deletedAt` | `disabledId`, `disabledAt`, `removedAt` (B02c) |

Nothing is migrated. On the maintainer's machine nothing is stranded (no
park store exists; see research.md R6).

## Code names (renamed in 02, so the forbidden-words test can scan source)

| Old | New |
|---|---|
| `src/park.ts` | `src/disable.ts` |
| `tests/park.test.ts` | `tests/disable.test.ts` |
| `ParkKey`, `ParkMeta`, `ParkStatus`, `Parked` | `DisableKey`, `DisabledMeta`, `DisabledStatus`, `DisabledEntry` |
| `park()`, `unpark()`, `parkStore()`, `readParkStore()`, `parkStatus()` | `disable()`, `enable()`, `disabledStore()`, `readDisabledStore()`, `disabledStatus()` |
| `PARK_ID`, `NOT_PARKABLE`, `pluginParkRefusal`, `parkRefusal`, `deleteRefusal` | `DISABLED_ID`, `NOT_DISABLABLE`, `pluginDisableRefusal`, `disableRefusal`, `removeRefusal` |
| `remove()` in the store module | `remove()` (unchanged) |
| `cmdDoctor`, `wireRules` | `cmdHealth`, `setUpRules` |
| `cmdStackAdopt` | `cmdStackManage` |
| `AgentId` in `src/readers.ts` | `AgentName` (one agent id union, D32) |
| e2e ids `skill-park`, `skill-unpark`, `#tab-*` | rewritten by W1a with the new shell |

The forbidden-words test (`tests/words.test.ts`, slice 02) holds the old
words as its own fixture and scans `src/`, `web/src/`, `desktop/gpui/src/`,
`desktop/tauri/test/`, `tests/` (except itself), `scripts/`,
`stack/profiles/` and `README.md`. It skips `specs/`, the committed build
in `src/ui/` (rebuilt from `web/` and covered by the panel freshness
check), and third-party prose: the recorded listings in
`tests/fixtures/stack/upstream/` and the `description` and `credit`
fields of `stack/manifest.json` and `stack/connectors.json`, which describe
and credit other products under their own names (a connector's
description names "Gemini CLI", for example).
Text hashstack writes in those files and shows in the UI
(`presets[].check.note`, `_comment`, `about`, titles) is scanned like
source and reworded to these words in 02 (for example the Astryx note's
"pinned copy" becomes "tested version").

## Attention items (`health --json`, slice 07a)

Each `Attention` carries a title and a detail from `WORDS.attention`, and
its fix's button label. `<name>` is a skill's name, `<agent>` an agent's
label, `<n>` a count; templates live in `src/words.ts` as functions, so
`words.rs` doesn't carry them (the clients show the CLI's text).

| Kind | Title | Detail | Fix label |
|---|---|---|---|
| `unfinishedApply` | Apply didn't finish | `<n>` steps left | Finish it |
| `rulesNotSetUp` | `<agent>` doesn't have your rules yet | `<agent>` sessions start without hashstack's rules. | Set up rules |
| `reenabledByPlugin` | `<name>` was re-enabled by a plugin update | You had disabled it; applying disables it again. | Disable again |
| `updateAvailable` | `<n>` skills have an update | Each moves to its tested version. | Update all |
| `brokenLink` | `<name>` is a broken link | `<path>` points at a folder that isn't there. | Remove |
| `installedTwice` | `<name>` is installed twice | Copies in `<paths>`. | – (info) |
| `testedVersionMoved` | `<choice>` wasn't tested at this version | `<category>`'s `<source>` is pinned at a commit this choice wasn't checked at. | – (info) |
| `configNotice` | Your saved choices read as empty | the notice from `stack-config.ts` | – (info) |
| `needMissing` | Needs `<label>` | It isn't installed. / `<version>` is installed; this needs `<min>` or newer. With a recipe whose package manager is missing, followed by: Installing it needs `<npm\|uv>` on your PATH. | Install it (`stack-apply`, when it has a recipe whose package manager is on PATH) / How to install (a docs link) |
| `pluginConflict` | `<name>` is loaded twice in Claude | The Claude plugin `<plugin>` provides the same skill as your `<choice>` choice. | Disable the plugin |
| `disabledByHand` | `<name>` is disabled by hand | `<choice>` still includes it. | Enable |

When Claude doesn't answer, `plugins.reason` reads: `` `claude plugin list` didn't answer, so plugin conflicts and plugin skill costs aren't known; they need `claude` on your PATH `` (07c).

## Needs (`health --json` `needs`, slice 07b)

A need is one sentence, `NeedResult.line`, from `WORDS.needLine`; the state
words are `WORDS.need`'s (B07b-6). A label's leading "The" or "A" reads in
lower case mid-sentence.

| Need | Sentence |
|---|---|
| `met` | Needs `<label>`, which you have |
| `notFound`, and apply can install it | Needs `<label>`, which hashstack installs when you apply |
| `notFound` | Needs `<label>`, which isn't installed |
| `notFound`, its program too old | Needs `<label>`; you have `<version>` |
| `notFound`, its recipe's package manager missing | the line above, then: Installing it needs `<npm\|uv>` on your PATH. |
| `cantCheck` | Needs `<label>`: check this yourself |
| `cantCheck`, a desktop-like PATH | Needs `<label>`. This app may not see your terminal's PATH; check this in a terminal. |
| before health answers | Needs `<label>` |

The Health check page lists needs under "What skills and apps need", so it
leaves out "Needs": "`<label>`, `<state words>`". A program found too old
shows its `why` in place of the state words.

A `cantCheck` need's `why` is "check this yourself", or the desktop-PATH
reason above. A `notFound` need whose program is too old has the
`needMissing` detail as its `why`.

## Install steps (`src/apply.ts`, [../requirement-installs.md](../requirement-installs.md))

Why an install step failed, as `stack apply` reports it:

| Case | Words |
|---|---|
| package manager gone since the preview | `<npm\|uv>` isn't on your PATH |
| non-zero exit | `<command>` exited with code `<n>`: `<its last stderr lines>` |
| npm's `EACCES` | npm can't write to its global folder (EACCES). Point npm's prefix at a folder you own (`<npm docs link>`); hashstack never uses sudo |
| exit 0, program still not found | installed, but `<bin>` isn't on your PATH: npm's global bin folder or uv's tool folder may be missing from it (`<docs>`) |

## Kept on purpose

These names stay, so a reader shouldn't "fix" them: `preset`, `picks` and
`check` in the manifest and specs (the UI says "choice"); `upstream` in
code and the cache path (the UI says "Everything this source offers");
`overlay` and `core` as code and layer kinds (labelled "Your personal
rules" and "hashstack's rules"); `connector` in the CLI and `connected` in
config; `releasing` in config; `swap` as a plan op (labelled "Switch
skills"); `restore`; `stack set` and `stack apply`; `sources --all`.
