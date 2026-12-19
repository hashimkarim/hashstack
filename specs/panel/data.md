# Data contracts

Docs first: this file is the contract the slices implement. Change it here,
then in the code. Words follow [words.md](words.md); shapes that are not
listed here are unchanged from the closed spec's
[data.md](../done/stack/data.md), whose identity rules, park-store (now
disabled store) layout, install record and plan semantics still bind.

All TypeScript shapes below live in `src/contract.ts` (slice 01), the one
owner of wire types. `src/words.ts` imports nothing; `src/contract.ts`
imports types only (`import type`) and only from `src/words.ts` and
`src/manifest.ts`, both pure, so `web/` imports it type-only and the gpui
serde model is checked against the same generated goldens. Shapes that
`src/manifest.ts` already owns (`SkillRef`, `Check`, `Requirement`) are
re-exported by `contract.ts`, not redeclared.

## Ownership at a glance

| Contract | Owner (module) | Produced by | Read by |
|---|---|---|---|
| Wire types | `src/contract.ts` | – | `src/*`, `web/src`, goldens for gpui |
| Labels | `src/words.ts` → generated `desktop/gpui/src/words.rs` | `scripts/words.ts` | every surface |
| Agent ids (`AgentName`), the catalog, agent detection, rules state, the rule-path table | `src/agents.ts` | – | `src/cli.ts` (`state()`), `src/health.ts`, `src/profiles.ts`, `src/readers.ts` |
| `status --json` | `src/stack-state.ts` (stack, connectors, layers), assembled in `src/cli.ts` | `hashstack status --json` | panel, gpui |
| Steps | `src/steps.ts` | every `--dry-run --json` | panel drawer and confirms, gpui |
| Action allowlist | `src/actions.ts` | – | `src/ui.ts`, gpui, parity test |
| Changes (intents) | `src/changes.ts` | panel, gpui | `stack apply --changes` |
| Health and attention | `src/health.ts` | `hashstack health --json` | panel Home, gpui Home |
| Needs met | `src/needs.ts` | inside health | health |
| Skill description and text | `src/describe.ts` | `hashstack skills show <id\|ref> --json` | details view |
| Network fetches | `src/fetch.ts` (`Fetcher` port) | describe | – |
| Offer `path`, preset `about`, `requires[].check` | `src/manifest.ts` | `stack/manifest.json`, `stack/connectors.json` | CLI |
| Curated summaries | `src/manifest.ts` (parse), `src/stack-files.ts` (load) | `stack/summaries.json` | describe, status |
| Golden fixtures | `tests/panel-fixture.ts` | `tests/panel-contract.test.ts` | gpui tests, web type check |

## Labels: `src/words.ts`

```ts
export const WORDS = {
  state: { enabled: "Enabled", disabled: "Disabled", reenabled: "Re-enabled by a plugin update", missing: "Broken link" },
  rules: { setUp: "Rules set up", notSetUp: "Rules not set up", missing: "No rules file", projectLevel: "Rules live in each project" },
  agent: { claude: "Claude Code", codex: "Codex", agy: "Antigravity", gemini: "Gemini", cursor: "Cursor", /* …one label per catalog id in src/agents.ts */ },
  mode: { off: "Off", ownMix: "Your own mix" },
  choice: { ownMix: "Pick my own", ownMixSay: "Enable and disable skills one by one in the list below.", off: "Off", offSay: (category: string) => `Nothing from ${category} is loaded.` },
  step: { enable: "Enable", disable: "Disable", swap: "Switch skills", install: "Install", plugin: "Claude plugin", manual: "Set up by hand", write: "Write", run: "Run", backup: "Back up", restore: "Restore", remove: "Remove" },
  action: { "stack-apply": "Make the disk match your choices?", backup: "Back up your rule and settings files?", /* …one confirm title per ActionId (Steps.title) */ },
  attention: { /* one title template per AttentionKind, below */ },
  need: { met: "which you have", notFound: "which isn't installed", cantCheck: "check this yourself" },
  secret: { env: { label: "Env variable", long: "environment variable", placeholder: "DEPLOY_TOKEN" }, gh: { … }, keychain: { … }, file: { … } },   // was web SOURCES/sourceLabel (02)
  // …every other label in words.md
} as const;
```

Pure data and pure functions of strings; no imports.

`WORDS.agent` has exactly one key per agent id in the catalog
(`catalog()` in `src/agents.ts`), and the catalog reads its labels from
it. The one agent id union is spelled from those keys, because
`contract.ts` and `web/` can't import `src/agents.ts` (it imports Node);
the catalog is typed against it, so an agent added on one side and not
the other fails the type check (D32):

```ts
export type AgentName = keyof typeof WORDS.agent;   // claude, codex, agy, gemini, …: the catalog's ids
// src/agents.ts: export function catalog(…): Record<AgentName, AgentSpec>
// src/readers.ts: READERS is Partial<Record<AgentName, …>>; its old AgentId (with "antigravity") goes
```

`scripts/words.ts`
renders the static subset to `desktop/gpui/src/words.rs`; CI fails when the
committed file differs (slice 02). Templates that take arguments are
rendered as Rust `fn`s by the generator.

## `status --json` additions

`status --json` stays fast and never starts `claude`, never fetches and
never probes PATH beyond agent detection (closed-spec decision). Everything
below is computed from disk, the install record, the cached upstream
listing and the shipped data.

```ts
type Status = {
  // existing fields, renamed per words.md, plus:
  agents: { name: AgentName; label: string; found: boolean; rules: RulesState | null; rulesLabel: string | null; rulesOk: boolean | null }[];   // rulesOk replaces web rulesOk / gpui rules_ok (01)
  layers: Layer[];
  profileRules: { name: string };       // the profile-name pattern's source, like deployRules (01); replaces web PROFILE_RE
  removed: { id: string; origin: string; removedAt: string }[];   // was `deleted`
  personalRules: { path: string; exists: boolean; bytes: number }; // the overlay, view-only (D8); added in 08
  stack: {
    categories: CategoryView[];
    conflicts: ConflictView[];
    plan: Steps;              // what `stack apply` would do now: remaining steps of an unfinished apply (D7)
    notices: string[];
  };
};

type CategoryView = {
  id: string; title: string; description: string; question: string; comingSoon: boolean;
  choice: Choice; mode: "off" | "ownMix" | { preset: string }; modeTitle: string;
  presets: PresetView[];
  sources: CardSource[];
  listed: Listing[];
  pairs: { refs: SkillRef[]; label: string; why: string; keep: Record<SkillRef, Fix> }[];
};

type Layer = { kind: "core" | "overlay" | "category" | "connector" | "own"; name?: string; label: string; bytes: number; tokens: number; skills: number | null };
// tokens from tokensOf() in src/inventory.ts (01); replaces web tokens() and gpui model::tokens. The ruler's total is the sum of layers[].tokens, plus health's plugins.cost[].tokens once it answers (D5).

type CardSource = {                   // existing fields unchanged, plus:
  listing: "cached" | "notCached" | null;   // skills-cli sources: whether the listing at the pin is in the cache (06); null for a manual source
};

type PresetView = {
  id: string; title: string; about: string; recommended: boolean;
  picks: SkillRef[]; manual: string[]; check: Check | null;
  tokens: Tokens;                       // sum of tokensFor() over picks (06); exact only when every pick is exact
  requires: Requirement[];              // union over the preset's sources; results come from health
};

type Tokens = { value: number; exact: boolean } | null;  // exact: SKILL.md frontmatter on disk or cached; else "about", from the listing description

type Similar = { ref: SkillRef | null; id: string | null; name: string };   // one shape for CardSkill, SkillDescription and SkillRow (09)

type CardSkill = {
  ref: SkillRef; name: string; dir: string; licence: string; credit: string; curated: boolean;
  state: "enabled" | "disabled" | "outsideHashstack" | "notInstalled";
  id: string | null;                    // the inventory row id when on disk or disabled: the join key to the details view
  description: string | null;           // own description: frontmatter on disk, disabled or cached at the pin, else the cached listing at the pin, else null
  summary: string | null;               // curated summary for this repo@pin, if one exists
  tokens: Tokens;
  updateAvailable: { have: string; pin: string } | null;
  similar: Similar[];                                // slice 09; same meaning as SkillRow.similar
  installedTwice: string[];                          // every duplicate row id for this skill's name (empty unless 2+ rows share the name), slice 09
  toggle: SkillSwitch[];                             // what its switch on the category page adds, all with the same `on` (so the switch now shows the opposite): SkillDescription.toggle, or when that is empty this category's own `skill` intent; empty for a connected app's skill (W2)
};

type ConflictView = {
  kind: "conflict" | "plugin" | "samePlace";
  refs: SkillRef[]; plugin?: string; why: string;
  label: string;                        // from words.ts
  fix: Fix | null;                      // slice 09: keep refs[0] by disabling the other ref(s) in every category picking them, or for a plugin conflict disable the plugin (a plugin intent, on: false)
};
```

`status --json` never reports a plugin conflict (D31): those come only
from `health --json` (`plugins.conflicts`), which the clients merge after
first paint.

Display paths: every path a client shows (`SkillRow.where.path`,
`where.link`, `where.scope.project` in `skills --json`; `removed[].origin`
and `projects[]` in `status --json`) ships a `~`-form sibling named
`<field>Display`, made by `tilde()` in `src/inventory.ts` (01); the raw
path stays for actions. `projects` is a list of strings, so its sibling
is the parallel list `projectsDisplay` (same order). This replaces the
web `tilde()` copy.

`compare <category> --json` presets carry `tokens: Tokens`, the same sum
as `PresetView.tokens`, and each of their `skills[].tokens` is the
skill's `tokensFor()` value; the old `{ known, unknown }` shape and the
per-skill `number | null` go (06). A sum is `null` when any pick has no
figure, and exact only when every pick is exact.

## Steps: `src/steps.ts`

Every writing command accepts `--dry-run --json` and prints exactly one
`Steps` object; nothing is written. The confirm dialogs, the
Unsaved-changes drawer and gpui show `steps` numbered as given.

```ts
type Steps = {
  action: ActionId;
  title: string;                         // "Apply 3 changes?", from words.ts
  steps: Step[];                         // in run order; numbered from 1 by the client
  warnings: string[];
  notices: string[];
  excluded: string[];                    // what the action leaves alone on purpose: "~/.claude/settings.json is backed up but never restored: …" (slice 03b)
  kept: { kept: SkillRef; dropped: SkillRef; why: string }[];   // same-folder pairs resolved by Enable all (slice 04)
  intents?: { label: string }[];         // every preview made from intents (changes-apply and the single-switch commands): one plain label per intent, in the order sent (slice 04, B03a1); the drawer renders these
  nothingToDo: boolean;
};
type Step = { kind: StepKind; text: string; destructive: boolean };   // text is the whole line, verb included ("Disable frontend-design")
type StepKind = "enable" | "disable" | "swap" | "install" | "plugin" | "manual" | "write" | "run" | "backup" | "restore" | "remove";
```

`ops`, `lines` and `order` leave the JSON: `steps` is the whole preview
(B03a1). Every writing command prints `Steps` with `--dry-run --json`,
including `disable|enable <id>`, `plugin enable|disable|update <id>` (`plugin
update` is new in 03a, B03a3); the human printout of a dry run lists the
same `Step.text`, numbered. `title` is `WORDS.action[action]`, a fixed
string per action. The single-switch commands (`stack set`, `connector
on|off`, `disable|enable <id>`, `plugin enable|disable <id>`) are batches
of one or more intents, so their dry runs print `action: "changes-apply"`
(BW1a-1).

A requirement's install step (`Op { op: "tool" }`,
[../requirement-installs.md](../requirement-installs.md)) is a `Step` of
kind `install`, like a skill's: no new `StepKind`.

`plan.ts` keeps `Op`. `steps.ts` owns step text: `stepText(op, origin)`
(moved from `plan.ts`, merged with `plan.ts`'s verb-adding `describe`, so
the name no longer collides with `src/describe.ts`) and the `Step`s for
non-plan writes (rule files, backups, deploy targets, config). The CLI's
plan printout and the apply stream print `Step.text`. `STEP_ORDER` is
deleted: steps are numbered in run order, never grouped (D35). The old
`preview()` in `src/stack-state.ts` and its `lines`/`order` fields are
replaced by `steps.ts`, not kept beside it.

## Actions: `src/actions.ts`

```ts
type ActionId =
  | "changes-apply" | "stack-apply" | "skill-remove" | "skill-restore" | "skill-update" | "skill-update-all"
  | "stack-manage" | "plugin-update" | "rules-refresh" | "rules-setup" | "rules-profiles"
  | "backup" | "backup-restore" | "profile-use" | "profile-save" | "profile-new" | "profile-remove"
  | "projects-add" | "projects-remove" | "try" | "deploy-save" | "deploy-remove" | "agent-install"
  | "setup-done" | "hashstack-update" | "hook-install" | "hook-uninstall";

type ActionSpec = {
  args(body: Record<string, unknown>): string[] | { error: string };      // the CLI args; the body's shape checked
  preview(body: Record<string, unknown>): string[] | { error: string };   // the same command with --dry-run --json; required
  shown?(body: Record<string, unknown>): string;                         // the command line the panel shows, when args hold values not to echo (deploy-save)
  input?(body: Record<string, unknown>): string;                         // what both read on stdin (changes-apply's batch)
  destructive: boolean;                                                  // Remove, restore, profile remove, deploy remove
};
export const ACTIONS: Record<ActionId, ActionSpec>;
```

`args` and `preview` check the body's shape only (names match their
patterns, no value can read as a flag, paths are absolute). Meaning (is
this a saved profile, a connector, a category) is the CLI's: its dry run
refuses it, and an action runs only after its dry run succeeded (B03a2).

`03a` creates `ACTIONS` for the actions that exist then; 03b adds
`backup-restore`, 04 adds `changes-apply`, and 08 adds `projects-remove`, `skill-update-all` and
`hashstack-update`, each with its preview in the same change. Live sync
adds `hook-install` and `hook-uninstall` ([../live-sync.md](../live-sync.md)).

Category choices, skill switches, connectors and plugin switches are not
separate actions: they are intents sent through `changes-apply`. `src/ui.ts` `planAction` is replaced by a lookup in `ACTIONS`. The server
refuses `/api/action` (409) for an action whose preview was not fetched
in the same session for the same body: a SHA-256 of the body's JSON with
its keys sorted, recorded when the dry run exits 0 and used up by the
action it unlocks (B03a2). `setup-done` writes one flag
and has a one-step preview like the rest. A test enumerates `ACTIONS` and
proves each preview leaves a hashed temp HOME byte-identical
(`tests/actions.test.ts`, slice 03a).

The request log is a test seam (D41): with `HASHSTACK_UI_REQUEST_LOG=<file>`
set when the server starts, `src/ui.ts` appends each `/api/preview` and
`/api/action` body that parses as a JSON object, one line per request
(`{ path, body }`), before the shape check; unset, nothing is written. Only tests set it (the Tauri e2e,
under its temp HOME).

## Changes: `src/changes.ts`

The Unsaved-changes drawer's one seam. The panel and gpui collect intents
(the panel in `web/src/lib/unsaved.ts`, which holds them and never computes
what they do);
the CLI resolves them in one read, one config write and one plan, under
one writer lock.

```ts
type Intent =
  | { kind: "choose"; category: string; to: "off" | "ownMix" | { preset: string } }   // ownMix starts from the current picks
  | { kind: "skill"; category: string; ref: SkillRef; on: boolean }
  | { kind: "source"; category: string; source: string; on: boolean }                // Enable all / Disable all, expanded in the CLI
  | { kind: "connector"; id: string; on: boolean }
  | { kind: "plugin"; id: string; on: boolean }
  | { kind: "disk"; id: string; on: boolean };                                       // a hand disable by row id: a skill Added by you, a plugin skill, or a chosen skill disabled by hand (on: true releases it)

type Changes = { version: 1; intents: Intent[] };   // at most 500 intents; refs are never listed for a whole source

export function intend(cfg: StackConfig, read: StackRead, intents: Intent[]):
  { cfg: StackConfig; kept: Steps["kept"]; refused: { intent: Intent; why: string }[] };
```

- `hashstack stack apply --changes <file|-> --dry-run --json` prints
  `Steps` for the whole batch, with `Steps.intents` labelling each intent
  in plain words (the CLI owns that prose); `--yes` saves the config, then
  runs the plan.
- `src/cli.ts` only parses the JSON shape; `intend` owns every meaning
  check (unknown category, ref, source, connector or plugin) and reports
  it in `refused`.
- Every command that changes the config builds intents and goes through
  `intend`: `stack set`, `stack enable|disable`, `disable|enable <id>`,
  `connector on|off`, `plugin enable|disable` and `init`'s category step
  (slice 04). Each single-switch command previews the same `Steps` as its
  intent sent through `--changes`.
- Any refused intent refuses the whole batch with every reason; nothing is
  written.
- Source-level intents resolve same-folder pairs through
  `selection.toggle` and report the kept skill in `Steps.kept`.
- Remove is not an intent (D6).
- The desired state is saved before the plan runs, so an interrupted batch
  is finished by `stack apply` (closed-spec invariant).
- `Intent` and `Changes` are wire types, so they live in `src/contract.ts`
  (B01b); `src/changes.ts` owns the shape check (`changesOf`, shared by
  the CLI and the server), `intend`, the intents a single-switch command
  sends (`intentsFor`) and the labels (`labelsOf`) (B04a).
- A `disk` intent with `on: false` records the skill in config `disabled`
  and the plan disables it. With `on: true` it drops the key from
  `disabled` and, when the skill is in the disabled store, lists it in
  `releasing`, so the plan enables it and a run cut short is finished by
  `stack apply`. A skill hashstack installed that no category or connected
  app chooses is refused: apply would disable it again (B04b).
- A refused batch exits 1 with one line per reason on stderr, under
  `--dry-run --json` too; nothing is printed on stdout and nothing is
  written.
- Until 03a's `Steps` lands, today's `Preview` carries `kept` and
  `intents`, both present on every preview made from intents (single
  switches included) and absent from `stack apply`'s.

## Health: `src/health.ts`

`hashstack health [--json]` (was `doctor`). Slower than status: it may run
`claude plugin list --json` once, probe PATH and run version probes through
the `Runner`. It never fetches. Panel and gpui call it after first paint.
`plugins` (07c) comes from the same read every other item uses, made
with Claude's plugin port, so `unfinishedApply` and `stack apply
--dry-run` see the same plugins. It is `unavailable` when `claude` didn't
answer (the records read from `installed_plugins.json` have `enabled:
"unknown"`); with no `installed_plugins.json` Claude has no plugins, so
`claude` isn't started and it is `ok` with empty lists (B07c-1).
`conflicts` are the selection resolver's `plugin` warnings whose skill is
loaded, each with the `pluginConflict` fix; `cost` has one row per
enabled plugin, its loaded skills billed with `tokenBill`; `reenabled`
holds the ids of plugin skill rows in state `reenabled` (B07c-2).

```ts
type Health = {
  checkedAt: string;
  attention: Attention[];               // Home's "Needs your attention", in this order
  needs: NeedResult[];
  plugins:
    | { state: "ok"; conflicts: ConflictView[]; cost: { plugin: string; skills: number; bytes: number; tokens: number }[]; reenabled: string[] }
    | { state: "unavailable"; reason: string };   // claude missing or failed: the rest of health still answers
  checks: { label: string; ok: boolean; detail: string }[];   // the old doctor lines: lockfile, personal rules path, …
};

type Attention = {
  kind: AttentionKind; key: string;     // key is stable across runs for one finding
  title: string; detail: string;        // from words.ts templates
  severity: "act" | "info";
  fix: Fix | null;                      // exactly one fix, or none for info
};
type AttentionKind =
  | "needMissing" | "testedVersionMoved" | "pluginConflict" | "unfinishedApply" | "rulesNotSetUp"
  | "reenabledByPlugin" | "updateAvailable" | "brokenLink" | "installedTwice" | "disabledByHand" | "configNotice";
type Fix = { action: ActionId; body: Record<string, unknown>; label: string } | { docs: string; label: string };
```

| Kind | Source | Fix |
|---|---|---|
| `needMissing` | `needs.ts` result `notFound` for a source in use (a pick, a preset's `manual`, or a connected app) | `stack-apply` ("Install it") when the requirement has an `install` recipe whose package manager is on PATH ([../requirement-installs.md](../requirement-installs.md)); else the docs link, the detail naming the missing package manager when there is a recipe; without `docs`, none and the item is info (secrets and env vars are never probed) |
| `testedVersionMoved` | a chosen preset's `check.commits[source]` ≠ the source's `ref` | none; info only (curator fault, enforced in CI) |
| `pluginConflict` | manifest `conflicts[].plugin` and Claude reports it enabled | `changes-apply` with one `plugin` intent, `on: false` ("Disable the plugin", as mockup C2) |
| `unfinishedApply` | `stack apply --dry-run` has steps, other than only re-disabling `reenabled` rows (that is `reenabledByPlugin`); install steps for programs don't count (each is its `needMissing` item) | `stack-apply` |
| `rulesNotSetUp` | an installed agent with rules `notSetUp` or `missing` | `rules-refresh` |
| `reenabledByPlugin` | row state `reenabled` | `stack-apply` |
| `updateAvailable` | global rows with `updateAvailable`; one item for all of them (B08-5) | `skill-update-all` |
| `brokenLink` | row state `missing` | `skill-remove` |
| `installedTwice` | loaded rows (`enabled`, `reenabled`) whose `installedTwice` names another loaded row (the existing same-name check in `src/inventory.ts`); one item per name | none; info only (D39) |
| `disabledByHand` | a chosen skill also in config `disabled` (the check `plan.ts` already warns about) | `changes-apply` with one `disk` intent, `on: true` (D39) |
| `configNotice` | `stack-config.ts` `notice()` | none |

## Needs: `src/needs.ts`

`Requirement` is the manifest's (below), owned by `src/manifest.ts`.

```ts
needs(sources: Record<string, Source>, locate: (bin: string) => string | null, run: Runner, at: { path: string; home: string }): NeedResult[]

type NeedResult = {
  source: string; label: string; docs: string | null;
  state: "met" | "notFound" | "cantCheck";
  found?: { bin: string; path: string; version?: string };   // the first bin, when every bin was found (with the version its probe printed)
  why?: string;                         // cantCheck: "check this yourself", or the desktop-PATH reason; notFound: the version found and the min
  installs: boolean;                    // apply installs it: notFound, with a recipe whose package manager is on PATH (W2)
  line: string;                         // the whole sentence a choice shows (words.md "Needs"), so no client composes it (W2)
};
```

- Health checks every requirement of every source, manifest and connected
  apps alike, so a category page can say what an unchosen choice needs;
  only a source in use raises `needMissing` (B07b-1).
- Every `bin` must be on PATH for `met`; a `version.min` compares the first
  `x.y[.z]` the probe prints on stdout or stderr, numerically per part
  (`3.9` < `3.10`). A probe that fails, times out (5 s) or prints no
  version reads `cantCheck` (B07b-3). Each distinct probe runs once.
- A probe runs only the program `locate()` found, with the manifest's
  `args`; nothing else is started, not even `which` (B07b-2). The one
  exception is an install step the user confirmed in a preview: a
  requirement's `install` recipe, run by `stack apply`
  ([../requirement-installs.md](../requirement-installs.md), RI-4).
- PATH lookup has one owner: `locate()` moves out of `src/cli.ts` with
  agent detection into `src/agents.ts` (07a), then into `src/needs.ts`
  (07b), which `src/agents.ts` imports (D25, D33). It walks PATH itself;
  on Windows it tries `.exe`, `.cmd`, `.bat` and `.com`, and a `python3`
  that isn't found is looked for as `python` (B07b-4).
- Env vars and secrets (a `WOKWI_CLI_TOKEN`, an API key) are never read;
  their part of a requirement is its own `"by-hand"` requirement, label and
  docs only. No environment variable but PATH is read.
- The CLI adds no login-shell lookup of its own; it checks the PATH it is
  given (the desktop apps may hand it their login shell's PATH, B05a3-1).
  When a `bin` isn't found and no PATH entry is inside the home folder
  (resolved, compared by path segment), the need reads `cantCheck` with the
  desktop-PATH reason (B05a3-2), and so does one found below `min`; a
  found `bin` new enough reads `met` whatever the PATH.

## Manifest additions (`stack/manifest.json`, `stack/connectors.json`; owner `src/manifest.ts`)

`src/manifest.ts` owns `SkillRef`, `Check`, `Requirement`, `Offer` and
`Preset`; `src/contract.ts` re-exports the ones on the wire.

```ts
type Offer = { name: string; licence?: string; credit?: string; path: string };   // path: the skill's SKILL.md at the pin, repo-relative: a lockfile skillPath verbatim
type Preset = { title: string; about: string; recommended?: boolean; picks: SkillRef[]; manual?: string[]; check?: Check };
type Requirement = { label: string; docs?: string; check?: { bin: string[]; version?: { args: string[]; min: string } } | "by-hand"; install?: Install };
type Install = { npm: string; version: string } | { uv: string; version: string; then?: string[][] };   // specs/requirement-installs.md
```

- `path` matches `^([\w.@-]+/)*SKILL.md$` (any case), has no `.` or
  `..` segment and no leading `/`, and is required for every skills-cli
  offer. It is the `skillPath` a pinned `skills add -p` wrote
  into a throwaway project's `skills-lock.json` at curate time (B05a1-1):
  `scripts/curate.ts <repo> <sha> --paths <lockfile>` prints it; the
  weekly `tests/stack-network.e2e.ts` checks it against a real install.
  The runtime fetch is `raw.githubusercontent.com/<repo>/<commit>/<path>`
  (D2).
- `about` is one plain sentence, at most 140 characters, required.
- `requires[].check` is optional; without it the need reads `cantCheck`.
  `bin` names programs (no path separators); every one must be on PATH.
  `version` probes the first `bin` with `args`; `min` is `x[.y[.z]]`.
  Each arg is a plain word or flag (`--version`, `-V`), nothing a shell
  would read (B07b-2).
- `requires[].install` is the recipe `stack apply` may run for a program
  check: an npm or PyPI package at an exact `x.y.z`, each field checked
  whole, and only with `check: { bin }`. Shape, rules and when a step is
  planned: [../requirement-installs.md](../requirement-installs.md).

## Curated summaries: `stack/summaries.json`

```json
{ "version": 1, "summaries": { "<owner/repo>@<40-hex sha>": { "<skill name>": "One plain sentence." } } }
```

- Keyed by repo and commit, so moving a pin hides stale summaries.
- A summary is one plain sentence of at most 140 characters (it ends in
  `.`, `!` or `?`, and holds no other sentence end). `parseSummaries`
  checks the shape only; a key for an old commit still loads and is
  simply never matched.
- `scripts/check-pins.ts` fails on a key that is not a current pin, or a
  name the listing at that pin lacks.
- Written by `scripts/curate.ts --summaries` (candidates for skills whose
  own line is missing or unclear), filled by an agent at curate time,
  reviewed by a human before commit (H3). Never generated on a user's
  machine. The script prints candidates with empty strings; the file
  holds approved text only.
- Display: the own description is the text; the summary, when present, is
  the short line on rows. The details view shows both, labelled.

## Skill description and text: `src/describe.ts`

`hashstack skills show <id|ref> [--json]` (extends today's `skills show
<id>`): an id addresses a skill on disk or disabled; a ref addresses an
offer or a listed skill at the pin, installed or not.

```ts
type SkillDescription = {
  name: string; ref: SkillRef | null; id: string | null;
  state: SkillRow["state"] | "notInstalled";
  own: string | null; ownFrom: "disk" | "disabled" | "cache" | "listing" | null;
  summary: string | null;
  tokens: Tokens;
  licence: string | null; credit: string | null;
  testedVersion: { repo: string; commit: string; checked: string | null } | null;
  readers: { agent: AgentName; label: string; confidence: "documented" | "probed" | "unconfirmed" }[];
  similar: Similar[];
  actions: ActionId[];                  // what the details view may offer
  toggle: SkillSwitch[];                // the `skill` or `disk` intents: what its Enable or Disable adds to Unsaved changes (W4a)
};
type SkillText = {
  name: string; text: string;           // plain text; never rendered as HTML anywhere
  from: "disk" | "disabled" | "cache" | "fetched";
  bytes: number; truncated: boolean;    // cap 256 KB
};
// --json prints { description: SkillDescription, text: SkillText | { unavailable: string } }
```

`toggle` is the CLI's answer to "what does Enable or Disable mean for this
skill", so no client picks an intent kind or a category: for a skill on
disk or disabled, the intents `enable|disable <id>` sends (`intentsFor` in
`src/changes.ts`, its `on` the opposite of the current state); for a skill
not installed, Enable (or Disable, when a category already chooses it) in
the one released category whose sources hold it. Empty when there is no
switch (a broken link, no single category, or a batch `intend` would
refuse, such as a skill a connected app brings), and then `actions` leaves
out `changes-apply`. Every intent in it has the same `on`, so the button
says Enable or Disable from that. `actions` offers `stack-manage` only for
a skill `stack manage <id>` would take (its lockfile entry names an offer
and a commit), and never `skill-restore`: a removed skill has no id or
row to describe, so Restore belongs to the list of removed skills (W4b).

`src/describe.ts` also exports two sync functions, `own(…)` (a skill's own
description: the frontmatter on disk, of the disabled copy or of the
cached SKILL.md at the pin, else the cached listing at the pin) and
`tokensFor(…)` (a `Tokens` value), built on `frontmatter()` and
`tokensOf()` from `src/inventory.ts`. `cardSource` (which builds each
`CardSkill`), `PresetView.tokens` and `compare --json` call them, so there
is one description rule and one token rule (06).

## Rule text: `hashstack rules show core|personal [--json]` (slice 08)

```ts
type RulesText = { which: "core" | "personal"; path: string; exists: boolean; text: string; bytes: number };
```

Read-only. The panel's `/api/rules?which=` runs this command; gpui runs it
directly. Plain text, never rendered. `core` is the file agents import
(the checkout's `core/AGENTS.md`, or an installed package's copy in the
config folder); `personal` is Your personal rules. A file that isn't there
reads as `exists: false`, `text: ""`, `bytes: 0`.

## Read commands added in slice 08

Each is read-only and prints one JSON value with `--json`; the field names
are these, and the types live in `src/contract.ts`.

```ts
// projects --json: every configured project folder, as config holds it (one that no longer exists is listed, so it can be removed)
type ProjectListed = { path: string; pathDisplay: string };
// profile show <name> --json: a saved profile, or a shipped example not created yet
type ProfileShown = {
  name: string; active: boolean; example: boolean;
  ruleFiles: { agent: string; path: string }[];   // the rule files it holds, `~` form
  stack: { categories: Record<string, Choice | { preset: string; picks: SkillRef[] }>; connected: string[]; disabled: { key: DisableKey; label: string }[]; plugins: Record<string, boolean> } | null;   // null: rule files only
};
// backup list --json: every rule-file backup, oldest first; files are HOME-relative paths it copied
type BackupListed = { id: string; created: string; files: string[] };
// deploy show <name> --json: the target as agents read it in DEPLOY.md
type DeployShown = { name: string; text: string };
// update --check --json: nothing written; `latest` null with `why` when the check couldn't run
type UpdateCheck = { install: "clone" | "package"; have: string; latest: string | null; newer: boolean; why: string | null };
```

- `skills --json` takes `--search <text>` (name or description,
  case-insensitive substring), `--sort tokens|name` (tokens: largest
  first; name: A to Z; default: the scan's order), `--scope
  global|<project folder>` (a listed project folder) beside `--state`,
  `--agent`, `--owner`, `--duplicates` and `--updates`. A flag's value is
  never read as another flag.
- Each row of `skills --json` (`ListedRow`) also carries what All skills
  shows and sends (W4b):

  ```ts
  ownerLabel: string;                   // where it comes from: the category's or connected app's title, "Claude plugin <name>", or WORDS.owner's words
  stateLabel: string;                   // WORDS.state's label, or "Disabled by hand" when config's `disabled` holds it
  indicators: string[];                 // in order: Update available, Installed twice, Similar to X (and N more)
  toggle: SkillSwitch[];                // what its switch adds to Unsaved changes: SkillDescription.toggle's intents, empty when it has no switch
  ```
  Its `disableRefused` is the reason a locked switch shows: what
  `disable <id>` (or `enable <id>`, for a disabled skill) refuses with. It is
  set only while `toggle` is empty, and never on a broken link (W4c).
- `GET /api/skills?search=&sort=&state=&scope=` passes exactly those four
  through as `skills --json` flags and answers `{ skills }`, that command's
  output. `GET /api/plugins` answers `plugin list --json` (W4c).
- `GET /api/upstream?source=<id>` takes a category's source or a connected
  app's, and so does `sources <id>`; `sources` without an id lists the
  categories' only (W4c).
- `GET /api/deploy?name=<target>` answers `deploy show <name> --json` (W6c).
- `GET /api/profile?name=` answers `profile show <name> --json` (the name
  checked against the profile-name pattern; 404 when it can't be read) and
  `GET /api/backups` answers `backup list --json` (W6b). Project folders
  need no route: `status` has `projects` and `projectsDisplay`.
- `GET /api/update-check` answers `update --check --json`. It is the one
  route that reaches a remote, so the panel asks it only when a person
  presses "Check for updates" (D22).
- `update --check`: a clone compares `git ls-remote origin HEAD` with its
  own `HEAD`, and `newer` is true only when the remote commit is not
  already in the local history (`git merge-base --is-ancestor`), so a
  checkout ahead of origin reads as up to date. An installed package
  compares `npm view hashstack version` with its `package.json` version,
  numerically. Both run through the `Runner` with a time limit; there is
  no runtime fetch.

## Fetching: `src/fetch.ts`

```ts
type Fetcher = (url: string) => Promise<{ status: number; type: string; text: string }>;
```

- Allowed URLs only: `https://raw.githubusercontent.com/<REPO>/<COMMIT>/<path>`
  and `https://api.github.com/repos/<REPO>/git/trees/<COMMIT>?recursive=1`,
  with `REPO` and `COMMIT` from `src/manifest.ts`. Anything else throws
  before a socket opens.
- Tests point the base at a loopback fixture server
  (`HASHSTACK_FETCH_BASE=http://127.0.0.1:<port>`); the override accepts
  loopback only. `tests/fetch.test.ts` proves no request leaves loopback.
- No auth header, no token, no redirects, a time limit. The tree call is
  used only for skills outside the curated offers ("Everything this
  source offers"), once per repo@commit, cached.
- A non-curated name's candidates are the tree's SKILL.md files in a
  folder named like the skill; each is fetched and kept when its
  frontmatter name is the skill's. One candidate, or several with the
  same blob sha, is served; copies that differ read `unavailable`: which
  one installs is the skills CLI's call (B05a1-1, B06-2). A truncated
  tree reads `unavailable` too.
- `unavailable` is a fixed sentence per cause; it never carries an
  error's own text.

## Cache paths (all under `~/.cache/hashstack/`, beside the existing `upstream/`)

| Path | Holds | Written by |
|---|---|---|
| `upstream/<owner>__<repo>@<sha>.json` | the listing (exists today) | `src/upstream.ts` |
| `skill-md/<owner>__<repo>@<sha>/<encodeURIComponent(name)>.md` | SKILL.md text at the pin; a text over the 256 KB cap is never cached | `src/describe.ts` |
| `trees/<owner>__<repo>@<sha>.json` | the tree's SKILL.md paths → blob sha, for non-curated skills | `src/describe.ts` |

Cache writes are atomic (`writeJson` or the same `.part` and rename for
text). A cache entry is keyed by commit, so it never goes stale.

## Golden fixtures

`tests/panel-fixture.ts` builds each scenario in a temp HOME with
`isolatedEnv()` and `fakeBin()` (PATH holds only the fakes, so agent
detection reads the HOME alone) and runs the real CLI.
`tests/panel-contract.test.ts` compares the outputs to
`tests/fixtures/panel/scenarios/<scenario>/<output>.json` and rewrites
them when `HASHSTACK_UPDATE_GOLDEN=1`. Slice 01 writes `status`, `skills`,
`plugins` (`plugin list --json`), `sources`, `compare-design` and
`steps-*` (the `--dry-run --json` previews); `health` (07a) and `show-*`
(06) join with their commands. The temp HOME inside goldens is
normalised to `~` and ISO timestamps to `2026-01-01T00:00:00.000Z`.
gpui tests load them with `include_str!`. The web build type-checks
against `src/contract.ts` itself, not against the goldens: TypeScript
widens an imported JSON file's string literals to `string`, so a golden
can't be assigned to the contract's unions (see decisions.md, "Added
during the build", slice 01).

Scenarios: `fresh`, `populated`, `conflicts`, `interrupted`, `offline`,
`protected` (a linked root, a plugin read from its marketplace folder, an
unknown plugin state).
