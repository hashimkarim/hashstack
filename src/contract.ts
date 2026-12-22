/**
 * The JSON types: every shape that crosses the CLI boundary, as the `--json`
 * commands print it. The one owner: the CLI modules that produce these
 * import them from here, the web panel imports them type-only, and the gpui
 * model is checked against the goldens generated from the same output
 * (tests/panel-contract.test.ts). Shapes: specs/panel/data.md.
 *
 * Types only, imported only from src/manifest.ts and src/words.ts (pure), so nothing from
 * Node reaches the panel's build (tests/contract.test.ts).
 */
import type { Check, Install, Installable, Listing, Requirement, SkillRef } from "./manifest.ts";
import type { AgentName } from "./words.ts";

export type { AgentName, Check, Install, Installable, Listing, Requirement, SkillRef };

// ---------------------------------------------------------------- selection

/** What config.json stores per category. A category that isn't listed is "off". */
export type Choice = "off" | { preset: string } | { ownMix: SkillRef[] };
/** What the panel shows: an own mix equal to a preset's picks shows as that preset. */
export type Mode = "off" | "ownMix" | { preset: string };
/** `label` is the kind's, from src/words.ts. */
export type Warning = { kind: "conflict" | "plugin" | "samePlace"; label: string; refs: SkillRef[]; why: string; plugin?: string };

// ---------------------------------------------------------------- changes (stack apply --changes)

/** One unsaved change the panel or gpui sends; src/changes.ts `intend` gives it meaning. */
export type Intent =
  | { kind: "choose"; category: string; to: "off" | "ownMix" | { preset: string } }
  | { kind: "skill"; category: string; ref: SkillRef; on: boolean }
  /** Enable all / Disable all: the CLI expands the source, so no ref list crosses the server. */
  | { kind: "source"; category: string; source: string; on: boolean }
  | { kind: "connector"; id: string; on: boolean }
  | { kind: "plugin"; id: string; on: boolean }
  /** A hand disable by row id; `on: true` releases it. */
  | { kind: "disk"; id: string; on: boolean };
/** One skill's switch: in a category, or a hand disable. */
export type SkillSwitch = Extract<Intent, { kind: "skill" | "disk" }>;
/** What `stack apply --changes <file|->` reads: at most 500 intents. */
export type Changes = { version: 1; intents: Intent[] };
/** A same-folder pair an Enable resolved: `kept` is on, `dropped` was switched off. */
export type Kept = { kept: SkillRef; dropped: SkillRef; why: string };

// ---------------------------------------------------------------- skills on disk

/** A skills folder an agent reads (src/readers.ts `ROOTS` maps each to its path). */
export type ReaderRoot = "claude" | "agents" | "codex" | "gemini" | "cursor" | "gemini-config" | "antigravity" | "claude-synced";
/** documented: the agent's docs say so; probed: a recorded probe saw it happen; unconfirmed: neither. */
export type Confidence = "documented" | "probed" | "unconfirmed";
export type Scope = "global" | { project: string };
/** What disable.ts moves: a folder in a reader root, or a skill inside a Claude plugin. A row's id is idOf(its key). */
export type DisableKey =
  | { root: ReaderRoot; name: string }
  | { project: string; root: ReaderRoot; name: string }
  | { plugin: string; skill: string };
export type Owner =
  | { kind: "category"; category: string; ref: SkillRef }
  | { kind: "connector"; connector: string }
  | { kind: "plugin"; plugin: string }
  | { kind: "notChosen"; ref: SkillRef }
  | { kind: "yours" };
/** One skill any agent can see, as the inventory scan finds it (src/inventory.ts). */
export type SkillRow = {
  id: string;
  name: string; dir: string; description: string;
  bytes: number;
  tokens: number;
  where: { scope: Scope; root: ReaderRoot | "plugin"; path: string; link?: string };
  owner: Owner;
  readers: { agent: AgentName; confidence: Confidence }[];
  state: "enabled" | "disabled" | "reenabled" | "missing";
  /** Other rows with the same name. */
  installedTwice: string[];
  similar: Similar[];
  /** A skill hashstack installed whose recorded commit isn't its source's pin now. */
  updateAvailable?: { have: string; pin: string };
  /** Your own skill whose skills-lockfile entry names a source, so `skills update` can move it (unpinned). */
  tracked?: { source: string };
};
/**
 * One row of `skills --json`: the scan row with a `~`-form beside each path
 * (`<field>Display`), and what each explorer action would do.
 */
export type ListedRow = Omit<SkillRow, "where"> & {
  where: {
    scope: "global" | { project: string; projectDisplay: string };
    root: ReaderRoot | "plugin";
    path: string;
    pathDisplay: string;
    link?: string;
    linkDisplay?: string;
  };
  /** Why its switch is locked (`toggle` is empty): what `disable <id>`, or `enable <id>` for a disabled skill, refuses with. */
  disableRefused?: string;
  /** Why remove would refuse it: a category picks it, or a connected connector brings it. */
  removeRefused?: string;
  /** Where it comes from: its category's or connected app's title, its Claude plugin, or WORDS.owner's words. */
  ownerLabel: string;
  /** Its state's label, or "Disabled by hand" when config holds the switch. */
  stateLabel: string;
  /** What else a list says about it, in order: Update available, Installed twice, Similar to X. */
  indicators: string[];
  /** What its switch adds to Unsaved changes, as `SkillDescription.toggle`; empty when it has no switch. */
  toggle: SkillSwitch[];
  /** What Update runs, when it would change something: to the pin, through skills update, or through claude plugin update. */
  update: "pin" | "unpinned" | "plugin" | null;
};
/** One row of `plugin list --json`. `enabled` is "unknown" when `claude` couldn't answer. `disableRefused`: why its skills can't be disabled one by one. */
export type PluginListed = { id: string; version: string; enabled: boolean | "unknown"; disableRefused?: string };

// ---------------------------------------------------------------- describe (skills show)

/** A token figure: exact from SKILL.md frontmatter on disk, disabled or cached; else an estimate ("about") from the listing description. Null when neither is known. */
export type Tokens = { value: number; exact: boolean } | null;
/** A skill that says nearly the same thing (one shape for SkillRow, CardSkill and SkillDescription). */
export type Similar = { ref: SkillRef | null; id: string | null; name: string };
/** What the details view shows about any skill: on disk, disabled, or only offered (src/describe.ts). */
export type SkillDescription = {
  name: string;
  ref: SkillRef | null;
  /** The inventory row id when it is on disk or disabled. */
  id: string | null;
  state: SkillRow["state"] | "notInstalled";
  /** Its own description: the frontmatter on disk, of the disabled copy or of the cached SKILL.md at the pin, else the cached listing at the pin. */
  own: string | null;
  ownFrom: "disk" | "disabled" | "cache" | "listing" | null;
  /** The curated summary for this repo at its pin, if one exists. */
  summary: string | null;
  tokens: Tokens;
  licence: string | null;
  credit: string | null;
  /** The source's pin; `checked` is the date of the newest preset check at that commit. */
  testedVersion: { repo: string; commit: string; checked: string | null } | null;
  readers: { agent: AgentName; label: string; confidence: Confidence }[];
  similar: Similar[];
  /** What the details view may offer; `changes-apply` only when `toggle` holds a switch. */
  actions: ActionId[];
  /** What its Enable or Disable adds to Unsaved changes, all with the same `on`; empty when it has no switch (src/changes.ts `switchOf`). */
  toggle: SkillSwitch[];
};
/** A SKILL.md as plain text, never rendered as HTML anywhere. `bytes` is the whole file's size; past 256 KB the text is cut and `truncated` set. */
export type SkillText = { name: string; text: string; from: "disk" | "disabled" | "cache" | "fetched"; bytes: number; truncated: boolean };
/** `skills show <id|ref> --json`. */
export type SkillShown = { description: SkillDescription; text: SkillText | { unavailable: string } };

// ---------------------------------------------------------------- steps

/** One step of a plan (src/plan.ts). */
export type Op =
  | { op: "enable"; disabledId: string }
  | { op: "disable"; key: DisableKey }
  /** Two managed picks that share a folder: `out`, in place, takes the folder's disabled slot and the disabled one comes back. */
  | { op: "swap"; disabledId: string; out: SkillRef }
  /** `refs[i]` is the SkillRef of `names[i]`, so the install record is keyed without the manifest. */
  | { op: "install"; repo: string; ref: string; names: string[]; refs: SkillRef[]; scope: Scope }
  | { op: "plugin"; id: string; enabled: boolean }
  /** A program a source in use needs, installed by its recipe (specs/requirement-installs.md). Shown as an `install` step. */
  | { op: "tool"; source: string; requirement: Installable }
  | { op: "manual"; source: string; note: string };
/** Every action the panel and gpui may ask the server to run (src/actions.ts). */
export type ActionId =
  | "stack-apply" | "skill-remove" | "skill-restore" | "skill-update" | "stack-manage" | "plugin-update"
  | "rules-refresh" | "rules-setup" | "rules-profiles" | "backup" | "backup-restore" | "profile-use" | "profile-save" | "profile-new" | "profile-remove"
  | "projects-add" | "projects-remove" | "try" | "deploy-save" | "deploy-remove" | "agent-install" | "setup-done"
  | "changes-apply" | "skill-update-all" | "hashstack-update" | "hook-install" | "hook-uninstall"
  | "folder-add" | "folder-apply" | "folder-follow" | "folder-remove";
export type StepKind = "enable" | "disable" | "swap" | "install" | "plugin" | "manual" | "write" | "run" | "backup" | "restore" | "remove";
/** One step, its whole line in `text`, verb included ("Disable agents:frontend-design"). */
export type Step = { kind: StepKind; text: string; destructive: boolean };
/**
 * What every `--dry-run --json` prints (src/steps.ts): the steps in run
 * order, numbered from 1 by whoever shows them, and what to know first.
 * `title` is the action's confirm title, from src/words.ts.
 */
export type Steps = {
  action: ActionId;
  title: string;
  steps: Step[];
  warnings: string[];
  notices: string[];
  excluded: string[];
  kept: Kept[];
  /** On a preview made from intents (changes-apply): one plain label per intent, in the order sent. */
  intents?: { label: string }[];
  nothingToDo: boolean;
};

// ---------------------------------------------------------------- status --json

/** Where one card skill stands on disk. */
export type SkillState = "enabled" | "disabled" | "outsideHashstack" | "notInstalled";
/**
 * `curated: false`: a current pick from the source's whole listing (everything this source offers).
 * `id`, `description`, `tokens` and `updateAvailable` come from the disk and the cached listing only, through src/describe.ts.
 */
export type CardSkill = {
  ref: SkillRef; name: string; dir: string; licence: string; credit: string; state: SkillState; curated: boolean;
  /** The inventory row id when on disk or disabled: the join key to the details view. */
  id: string | null;
  description: string | null;
  summary: string | null;
  tokens: Tokens;
  updateAvailable: { have: string; pin: string } | null;
  similar: Similar[];
  /** Every duplicate row id for this skill's name (empty unless 2+ rows share the name). */
  installedTwice: string[];
  /** What its switch on the category page adds, all with the same `on`: the switch now shows the opposite. Empty for a connected app's skill. */
  toggle: SkillSwitch[];
};
/** A source as a card shows it: credit, licence, needs, and each offered skill with where it stands. `listing`: whether its listing at the pin is cached. */
export type CardSource =
  | { id: string; kind: "skills-cli"; repo: string; ref: string; licence: string; credit: string; requires: Requirement[]; skills: CardSkill[]; listing: "cached" | "notCached" }
  | { id: string; kind: "manual"; url: string; note: string; credit: string; licence: string | null; requires: Requirement[]; listing: null };
/** `requires`: the union over the preset's sources, by label. `tokens`: the sum of its picks' tokens. */
export type Preset = { id: string; title: string; about: string; recommended: boolean; picks: SkillRef[]; manual: string[]; check: Check | null; requires: Requirement[]; tokens: Tokens };
export type Category = {
  id: string;
  title: string;
  description: string;
  question: string;
  comingSoon: boolean;
  choice: Choice;
  mode: Mode;
  /** "Off", "Your own mix" or the preset's title. */
  modeTitle: string;
  picks: SkillRef[];
  manual: string[];
  presets: Preset[];
  sources: CardSource[];
  listed: Listing[];
  /** Skills in this card that install into one folder: ticking one unticks the other; `keep[ref]` disables the other(s). */
  pairs: { refs: SkillRef[]; label: string; why: string; keep: Record<SkillRef, Fix> }[];
};
/** `status --json`'s `stack`, and `stack --json`. */
export type StackView = { categories: Category[]; conflicts: ConflictView[]; plan: Steps; notices: string[] };
export type Connector = { name: string; title: string; description: string; question: string; on: boolean; source: CardSource };
/** Always-on bytes by who put them there, the core first. `name` is the category or connector; `tokens` is tokensOf(bytes). */
export type Layer = { kind: "core" | "overlay" | "category" | "connector" | "own"; name?: string; label: string; bytes: number; tokens: number; skills: number | null };
export type RulesState = "setUp" | "notSetUp" | "missing" | "projectLevel";
/** A deploy target: references, never values. */
export type Target = {
  name: string;
  kind: string | null;
  host: string | null;
  user: string | null;
  port: number | null;
  url: string | null;
  notes: string | null;
  secrets: { key: string; ref: string }[];
};
/** Everything `status --json` prints. */
export type State = {
  setup: { done: boolean };
  /** `rulesOk`: the rules need nothing (set up, or read per project); null when the agent isn't found. `label` and `rulesLabel` from src/words.ts. */
  agents: { name: AgentName; label: string; found: boolean; rules: RulesState | null; rulesLabel: string | null; rulesOk: boolean | null }[];
  rules: {
    files: { agent: string; path: string; exists: boolean; own: boolean }[];
    /** `examples`: shipped profiles not created yet; switching to one creates it. */
    profiles: { active: string | null; list: { name: string; agents: string[] }[]; examples: string[] };
    backups: { id: string; files: number }[];
  };
  core: { bytes: number; overlayBytes: number; overlay: string };
  /** Your personal rules (the overlay), view-only. */
  personalRules: { path: string; exists: boolean; bytes: number };
  skills: { name: string; bytes: number }[];
  layers: Layer[];
  stack: StackView;
  home: string;
  /** Project folders whose skills are listed too; `projectsDisplay` is the same list in `~` form. */
  projects: string[];
  projectsDisplay: string[];
  /** Removed skills, kept as backups. */
  removed: { id: string; origin: string; originDisplay: string; removedAt: string }[];
  connectors: Connector[];
  deploy: Target[];
  /** The page checks input with these before sending; the server re-checks. */
  deployRules: { name: string; secretKey: string; looksSecret: string; refs: { pattern: string; hint: string }[] };
  /** The profile-name pattern's source. */
  profileRules: { name: string };
};

// ---------------------------------------------------------------- read commands (slice 08)

/** `rules show core|personal --json`: plain text, never rendered. */
export type RulesText = { which: "core" | "personal"; path: string; exists: boolean; text: string; bytes: number };
/** One row of `projects --json`, as config holds it. */
export type ProjectListed = { path: string; pathDisplay: string };
/** `profile show <name> --json`: what a profile holds; `stack` is null for rule files only. */
export type ProfileShown = {
  name: string;
  active: boolean;
  /** A shipped example not created yet: `profile use` creates it. */
  example: boolean;
  ruleFiles: { agent: string; path: string }[];
  stack: { categories: Record<string, Choice | { preset: string; picks: SkillRef[] }>; connected: string[]; disabled: { key: DisableKey; label: string }[]; plugins: Record<string, boolean> } | null;
};
/** One row of `folder list --json` (specs/folders): `agent` for an agent's own layout, `with` what it holds beside the profile's picks. */
export type FolderListed = {
  path: string;
  pathDisplay: string;
  profile: string;
  agent?: "claude" | "codex" | "gemini";
  follow?: true;
  with?: ("own" | "apps" | "plugins")[];
  state: "upToDate" | "changed" | "damaged" | "notWritten" | "error";
  /** Why its state can't be told, with state "error". */
  error?: string;
};
/** One row of `backup list --json`: `files` are the HOME-relative paths it copied. */
export type BackupListed = { id: string; created: string; files: string[] };
/** `deploy show <name> --json`: the target as agents read it. */
export type DeployShown = { name: string; text: string };
/** `update --check --json`: `latest` is null, with `why`, when the check couldn't run. */
export type UpdateCheck = { install: "clone" | "package"; have: string; latest: string | null; newer: boolean; why: string | null };

// ---------------------------------------------------------------- agents, sources, compare

/** One row of `agents --json`. */
export type CatalogAgent = {
  id: AgentName;
  label: string;
  blurb: string;
  docs: string;
  featured: boolean;
  installed: boolean;
  /** Where it was found, or null. */
  path: string | null;
  /** The official installer's command line, when there is one. */
  install: string | null;
  signedIn: boolean | null;
  signIn: string | null;
  /** This agent's rules state, when it shares rules with a detected agent. */
  rules: RulesState | null;
};
/** A source's listing at its pin (`sources [<id>] [--all] --json`). */
export type SourceListing = {
  id: string;
  repo: string;
  ref: string;
  state: "curated" | "cached" | "failed" | "empty";
  error?: string;
  skills: { name: string; dir: string; description: string; curated: boolean }[];
};
/** A category's presets side by side (`compare <category> --json`). */
export type Compared = {
  category: string;
  current: Mode;
  presets: {
    id: string;
    title: string;
    recommended: boolean;
    skills: { ref: SkillRef; name: string; licence: string; credit: string; tokens: Tokens }[];
    count: number;
    tokens: Tokens;
    requires: Requirement[];
    manual: string[];
    check: Check | null;
    conflicts: Warning[];
  }[];
  listed: Listing[];
};

// ---------------------------------------------------------------- health (health --json)

/** One button: an action from src/actions.ts with the body the panel sends (it previews first, like any action), or a docs link. `label` from src/words.ts. */
export type Fix = { action: ActionId; body: Record<string, unknown>; label: string } | { docs: string; label: string };
export type AttentionKind =
  | "needMissing" | "testedVersionMoved" | "pluginConflict" | "unfinishedApply" | "rulesNotSetUp"
  | "reenabledByPlugin" | "updateAvailable" | "brokenLink" | "installedTwice" | "disabledByHand" | "configNotice";
/** One item of Home's "Needs your attention". `key` is stable across runs for one finding; `title` and `detail` from src/words.ts templates. */
export type Attention = { kind: AttentionKind; key: string; title: string; detail: string; severity: "act" | "info"; fix: Fix | null };
/** Whether a preset's requirement is met on this computer (src/needs.ts). */
export type NeedResult = {
  source: string; label: string; docs: string | null;
  state: "met" | "notFound" | "cantCheck";
  found?: { bin: string; path: string; version?: string };
  why?: string;
  /** Apply installs it: `notFound`, with a recipe whose package manager is on PATH. */
  installs: boolean;
  /** The whole sentence, from src/words.ts `needLine`. */
  line: string;
};
/** A warning with its one fix: disable the plugin for a plugin conflict, else keep refs[0] by disabling the other(s). */
export type ConflictView = { kind: Warning["kind"]; refs: SkillRef[]; plugin?: string; why: string; label: string; fix: Fix | null };
/** `health --json`: what needs you, after first paint (it may be slower than status). */
export type Health = {
  checkedAt: string;
  /** Home's "Needs your attention", in order: act before info. */
  attention: Attention[];
  needs: NeedResult[];
  /** `unavailable` when Claude is missing or failed: the rest of health still answers. */
  plugins:
    | { state: "ok"; conflicts: ConflictView[]; cost: { plugin: string; skills: number; bytes: number; tokens: number }[]; reenabled: string[] }
    | { state: "unavailable"; reason: string };
  /** The standing checks: skills lockfile, personal rules, each agent found. */
  checks: { label: string; ok: boolean; detail: string }[];
};
