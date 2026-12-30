# Panel redesign: feature inventory

This is the first step of the panel redesign. It lists every capability a user can reach today and where each one appears: the CLI (`src/cli.ts`), the web panel (`web/src`, served by `src/ui.ts`, and wrapped unchanged by the Tauri app in `desktop/tauri`), and the gpui window (`desktop/gpui`). It was read from the code on 2026-12-15. The intended behaviour comes from `specs/done/stack/README.md` and `decisions.md`.

**How to read it.** "Panel" names the tab, then the component, then the control. The gap markers below are used word for word, so you can grep for them:

- **CLI only**: there is no panel control for it.
- **panel only**: no single CLI command does the same thing.
- **data exists but not shown**: the CLI's JSON, or the shipped data, has the field, but no view renders it.
- **shown but not actionable**: the panel displays it but offers no action on it.

A dash (–) means the capability is absent from that surface. The gpui window reads only `status --json` (`desktop/gpui/src/model.rs`). The Tauri app adds nothing to the page: it starts `hashstack ui --no-open --exit-with-stdin` and sends https links to the system browser.

Panel tabs: Agents, Stack, Skills, Connectors, Deploy targets. The top bar has Setup and Rewire rules. The sidebar has the token bill and the Profile menu. Most actions open a confirm dialog first; a few run without one (see Gaps, item 5). Every action except marking setup done streams its output into an Activity sheet.

## 1. Agents and rule wiring

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| Detect installed agents (claude, codex, gemini, cursor) | `status`, `doctor`, `init` | Agents tab: one row per found agent, with logo and rule-file path | Header row: agent name and rules state | `status --json` `agents[].found` |
| Rules state per agent (wired / not wired / missing / project-level) | `status --json`, `doctor`, `agents` | Agents tab: status text, plus a "Wire" button when not ok | Header: rules label, coloured when not ok | `agents[].rules` |
| Full agent catalog (3 featured plus 10 more, with blurb and docs link) | `agents [--json]` | Setup, Agents step: featured rows plus a "More agents" collapsible | – | `agents --json`: label, blurb, docs, featured, installed, path. The Agents tab lists only the four rule agents, not the catalog |
| Sign-in status, and the command to sign in | `agents` | Setup: Agents and Ready steps (badge, copyable sign-in command) | – | `agents --json` `signedIn`, `signIn`. **data exists but not shown** in the Agents tab |
| Install an agent with its official installer (claude, codex, agy) | `agents install <a>` | Setup, Agents step: "Install" button with a confirm that shows the installer command | – | Catalog `install` command per OS |
| Wire, or refresh, the core rules in every agent's rule file | `rewire [--yes]` | Top bar "Rewire rules". The Agents tab "Wire" button does the same (it rewires every agent, not just one) | Header "Rewire rules" button | – |
| Write rule files for agents that aren't installed yet, after a fresh backup | `rewire --all --backup` | Setup, Rules step: "Back up and wire" / "Back up and merge" (`rules-merge`) | – | `rules.files[]`: path, exists, own |
| Your own rules found in a rule file: merge them, or split them into profiles | `rewire --all` / `profile split` | Setup, Rules step: radio "Merge" or "Separate profiles" (shown only when a file has your own rules and no profile is active) | – | `rules.files[].own`, `rules.profiles.active` |
| Overlay rules file (personal rules that updates never touch) | `init` creates the folder; you edit `~/.config/hashstack/overlay/AGENTS.md` by hand; `doctor` prints its path | Only its byte count, as the "Your overlay" layer in the sidebar bill | Its bytes, as a layer | **CLI only** (editing happens outside both). The overlay path is in `status --json` `core.overlay`: **data exists but not shown** |
| View the core rules text | – (it is a file in the repo) | – | – | `core.bytes` only |
| Cursor's project-level rules note | `rewire` prints a note | Agents tab: "Rules live in each project" | "project rules only" | – |

## 2. Categories, presets and picks (Stack tab)

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| List categories with their current mode (preset title, Custom or Off) | `stack [--json]`, `status` | Stack tab: one CategoryCard each; the tab count shows on/total | Stack section: one row each, with a mode label | `stack.categories[]`: mode, modeTitle |
| Category title and description | `stack --json` | Card header | Row title and description | Manifest `categories.*.title/description` |
| Category question ("Do you…?") | `init` prompt | Setup, Categories step only | – | `categories[].question`. **data exists but not shown** on Stack cards |
| Coming-soon category (none ships today) | `stack` prints "coming soon"; `set` refuses | Card with a "Coming soon" badge and its description, no controls | Label "Coming soon", no button | `comingSoon` |
| Choose a preset, or Off | `stack set <c> <preset\|off>` | Card: preset select, then Apply (CLI dry-run preview in a confirm), with Reset | Only the recommended preset on, or Off ("Turn on" / "Turn off") | `presets[]`: id, title, recommended |
| Recommended preset marker | `init` uses it; `compare` prints "(recommended)" | Select option suffix and a "Recommended" badge | It decides what the switch turns on | `presets[].recommended` |
| Tick or untick single skills (Custom) | `stack pick <c> <ref>… --add [<ref>… --drop]` | Card: a checkbox per skill, grouped by source. Ticking drafts Custom, then Apply | – (decision: gpui has no checklist) | `sources[].skills[]`: ref, name, dir, state. The server takes up to 64 refs per call |
| Skill count of the draft ("Custom: 3 skills") | – | Card, under the select | "N of M skills installed" | `picks`. **panel only** |
| Per-skill install state on the card (Installed / Parked / Not managed) | `stack` plan lines | Card: StateChip per skill | Counts only | `skills[].state`. "Not managed" is **shown but not actionable** (see `stack adopt`, section 3) |
| Source credit, licence and pinned commit | `compare`, `sources` | Card: SourceGroup header line (credit link, licence, short ref) | – | `sources[]`: credit, licence, ref |
| Per-skill licence when it differs from the source's | `compare` | Card, beside the skill name | – | `skills[].licence` |
| Source requirements ("Needs: Python 3 on PATH", with a docs link) | `compare` prints "needs" | Card: a Needs list per source; Compare: Needs row (no docs link) | – | `sources[].requires[]`: label, docs. Nothing checks whether a need is met: **shown but not actionable** |
| Preset review note and date ("About this preset") | `compare` prints "checked <date> at <commits>: <note>" | Card collapsible (note and date); Compare row (date, commits, note) | – | `presets[].check`: date, commits, note. The card omits `commits`: **data exists but not shown** |
| Manual (by-hand) source: note, install-guide link, copy link | `stack`/`compare` print "+ by hand" | Card: ManualSource box, badge "By hand, in this preset" when selected | – | Manual source: url, note, credit, licence, requires |
| "Listed" (not installable) entries | `compare` prints "listed, not installable" | Card: muted "Listed" line; Compare: ListedNote | – | `categories[].listed[]` |
| Same-folder pairs ("ticking one unticks the other") | `stack pick` enforces it; plan warnings | Card warning callout (text only; no skill row is marked) | – | `categories[].pairs[]`: refs, why |
| Curated conflicts and same-name warnings among picks | `stack`, `stack set/pick` previews, `compare` | Card callout (filtered to this card's refs); Apply confirm warnings; Compare row "With your picks" | – | `stack.conflicts[]`. The panel type drops `kind` and `plugin`. See Gaps, item 4 |
| Pending steps (the disk doesn't match the saved choices) | `stack apply [--dry-run [--json]]` | Stack tab: callout "N steps would make the disk match…" with "Apply now" (preview first) | – | `stack.plan` (preview) |
| Notices (old config, broken parks, missing project folders, ignored choices) | `stack`, `status` print "note:" | Stack tab callout | – | `stack.notices[]` |
| Dry run of any change as JSON | `--dry-run --json` on stack set/pick/apply, try, connect, disconnect, profile use | Every Apply confirm renders it (PlanBody: Install / Park / Unpark / Swap / Claude plugin / By hand, plus warnings) | – | Preview: ops, steps, order, warnings, notices |
| A Custom pick from a source outside the category | `stack pick` accepts any offered ref | The card adds that source's group | – | cardSource includes any source a pick reaches into |
| Select all or deselect all, per source or per category | – (but `stack pick` takes many refs) | – | – | See Gaps, item 2 |

## 3. Individual skills and the explorer (Skills tab)

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| List every skill any agent can see (home and project folders, plugin skills included) | `skills [--json]` | Skills tab table: Name, Owner, Read by, Tokens, State | – | `skills --json` SkillRow |
| Skill description (from SKILL.md frontmatter) | `skills --json` only (the text output omits it) | Skills tab: row subtitle (truncated) and sheet header | – | `SkillRow.description`. Absent from Stack cards: **data exists but not shown** there (Gaps, item 1) |
| Search names and descriptions | – | Skills tab search box | – | name, description. **panel only** |
| Filter by agent | `skills --agent <a>` | "All agents" select | – | `readers[]` |
| Filter by owner (category, connector, plugin, not picked, yours) | `skills --owner <o>` | "All owners" select | – | `owner.kind` |
| Filter by state (active, parked, came back, broken link) | `skills --parked` (parked only) | "All states" select | – | `state`. Filtering on drifted or missing is **panel only** |
| Filter to duplicates or near-duplicates | `skills --dupes` | "Duplicates only" checkbox | – | `duplicates[]`, `near[]` |
| Filter to updates available | `skills --behind` | "Update available" checkbox | – | `behind` |
| Filter by folder (home only, or one project) | – | Folder select | – | `where.scope`. **panel only** |
| Sort the table (for example by tokens) | – | – | – | `tokens` is per row; there is no sort control anywhere |
| Which agents read a skill, with confidence (documented / probed / unconfirmed) | `skills` "read by" | Read by column (logos; unconfirmed ones faded); sheet fact "Read by" | – | `readers[].confidence` (`src/readers.ts`) |
| Always-on token cost per skill | `skills` (first column), `doctor` (bytes) | Tokens column; sheet "Tokens" fact | – | `tokens` |
| Where it lives (path and link target) and its scope | `skills` | Sheet facts "Where" and "Scope"; row "In <project>" | – | `where` |
| Owner detail: category title, connector, plugin id and version | `skills` | Owner column; sheet "Owner" fact | – | `owner`; plugin version from `plugin list` |
| Source, pin and licence for a managed skill | `skills` | Sheet "Source" fact (ref, credit, licence, pin) | – | owner `ref` mapped to its card source |
| Read the full SKILL.md | `skills show <id> [--json]` (live skills only, 256 KB cap) | Skill sheet: "SKILL.md" reader (plain-text `<pre>`) | – | `/api/skill?id=`. Parked and broken skills are refused. See Gaps, item 1 |
| Duplicates and near-duplicates, cross-linked | `skills` flags "[duplicate, near-duplicate]" | Row hints "Duplicate in .x" and "Similar"; sheet "Duplicates" list (clickable, with similarity %) | – | `duplicates[]` ids, `near[]`: id, score |
| Skill id (also its park id) | `skills --json` | Sheet "Id" fact | – | `id` |
| Add a project folder whose skills are listed too | `projects add <folder>` | Skills tab: path input with "Add folder" | – | `status --json` `projects[]` |
| List project folders | `projects` | Only as entries in the Folder filter and Try's recent folders | – | `projects[]` |
| Remove a project folder | – | – | – | No command exists |
| Adopt an unmanaged skill so hashstack manages it | `stack adopt <id>` | – (the card's "Not managed" chip has no action) | – | Lockfile entry plus a manifest offer. **CLI only** |
| Total skill count | – | Skills tab count; "N of M skills" under the table | – | **panel only** |

## 4. Parking, deleting and restoring

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| Park one skill (move it where no agent reads it) | `park <id\|root:folder>` | Skill sheet "Park" button (confirm says when parking unticks a category pick, making it Custom) | – | `parkRefused` (plugin skills) disables the button and explains why |
| Park by turning off a pick | `stack pick … --drop` / `stack set … off` | Stack card: untick, then Apply. The plan's Park steps show in the confirm | Category "Turn off" | The plan |
| Unpark | `unpark <id>` | Skill sheet "Unpark" button (confirm warns when no category picks it) | – | Park store |
| Unpark by ticking again | `stack pick … --add` | Stack card: tick a "Parked" skill, then Apply | Category "Turn on" | – |
| Unpark a skill parked by hand while its pick is still ticked | `unpark <id>` | Skills tab only; the card's "Parked" chip is **shown but not actionable** | – | Plan warning "is selected, and also parked outside categories; it stays parked" |
| List parked and deleted skills, with ids | `park` (no id) | Parked: Skills tab State filter. Deleted: Skills tab "Deleted skills" list | – | Park store; `status --json` `deleted[]`: id, origin, deletedAt |
| Delete a skill, keeping a backup | `delete <id>` | Skill sheet "Delete" (destructive confirm) | – | `deleteRefused` (picked, or brought by a connector) disables it, with the reason |
| Restore a deleted skill | `restore <skill-backup-id>` | Skills tab "Deleted skills" list: "Restore" button | – | `deleted[]` |
| Drift: a plugin update brought back a skill you parked | `skill update` re-parks it; `stack apply` re-parks it | Skills tab banner per plugin: "Park again" / "Keep it" | – | `state: "drifted"` |
| Read a parked skill's SKILL.md | – (`skills show` refuses parked skills) | Sheet: "Parked: unpark it to read it" | – | The file exists in the park store: **data exists but not shown** |
| Full park slot or interrupted swap warnings | Plan output | Apply confirm warnings | – | `plan.ts` warnings (they name the park id to delete) |

## 5. Claude plugins

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| List installed Claude plugins (id, version, on/off/unknown) | `plugin list [--json]` | Skills tab: "Claude plugins" list | – | `plugin list --json` |
| Turn a plugin on or off (through `claude plugin enable/disable`, remembered in config) | `plugin on\|off <id>` | Switch in the plugins list and in a plugin skill's sheet | – | `enabled`; the switch is disabled when the state is unknown |
| Plugin skills listed and parked individually | `skills --owner plugin`, `park <id>` | Skills tab rows (Owner: plugin name); sheet Park | – | `owner.plugin`, `parkRefused` |
| Why a whole plugin's skills can't be parked | `plugin list --json` `parkRefused`; `skills` prints it per skill | Per skill in the sheet only; the plugins list ignores it | – | `PluginListed.parkRefused`: **data exists but not shown** in the plugins list |
| Update a plugin | `skill update <plugin-skill-id>` (runs `claude plugin update`, then re-parks drift) | Sheet of any of its skills: "Update plugin" | – | `update: "plugin"`. The plugins list has no update button |
| Curated conflict with a plugin (the frontend-design plugin vs the anthropic-skills skill) | `stack`, previews and `compare` (these ask Claude) | Apply confirm warnings; Compare "With your picks". Never on the card (see Gaps, item 4) | – | Manifest `conflicts[].plugin` |
| Plugin skills in the token bill | – (left out by decision) | – | – | Decision "Needs your call": the bill reads low |
| Plugin switches saved in profiles | `profile save/use` | Profile switch preview: "enables/disables N plugins" | – | Profile `stack.json` plugins |

## 6. Connectors

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| List connectors: title, description, on/off | `connectors` | Connectors tab: one row each; tab count on/total | Connectors section rows | `status --json` `connectors[]` |
| Connector question | – | – | – | `connectors[].question`: **data exists but not shown** anywhere |
| Connect a skills-cli connector (installs its skills) | `connect <c> [--dry-run [--json]]` | Switch, with a fixed-text confirm | "Connect" | The server supports a preview for connect, but the panel never requests one, so the confirm doesn't show the plan steps |
| Disconnect (parks its skills) | `disconnect <c>` | Switch | "Disconnect" | – |
| Mark a manual connector as connected | `connect <c>` | Switch "Mark as connected" | "Mark as connected" | Manual source note and url |
| What it installs: skills, with their state, pin, credit, licence | `connectors` (description only) | Collapsible "What it installs": badge per skill, "N of M installed" | "N of M skills installed" | `source.skills[]` (no descriptions or tokens) |
| How to install a manual connector | – | Collapsible "How to install": credit and note | Confirm text points to its README | `source.note`, `url` |
| Show everything upstream for a connector's source | – | – (`/api/upstream` accepts category sources only) | – | – |
| Jump to a connector from the token bill | – | Sidebar layer name click | – | `layers[].name`. **panel only** |

## 7. Profiles and backups

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| List profiles; show the active one; show shipped examples (Minimal) | `profile [list]` | Sidebar Profile menu: active name, a Switch list, examples tagged "Example" | – | `rules.profiles`: active, list[].agents, examples |
| Which agents' rule files a profile holds | `profile list` | Tooltip on the menu item | – | `list[].agents` |
| Switch profile (swap rule files, re-apply stack, release hand parks) | `profile use <n> [--dry-run [--json]]` | Menu item, then a confirm with a one-line summary and the plan | – | Preview with warnings and notices |
| Save the current setup as a profile (makes it active) | `profile save <n>` | "Save current as profile" (asks for a name) | – | – |
| New profile from the current setup without activating it | `profile new <n>` | – | – | **CLI only** |
| New empty profile | `profile new <n> --empty` | "New empty profile" | – | – |
| Remove a profile | `profile remove <n>` | "Remove a profile" submenu (not the active one) | – | – |
| Split your rules and hashstack's into two profiles | `profile split` | Setup, Rules step "Separate profiles" | – | – |
| What a profile contains (categories, parks, plugins) | – | – (only the switch preview's diff) | – | No `profile show` |
| Back up rule and settings files now | `backup` | Profile menu "Back up now (last N files)" | – | `rules.backups[]` |
| List rule-file backups | `backup list` | Only the latest, as "Backed up <date>" under the profile name | – | `rules.backups[]` (full list): **data exists but not shown** |
| Restore a rule-file backup | `restore <id>` | – | – | **CLI only** |

## 8. Upstream, Compare and Try

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| Each source's curated skills and pin | `sources [<id>] [--json]` | Card SourceGroups show the curated skills | – | Plain `sources` (without `--all`) is **CLI only** |
| Every skill a source has at its pin (fetched once, cached by commit) | `sources <id> --all [--json]` (prints descriptions, `*` marks curated ones) | Card link "Show everything upstream": UpstreamList with filter, checkbox, two-line description; loading and error states | – | `~/.cache/hashstack/upstream/<repo>@<sha>.json`: name, description (curated ones included) |
| Pick a non-curated upstream skill | `stack pick … --add` (valid if it is in the cached listing) | UpstreamList checkbox; the card then shows it with an "Upstream" badge | – | `skills[].curated: false` |
| Compare a category's presets side by side | `compare <c> [presets…] [--json]` | Card "Compare presets" opens CompareDialog: rows Skills, Always-on cost, Needs, Licence and credit, Checked, Note, With your picks. A table at desktop width, cards when narrow | – | `compare --json`. The server accepts a presets subset; the panel always sends all presets |
| Per-skill token cost inside a preset | `compare --json` only | Compare shows only the preset total ("~N tokens, plus K not on disk") | – | `presets[].skills[].tokens`: **data exists but not shown** |
| Use a preset from Compare | `stack set` | Compare "Use this", then the card's Apply flow | – | – |
| Try a preset in one project only | `try <c> <preset> --project <dir>` | Compare "Try in a project…" opens TryDialog (path input, five recent folders, "Show the steps", then confirm) | – | Project folders |
| Try single skills in one project | `try <c> <ref…> --project <dir>` | – (the server accepts `picks`; no panel control sends them) | – | **CLI only** |
| See and remove trial installs | `skills` (project scope) | Skills tab Folder filter; park or delete from the sheet | – | Project install record. A trial skill can't be updated |

## 9. Updates and pins

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| Update hashstack (git pull, rewire, apply categories, count skills behind) | `update` | – | – | **CLI only** |
| See which skills are behind the manifest's pin | `skills --behind`; `update` prints a count | Skills tab "Update available" filter, row chip, sheet "Version" fact (installed vs pin) | – | `behind`: have, pin. The Stack card doesn't flag behind skills: **data exists but not shown** there |
| Update one managed skill to its pin (a parked one stays parked) | `skill update <id>` | Sheet "Update" (confirm says local edits are lost) | – | `update: "pin"` |
| Update your own lock-tracked skill (unpinned, through `skills update`) | `skill update <id>` | Sheet "Update"; "Upstream" fact | – | `update: "unpinned"`, `tracked.source` |
| Upstream unknown for your own skill | `skill update` refuses | Sheet "Upstream unknown" | – | – |
| Update all behind skills at once | – | – | – | No bulk command |
| Pin per source | `sources`, `compare` | Card source line (short ref, full ref on hover); sheet Source fact | – | `sources[].ref` |

## 10. Deploy targets

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| List targets | `deploy list` | Deploy targets tab table: Target (name, kind), Where (user@host:port, url), Secrets come from | Text: "Deploy targets are edited in the web panel" | `status --json` `deploy[]` |
| Show one target as agents read it | `deploy show <n>` | – (notes appear only in the edit dialog) | – | **CLI only**; the rendered `DEPLOY.md` is never shown |
| Add a target | `deploy add <n> --kind --host --user --port --url --notes --secret K=REF…` | "Add target" opens TargetDialog with fields and secret rows (name, where it lives: env / GitHub secret / keychain / key file, value; add and remove rows). "Save target" runs at once, with no separate confirm | – | `deployRules`: the server sends the CLI's regexes so the page checks input before sending |
| Edit a target | `deploy add <n> … --replace` (or merge without it) | Pencil icon opens the same dialog, name read-only (always replaces) | – | Merge without `--replace` is **CLI only** |
| Remove a target | `deploy remove <n>` | Trash icon, with a confirm | – | – |
| Refuse pasted secrets | `checkProfile` | Client-side check with the same rules, then the server's check | – | LOOKS_SECRET, REF_KINDS |
| Add the DEPLOY.md pointer line to the overlay and rewire | `deploy add` asks | Runs without asking, because the panel passes `--yes`; it appears only in the Activity log | – | Overlay text |
| Where secrets go (guidance) | `secrets` | Deploy tab hint text only | – | **CLI only** |

## 11. Setup and first run

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| Guided first run | `init` (interactive: wire rules, a yes/no per category's recommended preset, a connector mention) | Setup overlay with four steps: Agents, Rules, Categories, Ready; "Skip setup" | – | `status --json` `setup.done` |
| Opens by itself on first run | – | Opens when `setup.done` is false | – | `setup.done` is derived from the setup flag, any category on, any connector, or any wired agent. **panel only** |
| Reopen setup | `init` | Top bar "Setup" button | – | – |
| Mark setup done | `init --done` | Finish or skip runs `setup-done` directly, with no Activity output | – | Config `setupDone` |
| Turn on categories at their recommended preset | `init` | Categories step: one checkbox card per category, with question and preset size, then "Turn on N categories" (runs `stack set` once per category, with no confirm and no plan preview) | Category "Turn on" | `presets[].recommended` |
| Readiness summary | – | Ready step: per agent installed / signed in / rules; categories on | – | `agents --json`, `stack`. **panel only** |
| Connectors during first run | `init` lists them | – (not a setup step) | – | **CLI only** |

## 12. Status and the token bill

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| Total always-on tokens | `status` ("context bill") | Sidebar "Loaded into every session": the total | Stack column total | `layers[]` bytes; `tokens = bytes/4` |
| The bill by layer (core, overlay, each category, each connector, your own skills) | `status` (top 5 skills only) | Sidebar bar and list, with per-layer tokens and skill counts | Stack column, one bar per layer | `layers[]`: kind, name, label, bytes, skills |
| Jump from a layer to its card | – | Click a category or connector name | – | **panel only** |
| What's counted (an explainer) | – | Sidebar "What's counted" collapsible | Explainer text | Plugin skills, MCP servers and the rest of the rule files aren't counted. Not in the CLI |
| Per-skill bill | `doctor` (all), `status` (top 5) | Skills tab Tokens column (no sort) | – | `status --json` `skills[]`: name, bytes. The panel never reads it (it uses `skills --json`): **data exists but not shown** |
| Connected connectors and category modes as text | `status` | Tab counts (Agents wired/found, Stack on/released, Skills, Connectors on/total, Deploy) | – | – |
| Machine-readable state | `status --json` | Read by the panel and by gpui | Read | – |

## 13. Doctor, secrets and the rest

| Capability | CLI | Panel | gpui | Data it shows or needs |
|---|---|---|---|---|
| Health checks: agents and rules, skills lockfile present, overlay, full bill | `doctor` | – | – | **CLI only** |
| Secrets guidance | `secrets` | – | – | **CLI only** |
| Open the local control panel | `ui [--port N] [--no-open] [--exit-with-stdin]` | – (it is the panel) | – | Loopback only, with a launch token, Host check and CSP |
| Desktop window around the panel | – | Tauri app (same page) | gpui app (its own reduced view) | – |
| Streamed action output | Terminal | Activity sheet (title, the command, the log, exit status); stays open behind the page | Bottom output pane with "Close" | NDJSON from `/api/action` |
| One action at a time | Writer lock (`writer.lock`) | The server returns 409 "another action is running"; controls are disabled while one runs | Buttons are disabled while busy | – |
| Remembered tab | – | localStorage `hashstack.tab` | – | **panel only** |
| Confirm before a change | `[y/N]`, or `--yes` | ConfirmDialog for most actions. Exceptions: "Back up now", deploy save, Setup's rules buttons, Setup's "Turn on N categories", and setup-done | Bottom confirm with Cancel | – |
| Error when the state can't be read | Exit code | Fatal banner (or "open the link that hashstack ui printed") | "Couldn't read your stack" | – |
| Refresh state | Re-run the command | Reloads automatically after every action; no manual refresh | Reloads after an action | – |

## Shipped data, for reference

**Categories** (`stack/manifest.json`). Every preset has a `check` dated 2026-12-15 (ci-optimization, thesis-skills and convert-pdfs-to-markdown: 2026-12-18), with commits and a note.

| Category | Presets (pick count; * recommended) | Other |
|---|---|---|
| Design | frontend-design + unslop* (2); Open Design (standalone subset) (2); Astryx (1); UI UX Pro Max (1); Stitch (6) | One "Listed" entry: Open Design app |
| Coding workflow | dzhng/skills workflow* (11) | app-stack (1), in no preset |
| Hardware / PCB | kicad-happy* (6); Wokwi simulation (4); kicad-happy + Wokwi + board debugger (10, plus the manual source embedded-debugger-mcp) | – |
| Academic / thesis | thesis-skills* (6) | – |
| Documents | convert-pdfs-to-markdown* (1) | – |
| Web scraping & data | Scrapling* (1) | – |
| Release & deploy | ci-optimization* (1) | windows-runners (1), in no preset |

**Sources.** Offers carry only `name`, and optionally `licence` and `credit`. The manifest has **no per-skill description, token estimate, or per-skill review note**.

| Source | Licence | Offers | Needs |
|---|---|---|---|
| anthropic-skills | Apache-2.0 (per skill) | 1 | – |
| unslop | CC-BY-4.0 | 1 | – |
| open-design | Apache-2.0 | 3 | – |
| astryx | MIT | 1 | The Astryx CLI (hashstack installs it: [../requirement-installs.md](../requirement-installs.md)) |
| ui-ux-pro-max | MIT | 4 | Python 3 on PATH |
| stitch | Apache-2.0 | 6 | Stitch MCP server and API key |
| dzhng-skills | MIT | 11 | – |
| kicad-happy | MIT | 11 | – |
| wokwi | MIT | 4 | wokwi-cli 0.29+ and WOKWI_CLI_TOKEN |
| embedded-debugger-mcp (manual) | MIT | – | – |
| thesis-skills | MIT | 6 | – |
| convert-pdfs-to-markdown | MIT | 1 | Python 3.10+; uv, for uvx |
| scrapling | BSD-3-Clause | 1 | Python 3.10 or newer; the Scrapling CLI (hashstack installs it: [../requirement-installs.md](../requirement-installs.md)) |
| ci-optimization | MIT | 1 | – |
| hashstack | MIT | 1 | – |
| app-stack | MIT | 1 | – |

**Conflicts.** There is exactly one. It is a plugin conflict between `anthropic-skills:frontend-design` and the Claude plugin `frontend-design@claude-plugins-official`, because Claude would load the skill twice. No two offered skills in one category share a folder.

**Connectors** (`stack/connectors.json`). Each has a title, description, question and source.

| Connector | Kind |
|---|---|
| Android Agent Lab | skills-cli, 2 skills |
| themespace | manual |
| AgenticDriver | manual |

**Profiles** (`stack/profiles/`). Minimal turns every category and connector off and releases hand parks.

## Gaps and candidate features

### 1. A skill's short description and its full SKILL.md, from the Stack tab

- **Where descriptions live.** They come from SKILL.md frontmatter and appear in only two places:
  - `skills --json` (`SkillRow.description`), for skills already on disk (live or drifted; a parked row's description is empty).
  - The upstream listing cache, from `sources <id> --all`. The cache holds a description for every skill at the pin, curated ones included; for example, the cached ui-ux-pro-max listing has its curated skill's description.
- **The manifest has none.** Its offers carry only name, licence and credit, so the assumption that the manifest has descriptions is wrong.
- **Stack cards show none.** `CardSkill` has no description field, so a card shows only the skill name, even for installed skills whose description `skills --json` already has. **data exists but not shown**
- **Curated descriptions are fetched but hidden.** UpstreamList drops every name the curated checklist already shows, so the descriptions it fetches for curated skills are never rendered. Only non-curated upstream skills show a description. **data exists but not shown**
- **Before install, a description is the only text available.** The cache keeps upstream names and descriptions only, never skill bodies. No command reads a skill's full SKILL.md before it is installed globally; the only workaround is Try into a project, then the explorer.
- **A card can't open the reader.** The explorer's reader sheet needs a live row id (the park id). `CardSkill` carries ref, name and dir but no id, and StackPanel doesn't receive the explorer's `skills` data. A join key already exists: a SkillRow's `owner.ref` (for category picks and managed-unselected skills) equals the card's `ref`. Nothing uses it today.
- **Parked and absent skills are unreadable.** `skills show` refuses parked skills, even though the folder sits in the park store. Absent skills have no file.
- Candidates:
  - An inline description on each card skill: from `skills --json` when installed, otherwise from the cached listing.
  - Click a card skill to open the same sheet the explorer uses.
  - Read a parked skill's SKILL.md from the park store.

### 2. Select all and deselect all, per source or per category

- Nothing offers this today: not the Stack card, not UpstreamList, not Setup.
- The pieces already exist:
  - `stack pick` takes many refs with `--add` and `--drop` in one call.
  - The server's `stack-pick` accepts up to 64 refs per side.
  - `toggle` in `src/selection.ts` already handles same-folder pairs one ref at a time.
- **The risk is same-folder pairs.** A "select all" that ticks both members of a pair leaves one unticked (drops run first, adds in order). The UI would need to say which one was kept.
- **Deselect all for a category is already "Off"** in the preset select. Deselect all for one source has no control.
- **Large sources** (open-design lists about 170 skills upstream) would exceed the 64-ref cap in a single action.

### 3. Enable and disable (park and unpark) from the Stack card

- **The card's only route is a two-step draft.** Untick, then Apply, parks a managed pick. Tick, then Apply, unparks it or installs it. Both go through the plan preview.
- **Direct Park and Unpark buttons exist only in the Skills tab sheet.** Its parks keep categories consistent: parking a pick unticks it and the category becomes Custom.
- **Hand-park dead end.** A skill parked by hand while still ticked shows "Parked" on the card. Unticking and ticking again doesn't release it, and the plan warns "it stays parked". Only the Skills tab Unpark fixes it. **shown but not actionable**
- **Off-card skills.** Your own skills, plugin skills and connector skills never appear on a category card, so the Skills tab, or the Connectors switch, is the only place to turn them off.
- **Not managed.** The "Not managed" chip (a same-named folder blocks the install) has no action. `stack adopt` is **CLI only**.

### 4. Conflict indicators

- **Curated manifest conflicts** (`conflicts[]`, including `plugin`):
  - Computed in `resolve` (`src/selection.ts`). A plugin conflict warns only when Claude reports that plugin on.
  - `status --json` reads the stack without asking Claude (`state()` calls `stackRead(cfg)` with no plugin port). So the only shipped conflict, a plugin one, never reaches `stack.conflicts` or the card callout.
  - It does appear in `hashstack stack`, in the Apply confirm (stack set/pick dry runs ask Claude), and in Compare's "With your picks".
  - **data exists but not shown** on the card until Apply.
- **Callout lacks detail.** The card callout shows only the `why` text: it names no skill and doesn't mark a row. The panel's type drops the `kind` and `plugin` fields.
- **Same-folder pairs** (`categories[].pairs`, from `sameName` over offered skills):
  - No shipped category has one today (a `folderOf` check over each category's offers found none), so the callout path is dormant.
  - When a pair exists, the card callout shows it all the time, whatever is picked.
  - The resolver also adds a same-name warning when two desired picks share a folder.
  - No pair badge sits on the skill rows themselves.
- **Duplicates and near-duplicates on disk** (`scan`, Jaccard of description word pairs at 0.5 or above, `NEAR` in `src/inventory.ts`):
  - Shown only in the Skills tab (row hint, filter, sheet list) and by `skills --dupes`.
  - Never on Stack cards, and never before install. The upstream descriptions could feed the same similarity check, but nothing computes it there.
- **Clashes with plugin skills.** A plugin skill named like an installed skill shows up as a same-name duplicate in the explorer, because plugin rows are listed there. The card shows nothing.
- **Install blocked by an existing folder** ("not installing over it", "belongs to the parked skill…", full park slot):
  - These are plan warnings, visible only in the Apply confirm and the pending-steps callout.
  - The card shows a "Not managed" chip for the unmanaged case only.

### 5. Other gaps

- **Token cost before install.** Costs are known only on disk.
  - Cards show no per-skill tokens, even for installed skills.
  - Compare shows preset totals, not its per-skill `tokens`. **data exists but not shown**
  - A pre-install estimate could come from the cached description length, but nothing computes one.
- **Requirements status.** `requires` is labels and docs links. Nothing checks whether Python, a CLI or an API key is present. **shown but not actionable**
- **Licence.**
  - Shown per source on cards, and per skill when it differs.
  - Upstream (non-curated) skills show no licence line and inherit the source's.
  - The explorer sheet shows licence only for managed skills.
- **"Last reviewed."**
  - Review notes exist only per preset (`check`). The card shows the date and note but not the commits.
  - No per-skill review data exists.
  - Compare shows commits, but nothing says whether a source's current pin still equals the commit that was checked.
- **Category and connector questions.** These help someone decide. They appear only in Setup (categories) or nowhere at all (connectors). **data exists but not shown**
- **Connectors.**
  - No plan preview before connect or disconnect, although the API supports one.
  - No skill descriptions or tokens.
  - No "show everything upstream".
- **Agents tab.**
  - No sign-in state and no install, both of which exist in Setup and in `agents --json`.
  - The per-agent "Wire" button rewires every agent.
- **Rule files.**
  - The overlay can't be viewed or edited.
  - The core text can't be viewed.
  - Rule-file backups can't be listed or restored (**CLI only**).
  - There is no `profile show`, so you can't see what a profile holds before switching, other than the preview diff.
- **Project folders** can be added but not removed, from both the CLI and the panel. Try supports single skills only in the CLI.
- **Updates.**
  - `hashstack update` and a bulk "update all behind" exist nowhere in the panel; the bulk one doesn't exist in the CLI either.
  - The Stack card doesn't flag skills that are behind.
- **Plugins list.** It ignores its own `parkRefused`, and has no update button (update goes through a plugin skill's sheet).
- **Bill accuracy.** The token bill leaves out Claude plugin skills (an open decision). The sidebar says so, but the plugins list doesn't show plugin skill costs either.
- **gpui coverage.** gpui shows only:
  - agents and their rules state, with Rewire rules
  - the token bill layers
  - category on/off at the recommended preset
  - connector connect/disconnect

  It has no explorer, profiles, Compare, upstream list, deploy editing, setup, or per-skill view.
- **Unasked side effect.** Saving a deploy target in the panel adds the DEPLOY.md pointer line to the overlay and rewires without asking, because the panel passes `--yes`. Only the Activity log shows it.
- **Actions without a confirm.** The panel's "every action asks first" rule has exceptions:
  - "Back up now"
  - deploy save
  - Setup's "Back up and wire/merge" and "make profiles"
  - Setup's "Turn on N categories", which installs skills with neither a confirm nor a plan preview
  - setup-done, which also skips the Activity sheet
- **Table controls.** The explorer has no sort, no bulk select, and no column for scope or source.

## Gap ownership

Added with the spec on 2026-12-15. Every line above that carries a gap
marker (46 lines, the legend excluded; line 28 carries two markers), with
the slice that closes it or "not doing" and why, plus one unmarked
candidate decided when the spec was revised (select all per category). Line numbers are this
file's as written; the status column names the test that proves each one:
`name` is `tests/name.test.ts`, `ui_*` and `ui.rs` are in `desktop/gpui/tests/`,
"parity" is a case of `tests/panel-parity.test.ts`, and "Tauri e2e" is
`desktop/tauri/test/e2e.ts`. Slice files are in [slices/](slices/); decisions in
[decisions.md](decisions.md).

| Line | Capability | Marker | Owner | Status |
|---|---|---|---|---|
| 23 | Sign-in status in the Agents tab | data exists but not shown | W6a, G4a | done: `ui_agents` every_agent_is_listed_once; Tauri e2e (Agents and rules) |
| 28 | Overlay (Your personal rules): editing | CLI only | not doing: editing stays in the user's editor (D8) | decided |
| 28 | Overlay path | data exists but not shown | W6a (view-only text and path), G4a | done: `ui` /api/rules runs rules show; `ui_agents` rules_text_comes_from_rules_show |
| 38 | Category question on cards | data exists but not shown | W2 (the page opens with it), G2a | done: `stack-cli` stack --json carries each card; Tauri e2e (Academic page) |
| 43 | Skill count of the draft | panel only | 06 (`PresetView` counts and tokens in `status --json`), W2 | done: `stack-cli` a card skill, its preset and compare --json report the same tokens |
| 44 | "Not managed" chip | shown but not actionable | W4a ("Let hashstack look after it" = `stack manage`), G3a | done: `describe` Let hashstack look after it is offered only where stack manage would take it; parity `stack-manage` |
| 47 | Source requirements | shown but not actionable | 07b (needs met), W2 needs line | done: `needs` (all); `ui.rs` the_needs_line_reads_health_needs |
| 48 | Preset review commits | data exists but not shown | W4a (tested version), 07a (`testedVersionMoved`) | done: `health` a moved tested version is info with no fix; `stack-cli` stack --json carries each card |
| 64 | Skill description on cards | data exists but not shown | 06, W2 | done: `describe` a summary for another commit is not shown; Tauri e2e (descriptions fill in) |
| 65 | Search names and descriptions | panel only | 08 (`skills --search`) | done: `ui` /api/skills?search= returns what skills --search returns; `ui_skills` search_calls_skills_search |
| 68 | Filter by state | panel only | 02 (`skills --state`, D36), W4b through `/api/skills` (08) | done: `ui` /api/skills with sort, state and scope; `ui_skills` filters_and_sort_call_skills_with_the_flags |
| 71 | Filter by folder | panel only | 08 (`skills --scope`) | done: as line 68 |
| 84 | Adopt (Let hashstack look after it) | CLI only | 02 (renamed `stack manage`), W4a | done: parity `stack-manage` |
| 85 | Total skill count | panel only | not doing: a count is not a capability; `skills` lists every row (D29) | decided |
| 95 | Enable a skill disabled by hand while chosen | shown but not actionable | 04 (`disk` intent), W2; 07c (`disabledByHand` on Home, D39), W1b | done: `health` a chosen skill disabled by hand is one item whose fix is a disk intent |
| 100 | Read a disabled skill's SKILL.md | data exists but not shown | 06 | done: `describe` a disabled skill's text is read from the store |
| 110 | Why a plugin's skills can't be disabled one by one | data exists but not shown | W4c, G3c | done: `explorer` why a plugin skill can't be disabled; `ui_plugins` with_claude_silent_no_plugin_can_be_switched |
| 121 | Connector question | data exists but not shown | W4c, G3c | done: `ui_plugins` a_connector_switch_adds_a_connector_intent |
| 128 | Jump to a connector from the bill | panel only | not doing in the CLI: navigation has no CLI meaning (D29); the panel keeps it on Home (W1b) | decided |
| 138 | New profile without activating | CLI only | W6b, G4b | done: parity `profile-new`; Tauri e2e (Save under a name, kept only) |
| 144 | List rule-file backups | data exists but not shown | 08 (`backup list --json`), W6b (Profiles and backups, D38), G4b | done: `ui` /api/profile and /api/backups; `ui_profiles` restore_shows_the_excluded_line |
| 145 | Restore a rule-file backup | CLI only | 03b (exclusion and preview), W6b, G4b | done: parity `backup-restore`; `profile-cli` the restore preview lists the exclusion |
| 151 | Each source's curated skills and tested version | CLI only | W2 (source groups), 06 | done: `stack-cli` stack --json carries each card |
| 155 | Per-skill token cost inside a preset | data exists but not shown | 06 (`CardSkill.tokens`), W2 | done: `stack-cli` a card skill, its preset and compare --json report the same tokens |
| 158 | Try single skills in one project | CLI only | W6b (the CLI already takes refs), G4b | done: `ui` try with single refs previews then runs; `ui_profiles` try_sends_single_refs |
| 165 | Update hashstack | CLI only | 08 (`update --check`), W6e | done: `update` update --check reports a newer commit; `ui_upkeep` check_for_updates_runs_only_on_click; running it is never parity-tested, only its steps (B10-2) |
| 166 | Update available on the category page | data exists but not shown | 06 (`CardSkill.updateAvailable`), W2 | done: `update` a managed skill behind its pin is listed as behind; `health` skills with updates are one item |
| 178 | Show one deploy target as agents read it | CLI only | 08 (`deploy show --json`), W6c | done: Tauri e2e (Deploy targets reads as agents read it) |
| 180 | Edit a target by merging | CLI only | not doing: the panel's edit replaces; merge stays a CLI convenience (D29) | decided |
| 184 | Where secrets go | CLI only | W6c (guidance on the Deploy targets page) | done: Tauri e2e (Deploy targets); words in `src/words.ts` |
| 191 | Opens by itself on first run | panel only | not doing in the CLI: `init` is the CLI's first run (D29) | decided |
| 195 | Readiness summary | panel only | 07a (`health` text), W6d | done: `health` text health prints a plugin conflict's fix as a line that runs; `ui_upkeep` the_health_check_page |
| 196 | Connectors during first run | CLI only | W6d (Connected apps step), G4d | done: `ui_upkeep` setup_categories_send_one_changes_apply |
| 204 | Jump from a layer to its card | panel only | not doing in the CLI: navigation (D29); kept on Home (W1b) | decided |
| 206 | Per-skill bill | data exists but not shown | W4b (sort by tokens), 08 (`--sort tokens`) | done: `ui_skills` filters_and_sort_call_skills_with_the_flags |
| 214 | Health checks | CLI only | 07a (`health --json`), W6e | done: `ui` /api/health is the CLI's health --json; `ui_upkeep` the_health_check_page |
| 215 | Secrets guidance | CLI only | W6c | done: as line 184 |
| 220 | Remembered tab | panel only | not doing: URL routes replace it (W1a, D29) | decided |
| 275 | Category pages show no descriptions | data exists but not shown | 06, W2 | done: as line 64 |
| 276 | Curated descriptions fetched but hidden | data exists but not shown | W2 | done: as line 64 |
| 300 | Hand-disable dead end | shown but not actionable | 04, W2 | done: `describe` toggle holds the switch Enable or Disable adds; `ui_skills` a_switch_on_your_own_skill_adds_a_disk_intent |
| 302 | Not managed / adopt | CLI only | W4a | done: as line 84 |
| 310 | Plugin conflict not shown until Apply | data exists but not shown | 07c, 09, W2 | done: `health` a plugin conflict carries a disable-the-plugin fix; `ui.rs` a_conflicts_fix_goes_to_unsaved_changes |
| 329 | Compare's per-skill tokens | data exists but not shown | W2 (Compare dialog) | done: `ui.rs` compare_shows_each_choice_side_by_side |
| 331 | Requirements status | shown but not actionable | 07b | done: as line 47 |
| 340 | Category and connector questions | data exists but not shown | W2, W4c | done: as lines 38 and 121 |
| 351 | Rule-file backups list and restore | CLI only | 08 (list), 03b (restore preview), W6b | done: as lines 144 and 145 |
| 57, 293 | Select all per category | – (candidate, unmarked) | not doing: a category's choices (a preset, or Off) already cover it; select all per source is 04 and W2 | decided |

The unmarked candidates under "Gaps and candidate features": descriptions
and SKILL.md (06, W2, W4a); Enable all / Disable all (04, W2); enable and
disable from the category page (04, W2); conflict indicators (09, W2);
token cost before install (06); licence per skill (06, W4a); "Last
reviewed" (W4a, 07a); connector previews (03a, W4c); Agents tab sign-in
and per-agent rules button (W6a); rule files and `profile show` (08, W6a,
W6b); project folders (08, W6b); updates (08, W6e); plugins list (W4c);
bill accuracy (07c, W1b); gpui coverage (G0 to G5); the unasked deploy
side effect (03a, W6c); actions without a confirm (03a, W6d); table
controls (08, W4b).
