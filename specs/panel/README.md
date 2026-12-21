# Panel: the calm control panel, gpui parity and one vocabulary

Build mockup C2's design for the web panel, bring the gpui app to the same
feature set, close the CLI and panel gaps in both directions, and rename
everything to one plain vocabulary, with the CLI owning every rule, label
and step.

## Next Agent Prompt

**Status (2026-12-19):** every slice is built (00 to 10, W1a to W6e, G0 to
G5; 05b2's summaries text still waits for H3). On `main`: all but the native
app and slice 10, which are on `panel/gpui`. Next: H5, the user's "push to
main"; then CI; then close-spec. Merged-slice notes:

- **W2:** `components/category.tsx` asks one question and lists presets,
  Pick my own and Off, then skills by source, one switch each, including a
  source no preset picks. What a choice needs is one CLI sentence
  (`NeedResult.line`, BW2a). `skill-row.tsx` is the one skill row (W4c
  reuses it). Enable all takes only the skills shown (BW2f).
- **W4b:** `skills --json` rows carry `toggle`, `ownerLabel`, `stateLabel`
  and `indicators` (G3b reads those). `isUnsaved` and `unsaved.undo` in
  `lib/unsaved.ts` are the shared switch helpers.
- **W6a, W6e:** list pages reuse `components/page.tsx` and
  `useRead(path)` (`lib/panel.tsx`). `/api/update-check` is called only on
  a press. Live sync has no control yet: no JSON field says whether its
  hooks are on (BW6a-1).

- **W4c, W6c:** Claude plugins reads `/api/plugins`; `/api/skills` answers
  `{ skills }`. A locked switch's reason is `disableRefused`, from
  `switchOf` in `src/changes.ts`. `useAppSwitch` in `connected-apps.tsx`
  is a connected app's one switch. `sources <id>` and `/api/upstream` take
  a connected app's source too. Deploy targets reads `/api/deploy?name=`;
  secrets are references only.
- **W6b:** `components/profiles.tsx` and `components/projects.tsx` share
  `#profiles`; `components/form-dialog.tsx` is a form that opens its steps
  over itself. `confirm-steps.tsx` lists `excluded` above the steps.
  `copy()` in `src/profiles.ts` replaces a link at the destination (BW6b-9).
- **W6d:** `components/setup.tsx` is `#setup`. App opens it when the URL
  names no page and `setup.done` is false, then pins the hash.
- **W5:** `components/palette.tsx`; only its "not installed" skills and
  titles are matched in the client (BW5-1, BW5-3).
- **Tauri e2e without Xvfb:** run it on a fresh `Xvnc :<n>`; on a covered
  live window the close animations never end.

- **G1, G2a, G2b, G3a:** what G3b to G5 build on, all in `desktop/gpui/src`
  (`&p` is `&Entity<Panel>`):
  - **A page** is its own file and one line in `page()` in `ui.rs`, by its
    route.
  - `panel.rs`, the twin of `lib/panel.tsx`: `status()`, `health()`,
    `acting()`, `go("<page>" or "<page>/<id or ref>")`,
    `open_details(id or ref, cx)`. Health is asked on the pages
    `shows_health` lists. `act(command, Ask, cx)` is the only way to write:
    it previews, asks, runs on a yes, then rereads. `Ask::new(button)`, then
    `.empty(line)`, `.confirmed(|cx|)`, `.ended(|Refused(why) or Ran(code),
    cx|)`. It takes one command;
    `act_all` takes several, asked about once and run in order until one fails.
  - `panel::Read<T>` is a page's own `--json` read: in the panel's observer,
    `if self.x.due(panel) { Read::ask(self, |v| &mut v.x, &p, &["skills"],
    cx) }`; then `x.value` and `x.error`. See `compare.rs`.
  - `unsaved.rs`, the twin of `lib/category.ts` and `lib/unsaved.ts`: pure
    functions over `Status` and the intents, used as
    `panel.edit(|status, list| new_list, cx)`. `skill_switch(status, id,
    &toggle, list)` gives `{ on, unsaved }` and `flip_skill(..)` presses it,
    for a switch away from its category's page. `is_unsaved`, `added` and
    `undone` take any intents.
  - `page.rs`: `scroll(id, children)`, `title(title, lede, action, cx)`,
    `heading(text)`, `card(cx)`, `list([Row { id, name, lead, sub, action,
    below }], cx)`, `problem(id, text, cx)`, `web_link(id, label, url, cx)`,
    `fold(id, label, open, cx, press)`, `on_off(id, label, on, &p, cx,
    press)`.
  - `skill_row.rs`: `skill_row(i, SkillRow { skill, name, text, on, unsaved,
    notes, press }, &p, cx)`; its name opens the details. `Note::new(text)`,
    `Note::warn(text, fix)`, `changes_of(&fix)`.
  - `dialog.rs`: `show(&view, width, cancel, enter, window, cx)` and
    `frame(title, body, buttons, window, cx)`. A form implements
    `Form { ready, submit }`, renders `form(self, title, note, error, fields,
    window, cx)` with `field(label, note, control, cx)`, and opens with
    `show_form(&form, window, cx)`; its `Ask` is `.confirmed(closing(window))`.
    `AddFolder` in `tests/ui.rs` is one.
  - `confirm.rs` opens by itself for any pending `act`.
  - Labels: `words::<group>(key)`. A template needs a line in `TEMPLATES` in
    `scripts/words.ts`, which writes its function and its test.
  - `actions.rs` names the command of each action a fix can carry; a test
    holds it to `src/actions.ts`.
  - An element a test finds ends with `.test_support()`; two with one id
    fail it. The drawer slides in on `cx.executor()`'s clock.
  - Shots: add a line to `tests/screenshots.rs`; a read the goldens lack
    goes in `tests/shots.ts`.
  - Tests: `common::record(&iso, canned)` logs every CLI call and answers
    from goldens or the real CLI; `cx.executor().tick()` steps one task.
  - `node tests/panel-fixture.ts <scenario>` deletes its HOME when it
    exits, so a demo HOME needs `--serve` running beside the app.

- **G4a:** `agents.rs`; Setup (G4d) calls `agents_list`, `more_agents`, `absent`, `rules_status`, `has_own_rules` and `own_rules`, and keeps the `["agents"]` read itself.
  New and shared: `page::block`, `page::plain_text`, `Command::send(action, body)`, `Ask::refused_in(view, |v| &mut v.refused)`.

- **G4b:** `profiles.rs` and `projects.rs`. New and shared: `Ask::body` (a line above the excluded ones), `page::Row.title`, `page::none`,
  `panel::RowRead` (a `--json` read per list row), `dialog::hint`, `model::matches` (the CLI's patterns);
  for shots `=text` and `^key` presses in `tests/screenshots.rs`.

- **G4c:** `deploy.rs`; `check` there is the web form's `check`, message for message, so a pasted secret is refused before any command is built.
  New and shared: `Command::shown` (the command line the output names: a saved target's fields aren't in it), `dialog::frame_with`.

- **G4e:** `page::with_code(&[(text, mono)])` is text with monospace parts.
  Tests of Updates, Health check and Setup: `tests/ui_upkeep.rs`.

- **G4d:** `setup.rs`.
  New and shared: `Panel::act_all`, `apply_unsaved_then`, `Command::confirmed_args` (no `--yes` for the commands that never ask).
  A test over an unset-up HOME starts on Setup, which reads `agents --json`.

- **G3b:** `all_skills.rs`. `Read::waiting()` says a newer answer is on its
  way. `tests/common/window.rs` drives the window for every `tests/ui*.rs`:
  `open(cx)` or `open_page(cx, route)`, `click` an id, or `press` it to also
  wait for the CLI; `key`, `input`, `confirm`, `label`, `ids`, `steps`.
- **G3c:** `plugins.rs` and `connected_apps.rs`. Setup's app switch is
  `unsaved::app_on` and `turn_app`.
- **G5:** `palette.rs`, open when `Panel::palette()` is; `Shell` hears the key.
  New and shared: `dialog::show_at` (a top instead of centred),
  `tests/shots.ts` asks `skills --search design`.

- **W1b:** `web/src/components/home.tsx` renders Home from `status` and
  `useHealth()` (`lib/panel.tsx`, over `GET /api/health`, re-asked after
  every status read; W6e reuses it). The ruler adds `health.plugins.cost`
  (BW1b-2; G1 must match). Data-driven widths use the safelisted
  `grow-0`..`grow-500` classes, never inline styles. Category colours
  follow manifest order (BW1b-4).
- **W3:** `components/drawer.tsx` applies the unsaved intents as one
  `changes-apply`; `confirm-steps.tsx` is the numbered dialog for every
  confirm.
- **W4a:** `components/details.tsx` opens over any page by
  `#<page>/<id or ref>` (BW4a-1); link with a plain `<a href>`. A page adds
  exactly the intents in `SkillDescription.toggle`, keys in the same
  order, or the button won't read "In Unsaved changes" (BW4a-2). Restore
  belongs to W4b. `WORDS.figure.tokens` is the "about N tokens" template;
  W2 moves `compare` onto it.

- **07b:** `src/needs.ts` owns PATH lookup (`locate()` moved from
  `agents.ts`) and version probes (5 s timeout, checked args); `health`
  fills `needs` and raises `needMissing` (docs fix, or info without
  docs) for sources in use; desktop-like PATH reads `cantCheck`.
- **07c:** `health` asks `claude plugin list --json` once via the read's
  plugin port, fills `plugins` (`conflicts`, `cost`, `reenabled`, or
  `unavailable`), raises `pluginConflict` and `disabledByHand`;
  `profileConfig` warns on uninstalled saved plugins (D11).
- **09:** `similarPairs<T extends Comparable>` in `src/inventory.ts` is
  the one similarity owner; `SkillRow.similar`, `CardSkill.similar` and
  `SkillDescription.similar` share `Similar` (`{ ref, id, name }`,
  computed over disk + cached listings via `similarFor` in
  `src/describe.ts`). `CardSkill.installedTwice` lists every duplicate
  row id for that skill's name. `Category.pairs` carries `label` and
  per-ref `keep` fixes (`"Keep this one"`); `StackView.conflicts` is
  `ConflictView[]` with `fix` (`status` still never starts `claude`, so
  plugin conflicts come only from `health`). `stack` text prints
  indicators under each category.

- **03b:** rule-file restore never writes `~/.claude/settings.json`
  (`NEVER_RESTORED`; `BACKED_UP` unchanged); `backup-restore` previews
  with `excluded`. gpui reads `Steps`.
- **05b2:** `stack/summaries.json` ships empty until H3 (9 proposed
  summaries in review). 06 reads `loadSummaries(ROOT)[summaryKey(repo, ref)]?.[name]`.
- **06:** `src/describe.ts` owns description, tokens and SKILL.md text;
  `src/fetch.ts` is the only network code (raw and tree URLs at a pin;
  loopback-only `HASHSTACK_FETCH_BASE`). `skills show <id|ref> --json`,
  `/api/skill?id=|ref=`. Tests can't reach the network (`isolatedEnv()`
  loads `tests/fixtures/net-guard.mjs`). A name with differing duplicate
  copies reads `unavailable` (B06-2). G3a must set
  `HASHSTACK_FETCH_BASE` in gpui tests. "about N tokens" isn't in
  `words.ts` yet: W2 and W4a move it there.
- **08:** CLI command table complete (`projects remove`,
  `skill update --all`, `update --check|--dry-run`, `projects --json`,
  `profile show`, `backup list --json`, `deploy show --json`,
  `rules show`, `skills --search|--sort|--scope`, `status.personalRules`).
  07a counts only global rows for `updateAvailable`; W6e offers
  `hashstack-update` only when `update --check` says `install: "clone"`;
  W6a builds `/api/rules` on `rules show`.

- **03a:** every writing command takes `--dry-run --json` and prints one
  `Steps`; `src/steps.ts` owns step text; `src/actions.ts` is the action
  allowlist (shape checks, `input` for stdin); the server refuses
  `/api/action` (409) without a successful preview of the same body.
  `populated` has a `steps-<action>` golden for every action, and
  `ACTION_BODIES` in `tests/panel-fixture.ts` needs a body for any new
  action. Old per-switch ids stay until W1a (B03a4).
- **05b1:** offers carry `path` (the skills CLI's `skillPath`), presets
  `about`, requirements `check`. New or moved pins: throwaway
  `skills add -p`, then `node scripts/curate.ts <repo> <sha> --paths
  <skills-lock.json>`. The weekly network e2e confirms 5 unconfirmed
  tie-break paths (B05b1-2) on its first run.

- **04:** `src/changes.ts` owns intents; every config command goes
  through `intend` and `stack apply --changes <file|->`. The B02a
  opposite-list flags are gone. Config commands print numbered change
  labels, then the plan, and run the whole plan (B04d); `enable <id>` of
  a managed skill no category chooses is refused (B04b).
- **05a1 (R7):** raw fetch at the pin is solid. The curated `path` comes
  from a `skills add -p` lockfile's `skillPath` at curate time, not name
  matching (B05a1-1); 06 decides what a non-curated name with differing
  duplicate copies shows.
- **05a2 (R8):** shadcn Dialog, Sheet, RadioGroup, Switch and Command
  (cmdk) pass under `style-src 'self'` in Chromium and WebKitGTK, only
  because of the `react-remove-scroll` alias: W1a must keep it. W5 adds
  the palette with `npx shadcn add command` and answers "no" to
  overwriting `dialog.tsx`, `button.tsx`, `input.tsx`; wrap
  `CommandDialog` children in `<Command>`.
- **05a3 (R9):** on Linux/GNOME a menu-launched app sees the login
  shell's PATH; 07b keeps `notFound`, with `cantCheck` only when no PATH
  entry is inside home (B05a3-2). `desktop/common/node.rs` already does a
  login-shell PATH lookup for Node (B05a3-1; 5 s limit vs a 35 s cold
  shell).
- **G0 (R10):** gpui reads every golden through typed structs in
  `desktop/gpui/src/model.rs`; `parses_every_golden` fails on a golden
  with no type, so a slice that adds goldens updates `model.rs` in the
  same change. H2 ratio waits for W2 (BG0h).

**Your next pickup:** G3b to G4e, on `panel/gpui` (the web lane is on `main`; G1 to G3a are built there, their two visual-gate skills, H4 and the human's look still open). Run `node scripts/build.ts` before a local Tauri e2e. Demo HOME for any slice:
`node tests/panel-fixture.ts <scenario> --serve`.

Warnings before you start:

- **Use the new words only.** `tests/words.test.ts` scans source, tests,
  README and goldens for the old ones; a new label goes in `src/words.ts`
  first, then `node scripts/words.ts`.
- **Skill backups made before 02 can't be restored by hashstack** (B02c):
  their `meta.json` has the old keys.
- **The web lane (W1a to W6e) lands together** (D30). W1a deletes the old
  pages, so build the lane on one branch and land it on `main` when W6e is
  done. CI doesn't run on a branch without a pull request: run the
  standing gates locally per slice and say so.
- **The gpui lane waits for the web lane** (D9). G0 lands on `main` any
  time after 02; G1 to G5 start only after the web lane is on `main`, then
  each lands by itself.
- **Client behaviour is tested in the Tauri e2e**, through W1a's test
  seam: with `HASHSTACK_UI_REQUEST_LOG=<file>` set, `src/ui.ts` appends
  each preview and action body to that file. `web/` has no test runner
  and none is added.
- **Any change to a `--json` output regenerates the goldens**
  (`HASHSTACK_UPDATE_GOLDEN=1 node --test tests/panel-contract.test.ts`);
  so does a change to `core/AGENTS.md` (its size is in `status`). 02's
  renames land in them; never hand-edit a golden.
- **Firewalls** (below) bind every slice. The ones that bite: never call
  `skills remove`; never write `~/.claude/settings.json` (except `hook
  install`/`hook uninstall`, [live-sync](../live-sync.md)),
  `installed_plugins.json` or marketplaces; managed skills never move past
  the manifest pin; tests use `isolatedEnv()`/`fakeBin()` and never touch
  the real HOME; CSP `style-src 'self'` never relaxed; SKILL.md is plain
  text only; the CLI keeps zero runtime dependencies.
- **Network:** the only new runtime fetches go through `src/fetch.ts`'s
  allowlist (06). `update --check` uses external tools, not fetch (08).
- **Publishing:** only when the user says "push to main", after H5.

Global TODO (check off as each slice lands; each line points at its file):

- [x] [00](slices/00-spec-and-before-shots.md) spec, words, contracts, before shots, H1
- [x] [01](slices/01-contract-and-goldens.md) contract types and generated goldens
- [x] [02](slices/02-rename-cutover.md) hard rename cutover
- [x] [03a](slices/03a-every-write-previews.md) every write previews; server enforces
- [x] [03b](slices/03b-restore-skips-claude-settings.md) restore never writes `~/.claude/settings.json`
- [x] [04](slices/04-batch-changes.md) batch changes (`stack apply --changes`)
- [x] [05a1](slices/05a1-spike-skill-md-route.md) spike: SKILL.md route (H2)
- [x] [05a2](slices/05a2-spike-dialogs-under-csp.md) spike: dialogs and palette under the CSP
- [x] [05a3](slices/05a3-spike-desktop-path.md) spike: desktop-launch PATH
- [x] [05b1](slices/05b1-manifest-path-about-check.md) manifest: offer path, preset about, requires.check
- [x] [05b2](slices/05b2-curated-summaries.md) curated summaries (H3)
- [x] [06](slices/06-describe-and-reader.md) describe and read any skill
- [x] [07a](slices/07a-health-read.md) health read, local attention kinds
- [x] [07b](slices/07b-needs-met.md) needs met
- [x] [07c](slices/07c-plugin-facts.md) Claude plugin facts
- [x] [08](slices/08-cli-gap-commands.md) CLI gap commands
- [x] [09](slices/09-conflicts-on-cards.md) conflict indicators with fixes
- [x] [G0](slices/G0-gpui-foundation.md) gpui foundation and budget spike (H2)
- [x] [W1a](slices/W1a-shell.md) new shell and e2e rewrite
- [x] [W1b](slices/W1b-home.md) Home (H4)
- [x] [W2](slices/W2-category-page.md) category page (H4)
- [x] [W3](slices/W3-drawer-and-apply.md) unsaved-changes drawer and Apply
- [x] [W4a](slices/W4a-details-view.md) skill details view
- [x] [W4b](slices/W4b-all-skills.md) All skills
- [x] [W4c](slices/W4c-plugins-and-connected-apps.md) Claude plugins and Connected apps
- [x] [W5](slices/W5-search-palette.md) search palette (Ctrl K)
- [x] [W6a](slices/W6a-agents-and-rules.md) agents and rules
- [x] [W6b](slices/W6b-profiles-and-projects.md) profiles and backups, projects, Try
- [x] [W6c](slices/W6c-deploy-targets.md) deploy targets
- [x] [W6d](slices/W6d-setup.md) first-run setup
- [x] [W6e](slices/W6e-updates.md) Updates and Health check pages
- [x] [G1](slices/G1-home.md) gpui Home
- [x] [G2a](slices/G2a-category-page.md) gpui category page (H4)
- [x] [G2b](slices/G2b-drawer.md) gpui drawer
- [x] [G3a](slices/G3a-details-view.md) gpui details view
- [x] [G3b](slices/G3b-all-skills.md) gpui All skills
- [x] [G3c](slices/G3c-plugins-and-connected-apps.md) gpui plugins and Connected apps
- [x] [G4a](slices/G4a-agents-and-rules.md) gpui agents and rules
- [x] [G4b](slices/G4b-profiles-and-projects.md) gpui profiles and backups, projects, Try
- [x] [G4c](slices/G4c-deploy-targets.md) gpui deploy targets
- [x] [G4d](slices/G4d-setup.md) gpui first-run setup
- [x] [G4e](slices/G4e-updates.md) gpui updates and health
- [x] [G5](slices/G5-search-palette.md) gpui search palette (Ctrl K)
- [ ] [10](slices/10-parity-gate.md) cross-surface parity gate, H5, close-spec

**Before you end your pass, update this section:** the status line and
date, the next pickup point, any new warning, the checkboxes, and any
decision you had to make (append it to [decisions.md](decisions.md) under
"Added during the build"). If a slice started changing unrelated
variables, stop, reslice it here first, and point the pickup at the first
new slice.

## Context

hashstack is a zero-runtime-dependency TypeScript CLI (Node ≥ 22.20, type
stripping, flat `src/`). `hashstack ui` serves a Vite + React + Tailwind +
shadcn panel from `web/`, built into the committed `src/ui/` and served
by `src/ui.ts` on 127.0.0.1 with a launch token; every action shells out to
the CLI. `desktop/tauri` wraps the panel; `desktop/gpui` is a native Rust
app that reads `status --json` and covers a small subset today.

The previous feature (categories, presets, explorer, disable/enable,
plugins, profiles, compare/try, update) is closed. Its rationale record is
[specs/done/stack/README.md](../done/stack/README.md) with
[data.md](../done/stack/data.md) and
[decisions.md](../done/stack/decisions.md). **Its invariants still bind**
(read "Principles and invariants" there); its old names are superseded by
[words.md](words.md).

Inputs: [inventory.md](inventory.md) (every capability, where it surfaces,
the gaps, and at the end the gap-to-slice table) and
[visualizations/mockup-c2.html](visualizations/mockup-c2.html) (the target;
its header comment holds the idea and the glossary that became words.md).

### What the user decided (binding)

1. Build mockup C2: Home (ruler by owner, "Needs your attention" with one
   fix each, agents with one status, category tiles); category pages with
   presets as a calm vertical list including "Pick my own" and "Off";
   Compare as an optional dialog; skills grouped by source with Enable all
   / Disable all and one switch per skill; a details view with the full
   SKILL.md as plain text; Ctrl K search; an unsaved-changes drawer whose
   Apply shows numbered steps. Less dense than mockups A and B.
2. Scope: web panel, gpui and CLI. gpui reaches the panel's feature set;
   CLI-only gaps get panel surfaces; panel-only capabilities get CLI
   equivalents where missing.
3. One common vocabulary everywhere, with the CLI renamed to match. No
   backward compatibility, no aliases, no migrations. The user's own
   wording calls bind: skills and Claude plugins are Enabled / Disabled
   with Enable / Disable; categories and connected apps are On / Off;
   `park` → `disable`, `unpark` → `enable`, `plugin on|off` →
   `plugin enable|disable`, JSON `parked` → `disabled` ("yes rename the
   cli too"). Only the other words.md rows and code identifiers are open
   to veto at H1.
4. Descriptions read live from upstream at the pin, cached per commit,
   plus curated summaries written at curate time and committed; full
   SKILL.md readable before install and while disabled.
5. Every writing action shows its steps and asks first.
6. Conflict indicators with fixes where the user is choosing.
7. Home's attention list needs checks the CLI doesn't run today.

### Files in this folder

| File | Holds |
|---|---|
| [words.md](words.md) | the words table: UI labels and every CLI, JSON, on-disk and code rename |
| [data.md](data.md) | the JSON contracts and data shapes (docs first) |
| [decisions.md](decisions.md) | the decisions ledger, alternatives that lost, decisions added during the build |
| [research.md](research.md) | probe facts, findings from the code, spikes still to run |
| [inventory.md](inventory.md) | the capability inventory and the gap-to-slice table |
| [slices/](slices/) | one file per slice |
| [visualizations/](visualizations/) | the mockups (see "Visual provenance") |
| assets/ | before shots and targets (made in slice 00), slice shots (each visual slice). The native slices' shots (G1 to G5) stay on the machine that made them and are not committed, to keep the history small |

## Slice graph

```
00 spec + before shots ──► 01 contract + goldens ──► 02 rename (serial, atomic)

After 02, in parallel:
  03a previews          04 batch changes
  05a1 SKILL.md spike   05a2 dialogs/CSP spike     05a3 desktop PATH spike
  G0 gpui foundation (lands on main any time)

Chains:
  03a ──► 03b restore exclusion
  03a ──► 08 CLI gap commands ──► 07a health (local)
  05a1 ──► 05b1 manifest fields ──► 05b2 summaries (H3) ──► 06 describe + reader
  07a ──► 07b needs met      (also needs 05b1, 05a3)
  07a ──► 07c plugin facts   (also needs 04)
  06 + 07c + 04 ──► 09 conflicts on cards

Web lane (one branch, lands together):
  W1a shell [02, 05a2] ──► W1b Home [07a; 07b, 07c fill in]
  W2 category [W1a, 04, 06, 09, 07b]        W3 drawer [W1a, 04, 03a]
  W4a details [W1a, 06] ──► W4b All skills [04, 08, 09]
  W4c plugins + apps [W2, 04, 07c]          W5 palette [W1a, 05a2, 08]
  W6a agents/rules [W1a, 03a, 08]           W6b profiles + backups [W1a, 03a, 03b, 08]
  W6c deploy [W1a, 03a, 08]                 W6d setup [W3, 03a]
  W6e updates + health check [W1a, 07a, 08]

gpui lane (G1 onward after the web lane is on main; each then lands by itself):
  G1←W1b  G2a←W2  G2b←W3  G3a←W4a  G3b←W4b  G3c←W4c  G4a..G4e←W6a..W6e  G5←W5

10 parity gate [everything] ──► H5 ──► close-spec
```

**Runs in parallel after 02:** 03a, 04, 05a1, 05a2, 05a3, G0. Then 03b
and 08 after 03a, 07a after 08, 05b1→05b2→06, and 07b, 07c in their chains
(07c and 09 also wait for 04). In the web lane, once W1a and W1b exist,
W2, W3, W4a, W5 and W6a, W6b, W6c, W6e can proceed in parallel as their
CLI dependencies land; W4b waits for W4a, W4c for W2, W6d for W3. G0 can
land on `main` at any point after 02; G1 to G5 start once the web lane
has landed on `main`, and each gpui slice then lands by itself (D9,
D30).

### Splits and merges versus the synthesis

The synthesis graph had 00 to 10, G0 to G4 and W1 to W6. Split here
because each hid more than one seam, owning module or crop:

| Synthesis slice | Split into | Why |
|---|---|---|
| 03 | 03a, 03b | the restore exclusion is a different module (`src/profiles.ts`) and test; 03b follows 03a for its preview |
| 05a | 05a1, 05a2, 05a3 | three unrelated spikes with different verdicts |
| 05b | 05b1, 05b2 | manifest fields vs a new file with a human review (H3) |
| 07 | 07a, 07b, 07c | health seam vs `needs.ts` vs the only part that starts `claude` |
| W1 | W1a, W1b | shell frame and Home are two visual variables |
| W4 | W4a, W4b, W4c | details, All skills, and plugins/apps are three pages and crops |
| W6 | W6a to W6e | five pages with five targets |
| G2, G3, G4 | G2a/b, G3a/b/c, G4a to e | follow their web twins' splits |
| G4 (palette) | G5 | the synthesis folded the palette into gpui's shell work; it is W5's twin, so it gets its own slice |

Nothing was merged. Slice 08 stays one slice: one seam (the command
table), rows of the same kind in one test file.

## One owner per seam

| Seam | Owner | Created in | Replaces |
|---|---|---|---|
| `src/words.ts` (labels) + generated `desktop/gpui/src/words.rs` | `src/words.ts`, generator `scripts/words.ts` | 02 | web `AGENT_NAMES`, `RULES_TEXT`, secret `SOURCES`/`sourceLabel`; gpui `agent_label`, `rules_label` strings; `src/agents.ts` catalog labels |
| agent ids, detection, rules state, rule-path table | `src/agents.ts` | 02 (ids); 07a (detection) | `AgentId` in `src/readers.ts`; `AGENTS`, `detectAgents`, `rulesState` in `src/cli.ts`; the second rule-path list (`RULE_FILES` in `src/profiles.ts`) |
| `src/contract.ts` (wire types) | `src/contract.ts` | 01 | hand-copied types in `web/src/lib/hashstack.ts`; client rule copies: web `rulesOk`/gpui `rules_ok` (→ `agents[].rulesOk`), `PROFILE_RE` (→ `profileRules`), `tilde` (→ `…Display` paths), web `tokens()`/gpui `model::tokens` (→ `layers[].tokens`) |
| `src/actions.ts` (action allowlist) | `src/actions.ts` | 03a | `planAction` in `src/ui.ts` |
| `src/steps.ts` (step text) | `src/steps.ts` | 03a | `preview()` in `src/stack-state.ts`, `lines`/`order`; `stepText`, `describe` and `STEP_ORDER` in `src/plan.ts` |
| `src/changes.ts` (intents) | `src/changes.ts` | 04 | `stack pick` resolving on its own; `pickOne` and the per-command `changeStack` lambdas in `src/cli.ts`; intent checks in `cli.ts` |
| `src/describe.ts` (description and text) | `src/describe.ts` | 06 | `cmdSkillShow`'s body; the `{ known, unknown }` token sums in `compareState`; card descriptions and tokens computed in `src/stack-state.ts` |
| `src/fetch.ts` (network) | `src/fetch.ts` | 06 | – (first runtime fetch) |
| `src/health.ts` (attention) | `src/health.ts` | 07a | `cmdDoctor` |
| `src/needs.ts` (needs met, PATH lookup) | `src/needs.ts` | 07b | `locate()` (moved out of `src/cli.ts` with detection in 07a) |
| `stack/summaries.json` | parse `src/manifest.ts`, load `src/stack-files.ts` | 05b2 | – |
| golden fixtures | `tests/panel-fixture.ts` + `tests/panel-contract.test.ts` | 01 | `desktop/gpui/tests/fixtures/state.json` |
| client unsaved store, a category read through it | `web/src/lib/unsaved.ts`, `category.ts`; gpui `unsaved.rs` | W1a, W2; G1, G2a | – |
| confirm with steps | `web/src/components/confirm-steps.tsx`; gpui `confirm.rs` | W1a; G1 | `overlays.tsx` confirm; gpui `confirm_text`, `verb`, `state_label`, `command`, `Entry`, `Kind` in `model.rs` |
| skill listing filters | `skills --json --search/--sort/--state/--scope`; `GET /api/skills` in `src/ui.ts` | 08 | the old explorer's client-side filters |
| skill row | `web/src/components/skill-row.tsx`; gpui `skill_row.rs` | W2; G2a | the old card checklist rows |
| rule text | `hashstack rules show` | 08 | – (no file reads in the server) |
| similarity | the near-duplicate function in `src/inventory.ts` | 09 (input widened) | – (no second copy for listings) |

## Invariants

- **Reads as designed today, not tacked on.** Every slice leaves the code
  in the shape it would have if designed with this feature from the start:
  one owner per concept (table above), no parallel abstraction, no
  compatibility layer, no old name kept beside a new one.
- **No transitional scaffolding unless named with its removal slice.**
  The only named ones: G0's `stack set` stand-in on the spike page
  (removed in G2a); the web lane's missing pages between W1a and W6e
  (never on `main`: the lane lands together); gpui's `confirm_text`,
  `verb`, `state_label`, `command`, `Entry` and `Kind` in
  `desktop/gpui/src/model.rs`, kept with reworded strings by 02 and
  removed in G1. W1a's request log (`HASHSTACK_UI_REQUEST_LOG`) is a test
  seam, not scaffolding: it stays.
- **The CLI owns every rule, label and step.** Web and gpui render JSON
  and send intents or actions; neither computes selection, ownership,
  conflicts, tokens or confirmation prose.
- **`status --json` stays fast and never starts `claude`, never fetches.**
  Claude- and PATH-dependent facts come from `health --json` after first
  paint.
- **Every write previews.** `--dry-run --json` prints one `Steps` and
  changes nothing; the server refuses an action without its preview.
- **One batch path.** Choices and switches become intents; one
  `stack apply --changes` resolves them under one lock with one config
  write.
- **The closed spec's invariants** (never `skills remove`, nothing
  installed over another skill, apply disables only what it owns, one
  writer at a time, atomic JSON writes, no secrets stored, rule wiring is
  a firewall) still bind.
- Docs first: a contract changes in [data.md](data.md) or
  [words.md](words.md) before the code.

## Firewalls

- Never call `skills remove`. Never write `~/.claude/settings.json`,
  `installed_plugins.json` or marketplaces; the one exception is `hook
  install`/`hook uninstall`, which append or remove only hashstack's own
  hook entries (approved by the user: "can we just have it run hook
  install? otherwise appending is allowed"; [live-sync](../live-sync.md)); plugins switch only through
  `claude plugin`. Managed skills never move past the manifest pin.
- Tests use `isolatedEnv()`/`fakeBin()` and never touch the real HOME; no
  test reaches the network (`tests/fetch.test.ts` guard from 06).
- CSP `style-src 'self'` is never relaxed; no inline styles. SKILL.md is
  never rendered as HTML.
- The panel only runs the CLI; it never re-implements rules.
- `BACKED_UP` in `src/profiles.ts` is unchanged (03b changes `restore()`,
  not the list).
- Secrets are never stored or read; requirements are a name and a docs
  link, plus a program check (07b) that never reads env vars.
- Zero runtime dependencies for the CLI.
- No backward compatibility, aliases or migrations.

## Standing gates (every slice)

- `node --test "tests/*.test.ts"` on Node 22.20, 24 and 26 (CI `test` job).
- Panel freshness: the committed `src/ui/` matches a fresh `web/` build
  (CI `panel` job).
- gpui: `cargo test --locked --lib --bins --test model --test cli --test ui --test ui_skills --test ui_plugins --test ui_agents --test ui_profiles --test ui_deploy --test ui_upkeep --test ui_palette --test parity` in
  `desktop/gpui`; Tauri: `cargo test --locked` and
  `xvfb-run -a node test/e2e.ts` in `desktop/tauri` (CI `desktop` job).
- From 01: golden freshness (`HASHSTACK_UPDATE_GOLDEN=1`, then no diff).
- From 02: `tests/words.test.ts` (forbidden words) and the generated
  `words.rs` freshness diff.
- **Visual slices, in this order:** before/after shots at 1400 px dark and
  light and 400 px (gpui: 1400 px dark and light, local only, no GPU in CI,
  declared); the compare-screenshots skill against the before shot or the
  mockup C2 target, with the slice's variable and crop/mask; then an
  **unprimed screenshot-critique as the last check** before the slice is
  accepted. Permitted differences against mockup C2: decisions D20 to D23,
  and D39's missing "Compare them" button on Home.
- Proof of done names the command and where it ran; CI is the arbiter.
- After each slice: a code-review pass on its diff.
- The private-name check over this folder stays empty: a case-insensitive
  whole-word grep of `specs/panel` for the maintainer's private repository
  names. The list is kept outside this public repo; ask the maintainer
  for it rather than writing the names here.

## Review map

| Checkpoint | After | What the human sees | Blocking? |
|---|---|---|---|
| H1 | 00 | words.md (the rows that aren't the user's binding calls), decisions ledger, mockup C2 | no: defaults proceed after ~5 min |
| H2 | 05a1; G0 (when W2 is done on the web-lane branch) | SKILL.md route table (R7); gpui cost ratio (R10) | no: evidence decides |
| H3 | 05b2 | the filled `stack/summaries.json` | only for committing the summaries text |
| H4 | W1b, W2, G2a | shots via preview-shots, with compare and critique results | no |
| H5 | 10 | blast radius (below), then "push to main" | yes: publishing is outward-facing |

Every non-blocking checkpoint: open the shots with the preview-shots skill
(if it isn't installed, open them with the system viewer, such as
`xdg-open`, and close them afterwards), wait about 5 minutes, and if the user is silent decide on the evidence,
record the decision in decisions.md, close the previews, and continue.

## Blast radius (for H5)

What triggers the code: every `hashstack` command (renamed CLI, config v3),
the panel, both desktop apps. Worst case if wrong once live: a user's
existing config and disabled store read as empty after the upgrade (by
design, with a notice; nothing is deleted), so the next apply could
reinstall or re-enable skills they had turned off; and a wrong preview
could under-describe a write. Mitigations: previews proven read-only by
test; the desired state is saved before any plan runs; the old store stays
on disk untouched.

## Known unknowns

- Whether every curated offer's SKILL.md path matches a real install
  (05a1; fallback named in D2).
- Whether the palette and dialog components work under the CSP in the
  Tauri webview (05a2; fallback named).
- What PATH a desktop-launched app sees on each OS (05a3); macOS and
  Windows may be unmeasured and declared so.
- gpui parity cost (G0, H2).
- `claude plugin list --json` cost on a real profile with many plugins
  (R3 measured an empty one; 07c may need a per-session cache).
- Whether "Similar to X" is noisy on real listings (09).
- How many skills lack a usable description (05b2's candidate count).

## Visual provenance

| File | Role |
|---|---|
| [mockup-c2.html](visualizations/mockup-c2.html) | **the target.** Direction C, revision 2: overview then focus, calmer; its header comment holds the idea, the trade-offs and the glossary that became words.md |
| [mockup-c.html](visualizations/mockup-c.html) | rejected: the earlier version of C; its side-by-side presets grid was rejected ("the presets UI is ass") and became C2's vertical choice list plus an optional Compare dialog |
| [mockup-a.html](visualizations/mockup-a.html) | rejected: too dense. Its unapplied-change marks in the row margin (+ install, − disable, ^ enable) and the tally bar that opened the steps lost to C2's Unsaved-changes drawer |
| [mockup-b.html](visualizations/mockup-b.html) | rejected: too dense. The recommended B+C combination (C's Home with B's three-pane skill workspace) was offered and declined; the user took C as the base |

Accepted trade-offs of C2, stated when it was chosen: one extra click to
reach a category from Home, and comparing presets is one click further
away (the optional Compare dialog).

The mockups' staged data (a plugin update that re-enabled a skill, two
updates, an unfinished apply, a "can't both be on" pair) is illustrative;
slices judge against real scenario data, with D20 to D23 as permitted
differences. The deploy-target example name in all four mockups was
changed to "home-server" when the spec was written, to keep private names
out of the public repo; nothing else in them changed.

Before shots, targets and slice shots live in `assets/` (`before/`,
`target/`, `shots/<slice>/`). Slice 00 made `before/` and `target/`; each
visual slice adds its `shots/<slice>/`.
