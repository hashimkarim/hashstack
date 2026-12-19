//! What the window shows, as plain data. The contract types mirror
//! `src/contract.ts` field for field and are checked against every golden
//! the CLI generates (`tests/model.rs`); the `State` view below is the home
//! screen's reading of `Status`. No UI code here, so all of it is covered by
//! `cargo test`.
//!
//! Values that are only shown are kept as the CLI's keys (`String`) and
//! labelled through `words`; values the code branches on are enums.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::words;

pub type SkillRef = String;

// ---------------------------------------------------------------- status --json

/// Everything `status --json` prints (`State` in `src/contract.ts`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub setup: Setup,
    pub agents: Vec<StatusAgent>,
    pub rules: Rules,
    pub core: Core,
    pub personal_rules: PersonalRules,
    pub skills: Vec<SkillBytes>,
    pub layers: Vec<Layer>,
    pub stack: StackView,
    pub home: String,
    pub projects: Vec<String>,
    pub projects_display: Vec<String>,
    pub removed: Vec<Removed>,
    pub connectors: Vec<Connector>,
    pub deploy: Vec<Target>,
    pub deploy_rules: DeployRules,
    pub profile_rules: ProfileRules,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Setup {
    pub done: bool,
}

/// `name` is a `words::agent` key, `rules` a `words::rules` key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusAgent {
    pub name: String,
    pub label: String,
    pub found: bool,
    pub rules: Option<String>,
    pub rules_label: Option<String>,
    pub rules_ok: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Rules {
    pub files: Vec<RuleFile>,
    pub profiles: Profiles,
    pub backups: Vec<RuleBackup>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RuleFile {
    pub agent: String,
    pub path: String,
    pub exists: bool,
    pub own: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Profiles {
    pub active: Option<String>,
    pub list: Vec<Profile>,
    pub examples: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    pub name: String,
    pub agents: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RuleBackup {
    pub id: String,
    pub files: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Core {
    pub bytes: u64,
    pub overlay_bytes: u64,
    pub overlay: String,
}

/// Your personal rules (the overlay), view-only.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PersonalRules {
    pub path: String,
    pub exists: bool,
    pub bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillBytes {
    pub name: String,
    pub bytes: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LayerKind {
    Core,
    Overlay,
    Category,
    Connector,
    Own,
}

/// Always-on bytes by who put them there, the core first.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub kind: LayerKind,
    /// The category or connector.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub label: String,
    pub bytes: u64,
    /// The CLI's token count for these bytes; the ruler's total is their sum.
    pub tokens: u64,
    pub skills: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StackView {
    pub categories: Vec<Category>,
    pub conflicts: Vec<ConflictView>,
    pub plan: Steps,
    pub notices: Vec<String>,
}

/// What config.json stores per category.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Choice {
    Off,
    Preset(String),
    OwnMix(Vec<SkillRef>),
}

/// What a category shows: an own mix equal to a preset's picks shows as that preset.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Off,
    OwnMix,
    Preset(String),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub title: String,
    pub description: String,
    pub question: String,
    pub coming_soon: bool,
    pub choice: Choice,
    pub mode: Mode,
    /// "Off", "Your own mix" or the preset's title.
    pub mode_title: String,
    pub picks: Vec<SkillRef>,
    pub manual: Vec<String>,
    pub presets: Vec<Preset>,
    pub sources: Vec<CardSource>,
    pub listed: Vec<Listing>,
    pub pairs: Vec<Pair>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Preset {
    pub id: String,
    pub title: String,
    pub about: String,
    pub recommended: bool,
    pub picks: Vec<SkillRef>,
    pub manual: Vec<String>,
    pub check: Option<Check>,
    pub requires: Vec<Requirement>,
    /// The sum of its picks' tokens; null when any pick has no figure.
    pub tokens: Option<Tokens>,
}

/// A token figure: exact from SKILL.md frontmatter, else an estimate ("about") from the listing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tokens {
    pub value: u64,
    pub exact: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Check {
    pub date: String,
    pub commits: BTreeMap<String, String>,
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Listing {
    pub title: String,
    pub note: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Pair {
    pub refs: Vec<SkillRef>,
    pub label: String,
    pub why: String,
    pub keep: BTreeMap<SkillRef, Fix>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Requirement {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub docs: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<NeedCheck>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub install: Option<Install>,
}

/// How the CLI installs a requirement's program: a package at an exact
/// version, through npm or uv. Shown only; the CLI plans and runs it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Install {
    Npm {
        npm: String,
        version: String,
    },
    Uv {
        uv: String,
        version: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        then: Option<Vec<Vec<String>>>,
    },
}

/// How a requirement is checked: programs on PATH (with an optional
/// minimum version), or only by hand. The CLI decides whether it is met.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum NeedCheck {
    Programs {
        bin: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        version: Option<VersionCheck>,
    },
    ByHand(ByHand),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum ByHand {
    #[serde(rename = "by-hand")]
    ByHand,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct VersionCheck {
    pub args: Vec<String>,
    pub min: String,
}

/// A source as a card shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum CardSource {
    #[serde(rename = "skills-cli")]
    SkillsCli {
        id: String,
        repo: String,
        #[serde(rename = "ref")]
        pin: String,
        licence: String,
        credit: String,
        requires: Vec<Requirement>,
        skills: Vec<CardSkill>,
        /// "cached" or "notCached": whether its listing at the pin is cached.
        listing: String,
    },
    #[serde(rename = "manual")]
    Manual { id: String, url: String, note: String, credit: String, licence: Option<String>, requires: Vec<Requirement>, listing: Option<String> },
}

/// `state` is a `words::card` key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CardSkill {
    #[serde(rename = "ref")]
    pub skill: SkillRef,
    pub name: String,
    pub dir: String,
    pub licence: String,
    pub credit: String,
    pub state: String,
    pub curated: bool,
    /// The inventory row id when on disk or disabled.
    pub id: Option<String>,
    pub description: Option<String>,
    pub summary: Option<String>,
    pub tokens: Option<Tokens>,
    #[serde(rename = "updateAvailable")]
    pub update_available: Option<UpdateAvailable>,
    pub similar: Vec<Similar>,
    #[serde(rename = "installedTwice")]
    pub installed_twice: Vec<String>,
    /// What its switch adds, all with the same `on`.
    pub toggle: Vec<Intent>,
}

/// `kind` is a `words::conflict` key; `label` its words.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Warning {
    pub kind: String,
    pub label: String,
    pub refs: Vec<SkillRef>,
    pub why: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Connector {
    pub name: String,
    pub title: String,
    pub description: String,
    pub question: String,
    pub on: bool,
    pub source: CardSource,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub id: String,
    pub origin: String,
    pub origin_display: String,
    pub removed_at: String,
}

/// A deploy target: references, never values.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Target {
    pub name: String,
    pub kind: Option<String>,
    pub host: Option<String>,
    pub user: Option<String>,
    pub port: Option<u64>,
    pub url: Option<String>,
    pub notes: Option<String>,
    pub secrets: Vec<SecretRef>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SecretRef {
    pub key: String,
    #[serde(rename = "ref")]
    pub reference: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployRules {
    pub name: String,
    pub secret_key: String,
    pub looks_secret: String,
    pub refs: Vec<RefRule>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RefRule {
    pub pattern: String,
    pub hint: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProfileRules {
    pub name: String,
}

// ---------------------------------------------------------------- steps

/// What every `--dry-run --json` prints (src/steps.ts): the steps in run
/// order, numbered from 1 by whoever shows them, and what to know first.
/// `title` is the action's confirm title (`words::action`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Steps {
    pub action: String,
    pub title: String,
    pub steps: Vec<Step>,
    pub warnings: Vec<String>,
    pub notices: Vec<String>,
    /// What the action leaves alone on purpose, e.g. Claude's settings on a rule-backup restore.
    pub excluded: Vec<String>,
    /// Same-folder pairs the batch resolved.
    pub kept: Vec<Kept>,
    /// On a preview made from intents: one plain label per intent, in the order sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intents: Option<Vec<IntentLabel>>,
    pub nothing_to_do: bool,
}

/// One step: `kind` is a `words::step` key, `text` the whole line, verb included.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Step {
    pub kind: String,
    pub text: String,
    pub destructive: bool,
}

/// A same-folder pair an Enable resolved: `kept` is on, `dropped` was switched off.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Kept {
    pub kept: SkillRef,
    pub dropped: SkillRef,
    pub why: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct IntentLabel {
    pub label: String,
}

// ---------------------------------------------------------------- changes (stack apply --changes)

/// What `stack apply --changes -` reads on stdin: at most 500 intents.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Changes {
    pub version: u32,
    pub intents: Vec<Intent>,
}

impl Changes {
    pub fn new(intents: Vec<Intent>) -> Self {
        Self { version: 1, intents }
    }
}

/// One unsaved change; the CLI's `src/changes.ts` gives it meaning.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Intent {
    /// `to` is "off", "ownMix" (starting from the current picks) or a preset.
    Choose { category: String, to: Mode },
    Skill {
        category: String,
        #[serde(rename = "ref")]
        skill: SkillRef,
        on: bool,
    },
    /// Enable all / Disable all: the CLI expands the source.
    Source { category: String, source: String, on: bool },
    Connector { id: String, on: bool },
    Plugin { id: String, on: bool },
    /// A hand disable by row id; `on: true` releases it.
    Disk { id: String, on: bool },
}

// ---------------------------------------------------------------- skills, plugins, sources, compare

/// One row of `skills --json` (`ListedRow`). `state` is a `words::state` key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedRow {
    pub id: String,
    pub name: String,
    pub dir: String,
    pub description: String,
    pub bytes: u64,
    pub tokens: u64,
    #[serde(rename = "where")]
    pub place: Where,
    pub owner: Owner,
    pub readers: Vec<Reader>,
    pub state: String,
    pub installed_twice: Vec<String>,
    pub similar: Vec<Similar>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub update_available: Option<UpdateAvailable>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracked: Option<Tracked>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disable_refused: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remove_refused: Option<String>,
    pub owner_label: String,
    pub state_label: String,
    pub indicators: Vec<String>,
    /// What its switch adds to Unsaved changes; empty when it has no switch.
    pub toggle: Vec<Intent>,
    /// "pin", "unpinned" or "plugin": what Update runs, when it would change something.
    pub update: Option<String>,
}

/// `root` is a reader root, or "plugin".
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Where {
    pub scope: ListedScope,
    pub root: String,
    pub path: String,
    pub path_display: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_display: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ListedScope {
    Global(Global),
    #[serde(rename_all = "camelCase")]
    Project { project: String, project_display: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Global {
    Global,
}

/// Who put a skill there; `kind` is a `words::owner` key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Owner {
    Category {
        category: String,
        #[serde(rename = "ref")]
        skill: SkillRef,
    },
    Connector { connector: String },
    Plugin { plugin: String },
    NotChosen {
        #[serde(rename = "ref")]
        skill: SkillRef,
    },
    Yours,
}

/// `confidence`: "documented", "probed" or "unconfirmed".
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Reader {
    pub agent: String,
    pub confidence: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct UpdateAvailable {
    pub have: String,
    pub pin: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Tracked {
    pub source: String,
}

/// One row of `plugin list --json`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginListed {
    pub id: String,
    pub version: String,
    pub enabled: PluginEnabled,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disable_refused: Option<String>,
}

/// "unknown" when `claude` couldn't answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum PluginEnabled {
    Known(bool),
    Unknown(Unknown),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Unknown {
    Unknown,
}

/// A source's listing at its pin (`sources [<id>] [--all] --json`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SourceListing {
    pub id: String,
    pub repo: String,
    #[serde(rename = "ref")]
    pub pin: String,
    /// "curated", "cached", "failed" or "empty".
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub skills: Vec<ListedSkill>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ListedSkill {
    pub name: String,
    pub dir: String,
    pub description: String,
    pub curated: bool,
}

/// A category's presets side by side (`compare <category> --json`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Compared {
    pub category: String,
    pub current: Mode,
    pub presets: Vec<ComparedPreset>,
    pub listed: Vec<Listing>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComparedPreset {
    pub id: String,
    pub title: String,
    pub recommended: bool,
    pub skills: Vec<ComparedSkill>,
    pub count: u64,
    pub tokens: Option<Tokens>,
    pub requires: Vec<Requirement>,
    pub manual: Vec<String>,
    pub check: Option<Check>,
    pub conflicts: Vec<Warning>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComparedSkill {
    #[serde(rename = "ref")]
    pub skill: SkillRef,
    pub name: String,
    pub licence: String,
    pub credit: String,
    pub tokens: Option<Tokens>,
}

// ---------------------------------------------------------------- skills show --json

/// `skills show <id|ref> --json`: a skill's description and its SKILL.md text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillShown {
    pub description: SkillDescription,
    pub text: ShownText,
}

/// What the details view shows about any skill. `state` is a `words::state` or `words::card` key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDescription {
    pub name: String,
    #[serde(rename = "ref")]
    pub skill: Option<SkillRef>,
    pub id: Option<String>,
    pub state: String,
    pub own: Option<String>,
    /// "disk", "disabled", "cache" or "listing".
    pub own_from: Option<String>,
    pub summary: Option<String>,
    pub tokens: Option<Tokens>,
    pub licence: Option<String>,
    pub credit: Option<String>,
    pub tested_version: Option<TestedVersion>,
    pub readers: Vec<ShownReader>,
    pub similar: Vec<Similar>,
    pub actions: Vec<String>,
    /// What its Enable or Disable adds to Unsaved changes; empty when it has no switch.
    pub toggle: Vec<Intent>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TestedVersion {
    pub repo: String,
    pub commit: String,
    pub checked: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ShownReader {
    pub agent: String,
    pub label: String,
    pub confidence: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Similar {
    #[serde(rename = "ref")]
    pub skill: Option<SkillRef>,
    pub id: Option<String>,
    pub name: String,
}

/// The SKILL.md as plain text, or why there is none.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ShownText {
    Text(SkillText),
    Unavailable { unavailable: String },
}

/// `from` is "disk", "disabled", "cache" or "fetched"; past 256 KB `text` is cut and `truncated` set.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillText {
    pub name: String,
    pub text: String,
    pub from: String,
    pub bytes: u64,
    pub truncated: bool,
}

// ---------------------------------------------------------------- health --json

/// `health --json`: what needs you, asked after first paint (`Health`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    pub checked_at: String,
    /// Home's "Needs your attention", act before info.
    pub attention: Vec<Attention>,
    pub needs: Vec<NeedResult>,
    pub plugins: PluginFacts,
    pub checks: Vec<HealthCheck>,
}

/// One attention item. `kind` is an `AttentionKind`, `severity` "act" or "info"; the CLI writes `title` and `detail`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Attention {
    pub kind: String,
    pub key: String,
    pub title: String,
    pub detail: String,
    pub severity: String,
    pub fix: Option<Fix>,
}

/// One button: an action with the body to preview and run, or a docs link.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Fix {
    Action { action: String, body: serde_json::Map<String, serde_json::Value>, label: String },
    Docs { docs: String, label: String },
}

/// Whether a requirement is met; `state` is "met", "notFound" or "cantCheck".
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NeedResult {
    pub source: String,
    pub label: String,
    pub docs: Option<String>,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub found: Option<NeedFound>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// Apply installs it.
    pub installs: bool,
    /// The whole sentence a choice shows.
    pub line: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NeedFound {
    pub bin: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

/// Claude plugin facts, or why there are none (the rest of health still answers).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum PluginFacts {
    Ok { conflicts: Vec<ConflictView>, cost: Vec<PluginCost>, reenabled: Vec<String> },
    Unavailable { reason: String },
}

/// A warning with its one fix. `kind` is a `words::conflict` key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ConflictView {
    pub kind: String,
    pub refs: Vec<SkillRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    pub why: String,
    pub label: String,
    pub fix: Option<Fix>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PluginCost {
    pub plugin: String,
    pub skills: u64,
    pub bytes: u64,
    pub tokens: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HealthCheck {
    pub label: String,
    pub ok: bool,
    pub detail: String,
}

// ---------------------------------------------------------------- the home screen's view

#[derive(Clone, Debug, PartialEq)]
pub struct Agent {
    pub name: String,
    pub found: bool,
    pub rules: Option<String>,
    /// The rules need nothing (the CLI's `rulesOk`): set up, or read per project.
    pub rules_ok: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Category,
    Connector,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub kind: Kind,
    pub name: String,
    pub title: String,
    pub description: String,
    pub coming_soon: bool,
    pub on: bool,
    /// A category's current choice as the CLI names it (`modeTitle`): a preset's title, "Your own mix" or "Off".
    pub mode: String,
    /// A category's recommended preset (id, title): what its switch turns on.
    pub recommended: Option<(String, String)>,
    /// True when something installs from here; false when every step is manual.
    pub installs_something: bool,
    /// Selected skills by installed folder, and whether each is installed.
    pub skills: Vec<(String, bool)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub agents: Vec<Agent>,
    pub core_bytes: u64,
    pub overlay_bytes: u64,
    pub skills: Vec<(String, u64)>,
    pub categories: Vec<Entry>,
    pub connectors: Vec<Entry>,
    pub layers: Vec<Layer>,
}

/// A source's skills that `wanted` keeps, as (folder, installed); a manual source has none.
fn skills_of(source: &CardSource, wanted: impl Fn(&CardSkill) -> bool) -> Vec<(String, bool)> {
    match source {
        CardSource::SkillsCli { skills, .. } => skills.iter().filter(|sk| wanted(sk)).map(|sk| (sk.dir.clone(), sk.state == "enabled")).collect(),
        CardSource::Manual { .. } => Vec::new(),
    }
}

impl From<&Status> for State {
    fn from(s: &Status) -> Self {
        let categories = s
            .stack
            .categories
            .iter()
            .map(|c| Entry {
                kind: Kind::Category,
                name: c.id.clone(),
                title: c.title.clone(),
                description: c.description.clone(),
                coming_soon: c.coming_soon,
                on: c.mode != Mode::Off,
                mode: c.mode_title.clone(),
                recommended: c.presets.iter().find(|p| p.recommended).map(|p| (p.id.clone(), p.title.clone())),
                installs_something: true,
                skills: c.sources.iter().flat_map(|src| skills_of(src, |sk| c.picks.contains(&sk.skill))).collect(),
            })
            .collect();
        let connectors = s
            .connectors
            .iter()
            .map(|c| Entry {
                kind: Kind::Connector,
                name: c.name.clone(),
                title: c.title.clone(),
                description: c.description.clone(),
                coming_soon: false,
                on: c.on,
                mode: if c.on { "On" } else { "Off" }.to_owned(),
                recommended: None,
                installs_something: !matches!(c.source, CardSource::Manual { .. }),
                skills: skills_of(&c.source, |_| true),
            })
            .collect();
        State {
            agents: s
                .agents
                .iter()
                .map(|a| Agent { name: a.name.clone(), found: a.found, rules: a.rules.clone(), rules_ok: a.rules_ok == Some(true) })
                .collect(),
            core_bytes: s.core.bytes,
            overlay_bytes: s.core.overlay_bytes,
            skills: s.skills.iter().map(|sk| (sk.name.clone(), sk.bytes)).collect(),
            categories,
            connectors,
            layers: s.layers.clone(),
        }
    }
}

pub fn parse(json: &str) -> Result<State, String> {
    let status: Status = serde_json::from_str(json).map_err(|e| format!("hashstack status --json returned something unreadable: {e}"))?;
    Ok(State::from(&status))
}

/// Always-on bytes grouped by who put them there, base first: the core, the
/// overlay, then each category, connector or "your own skills", largest first.
/// The CLI groups them (`status --json` `layers`); this only hands them out.
pub fn layers(state: &State) -> Vec<Layer> {
    state.layers.clone()
}

pub fn thousands(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

pub fn agent_label(name: &str) -> &str {
    words::agent(name).unwrap_or(name)
}

pub fn rules_label(rules: &str) -> &str {
    words::rules(rules).unwrap_or(rules)
}

/// The button text for an entry, matching the web panel's words; None when there is nothing to switch.
pub fn verb(e: &Entry) -> Option<&'static str> {
    match (e.kind, e.on, e.installs_something) {
        (Kind::Category, _, _) if e.coming_soon || e.recommended.is_none() => None,
        (Kind::Category, true, _) => Some("Turn off"),
        (Kind::Category, false, _) => Some("Turn on"),
        (Kind::Connector, true, _) => Some("Turn off"),
        (Kind::Connector, false, true) => Some("Turn on"),
        (Kind::Connector, false, false) => Some("Mark as connected"),
    }
}

pub fn state_label(e: &Entry) -> String {
    if e.coming_soon { "Coming soon".into() } else { e.mode.clone() }
}

/// The CLI arguments the switch runs; the same command a person would type.
/// A category switches between its recommended preset and Off.
pub fn command(e: &Entry) -> Vec<String> {
    match (e.kind, e.on) {
        (Kind::Category, true) => vec!["stack".into(), "set".into(), e.name.clone(), "off".into(), "--yes".into()],
        (Kind::Category, false) => {
            let preset = e.recommended.as_ref().map(|(id, _)| id.clone()).unwrap_or_default();
            vec!["stack".into(), "set".into(), e.name.clone(), preset, "--yes".into()]
        }
        (Kind::Connector, false) => vec!["connector".into(), "on".into(), e.name.clone(), "--yes".into()],
        (Kind::Connector, true) => vec!["connector".into(), "off".into(), e.name.clone(), "--yes".into()],
    }
}

/// What confirming will do, in the same words as the web panel's dialog.
pub fn confirm_text(e: &Entry) -> String {
    match (e.kind, e.on, e.installs_something) {
        (_, true, true) => "Its skills are disabled: moved where no agent reads them, so turning it on again is instant and works offline.".into(),
        (_, true, false) => "This removes it from your hashstack config. Undo its steps the way you did them.".into(),
        (Kind::Category, false, _) => format!(
            "Installs the recommended choice, {}, into ~/.agents/skills, for every agent. Other choices and single skills are in the web panel.",
            e.recommended.as_ref().map(|(_, t)| t.as_str()).unwrap_or_default()
        ),
        (Kind::Connector, false, true) => format!("Installs {} skills into ~/.agents/skills, for every agent.", e.skills.len()),
        (Kind::Connector, false, false) => "Nothing is installed from here. hashstack records it as connected; follow the steps in its README yourself.".into(),
    }
}
