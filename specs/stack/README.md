# Stack: categories, presets, the skill explorer and stack profiles

Bundles become **categories**. In each category you pick a curated **preset**
(say, Design: "frontend-design + unslop"), turn it **Off**, or tick any skills
from the category's sources, which makes it **Custom**. Skills you turn off are
**parked**: moved where no agent reads them, so switching back is instant and
offline. **Delete** is a separate, explicit action that backs up first.

An **explorer** shows every skill any agent can see: where it came from, what
it costs, and who reads it. It can park, delete, restore and update any of them,
including your own skills and skills inside Claude plugins.

**Compare** puts presets side by side and can **try one in a single project**.
**Profiles** save the whole stack: rule files, category picks, parked skills
and plugin on/off. Switching a profile re-applies all of it.

## Next Agent Prompt

*Last updated 2026-12-15. Status: all slices (01–12) done. Next: whole-spec review, final decisions ledger, close-spec.*

You are implementing this feature in this repo. Read this README, then
[data.md](data.md) (every data shape), [research.md](research.md) and
[assets/probes.md](assets/probes.md) (what the real tools were recorded
doing). Every slice has landed; what remains is the whole-spec review, then and do one slice per pass:

1. Change the docs that slice names first.
2. Write the slice's code and tests. Tests run the CLI under `isolatedEnv()`
   and reach the fake `npx`/`claude` through `fakeBin()` (`tests/helpers.ts`).
3. Run the slice's verification list. It always includes the standing gates
   listed below.
4. Tick the slice in the checklist, add every call the spec didn't make to
   [decisions.md](decisions.md), and rewrite this section so the next agent
   knows where to resume.

If a slice starts changing things outside its seam, stop and split it here
first (write-spec: reslice when the work says so).

**Warnings**
- Never run an install, park or delete against the real HOME. Tests and probes
  use `isolatedEnv()`; a manual probe uses `env -i HOME=<tmp> …`.
- **Never call `skills remove`.** Slice 01 showed it deletes same-name folders
  in other agents' roots. Park takes the skill's lockfile entry out instead
  (design call 1).
- Plugins whose `plugin list --json` record has `readFromFolder` aren't
  parkable per skill (slice 06).

**Checklist**
- [x] 01 Test isolation, fake programs and recorded probes ([slice](slices/01-isolation-and-probes.md))
- [x] 02 Manifest model, `stack/manifest.json`, pin check ([slice](slices/02-manifest.md))
- [x] 03 Selection resolver ([slice](slices/03-selection.md))
- [x] 04 Readers table and inventory scanner, read-only ([slice](slices/04-inventory.md))
- [x] 05 Installer adapter, install record and park store ([slice](slices/05-install-and-park.md))
- [x] 06 Plugin adapter, plugin-skill parking and drift ([slice](slices/06-plugins.md))
- [x] 07 Planner, executor and `stack` commands, added beside the old model ([slice](slices/07-plan-apply-cli.md))
- [x] 08 Cutover: the bundle model is deleted; Stack tab, setup, gpui, e2e ([slice](slices/08-cutover.md))
- [x] 09 Explorer in the panel ([slice](slices/09-explorer.md))
- [x] 10 Show everything upstream, Compare, Try in one project ([slice](slices/10-upstream-compare-try.md))
- [x] 11 Stack profiles and the Minimal example ([slice](slices/11-profiles.md))
- [x] 12 Update when behind ([slice](slices/12-update.md))

## Decisions (from the 2026-12-15 interview)

| Topic | Decision | Rejected, and why |
|---|---|---|
| Category model | Curated presets in a dropdown, plus Custom: any tick or untick of any skill from any of the category's sources, such as 1 skill of 65 from one source next to skills from others. Off is a choice. A preset can combine sources. Known conflicts **warn, never block**. | *Strict one preset* is too rigid for mixing. *No categories, only skills* loses the quick swap and the comparison. |
| Skill pool | Curated per source by default; a per-source "Show everything upstream" lists every skill at the pinned commit. | *Curated only* can't pick what the curator skipped. *Whole repo by default* floods the picker with stubs and copies (open-design has 562 `SKILL.md` files). |
| Turning a skill off | **Park** by default (moved where no agent reads it); **Delete** is a separate action that backs up first. Both are in the UI. | *Delete on switch* makes switching back slow and online. *Record only* means switching doesn't really switch. |
| Explorer reach | Everything, **including single skills inside Claude plugin folders**. The user chose this knowing Claude Code owns those folders: hashstack detects plugin updates that bring a parked skill back and re-parks it on the next apply. | *Plugins read-only* gives up control the user wants. |
| Profiles | A profile saves rule files, category picks, extra parked skills and plugin on/off state. One example ships: **Minimal** (core rules only, everything off). No opinionated rule sets. | *Rules-only profiles* can't compare whole setups. |
| Compare | Ships with **Try in one project** in the first version. | *Later slice* was the recommendation; the user chose to have it from the start. |
| "Considered" list | No separate list. Evaluated alternatives are presets without the recommended badge, with dated neutral check notes. App-only entries are listed greyed out and can't be installed. Text is written fresh; private notes from another repo are never copied. | A separate list would duplicate what the dropdown already shows. |
| Compatibility | **None.** Hard cutover: new manifest, config and profile format. The user never used the old format. An old config reads as empty. | Migration code for a format with no users. |
| Connectors | Stay separate (the user's own apps and outside services), but share the manifest's `Source` type and the same executor. | Making them categories would put them in preset dropdowns. |

## Design calls made when merging the drafts

Three independent drafts were written: fewest slices, risk-first, and seam
quality. Where they disagreed:

1. **Keeping a parked skill parked.** Moving the folder alone is undone by
   `skills update -g`, which reinstalls it at the locked ref (probed). Park
   therefore moves the folder **and takes its entry out of the skills
   lockfile**, keeping the entry verbatim in the park's `meta.json`; unpark
   moves the folder back and puts the entry back, so the skill is tracked
   again. Other agents' links to it are recorded, removed, and recreated, as
   [data.md](data.md) describes. hashstack's own install record keeps the source, pin and folder, so
   unparking works offline and updates still know the pin. The lockfile edit
   is guarded: hashstack refuses to park a lockfile skill unless the lockfile
   says `version: 3` and the entry has the probed shape.
   *Rejected:* `skills remove -g <name> -y` after the move, the drafts'
   choice. Slice 01's probe showed it deletes **independent same-name
   folders** in other agents' roots (`~/.gemini/skills/<name>` and
   `~/.cursor/skills/<name>` were real folders, not links, and were deleted).
   That is user data loss, so the stop trigger fired and park switched to the
   alternative ([probes](assets/probes.md)).
2. **Where "Show everything upstream" gets its list.** It parses the pinned
   skills CLI's `add <url> -l` output, tested against recorded output from
   five sources. The CLI decides what is installable: it finds 170 skills in
   open-design where the tree has 562 `SKILL.md` files, and those names are
   exactly what `-s` accepts (Stitch's `stitch::generate-design` included).
   `-l` can't be combined with `--json` (probed). *Alternative:* GitHub's
   tree API. Rejected because it lists files the CLI won't install and needs
   rate limits handled.
3. **Presets install through the skills CLI only.** That covers every agent.
   `frontend-design` comes from `anthropics/skills`, `unslop` from its own
   repo. Claude plugins are still listed and managed in the explorer.
   *Alternative:* plugin picks inside presets. Rejected because they reach
   only Claude and need a second install path.
4. **The cutover.** Slice 07 adds the new commands and a `stack` key beside
   the old model, so every consumer can move while tests stay green. Slice 08
   deletes the old model everywhere. This short-lived overlap is removed in
   slice 08 and must never be tagged. *Alternative:* one big slice. Rejected
   because it's unreviewable.
5. **Crash safety.**
   - Config holds the *desired* state and is written first.
   - Apply is a diff, it stops at the first failure, and running it again
     finishes the job.
   - A move falls back to copy, verify, then remove, so one complete copy
     always exists.
   - One writer lock is shared by the CLI and the panel.
   - A profile switch saves the outgoing profile before touching anything.

   *Alternative:* a full transaction journal with compensation steps (the
   risk-first draft). Kept as the escalation path if slice 01's kill tests
   show the simple model loses data.

## Slice graph

```
01 isolation + probes
 └─ 02 manifest ─┬─ 03 selection ───────────────┐
                 ├─ 04 inventory ─┐             │
                 ├─ 05 install + park ─┐        │
                 └─ 06 plugins ────────┴────────┴─ 07 plan/apply/CLI (additive)
                                                      └─ 08 CUTOVER
                                                           ├─ 09 explorer ── 12 update
                                                           ├─ 10 upstream + compare + try
                                                           └─ 11 profiles
```

03, 04, 05 and 06 can run in parallel after 02. 09, 10 and 11 can run in
parallel after 08.

## One owner per concept

This is the shape the code should have as if designed today, not bundles with
categories bolted on.

| Concept | Owner | Rule |
|---|---|---|
| Manifest types and validation; skill identity (`SkillRef`, `SKILL_NAME`, `splitRef`, the CLI's folder rule `folderOf`); what a ref offers (`offerOf`) and every source by id (`allSources`) | `src/manifest.ts` | Pure, no Node imports; nothing else validates `stack/manifest.json` or `stack/connectors.json` |
| Reading the shipped stack files | `src/stack-files.ts` | `loadManifest`, `loadConnectors`; validation stays in `manifest.ts` |
| Selection → desired skills (categories' picks, then connected connectors' offers), who selects each ref, preset detection, conflicts | `src/selection.ts` | Pure, no Node imports: the panel bundles `picksOf`, `displayMode` and `toggle` for its drafts instead of copying them |
| Where each agent reads skills (`USER_ROOTS`, `PROJECT_ROOTS`), and the skills CLI's own root (`CLI_ROOT`) | `src/readers.ts` | Data only; one place to fix when an agent moves |
| What is on disk (skills, owners, readers, cost and its one rounding `tokensOf`, the token bill with each folder's owner, duplicates, drift); skill identity on disk (`ParkKey`, `Scope`, `idOf`); the SKILL.md frontmatter parser (`frontmatter`) | `src/inventory.ts` | Read-only. The token count lives here and replaced `contextBill`. A row's id is its park id |
| Running the skills CLI, its pin, and parsing its output (`rawListing` runs `add -l`, `parseListing` reads it; the maintainer scripts use both) | `src/skills-cli.ts` | Every `npx skills` call goes through it, and every name it passes is checked against `SKILL_NAME` first |
| Upstream list cache; whether a ref may be picked (`isPickable`: offered, or in the cached listing) | `src/upstream.ts` | Keyed by commit, cached forever |
| Park, unpark, delete with backup, restore; what a valid park key is (`isParkKey`, which the config validator also uses) | `src/park.ts` | Never follows a link it doesn't own |
| What hashstack installed | `src/install-record.ts` | The managed set; apply never parks anything outside it unless asked |
| Claude plugins | `src/plugins.ts` | On/off only through `claude plugin`; reads plugin records; never writes Claude's settings |
| The stack read model: one command's read of manifest, connectors, config, install record, park store and disk, and every view derived from it (skill rows, the plan, category cards and their mode titles, previews, the token bill's layers, compare, source listings, what each explorer action would do) | `src/stack-state.ts` | Read-only. A command builds one read and derives from it; `cli.ts` parses, confirms and prints |
| Desired-state config | `src/stack-config.ts` | One file, `version: 2` |
| Project folders and `checkProjectDir` | `src/stack-config.ts` | The only place a project path is accepted; the path reaches the skills CLI only as `cwd` |
| hashstack's own files: `configDir`, reading JSON (`parseJson`), atomic writes (`writeJson`), timestamp ids (`stampId`) | `src/store.ts` | Config, install record, park and backup records, profiles and the upstream cache are written through `writeJson` (a `.part` file and a rename); deploy targets keep their own owner-only writes |
| Writer lock | `src/lock.ts` | Every command that writes skills, config or profiles holds it; the panel reports "busy" |
| Desired vs actual → steps; Try's steps into one project (`planInto`); the folder a skill fills on disk (`recordKey`, `slotKey`); how a step reads (`describe`, `stepText`, `STEP_ORDER`) | `src/plan.ts` | Pure |
| Running steps | `src/apply.ts` | Effects only through the adapters above; holds the writer lock |
| Profiles | `src/profiles.ts` (extended) | Rule files stay as today, plus `stack.json`; config to profile (`stackSnapshot`) and back (`profileConfig`) |
| Panel API | `src/ui.ts` | Still only runs the CLI; new actions are additions under the same token, Host check and CSP. It checks a request's shape; whether a pick is allowed is the CLI's dry run |

The dependency direction is fixed:
`cli.ts → {apply, stack-state} → {plan, adapters} → {selection, inventory} → {manifest, readers}`.

Modules stay flat in `src/`, because `scripts/build.ts` rewrites only
`./name.ts` imports.

## Standing gates (every slice)

- `node --test "tests/*.test.ts"` on Node 22.20, 24 and 26 (CI).
- The panel bundle is fresh: `cd web && npm ci && npm run build && git diff --exit-code -- ../src/ui`.
- Desktop: build `node --no-warnings scripts/build.ts`, then in
  `desktop/tauri` run `cargo build`, `cargo test --locked`, and
  `node --no-warnings test/e2e.ts` (WebKitGTK). That run includes the
  no-CSP-violation check. Also run the gpui tests:
  `cargo test --locked --lib --test model --test cli --test ui`.
- `node scripts/check-pins.ts`.
- **Visual slices:**
  - Take Brave screenshots at 1400 px in dark and light, plus 400 px, using
    the real `hashstack ui` server under a temp HOME. Take Tauri screenshots
    with `SHOTS=`.
  - Run the `screenshot-critique` skill as the **last check** before
    accepting any shot.
  - Where a slice changes an existing screen, use the `compare-screenshots`
    skill against the before shots that the slice saves in `assets/`.
  - Human review is non-blocking: show the shots, wait about five minutes,
    then decide on the evidence and record the call in the decisions log.
- The maintainer's private-name scan over the diff before each commit.
- CI is the arbiter; report any check you couldn't run by name.

## Firewalls

- No secrets stored. A requirement such as Stitch's API key is shown as a
  name and a docs link only; there is no credential form. Deploy targets and
  their secret-reference rules are untouched.
- `src/profiles.ts` `BACKED_UP` stays exactly as is. Skill backups use their
  own folder, `backups/skills/`.
- Rule wiring stays as is: `wireRules`, the markers, `importOf`,
  `checkoutWiredIn`. So do `core/` and `src/agents.ts`' installers.
- The `src/ui.ts` posture: loopback, Host check, launch token, CSP string, no
  CORS, one action at a time. **Never relax `style-src 'self'`; never render
  SKILL.md as HTML.**
- No writes to `~/.claude/settings.json`, `installed_plugins.json` or
  marketplaces. Plugin on/off goes through `claude plugin`. Parking a plugin
  skill moves that skill's folder only.
- No third-party skill content in the repo. Test fixtures are synthetic skills.
- No background daemon. Drift is detected when hashstack runs and fixed on
  apply, and the README says so plainly.
- The CLI keeps zero runtime dependencies.

## Blast radius (for the merge of each slice)

- **What triggers the code:** `stack set/pick/apply`, `profile use`, `update`,
  and park, delete, restore or update from the CLI or panel. `status` and the
  explorer list are read-only.
- **Worst cases:**
  - A wrong park or delete moves or removes a user's own skill. Guarded by the
    managed-set rule, the confirm, the backup-before-delete and restore.
  - A wrong upstream name runs an unexpected install. Guarded by `SKILL_NAME`
    plus membership in the cached listing.
  - A wrong project path writes outside the project. Guarded by
    `checkProjectDir`, and the path is passed only as the working directory.
  - The cutover breaks a consumer (panel, gpui, e2e). Caught by the standing
    gates, and the CLI keeps working either way.

## Known unknowns

These are carried into slices, not open questions:

- **Agents that read `~/.agents/skills`.** Docs disagree for Antigravity, and
  Cursor's docs now redirect to Grok Build. Slice 01 confirmed Gemini CLI by
  probe; Claude Code, Codex, Antigravity and Cursor have no signed-out listing
  command and stay unconfirmed ([probes](assets/probes.md)). The readers table
  shows a confidence mark per agent.
- **Windows parking** (junctions, copies). CI is Ubuntu-only, so this is a
  declared gap until a Windows runner exists.
- **Astryx may rewrite its own installed skill** (it uses `astryx-managed`
  markers). hashstack doesn't track local edits, so this is not an error;
  `skill update` reinstalls at the pin and drops such edits (its confirm says so).

## Decisions log

Every call made during implementation where the spec was silent goes in
[decisions.md](decisions.md), with its verdict.
