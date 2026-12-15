# Decisions ledger (final)

Every call the implementation made where the spec was silent, or where what
the real tools did overruled it, re-checked against the code on `main` after
all twelve slices and the whole-spec review. Each entry says what was
decided, why, and what it would take to change it. Grouped by verdict:

- **Needs your call:** a matter of taste or product direction. The
  provisional call is what ships now, and every one can be reversed.
- **Provisional:** an engineering call resting on something not yet
  measured or probed, or a known gap that is still open.
- **Sound:** the architecture you now own. Settled, but future work
  inherits it.

Within each group, the entries the audit is least sure you would have chosen
come first.

**Review these first:** the token bill leaves out Claude plugin skills; a
profile switch silently skips a plugin that has since been uninstalled; and
turning a same-folder pair Off while its park slot is already full only
warns.

## Words used below

- **Park:** move a skill's folder to `~/.config/hashstack/parked/<parkId>/`,
  where no agent reads, with everything needed to put it back offline.
  **Unpark** puts it back. A **hand park** is one you made yourself
  (`hashstack park`, or the explorer); config lists those under `parked`.
- **Managed skill:** one hashstack installed, listed in its install record
  (`~/.config/hashstack/installed.json`).
- **Drifted:** a skill that is parked, but something (a plugin update, `skills
  update`) has put a copy back where agents read it.
- **Park slot:** a folder name has exactly one park id, so it has room for
  one parked copy.
- **Same-folder pair:** two picks whose names install into the same folder,
  such as two `frontend-design` skills from different sources. Only one can
  be in place; in the panel their ticks act as a radio pair.
- **Swap:** the offline step that trades a same-folder pair: the copy in
  place goes into the park slot and the parked one comes back.
- **Show-all pick:** a skill from a source's full upstream listing, not one
  the manifest curates.
- **Plan and apply:** config holds what you want. `plan` compares it with
  the disk and lists steps (unpark, park, swap, install, plugin, by hand), and
  `apply` runs them, stopping at the first failure. Running it again finishes
  the job.
- **Writer lock:** `~/.config/hashstack/writer.lock`. Only one hashstack
  process (terminal or panel) changes skills, config or profiles at a time.

## Needs your call (4)

**The token bill in `status` and the panel leaves out skills that come from
Claude plugins.** *Confidence: low. Since slice 06, still true after the
review.* Say you have three Claude plugins that bring 20 skills between
them. `hashstack status` and the panel's token bar show what every session
loads, but `state()` in `src/cli.ts` reads the stack without asking Claude
for its plugins, so those 20 skills aren't counted and the bill reads low.
Skills in `~/.claude/skills` that are themselves plugin folders are still
counted. This was done so `status` never starts `claude`, which keeps it
fast and keeps tests from running a real `claude`. The explorer
(`hashstack skills`) does ask Claude and lists every plugin skill. The
`layers` code would file them under "Your own skills" if it saw them.
*Provisional call:* keep it as is. *To change:* pass the plugin port to
`stackRead` in `state()` and `cmdStatus()`. Every `status` then runs
`claude plugin list --json`.

**A profile that switches a plugin you've since uninstalled skips that
switch without saying so.** *Confidence: low. Since slice 11.* Say you save
a profile while `foo@market` is on, then uninstall `foo`, then switch back
to that profile. `profileConfig` in `src/profiles.ts` keeps only the plugin
switches for plugins that are still installed, and drops the rest without a
word. It does name installed plugins the profile doesn't mention ("left as
they are"). Nothing breaks, but someone who expects the profile to put `foo`
back on gets no sign that it couldn't. *Provisional call:* stay silent,
since there is nothing to switch. *To change:* add one warning line in
`profileConfig` for each saved plugin that isn't installed. The preview and
the CLI already print its warnings.

**The Minimal profile includes your personal overlay rules, not only the
core rules.** *Confidence: medium. Since slice 11.* The spec described
Minimal as "core rules only, everything off". When you first use it,
hashstack writes its rule files with the same `wireRules(true, true)` every
other setup uses. That wiring brings in your overlay
(`~/.config/hashstack/overlay/AGENTS.md`) if you have one. The spec marks rule wiring
as a firewall that must stay as it is, so Minimal reuses the wiring instead
of getting its own variant. A user with a large overlay will find Minimal
less minimal than its name says. *Provisional call:* keep it. *To change:*
give Minimal a core-only wiring path, which means touching the firewalled
rule wiring.

**Each category card always shows its full skill checklist.** *Confidence:
medium. Since slice 08.* Card density was left to the implementer. Every
card on the Stack tab shows the preset dropdown and, under it, every skill
from the category's sources with a tick box (`web/src/components/stack.tsx`).
Design shows 16 tick boxes across six sources. The slice named a
fallback: show only the dropdown, with the checklist behind a "Customise"
button. *Provisional call:* always visible, so Custom can be found without
a click. *To change:* collapse the checklist behind a toggle in
`stack.tsx`. That is a panel-only change.

## Provisional (9)

**Turning a same-folder pair Off while the park slot already holds one of
them only warns; the live copy stays in place.** *Confidence: low. Since
slice 10.* The shipped manifest curates no same-folder pair, so this
needs a show-all pick. Say Design's preset picks
`anthropic-skills:frontend-design`, and you tick
`open-design:frontend-design` from open-design's full upstream listing.
Same folder, so the first goes into the folder's one park slot and the
second is installed. Now you turn Design Off. Both should be parked, but the
slot is full. The planner (`src/plan.ts`) leaves open-design's copy where agents
read it and warns: "can't be parked: the folder's park slot holds the
parked copy of anthropic-skills:frontend-design… `hashstack delete
<parkId>` deletes that copy, keeping a backup; then apply again." Any switch
within a same-folder pair followed by Off reaches it. *To change:* give each pick its own park slot (key the park by ref,
not by folder). The warning goes away, but a park id would stop being the
same as the explorer row's id, and every command that takes either id
relies on that.

**Whether Claude Code, Codex, Antigravity and Cursor stop loading a parked
skill has not been probed.** *Confidence: low. Since slice 01.* Parking
moves a folder out of every root an agent reads. Slice 01 confirmed by probe
that Gemini CLI reads `~/.agents/skills`. Claude Code, Codex, Antigravity
(`agy`) and Cursor have no signed-out command that lists skills, so their
reads come from docs (which disagree for Antigravity), and so does the claim
that parking hides a skill from them; `READERS` marks Antigravity, Cursor
and Codex's `~/.codex/skills` unconfirmed. The explorer's "read by" column marks
each agent's confidence (`src/readers.ts`). *To change:* probe each agent
once a listing command exists, or with a signed-in throwaway profile that
never copies real sign-in files. Then update `READERS`.

**Parking on Windows is unverified.** *Confidence: low. Declared in the spec,
still open.* Park moves folders and recreates other agents' links to them.
On Windows those links may be junctions or copies. Per-push CI runs only on
Ubuntu; the release workflow tests Windows and macOS only on a tag or manual
run, and none is recorded, so nothing has exercised the Windows path. Frontmatter parsing does accept
CRLF line endings. *To change:* add a Windows runner and run the park, swap
and delete tests on it.

**hashstack's own `claude plugin update` call has only met the fake
`claude`.** *Confidence: medium. Since slice 12.* `hashstack skill update`
on a plugin skill runs `claude plugin update <id>`, without `-y`, and then
parks again any parked skills the update brought back. Slice 01 probed real
`claude plugin update` by hand on a test plugin: it writes a new version
folder with the moved skill back. The drift-and-re-park design rests on
that. But the exact call hashstack makes, with output streamed and run from
the panel where there is no terminal, has run only against
`tests/fixtures/bin/claude.mjs`. If a marketplace declares a command, real
Claude may refuse without a terminal. *To change:* one manual run against
real Claude with a plugin that declares a command, from both the CLI and the
panel.

**Plugin layouts other than `skills/<name>/` are built from Claude's docs,
not probed.** *Confidence: medium. Since slice 06.* A skill inside a plugin
parks as its folder. A skill at a path the plugin's manifest declares, or a
`SKILL.md` at the plugin's root, parks as that one file
(`skillDirs` in `src/inventory.ts`, `entry: "file"` in park records). Slice
01 probed only the `skills/<name>/` layout. If Claude reads the other
layouts differently, parking one may not hide it. *To change:* probe one
plugin of each layout, then adjust `skillDirs`.

**A near-duplicate is two descriptions with a word-pair similarity of 0.5 or
more.** *Confidence: medium. Since slice 04.* The explorer marks a skill
"Similar" to another when their descriptions share enough adjacent word
pairs (Jaccard similarity of the pairs; `NEAR` in `src/inventory.ts`). It is
advisory only, and it feeds the "Duplicates only" filter and `skills
--dupes`. On synthetic data a paraphrase scored 0.56 and the closest
unrelated pair 0.19. How many false positives this gives on real skill
collections hasn't been measured. *To change:* tune `NEAR` after looking at
a real inventory.

**No `~/.claude/plugins/installed_plugins.json` means no plugins, and
`claude` isn't started.** *Confidence: medium. Since slice 06.* Before
asking Claude anything, `installed()` in `src/plugins.ts` checks for this
file under `~/.claude`. If it isn't there, hashstack assumes no plugins.
That keeps tests and `status` away from a real `claude`. Someone who moved
Claude's config with `CLAUDE_CONFIG_DIR` sees no plugins, and none of their
plugin skills can be parked. *To change:* resolve the folder through
`CLAUDE_CONFIG_DIR` when it is set.

**`skill update` runs its own unpark, install and re-park instead of going
through `apply()`.** *Confidence: medium. Since the review.* Updating a
parked managed skill unparks it, installs it at the new pin, records it and
parks it again, all under one writer lock (`updateManaged` in `src/cli.ts`).
The review tried moving this into `apply()`, which every other change uses.
But apply records an install before running it, while update records only
after it succeeds, so a failed update keeps the old commit and still shows
as behind. Tests pin that behaviour. The result is that two places run the
same adapters. *To change:* give apply an update step with record-after
semantics, and move the tests with it.

**The network test's check that `skills update` stays at the pin only works
while upstream has moved past the pin.** *Confidence: medium. Since slice
01.* The weekly network test (`tests/stack-network.e2e.ts`) installs from
`dzhng/skills` at the coding preset's pin, runs `skills update -g -y`, and
asserts the lockfile still names the pin. A GitHub tree URL can't point at a
local repo, so there's no fixture repo to control. If upstream HEAD ever
equals the pin again, the assertion passes without proving anything. *To
change:* point the test at a repo hashstack controls, with a commit ahead
of the pinned one.

## Sound: medium confidence (21)

**A crashed process's writer lock is reported, never taken over; a lock
that names no holder counts as busy.** *Since slice 05 and the review.* Say
`hashstack stack apply` is killed halfway. Its `writer.lock` stays behind.
The next command reads the pid inside. If that process is gone, it stops and
says "left behind by … delete <path> and retry". If the process is alive, it
says "busy". If the file is empty or isn't valid JSON, it also says "busy":
a new holder creates the file and writes its pid a moment later, so a
nameless lock most likely belongs to a process that is starting right now
(`src/lock.ts`). A lock that is valid JSON with no pid is reported as left
behind. Taking over a lock silently could let two writers run at once. The
cost is that after a crash you delete one file by hand. *To change:* write
the holder to a temp file and link it into place in one step, so a lock is
never seen half-written. Then a dead holder could be cleared safely.

**What you confirm is a preview; the steps that run are planned again under
the lock.** *Since the review.* `stack set` and `stack pick` show a plan and
ask; `profile use` shows its plan, and the panel asks from that preview.
Then each takes the writer lock, reads
config again, applies your change to config as it is then, and plans again
against the disk as it is then (`changeStack`, `cmdProfileUse`). If
another hashstack changed something between the preview and your yes, that
change isn't lost, but the steps that run can differ from the ones you saw.
*To change:* refuse when the new plan differs from the one confirmed, and
ask again.

**A hand park wins over a selection, with a warning.** *Since slice 07.*
If you park `agents:write-docs` by hand while Coding's preset still picks
it, apply leaves it parked and warns "selected, and also parked outside
categories; it stays parked." The explorer avoids that conflict for picks:
parking a pick unticks it instead (see below). It still happens for a
connector's skill, or a park written into config by hand. *To change:*
make selection win, so apply unparks it. A hand park would then be undone by
the next apply.

**Deleting a skill that a category picks, or that a connector brings, is
refused.** *Since slice 09.* Deleting a pick would be pointless: the next
apply would install it again. So `hashstack delete` and the explorer refuse,
and say what to do: park it first (which unticks it), or disconnect the
connector (`deleteRefusal` in `src/stack-state.ts`, sent to the panel as
`deleteRefused`). Project rows are never refused, because picks are global.
*To change:* make delete untick the skill and then delete it, the way park
unticks.

**Parking a skill a category picks unticks it in every category that picks
it, and is refused if a connected connector also selects it.** *Since slice
09 and the review.* Say Design and Coding both pick the same skill and you
park it. Each category becomes Custom without it, then apply parks it. Then
`stack apply --dry-run` is empty, which is the property every explorer
action keeps. If a connected connector also selects that ref, unticking
wouldn't park it, so the park is refused. A connector's ids never repeat a
manifest source id, so this happens only when a hand-written Custom list
names a connector's ref. That pick is ignored when resolving, but it still
counts as selecting (pinned by a test). *To change:* park only and warn,
which would bring back the "apply undoes the park" problem.

**Unparking a managed skill nobody picks ticks it again when exactly one
category offers it.** *Since slice 09.* Say you parked a hashstack-installed
skill, which unticked it, and now you unpark it. If exactly one category's
sources offer it, unpark ticks it there, so the next apply keeps it.
Otherwise it unparks and notes that the next apply will park it again. The
panel's confirm is hedged to match ("if exactly one category offers it…").
A project park or a plugin park only unparks. *To change:* always ask which
category, at the cost of an extra step in the common case.

**Parked skills can't be read in the explorer or with `skills show`.**
*Since slice 09.* The row sheet says "Parked: unpark it to read it." Showing
it would need a second reader for the park store, and park records are
never scanned as skills. *To change:* teach `skills show` to read a park's
stored copy.

**A source's upstream listing is cached forever; to refetch it you delete
the cache file.**
*Since slice 10.* "Show everything upstream" runs the pinned skills CLI's
`add <url> -l` once per source and commit, and caches the parsed list in
`~/.cache/hashstack/upstream/` (`src/upstream.ts`). The cache is keyed by
commit, and what a commit contains never changes, so it never expires. An
unreadable cache counts as not fetched. A new pin is a new key. *To change:*
nothing should need to. Deleting the cache file refetches it.

**`profile use` asks no question; it prints the plan and runs.** *Since slice
11.* This matches the old `profile use` and its tests. `--dry-run [--json]`
previews it, and the panel confirms from that preview before running.
*To change:* add the same confirm `stack apply` has, which also changes
existing scripted use.

**Using the active profile again re-applies its saved choices without
saving the live stack over them.** *Since slice 11.* A switch saves the
stack you are leaving into the active profile. If the switch fails halfway,
config already points at the target, and you run `profile use <target>`
again. Because the target is now the active profile, the rerun saves its
rule files but not its stack choices. So the rerun can't save the
half-switched state over the target's saved choices. *To change:* there's
no simpler way to keep a failed switch from overwriting a profile.

**A profile switch keeps its pending unparks in config `releasing` until
they are done.** *Since the review.* Say profile A parked `x` by hand and
profile B doesn't, and you switch to B. `x` should come back. Before any
step runs, hashstack saves `x` in config `releasing` along with B's
choices. Each apply unparks what `releasing` lists. Under the lock,
`settleReleasing` in `src/cli.ts` drops each entry once its park is gone or
you have parked it by hand again. Before this, the list was worked out from
the old config, which the switch overwrites, so an unpark that failed was
never retried. The other fix ("unpark any stored park that config doesn't
list") was rejected: it would unpark a hand park whose config write had been
interrupted. *To change:* nothing simpler keeps both guarantees.

**An interrupted swap is finished whatever is selected now.** *Since the
review.* Say a swap of a same-folder pair is killed halfway, and then you
change your picks. The planner still plans that swap, warns that it is
bringing back the other pick and that you should apply again, and plans
nothing else for that folder (`swapping` in `src/plan.ts`). Park and unpark
refuse a slot that is mid-swap. Steps keep their documented order (unpark,
park, swap, install, plugin, by hand), so a swap still runs after any parks.
*To change:* let a swap be rolled back instead of only finished forward.

**The panel checks a pick by running the CLI's own dry run.** *Since the
review.* When the panel asks to tick a show-all skill, `src/ui.ts` runs
`stack pick … --dry-run --json` and passes on the CLI's refusal if there is
one. It doesn't read the upstream cache itself. That is one extra CLI run
per pick, in exchange for a single owner of "may this be picked"
(`isPickable`). The server checks only the request's shape. *To change:*
only for speed. Read the cache in the server, which brings back a second
copy of the rule.

**A plugin updates through `claude plugin update <id>` without `-y`.** *Since
slice 12.* `-y` would accept any command a marketplace declares, and that is
for a person to decide. Without a terminal, Claude refuses and says why,
and hashstack reports the failure. *To change:* add a `--yes-plugin` opt-in
that passes `-y`.

**Plugin skills always offer Update; managed skills only when behind their
pin.** *Since slice 12.* "Update available" counts managed skills whose
recorded commit isn't their source's pin now. A plugin's version can't be
compared offline, so its skills always show Update (`update: "plugin"` in
`skills --json`), unless Claude didn't answer. Project (Try) installs are
never offered. *To change:* ask Claude's marketplace for the latest
version, which is online and slow.

**`hashstack update` only counts skills behind their pin.** *Since slice 12,
a delegated default.* It pulls hashstack, rewires the rules, applies the
stack, and then prints "N skills are behind… `hashstack skill update <id>`
updates one". A skill moves to a new pin only when you ask. *To change:*
update every behind skill, with a confirm.

**No compatibility with older files.** *Your call at the interview,
extended in the review.* A config without `"version": 2` reads as empty,
with a one-line notice. A save writes exactly the version 2 fields and drops
the rest. A config or profile with a malformed park key under `parked` or
`releasing` now fails to load with the file's path, instead of being skipped
(the stricter `isParkKey` in `src/park.ts`, shared with the config
validator). Old files that still carry the removed `showAll` field load
fine: extra fields are ignored, then dropped on the next save. *To change:*
add a migration step in `src/stack-config.ts`.

**Custom may pick any offered skill, not only one from the category's own
sources.** *Since slice 03.* data.md's own example puts an open-design
skill in Coding. The resolver checks only that the ref is offered (or, for
Custom, in the cached upstream listing). The card lists the category's
sources, plus any source a current pick reaches into. *To change:* check
the ref's source against the category's sources in `resolve`.

**Two picks for one folder: the skills lockfile decides which one is in
place, and a leaving pick frees the folder only when it is really gone.**
*Since slice 10.* When both picks of a same-folder pair have install
records, the lockfile's source says which copy is live. That is the one
`skills` lists and Compare prices, and the parked partner costs nothing. A
new pick can take the folder only if the same plan parks the leaving one, or
nothing of it is live. Otherwise apply would install over a live copy it
can't park. *To change:* key installs by ref instead of by folder, which is
the same trade as the park-slot entry above.

**The token bill credits each folder to whoever owns its row.** *Since the
review.* `status --json`'s `layers` adds up always-on bytes by owner: core
rules, your overlay, each category, each connector, then "Your own skills"
(managed but unselected skills included). If a category and a connector
select the same ref, the category gets it. A real folder of yours that
happens to share a managed skill's name, but isn't the skills CLI's folder
in `~/.agents/skills`, counts as yours. The web panel and gpui draw this
list as given and no longer rebuild it. *To change:* edit `layers` in
`src/stack-state.ts`. Every view follows.

**One token count, rounded.** *Since the review.* A skill costs about one
token per four bytes of its frontmatter block, `Math.round(bytes / 4)`
(`tokensOf` in `src/inventory.ts`). `status` used to round down in its text
line, so its total can now read one higher than before. *To change:* edit
`tokensOf`. Every view uses it.

## Sound: high confidence (42)

**Parking takes the skill's skills-lockfile entry out; hashstack never calls
`skills remove`.** *Since slice 01, now "Parking, not deleting" in the README.* The
slice 01 probe showed that `skills remove -g <name>` also deletes folders of
the same name that you made yourself in `~/.gemini/skills` and
`~/.cursor/skills`. So park moves the folder and takes its entry out of the
lockfile, keeping the entry and its position (`lockEntry.index`) in the
park record. That way park then unpark leaves the lockfile byte-identical,
including its indent and final newline. Edits are guarded: a global
lockfile that isn't `version: 3`, or a project lockfile that isn't `version:
2`, refuses every park in that root, even of skills the lockfile doesn't
track. *To change:* only if the skills CLI gains a remove that touches only
its own folder.

**Only a real folder in the skills CLI's root can be managed, or matched to
the lockfile.** *Since slices 04 and 05.* An install-record entry, or a
lockfile entry, matches a skill only if the skill is a real folder (not a
link) in `~/.agents/skills` (or a project's `.agents/skills`) whose name
follows the CLI's folder rule. A same-name folder in `~/.gemini/skills` stays
yours. Parking it never takes the CLI's lockfile entry, and apply never
parks it. That's the slice 01 data-loss case, closed in the scanner and in
park.

**Park refuses to move files it reaches through a link, and folders without
a `SKILL.md`.** *Since slice 05 and the review.* If a skill root, or any
folder between HOME and the park store, is a link, park and delete refuse:
the files belong to whatever the link points at. A folder without a
`SKILL.md` isn't a skill and is refused too. The park store may not overlap
any skill root.

**A plugin Claude reads straight from its marketplace folder can't have a
single skill parked; you turn the plugin off instead.** *Since slice 01,
settled in slice 06.* For a plugin whose record has `readFromFolder`, moving
a skill out of the cache wouldn't hide it, and moving files inside the
marketplace clone would dirty a checkout Claude updates. Park refuses with
"turn the plugin off instead", and the explorer shows why on the row
(`parkRefused`). A plugin read from `installed_plugins.json` because `claude`
didn't answer is listed but not parkable, since that file doesn't say
whether `readFromFolder` applies. Plugins are switched on and off only
through `claude plugin enable|disable`.

**Unparking a plugin skill targets the plugin's current version, with three
outcomes.** *Since slice 06.* Claude ignores an orphaned version folder.
So unpark puts the skill into the current version when that is the version
it was parked from. If the current version doesn't have the skill, it says
"moved or removed upstream" and keeps the parked copy. If the current
version already has it again, it drops the older parked copy and says so.
Claude lists a plugin once per scope, and the scopes share one cache, so
hashstack keeps one record per plugin id, and an enabled record wins.

**Delete is park, then move the whole park into
`backups/skills/<stamp>-<parkId>/`; restore reverses it.** *Since slice 05.*
One mechanism gives a byte-identical round trip, links and lockfile entry
included. The install record goes into the backup and is forgotten from
`installed.json`.

**Deleting a parked skill that has come back parks the live copy first.**
*Since slices 06, 10 and the review.* Say you parked a skill, a plugin
update or `skills update` put a copy back, and now you delete the parked
one. `remove` in `src/park.ts` parks the live copy first, so the delete
takes it too. If the two copies are identical, they count as one skill. If
they differ, delete refuses. One exception: when the folder holds the other
half of a same-folder pair, delete leaves that partner alone and deletes
only the parked copy.

**No transaction journal: crash safety comes from the order of writes.**
*Since slice 07.* The slice 07 kill test killed the process between a move
and the record update that follows it (install, park and unpark), and the
next `stack apply` finished the job with one copy of every skill. Two gaps
were closed to get there. First, an install is recorded before the skills CLI
runs, and corrected to the folder that actually appeared afterwards; a failed
install forgets skills that didn't land. Second, the planner reads each park's
status from the store (parked, unfinished, back, both, empty, swapping), so a
half-done park gets finished. After an install, a folder that was already
there counts as installed only if the lockfile now names this repo and
commit, because the skills CLI skips names it doesn't know and still exits 0.
The journal design stays in reserve.

**A skill that is both in place and parked: identical copies drop the
parked one; different copies are refused, and apply warns and carries on.**
*Since slice 07.* Park and unpark both handle this, and `parkStatus` names
it "both". The warning tells you to compare the copies and remove the one
you don't want.

**Nothing is ever installed over another skill.** *Since slice 07.* The
skills CLI also writes links into other agents' folders. So a live skill
with the same folder name in any global root blocks an install, and so does
another pick's park in that folder. Each gives a warning. A present but
unmanaged copy in `~/.agents/skills` gets the hint `hashstack stack adopt
<id>`.

**`stack adopt <id>` needs a lockfile entry that names the repo and
commit.** *Since slice 07.* Adopting makes an existing folder a managed
skill, so apply parks it when nothing selects it. The entry's repo picks the
one offer it belongs to, and its commit is recorded. Without an entry,
adopt refuses.

**Every change made outside categories is written to config.** *Since slice
07.* `hashstack park|unpark|delete` add or remove the key in config
`parked`, and `plugin on|off` records the switch in config `plugins`. Apply
keeps both, and switches a plugin back if it drifted. Without this, the next
apply undid a CLI park of a selected skill.

**Steps for a manual source print only when its selection changes.** *Since
slice 07.* A source hashstack can't install (a board debugger, say) gets one
"by hand" line when a preset that needs it is chosen, and one line when it
stops being chosen. It isn't repeated on every apply.

**The stack read model lives in `src/stack-state.ts`; `cli.ts` parses,
confirms and prints.** *Since the review.* One command builds one read of
the manifest, connectors, config, install record, park store and disk, and
derives everything from it: skill rows, the plan, category cards and their
mode titles, previews, the token bill's layers, Compare, source listings,
and what each explorer action would do. hashstack's own file handling sits
in `src/store.ts`: `configDir`, `parseJson`, `writeJson` and `stampId`.
Try's steps are planned by `planInto` in `src/plan.ts`, beside apply's.

**The panel and gpui show what the CLI's JSON says; they don't work it out
again.** *Since the review.* `skills --json` rows carry `parkRefused`,
`deleteRefused` and `update` (`"pin"`, `"unpinned"`, `"plugin"` or null).
`status --json` carries each category's `modeTitle` and the `layers` token
bill. Previews carry `steps` and their `order`. `src/manifest.ts` and
`src/selection.ts` import nothing from Node, so the web bundle imports
`picksOf`, `displayMode` and `toggle` for its draft card instead of copying
them. The dead `modified` row state and config `showAll` were removed.

**`resolve()` also takes connectors, and records who selects each ref.**
*Since the review.* Categories' picks come first, then connected
connectors' skills. `by[ref]` lists every category and connector selecting
it, including a category whose pick is ignored because it names something
not offered. The explorer's owner, park and delete rules all read this one
map.

**Every write of hashstack's own files is atomic.** *Since the review.*
Config, the install record, park and backup records, profiles and the
upstream cache are written to a `.part` file and renamed into place, so a
crash never leaves half a file. Deploy targets keep their own owner-only
writes.

**A file that isn't valid JSON is reported by its path only, and the panel
never relays file contents.** *Since the review.* Config, the install
record, park records, profiles, the skills lockfile and deploy targets are
read through `parseJson`, whose error names only the path. The parser's own
message quotes the file's text, which could travel to the browser. Claude's
plugin files are read with a silent fallback, and the shipped `stack/` files
are hashstack's own. Panel reads answer failures with fixed strings. The one
exception is a failed `/api/preview`, which returns the CLI's refusal,
because that is the reason a person needs ("not a project folder: …").

**The panel keeps its old posture; new actions only add to it.** *Since
slices 08–12.* It is still loopback only, with a Host check, a launch token,
the same CSP (never relaxing `style-src 'self'`), no CORS, and one action
at a time. Only the request that took the action slot frees it, and a body
that isn't an object is refused. SKILL.md is shown as a plain text node,
read with a 256 KB limit. `project-add` is the only action that takes a
path: the server checks it is an absolute string of at most 1024
characters, and the CLI runs `checkProjectDir`.

**`checkProjectDir` is the only way a project path gets in.** *Since slice
10.* It has to be an absolute path of at most 1024 characters to an existing
folder. It can't be a filesystem root, HOME, or inside `~/.claude`,
`~/.codex`, `~/.gemini`, `~/.cursor`, `~/.agents` or
`~/.config/hashstack`, judged by the real path. The path reaches the skills
CLI only as its working directory.

**Try installs are recorded apart and never parked by apply.** *Since
slice 10.* Trying a preset in one project installs into that project only.
The install record lists these under `projects`, by folder and then ref, and
`plan()` sees only the global set, so apply never parks a trial. `planInto`
installs beside whatever is there, leaves alone a pick that is still in
place or parked in that project, and never installs over a folder an agent
reads in the project. `skill update` refuses project installs, live or
parked: they stay at the commit they were tried at.

**"Show everything upstream" is a view toggle, not saved state.** *Since
slice 10.* A show-all pick is valid because its name is in the cached
listing at the pin. Once installed, its install record also vouches for it,
so clearing the cache doesn't drop it. A new pick needs the cache. The
toggle itself lives only in the page.

**Compare shows a token cost only for skills on disk.** *Since slice 10.* A
skill's cost comes from its frontmatter, which is unknown until it is
installed. Compare says "plus N not on disk, cost unknown" instead of
guessing.

**Pins come from the ref's source, whether manifest or connector.** *Since
slice 12.* "Behind" means the install record's commit isn't the current pin
of the ref's source. A show-all pick has its source's pin, like an offer. A
ref whose source is gone, or is manual, has no pin.

**A managed skill updates by installing at the manifest's pin, never through
`skills update`.** *Since slice 12.* `skill update` runs `add <tree URL at the
pin> -s <name>`, the same call apply makes. A failed install keeps the old
commit, so the skill still shows as behind. A parked managed skill is
unparked, installed and parked again under one writer lock, and stays
parked. Your own skill updates through `skills update -g <name> -y` only if
its lockfile entry names a source; otherwise the answer is "upstream
unknown". The confirm warns that edits to the folder are lost.

**The scanner's rules for what is on disk.** *Since slice 04.* A park key
that matches a skill on disk marks it drifted, and apply parks it again. A
park key with nothing on disk is a zero-byte parked row. A skill's size is
the UTF-8 size of its frontmatter block, which keeps the old `status`
totals. The token bill counts each folder name once, the first in scan
order, live and drifted rows only. Every user root inside HOME is scanned,
including Antigravity's and `~/.claude/skills/synced`, but not
`/etc/codex/skills`. Disabled plugins give no rows. `scan` is told which
category selects each ref, so it doesn't import the selection code.

**A park id is a skill's row id, and every module takes `env`.** *Since the
04/05 integration.* `idOf` hashes the park key with no home path in it, so
an id is stable across machines and temp HOMEs. `hashstack park`, `unpark`
and `delete` take the id `hashstack skills` prints, or `<root>:<folder>`.
`ParkKey`, `Scope` and `idOf` live in `src/inventory.ts`, `ROOTS` only in
`src/readers.ts`, and `skillDirs` in inventory, so park moves exactly what
inventory lists. Modules never read `process.env` themselves, because the
lockfile's location follows `XDG_STATE_HOME`.

**A park record that can't be read is reported and ignored, not fatal.**
*Since slice 06, settled in slice 07.* If one park's `meta.json` is corrupt,
`readParkStore` in `src/park.ts` lists it as a notice ("can't be read …;
that park is ignored until it is fixed or removed") and every other command
keeps working. `status` and the panel show the notice.

**`claude` missing or failing falls back to `installed_plugins.json` with an
"unknown" state.** *Since slice 06.* Those plugins' skills are listed,
since Claude may load them, but they can't be parked and their switches
aren't planned. Apply warns that `claude plugin list` didn't answer.

**A profile saves a preset together with the picks it resolved to.** *Since
slice 11.* `stack.json` stores `{preset, picks}`. If the manifest later
drops that preset, switching to the profile turns it into Custom with the
saved picks, and warns.

**The rule-file swap isn't a plan step; it happens beside the config
write.** *Since slice 11.* A switch backs up (the existing first-write
backup only, not a new one each time), saves the outgoing profile, swaps the
rule files, writes config, and then applies. If the swap were a step after
the config write, a crash between them would make the rerun save the
target's choices into the profile you were leaving.

**A profile's plugin switches come from config first, then Claude's live
state.** *Since slice 11.* Saving records hashstack's own switch for each
installed plugin, otherwise its live on/off, and leaves out plugins whose
state is unknown.

**A profile made with `--empty` holds rule files only and switches only
them.** *Since slice 11.* Otherwise `profile split`, which makes such a
profile and switches to it, would park the whole stack.

**Every command that writes profiles, config or skills holds the writer
lock.** *Since slices 05–11 and the review.* That includes `profile
save|new|remove|split`, `init --done` and rule restore, besides every skill
and stack command.

**Connectors share the manifest's source shape and never reuse a source
id.** *Since slice 08.* `stack/connectors.json` is checked by `manifest.ts`,
installs through the same plan, and is covered by the pin check. Because
the ids are kept apart, a connector's refs never collide with a category's.

**`stack pick` takes adds and drops in one call; `init` asks per category,
then shows one preview and runs one apply.** *Since slice 08.* One card
edit is one apply. Drops run first, so an added skill's same-folder partner
is unticked last. Apply always shows the real plan first, from `--dry-run
[--json]` or `POST /api/preview`.

**The gpui switch turns a category's recommended preset on, or Off.** *Since
slice 08.* gpui has no checklist. A category with no recommended preset, or
one that is coming soon, gets no button. Its labels match the web panel's.

**The manifest refuses unknown keys, and every skill name passes
`SKILL_NAME` before reaching `npx`.** *Since slice 02.* Unknown keys are how
"`requires` can't hold a value" is enforced, and they catch typos.
`parseListing` checks the CLI's own "Found N skills" line, so a format
change fails loudly instead of returning a short list.

**Curated conflicts are listed only between offered skills; same-folder
collisions are found by folder.** *Since slices 02–03.* The one curated
conflict is the frontend-design Claude plugin, which warns only while that
plugin is on. Picks that would share a folder get the computed same-name
warning instead. A curated conflict replaces the computed warning for the
same pair, so you see one warning, in the curator's words. `resolve` also
returns manual sources (shown as "selected (manual)") and ignored choices,
so a stale choice is visible rather than silently dropped. An empty Custom
list shows as Off.

**Curation of the shipped manifest.** *Since slice 02.* open-design offers
three skills: the strict rule "works without the app" excludes two whose
output ends in the app's own wrapper, even though their HTML works on its
own. They are easy to add back. Hardware's third preset combines
kicad-happy, Wokwi and the manual board debugger, so everything the old
bundle offered is one choice away. The pin check accepts a licence file at
the repo root or beside each skill (anthropics/skills ships one per skill).

**The test harness reproduces the real tools, with no test hooks in
`src/`.** *Since slices 01, 07 and 08.* Fakes are `.mjs` scripts. `fakeBin()`
puts `npx`/`npx.cmd` beside a hard-linked copy of Node, because the CLI runs
the `npx` next to its own Node. That applies to the e2e and gpui tests too.
The fakes do what the real tools were recorded doing, data loss included,
so a slice that calls `skills remove` by mistake fails its own tests. Faults
are injected through environment variables (`HASHSTACK_FAKE_FAIL_REPO`,
`HASHSTACK_FAKE_KILL_PARENT`). `isolatedEnv()` gives every test a temp HOME
and clears variables that escape it (`XDG_*`, `CLAUDE_CONFIG_DIR`,
`CODEX_HOME`, the plugin cache directory). Tests run against the shipped
manifest, with synthetic stand-ins for the sources it names.

**Fixtures and the network test.** *Since slice 01.* Raw `-l` recordings of
real sources are committed, since they hold only skill names and one-line
descriptions. Every fixture skill is synthetic. The network e2e runs only on
the weekly schedule. When it checks that HOME is unchanged after a project
install, it ignores npm's cache and the `gh` device id, which change on
every run. The package-layout test copies package.json `files` rather than
keeping a fixed list.

**Trivial discretion (not itemised):** the explorer's columns (name, owner,
read by, tokens, state; read by and tokens hide on narrow screens); the
sheet closes on a confirmed action so its output shows; Try's dialog offers
the last five project folders; declining a confirm exits 0; the install step
carries `refs`; `sources --json` carries each skill's folder name; the server
decodes CLI output as a stream; Claude plugins get their own switch list in
the explorer.
