//! What the window shows, as plain data. The contract types mirror
//! `src/contract.ts` field for field and are checked against every golden
//! the CLI generates (`tests/model.rs`). No UI code here, so all of it is
//! covered by `cargo test`.
//!
//! Values that are only shown are kept as the CLI's keys (`String`) and
//! labelled through `words`; values the code branches on are enums.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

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

impl CardSource {
    pub fn id(&self) -> &str {
        match self {
            Self::SkillsCli { id, .. } | Self::Manual { id, .. } => id,
        }
    }

    /// Whether its listing at the pin isn't cached yet.
    pub fn uncached(&self) -> bool {
        match self {
            Self::SkillsCli { listing, .. } => listing == "notCached",
            Self::Manual { listing, .. } => listing.as_deref() == Some("notCached"),
        }
    }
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

/// Whether one of the CLI's patterns (`deployRules`, `profileRules`) finds itself in `text`. They are JavaScript's: `\w` and `\b` are ASCII only.
pub fn matches(pattern: &str, text: &str) -> bool {
    regex::RegexBuilder::new(pattern).unicode(false).build().expect("the CLI's patterns mean the same in Rust (tests/model.rs)").is_match(text)
}

// ---------------------------------------------------------------- profile show, backup list, deploy show

/// `profile show <name> --json`: what a profile holds; `stack` is None for rule files only.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileShown {
    pub name: String,
    pub active: bool,
    pub example: bool,
    pub rule_files: Vec<ProfileFile>,
    pub stack: Option<ProfileStack>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProfileFile {
    pub agent: String,
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProfileStack {
    pub categories: BTreeMap<String, SavedChoice>,
    pub connected: Vec<String>,
    pub disabled: Vec<DisabledSkill>,
    /// Each Claude plugin's id, on (true) or off, in the CLI's order.
    pub plugins: serde_json::Map<String, serde_json::Value>,
}

/// A category's choice as a profile saved it: a preset keeps the picks it had then.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SavedChoice {
    Preset {
        preset: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        picks: Option<Vec<SkillRef>>,
    },
    Stored(Choice),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DisabledSkill {
    pub key: serde_json::Value,
    pub label: String,
}

/// One row of `folder list --json`: `agent` for an agent's own layout, `with` what it holds beside the profile's picks.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderListed {
    pub path: String,
    pub path_display: String,
    pub profile: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub follow: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub with: Vec<String>,
    /// upToDate, changed, damaged, notWritten or error.
    pub state: String,
    /// Why its state can't be told, with state "error".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// One row of `backup list --json`: `files` are the HOME-relative paths it copied.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BackupListed {
    pub id: String,
    pub created: String,
    pub files: Vec<String>,
}

/// `deploy show <name> --json`: the target as agents read it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DeployShown {
    pub name: String,
    pub text: String,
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

// ---------------------------------------------------------------- update --check --json

/// Whether a newer hashstack exists: `install` is "clone" or "package", `latest` is None, with `why`, when the check couldn't run.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct UpdateCheck {
    pub install: String,
    pub have: String,
    pub latest: Option<String>,
    pub newer: bool,
    pub why: Option<String>,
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

// ---------------------------------------------------------------- agents, rules show

/// One row of `agents --json`. `rules` is a `words::rules` key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogAgent {
    pub id: String,
    pub label: String,
    pub blurb: String,
    pub docs: String,
    pub featured: bool,
    pub installed: bool,
    /// Where it was found.
    pub path: Option<String>,
    /// The official installer's command line, when there is one.
    pub install: Option<String>,
    pub signed_in: Option<bool>,
    pub sign_in: Option<String>,
    /// This agent's rules state, when it shares rules with a detected agent.
    pub rules: Option<String>,
}

/// `rules show core|personal --json`: rule text, read-only.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RulesText {
    pub which: String,
    pub path: String,
    pub exists: bool,
    pub text: String,
    pub bytes: u64,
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

// ---------------------------------------------------------------- figures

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

/// A time the CLI gives in UTC, as its day here: "1 January 2026", as the web panel writes it.
pub fn date(iso: &str) -> String {
    local(iso, "%-d %B %Y")
}

/// The same with the time here: "1 January 2026 at 13:41".
pub fn date_time(iso: &str) -> String {
    local(iso, "%-d %B %Y at %H:%M")
}

fn local(iso: &str, format: &str) -> String {
    chrono::DateTime::parse_from_rfc3339(iso).map_or_else(|_| iso.to_owned(), |t| t.with_timezone(&chrono::Local).format(format).to_string())
}
