# Data shapes

Every shape the feature stores or serves, with its owner. This is the
behaviour contract: the code's comments point here instead of restating it.

## Identity

- **SkillRef** = `"<sourceId>:<name>"`. `name` is the skill's frontmatter name,
  exactly what the skills CLI's `-s` accepts, so it may contain `::` (Stitch).
- **dir** = the folder it installs to. The skills CLI sanitises the name
  (`stitch::generate-design` installs as `stitch-generate-design`). hashstack
  records the folder that actually appeared after an install; it never assumes
  dir = name.
- Installs are flat by `dir`, so two sources can collide. A collision is a
  `same-name` conflict: a warning, and the two ticks act as a radio pair.
  Nothing is ever installed over another skill.

## Manifest: `stack/manifest.json` (owner `src/manifest.ts`)

The only manifest.

```jsonc
{
  "_comment": "Installed from upstream, pinned, credited; never vendored.",
  "sources": {
    "anthropic-skills": {
      "repo": "anthropics/skills", "ref": "<40-hex commit>", "licence": "Apache-2.0 (per skill)",
      "credit": "Anthropic — https://github.com/anthropics/skills",
      "offer": [ { "name": "frontend-design" } ]
    },
    "stitch": {
      "repo": "google-labs-code/stitch-skills", "ref": "<sha>", "licence": "Apache-2.0", "credit": "…",
      "offer": [ { "name": "stitch::generate-design" } ],
      "requires": [ { "label": "Stitch MCP server and a Stitch API key, set up in your agent", "docs": "https://…" } ]
    },
    "open-design": {
      "repo": "nexu-io/open-design", "ref": "<sha>", "licence": "Apache-2.0", "credit": "…",
      "offer": [ { "name": "reference-design-contract", "licence": "Apache-2.0", "credit": "…" } ]
    }
  },
  "categories": {
    "design": {
      "title": "Design", "description": "…", "question": "Do you build user interfaces?",
      "presets": {
        "frontend-design-unslop": {
          "title": "frontend-design + unslop", "recommended": true,
          "picks": ["anthropic-skills:frontend-design", "unslop:unslop"],
          "check": { "date": "2026-12-15", "commits": { "anthropic-skills": "<sha>", "unslop": "<sha>" },
                     "note": "Design judgment for new UI, plus a pass that fixes generic-looking screens." }
        },
        "stitch": {
          "title": "Stitch", "picks": ["stitch:stitch::generate-design"],
          "check": { "date": "2026-12-15", "commits": { "stitch": "<sha>" },
                     "note": "Generates designs through Google Stitch. Needs the Stitch MCP server and an API key." }
        }
      },
      "listed": [ { "title": "Open Design app", "note": "A desktop app, not a skill set. Its standalone skills are offered above.", "url": "https://github.com/nexu-io/open-design" } ]
    },
    "release": { "title": "Release & deploy", "description": "…", "question": "…", "presets": {}, "comingSoon": true }
  },
  "conflicts": [
    { "refs": ["open-design:frontend-design", "anthropic-skills:frontend-design"], "why": "Same skill name; only one can be installed." }
  ]
}
```

Sources have a `kind`:

- **`"skills-cli"`** (the default) installs exact skills at a pin. It has
  `repo`, `ref` and `offer[]`.
- **`"manual"`** is for things the skills CLI can't install, such as MCP
  servers or tools with their own installers. It has `url`, `note`, `credit`
  and no `offer`.

A preset lists manual sources in `"manual": ["<sourceId>"]`:
- Selecting it prints the steps and records the choice as "selected (manual)".
- Unselecting prints how to remove it.
- Nothing is moved.

A source is `skills-cli` wherever the pinned CLI installs it; only what it
can't install stays manual. Connectors use the same `Source` type.

A conflict can also name a **plugin**:
`{ "refs": ["anthropic-skills:frontend-design"], "plugin": "frontend-design@claude-plugins-official", "why": "The Claude plugin provides the same skill." }`.
When that plugin is enabled, the apply confirm warns, and offers to switch the
plugin off, since Claude would otherwise load the skill twice.

Rules, checked by `parseManifest()` (and `parseConnectors()` for connectors) and their tests:

- Every `ref` is a 40-hex commit.
- Every preset pick resolves to an `offer`. Show-all picks are allowed in
  Custom only.
- Every source in a category is used by at least one of its presets, or listed
  in `category.sources` (optional, for show-all-only sources).
- Every non-recommended preset has a `check`. Exactly one preset per category
  may be `recommended`.
- `requires` holds labels and docs links only, never a value.
- Licence and credit are per source, and can be overridden per offer.

## Config v2: `~/.config/hashstack/config.json` (owner `src/stack-config.ts`)

```jsonc
{
  "version": 2,
  "setupDone": true,
  "connected": ["android-agent-lab"],
  "categories": {
    "design": { "preset": "frontend-design-unslop" },
    "coding": { "custom": ["dzhng-skills:write-spec", "dzhng-skills:review", "open-design:design-brief"] },
    "academic": "off"
  },
  "parked": [ { "root": "claude", "name": "old-thing" }, { "plugin": "example-plugin@example-market", "skill": "example-skill" } ],
  "plugins": { "frontend-design@claude-plugins-official": false },
  "projects": ["/home/me/Git/site"],
  "releasing": [ { "root": "claude", "name": "was-parked-in-work" } ]   // only while a switch's unpark is pending
}
```

- A file without `"version": 2` reads as empty, and `status` prints one notice
  line. There is no migration.
- This is the whole file: a save writes exactly these keys, so fields from an
  older format are dropped the first time anything is saved.
- A category that isn't listed counts as `"off"`.
- Custom is stored as the list of picks. The display derives the mode: a
  `custom` list equal to a preset's picks shows as that preset.
- `parked` lists parks made outside categories (from the explorer). Category
  members that are unselected are parked because they're unselected; they
  aren't listed here.
- `plugins` lists only the plugins the user toggled through hashstack. A
  plugin that isn't listed is left as Claude has it.
- `releasing` lists hand parks a profile switch let go of that aren't
  unparked yet. It is saved with the target config, before any step runs, so
  a switch whose unpark failed or was blocked is finished by any later apply
  (`profile use` again or `stack apply`). After the steps, under the writer
  lock, a key is dropped once its park is gone from the store or it is in
  `parked` again. Absent when empty.
- `projects` lists the project folders the explorer scans, and Try adds to it.
  hashstack never crawls for projects. The panel shows the last five as recent
  folders; nothing is ever dropped from the list by that.
- A project path is accepted only by `checkProjectDir` (`src/stack-config.ts`):
  absolute, at most 1024 characters, no NUL, an existing folder (its real
  path is used), not a filesystem root, not HOME, and not inside an agent's
  config folder (`~/.claude`, `~/.codex`, `~/.gemini`, `~/.cursor`,
  `~/.agents`) or `~/.config/hashstack`. It reaches the skills CLI only as the
  working directory.

## Install record: `~/.config/hashstack/installed.json` (owner `src/install-record.ts`)

What hashstack itself installed. It defines the managed set and keeps
provenance after a park drops the lockfile entry.

```jsonc
{ "version": 1,
  "skills": {
    "dzhng-skills:review": { "repo": "dzhng/skills", "ref": "<sha>", "dir": "review", "scope": "global", "installedAt": "…" }
  },
  "projects": {
    "/home/me/Git/site": {
      "open-design:design-brief": { "repo": "nexu-io/open-design", "ref": "<sha>", "dir": "design-brief",
                                     "scope": { "project": "/home/me/Git/site" }, "installedAt": "…" }
    }
  } }
```

- `skills` holds the global installs, keyed by ref: the managed set that
  `stack apply` plans against. `projects` holds what Try installed, by project
  folder and then by ref, so one skill can be in HOME and in any number of
  projects at once. Apply never plans, installs or parks project entries;
  removing a trial is a park or delete of its project row.

- `dir` is the folder that appeared: the install diffs the root before and
  after. If more than one folder appears, the install fails loudly.
- Apply records a skill **before** the skills CLI runs, with the folder the
  CLI's naming rule predicts, and then records the folder that appeared. A
  process killed after the folder lands still owns it, so the rerun neither
  shows it as "present, not managed" nor installs it twice. A failed install
  forgets the skills that didn't land.
- A skill on disk that matches an offer but isn't recorded shows as **present,
  not managed**. It offers *Adopt* (record it) or *Park*. Apply never touches
  it on its own.

## Park store: `~/.config/hashstack/parked/` (owner `src/park.ts`)

```
parked/<parkId>/meta.json
parked/<parkId>/files/<dir>/          the moved folder, or the moved link
backups/skills/<stamp>-<parkId>/      a deleted skill: its whole park folder, moved here, with meta.json as a BackupMeta
writer.lock                           {pid, command, startedAt} while a command writes (src/lock.ts)
```

```ts
// Declared in src/inventory.ts (a row's id is idOf(its ParkKey)); park.ts moves what it names.
type ParkKey =
  | { root: ReaderRoot; name: string }                    // a global skill folder, e.g. root "agents" | "claude" | "codex" | "gemini" | "cursor"
  | { project: string; root: ReaderRoot; name: string }   // a project skill
  | { plugin: string; skill: string };                    // a skill inside a Claude plugin (id is "plugin@marketplace")

type ParkMeta = {
  parkId: string;            // sha256(canonical JSON of key).slice(0, 12): stable across plugin versions and temp HOMEs
  key: ParkKey;
  origin: string;            // "~/…" for global roots, absolute for projects
  entry: "folder" | "link" | "file";  // a link into, say, a git checkout is parked as the link only; its target is never touched. "file": a plugin skill whose folder is the plugin root or a manifest-declared path parks as its SKILL.md alone
  links: { path: string; target: string }[];   // other agents' links to it, removed on park and recreated on unpark
  managed?: SkillRef;        // set if installed.json owns it
  lockEntry?: { lock: "global" | "project"; name: string; entry: unknown; index: number };  // taken out of the skills lockfile on park, put back verbatim at `index` on unpark
  plugin?: { id: string; version: string; installPath: string };   // the version parked from; re-parking a drifted skill updates it
  folderHash: string;
  parkedAt: string;
};

// Delete = park, then move the park folder whole into backups/skills/; restore reverses it and unparks.
type BackupMeta = ParkMeta & { backupId: string; deletedAt: string; record?: InstalledSkill };   // record: the install-record entry, put back on restore
```

- The park folder is asserted to sit outside every reader root, and its parents
  must not be symlinks.
- A move uses `rename`. On `EXDEV` it copies without following links, verifies
  the hash, then removes, so one complete copy always exists.
- A skill with a skills-lockfile entry has that entry taken out on park and
  put back on unpark; otherwise `skills update` reinstalls it. The global lock
  is `~/.agents/.skill-lock.json` (`version: 3`; `$XDG_STATE_HOME/skills/.skill-lock.json`
  when that is set, as the real CLI does), a project's is
  `./skills-lock.json` (`version: 2`). Park refuses if the version or the
  entry's shape isn't the probed one. Never `skills remove`: it deletes
  same-name folders in other agents' roots ([probes](assets/probes.md)).
  `index` keeps the entry's position, so park then unpark leaves the lockfile
  byte-identical (indent and final newline are kept too). Only the skills
  CLI's own folder (root `agents`) has an entry; a link-only park leaves the
  lockfile alone.
- Only a skill folder parks: a folder, or a link whose target exists, must
  hold `SKILL.md` (a dangling link parks as itself). A folder that holds
  skills, such as a synced root linked into a reader root, is refused.
- Parking an already parked folder key does nothing. Unparking a folder onto
  an occupied path refuses and shows both copies.
- A folder key can be in place and parked at once: a move was interrupted,
  or the skill was reinstalled while parked. If the two copies are identical
  they are one skill, so park and unpark drop the parked copy and carry on.
  If they differ, both refuse and show both copies; the planner shows that
  as a warning instead of a step, so the rest of an apply still runs.
  Delete parks such a folder again first, so an identical live copy goes
  into the backup with it and a different one refuses the delete, unless
  the live folder is the other pick of a same-folder pair (the lockfile
  says which is in place): then only the slot's parked copy is deleted.
- Plugin keys differ, because Claude Code rewrites plugin folders: parking a
  parked key whose skill came back (drifted) re-parks it, replacing the
  stored copy with the new version's. Unpark targets the plugin's current
  version: it restores when that is the version parked from, reports "moved
  or removed upstream" when the skill is gone there, and drops the older
  parked copy when the skill is already back.

## Inventory: `hashstack skills --json` (owner `src/inventory.ts`)

```ts
type SkillRow = {
  id: string;                     // idOf(the row's ParkKey), using parkId's formula, so stable across temp HOMEs; the API accepts ids only, never paths
  name: string; dir: string; description: string;
  bytes: number;                  // UTF-8 bytes of the frontmatter block (what `status` always counted, so its totals hold)
  tokens: number;                 // bytes / 4, rounded
  where: { scope: "global" | { project: string }; root: ReaderRoot | "plugin"; path: string; link?: string };
  owner: { kind: "category"; category: string; ref: SkillRef }
       | { kind: "connector"; connector: string }
       | { kind: "plugin"; plugin: string }
       | { kind: "managed-unselected"; ref: SkillRef }   // hashstack installed it; no category selects it now
       | { kind: "yours" };
  readers: { agent: string; confidence: "documented" | "probed" | "unconfirmed" }[];
  state: "active" | "parked" | "drifted" | "missing";
  duplicates: string[];           // ids with the same name elsewhere
  near: { id: string; score: number }[];   // similar descriptions (shingles), advisory
  behind?: { have: string; pin: string };  // a skill hashstack installed, live or parked, whose installed.json commit isn't the manifest's (or connector's) pin
  tracked?: { source: string };            // your own skill in ~/.agents/skills whose skills-lockfile entry names a source: `skills update` can move it, unpinned
};
// `skills --json` adds, per row, what each explorer action would do, decided by the CLI so the panel never re-derives it:
type ListedRow = SkillRow & {
  parkRefused?: string;     // why park would refuse it (park.ts decides; set only for plugin skills)
  deleteRefused?: string;   // why delete would refuse it: a category picks it, or a connected connector brings it (global rows only)
  update: "pin" | "unpinned" | "plugin" | null;   // what `skill update` runs when it would change something: behind its pin, lock-tracked, or a plugin whose state Claude reported
};
// `skills show <id> --json`: the row's SKILL.md, read up to 256 KB. Live rows only; a parked or missing row is refused.
type SkillText = { id: string; text: string; bytes: number; truncated: boolean };
// `plugin list --json`: every installed plugin, on or off (disabled plugins have no rows).
type PluginListed = { id: string; version: string; enabled: boolean | "unknown"; parkRefused?: string };
```

Explorer actions agree with apply: after any of them, `stack apply --dry-run`
has nothing to do.
- Parking a skill a category picks unticks it in every category that picks
  it (`stack pick … --drop`), so each becomes Custom; nothing is added to
  config `parked`. One that a connected connector selects too is refused:
  disconnect it first.
- Unparking a managed skill that no category picks ticks it again when
  exactly one released category offers it; otherwise it is a plain unpark,
  and the next apply parks it again (the CLI says so). Picks are global, so
  this applies only to a global folder park: a project's skill, or a
  plugin's, just unparks.
- Deleting a skill a category picks, or a connected connector brings, is
  refused: apply would install it again.

Updating, `hashstack skill update <id>`, and the panel's `skill-update {id}`:
- A **managed** skill (hashstack installed it) is behind when its install
  record's commit isn't the pin of the source that offers it now. Update
  installs it again with `add <tree URL at the pin> -s <name>`, the same
  call apply makes, and then records the new commit; it never runs `skills
  update`, so it can't move past the pin. A failed install leaves the record
  at the old commit, so the row still shows as behind. A skill already at
  its pin runs nothing.
- A **parked** managed skill is unparked, installed at the pin, and parked
  again under one writer lock: the stored copy, its `lockEntry` and its
  links are the new version's, and it stays parked.
- **Your own** skill whose skills-lockfile entry names a source runs `skills
  update -g <that name> -y`, which moves to whatever the entry's `ref` names
  (unpinned by hashstack). One without a source shows "upstream unknown"
  and can't be updated here. Parked ones have no lockfile entry, so they
  aren't offered.
- A **plugin** skill runs `claude plugin update <plugin>`, then the drift
  check: skills of that plugin that were parked and came back with the new
  version are parked again at once. The row shows Claude's version.
- A skill in a **project** folder (Try), live or parked, is refused: it
  stays at the commit it was tried at, and the global copy of the same skill
  is never touched on its behalf.
- `hashstack update` (pull and rewire) prints how many skills are behind and
  updates none of them.

`status --json` carries `stack` (categories with mode, resolved picks, conflicts
and the plan preview) and a token count computed from active rows. Parked rows
count zero. There is no `bundles` key.

## `status --json` (owner `src/stack-state.ts` for `stack`, `connectors` and `layers`, assembled by `src/cli.ts`; the panel and the gpui app read only this)

```ts
type SkillState = "installed" | "parked" | "unmanaged" | "absent";   // unmanaged: a same-folder skill in ~/.agents/skills that hashstack didn't install
type CardSkill = { ref: SkillRef; name: string; dir: string; licence: string; credit: string; state: SkillState; curated: boolean };
type CardSource =
  | { id: string; kind: "skills-cli"; repo: string; ref: string; licence: string; credit: string; requires: Requirement[]; skills: CardSkill[] }
  | { id: string; kind: "manual"; url: string; note: string; credit: string; licence: string | null; requires: Requirement[] };
type CategoryState = {
  id: string; title: string; description: string; question: string; comingSoon: boolean;
  choice: Choice; mode: Mode; picks: SkillRef[]; manual: string[];
  modeTitle: string;            // what the current choice is called: "Off", "Custom" or the preset's title; every surface shows this one
  presets: { id: string; title: string; recommended: boolean; picks: SkillRef[]; manual: string[]; check: Check | null }[];
  sources: CardSource[];        // the sources its presets use, its `sources`, and the source of any current pick, in that order
  listed: Listing[];
  pairs: { refs: SkillRef[]; why: string }[];   // skills in this card that install into one folder: ticking one unticks the other
};
type Status = {
  stack: { categories: CategoryState[]; conflicts: Warning[]; plan: Preview; notices: string[] };
  home: string;                // for showing paths as ~/…
  projects: string[];          // config.projects that pass checkProjectDir; also Try's recent folders
  deleted: { id: string; origin: string; deletedAt: string }[];   // skill backups, for Restore
  connectors: { name: string; title: string; description: string; question: string; on: boolean; source: CardSource }[];
  skills: { name: string; bytes: number }[];   // the token bill: one entry per active folder name, first in scan order
  layers: Layer[];             // the bill grouped by owner, so no surface rebuilds owners
  // …agents, rules, core, deploy, deployRules, setup: unchanged
};
// Core rules, your overlay (when there is one), then each category, connector, or "Your own skills" (plugin skills and
// unselected managed ones included), largest first. A folder's owner is its bill row's `owner`.
type Layer = { kind: "core" | "overlay" | "category" | "connector" | "own"; name?: string; label: string; bytes: number; skills: number | null };
type Preview = {
  ops: Op[];
  lines: string[];                          // lines[i] describes ops[i]: the verb, then steps[i].text
  steps: { op: Op["op"]; text: string }[];  // each step's kind and what it acts on, so a preview groups without parsing lines
  order: Op["op"][];                        // the order to group the kinds in
  warnings: string[]; notices: string[];
};
// Token counts everywhere are bytes / 4, rounded (`tokensOf`).
```

A licence and credit set on an offer override its source's. A config that
isn't `version: 2` adds one line to `notices`.

## Connectors: `stack/connectors.json` (owner `src/manifest.ts`)

Replaces `bundles/connectors.json`. Each connector names one `Source`, the
same type the manifest's sources use, and is never part of a category.

```jsonc
{
  "_comment": "…",
  "connectors": {
    "android-agent-lab": {
      "title": "Android Agent Lab", "description": "…", "question": "…",
      "source": { "repo": "hashimkarim/android-agent-lab", "ref": "<sha>", "licence": "MIT", "credit": "…",
                  "offer": [ { "name": "adb-coordination" }, { "name": "android-agent-lab-projects" } ] }
    },
    "themespace": { "title": "themespace", "description": "…", "question": "…",
                    "source": { "kind": "manual", "url": "https://themespace.app", "note": "…", "credit": "…" } }
  }
}
```

- A connector's skills are refs `<connectorId>:<name>`, so connector ids may
  not reuse a manifest source id.
- Config `connected` is a fixed selection: every offer of each connected
  `skills-cli` connector is desired, beside the categories' picks, and goes
  through the same plan and apply. Disconnecting parks them.
- A `manual` connector prints its note when connected and how to remove it
  when disconnected, like a manual source in a preset.
- Inventory owns these skills as `{ kind: "connector", connector }`.

## Upstream list (owners `src/skills-cli.ts` for listing, `src/upstream.ts` for the cache)

```ts
type UpstreamSkill = { name: string; dir: string; description: string; curated: boolean };
// cache: ~/.cache/hashstack/upstream/<owner>__<repo>@<sha>.json, never expires (the key is a commit)
// The file holds the parsed listing ({ name, description }[]); `curated` is added when served, from the manifest's offers.
```

- **Reading never fetches.** `status`, `stack`, `stack apply` and the
  accept-time checks read the cache only. Only `hashstack sources <id> --all`
  (the panel's `GET /api/upstream`) runs `add <url> -l`, and it writes the
  cache only when the listing parsed and its count matched.
- **States** a source's listing can be in: `curated` (not fetched; only the
  offers are known), `cached`, `failed` (the curated pool still works),
  `empty`. Across several sources the result can be partial.
- **A show-all pick** is a Custom ref whose name passes `SKILL_NAME` and is in
  that source's cached listing at the pinned commit. Without the cache (it was
  cleared, or the pin moved), a show-all pick hashstack already installed
  still counts, because its install record vouches for it, so apply never
  parks it for a missing cache; one not yet installed counts for nothing, and
  `status` names it, until the listing is fetched again. Dropping a pick is
  always accepted.
- **Card skills:** `status --json` lists each source's offers, plus any current
  pick from that source that isn't offered, with `curated: false`, so a
  show-all pick can always be unticked.

## Plan steps (owner `src/plan.ts`)

```ts
type Op =
  | { op: "unpark"; parkId: string }
  | { op: "park"; key: ParkKey }
  | { op: "swap"; parkId: string; out: SkillRef }   // two managed picks that share a folder: `out` (in place) takes the park slot, the parked one comes back
  | { op: "install"; repo: string; ref: string; names: string[]; refs: SkillRef[]; scope: "global" | { project: string } }   // refs[i] names names[i], so the install record is keyed without the manifest
  | { op: "plugin"; id: string; enabled: boolean }
  | { op: "manual"; source: string; note: string };   // printed, never run
```

- **Order:** unpark, park, swap, install (one `npx` per repo, ref and
  scope), plugin, manual. A profile switch swaps the rule files before these
  steps, not as one (see "Stack profile").
- **Two picks for one folder** (a radio pair) swap through apply. A folder
  has one park slot (the park id hashes the folder's key), so:
  - The first switch parks the old pick and installs the new one; the old
    pick's live folder doesn't block an install when the same plan parks it,
    and a slot holding another *managed* pick's park doesn't either.
  - Switching back is a `swap`: the pick in place moves into the slot and the
    parked one comes back, offline, links and lockfile entries included. An
    interrupted swap leaves `incoming.json` in the slot, and the next apply
    finishes it whatever is selected now: it plans that `swap` and nothing
    else for the folder (no install into it, no park or unpark of it), and
    warns to apply again when the selection has changed since.
  - Turning the pair off while the slot already holds the other pick's park
    can't park a second copy: the planner warns and names the park to delete.
- **Unselecting** always gives `park`. Removal happens only through an explicit
  Delete, which isn't a plan step.
- **What may be parked:** managed skills nobody selects, the keys in config
  `parked`, and parks already in the store (a park that is unfinished, or a
  skill that came back, is parked again). Nothing else.
- **Nothing is installed over another skill:** a live skill folder or link
  with the same folder name in any global root (the skills CLI links into
  agents' folders too) blocks the install with a warning. One in
  `~/.agents/skills` is "present, not managed", and `stack adopt <id>`
  records it from its skills-lockfile entry.
- Whether a skill is parked comes from the park store, never from a row's
  state: an interrupted move looks like drift. Each park's status is
  `parked`, `unfinished` (moved, but a link or lockfile entry is left),
  `back` (in place again), `both` (two different copies), `empty`, or
  `swapping` (a swap was interrupted).
- **The executor** stops at the first failure and returns
  `{ done, failed?, remaining }`. Running it again converges.

## Stack profile: `~/.config/hashstack/profiles/<name>/stack.json` (I/O, snapshot and switch config `src/profiles.ts`; apply `src/cli.ts` through `src/apply.ts`)

```jsonc
{ "version": 1,
  "categories": {                       // config's shape, except a preset also keeps the picks it resolved to
    "design": { "preset": "frontend-design-unslop", "picks": ["anthropic-skills:frontend-design", "unslop:unslop"] },
    "coding": { "custom": ["dzhng-skills:review"] },
    "academic": "off" },
  "connected": ["…"],
  "parked": [ /* ParkKey */ ],
  "plugins": { "frontend-design@claude-plugins-official": true } }   // every installed plugin's state when saved
```

- The rule files stay beside it, as `profiles.ts` stores them.
  A profile without `stack.json` (made with `--empty`) switches the rule
  files only and leaves the stack as it is.
- Saving takes config's choices (desired state), and for plugins config's
  switch first, then each installed plugin's live state; a plugin whose state
  is unknown is left out.
- **Switching** (`profile use <name>`), under the writer lock: back up (the
  first time, as for any rule write), save the outgoing profile's rule files
  and `stack.json`, swap the rule files and mark the target active, write
  config (keeping `setupDone` and `projects`), then plan and apply. Using the
  active profile again doesn't save it first: it re-applies the saved
  choices, which is how a failed switch is finished.
- A key that the old config parked by hand and the new one doesn't is
  unparked, unless something else still parks it (a managed skill nobody
  selects). Such keys, with any still pending from an earlier switch, go
  into config `releasing`, so the unpark is finished later if it can't run
  now.
- The shipped example is `stack/profiles/minimal.json`: everything off, nothing
  connected, no parks, no plugin keys. Its rule files come from the standard
  wiring (`wireRules(true, true)`), so they hold the core rules plus the
  user's overlay if one exists; rule wiring is not forked for it. `profile use
  minimal` creates it on first use, so `status` stays read-only; until then
  `status --json` lists it in `rules.profiles.examples`.
- **Plugins:** applying a profile toggles only the plugins it names that are
  still installed; those become config's `plugins`. Plugins installed later
  are left as they are and listed as "not in this profile".
- **Unknown preset:** a preset that no longer exists falls back to Custom with
  the saved picks, and a warning is shown.

## Panel API (`src/ui.ts`)

The stack actions on the allowlist, each validated against current state before
the CLI runs:
- `stack-set {category, preset | "off"}`
- `stack-pick {category, add: SkillRef[], drop: SkillRef[]}`, one
  `stack pick` call: drops first, then adds. The server checks only that
  each is shaped like a ref; the CLI's dry run decides whether it may be
  picked (`isPickable`), and its refusal is the 400
- `stack-apply`
- `skill-park {id}`, `skill-unpark {id}`, `skill-delete {id}`, `skill-restore {backup}`, `skill-update {id}`
- `plugin-set {id, enabled}`
- `try {category, preset | picks, project}`: the project path goes through
  `checkProjectDir` in the CLI; the server only checks it is a string of at
  most 1024 characters. Picks are checked like `stack-pick`'s
- `profile-*`, under the names the rule-file profiles already used

`POST /api/preview` takes the same body as `stack-set`, `stack-pick`,
`stack-apply`, `connect` and `disconnect`, runs that command with
`--dry-run --json` (which saves and changes nothing) and returns its
`Preview`. The panel's Apply confirm shows it.

- `project-add {dir}`: the one action that takes a path. The server checks
  only that it is an absolute string of at most 1024 characters; `projects
  add` validates it with `checkProjectDir`.

The `skill-*` actions take ids only (a park id, or a skill backup id for
restore), never a `<root>:<folder>` address or a path; `plugin-set` takes a
`<plugin>@<marketplace>` id. The CLI looks each id up again in a fresh scan
and refuses a stale one.

Reads, each running the CLI with the token required:
- `GET /api/skills` returns `{ skills: ListedRow[]; plugins: PluginListed[] }`
  from `skills --json` and `plugin list --json`.
- `GET /api/skill?id=` returns SKILL.md as plain text, capped at 256 KB
  (`x-hashstack-truncated: <file bytes>` when cut). Errors are fixed strings,
  never the CLI's output.
- `GET /api/upstream?source=` runs `sources <id> --all --json`: the source's
  whole listing, fetched once per pin and cached.
- `GET /api/compare?category=&presets=` runs `compare <category> [presets…] --json`.

Failures never carry file contents to the browser:
- A failed read (`state`, `agents`, `upstream`, `compare`, `skills`, `skill`)
  answers with a fixed string, never the CLI's output.
- A failed preview returns the CLI's refusal (a folder it won't use, say),
  which is why a JSON file hashstack reads (config, the install record,
  skills lockfiles, park records, profiles and their index, backup
  manifests, deploy targets) reports a syntax error by its path only
  (`src/store.ts`): the parser's own message quotes the file.
- An action body that isn't a JSON object is refused (400). Only the action
  that took the one-at-a-time slot frees it, so a request that fails while
  an action runs doesn't let a second one start.

## Compare: `hashstack compare <category> [presets…] --json` (owner `src/stack-state.ts`)

```ts
type Compared = {
  category: string;
  current: Mode;
  presets: {
    id: string; title: string; recommended: boolean;
    skills: { ref: SkillRef; name: string; licence: string; credit: string; tokens: number | null }[];   // null: not on disk, cost unknown
    count: number;
    tokens: { known: number; unknown: number };   // sum of the known costs, and how many are unknown
    requires: Requirement[];
    manual: string[];
    check: Check | null;                          // date, commits and note
    conflicts: Warning[];                         // what this preset would warn about next to your other categories' picks
  }[];
  listed: Listing[];                              // apps that aren't skills, shown greyed
};
```

A skill's cost is known only when it is on disk (an inventory row); nothing
is fetched to estimate it.
