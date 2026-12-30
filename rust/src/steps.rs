//! Step text: the one owner of every line a preview, a confirm, the plan
//! printout and the apply stream show (src/steps.ts).

use crate::js::{self, plural};
use crate::json::{Json, Obj};
use crate::manifest::Requirement;
use crate::obj;
use crate::say::lower_article;
use crate::types::{arr, Key, Scope, Warning};
use crate::words;

/// One step of a plan.
#[derive(Clone, Debug, PartialEq)]
pub enum Op {
    Enable(String),
    Disable(Key),
    /// Two managed picks that share a folder: `out`, in place, takes the folder's disabled slot and the disabled one comes back.
    Swap { id: String, out: String },
    /// `refs[i]` is the ref of `names[i]`.
    Install { repo: String, pin: String, names: Vec<String>, refs: Vec<String>, scope: Scope },
    Plugin { id: String, on: bool },
    /// A program a source in use needs, installed by its recipe. Shown as an `install` step.
    Tool { source: String, requirement: Requirement },
    Manual { source: String, note: String },
}
impl Op {
    fn kind(&self) -> &'static str {
        match self { Op::Enable(_) => "enable", Op::Disable(_) => "disable", Op::Swap { .. } => "swap", Op::Install { .. } | Op::Tool { .. } => "install", Op::Plugin { .. } => "plugin", Op::Manual { .. } => "manual" }
    }
}

/// A disable key as a line shows it: `<root>:<folder>`, with its project or plugin first.
pub fn key_label(key: &Key) -> String {
    if let Some(p) = key.plugin() { return format!("{p} {}", key.name()) }
    match key.scope() { Scope::Global => format!("{}:{}", key.root(), key.name()), Scope::Project(p) => format!("{p} {}:{}", key.root(), key.name()) }
}

/// A plan step's line. `origin` names a disabled entry by where it came from.
pub fn step_text(op: &Op, origin: &dyn Fn(&str) -> Option<String>) -> String {
    let at = |id: &str| origin(id).unwrap_or_else(|| id.into());
    match op {
        Op::Enable(id) => format!("Enable {}", at(id)),
        Op::Disable(key) => format!("Disable {}", key_label(key)),
        Op::Swap { id, out } => format!("Switch skills at {}: disable {out}, bring back its disabled partner", at(id)),
        Op::Install { repo, pin, names, scope, .. } => format!("Install {} from {repo}@{}{}", names.join(", "), js::head(pin, 12), if let Scope::Project(p) = scope { format!(" into {p}") } else { String::new() }),
        Op::Plugin { id, on } => format!("{} the Claude plugin {id}", if *on { "Enable" } else { "Disable" }),
        Op::Tool { requirement, .. } => {
            let Some((check, i)) = requirement.installable() else { return String::new() };
            let how = format!("{} ({}{}{})", i.manager, i.package, if i.manager == "npm" { "@" } else { "==" }, i.version);
            let then: String = i.then.iter().map(|args| format!(", then run {} {}", check.bin[0], args.join(" "))).collect();
            format!("Install {} with {how}{then}", lower_article(&requirement.label))
        }
        Op::Manual { source, note } => format!("Set up by hand: {source}: {note}"),
    }
}

/// One line of a preview. `destructive`: it removes or overwrites something.
#[derive(Clone, Debug, PartialEq)]
pub struct Step { pub kind: &'static str, pub text: String, pub destructive: bool }
pub fn step(kind: &'static str, text: impl Into<String>) -> Step { Step { kind, text: text.into(), destructive: false } }
impl Step {
    pub fn destructive(self) -> Step { Step { destructive: true, ..self } }
    pub fn json(&self) -> Json { obj! { "kind" => self.kind, "text" => &self.text, "destructive" => self.destructive }.into() }
}
/// A same-folder pair an Enable resolved: `kept` is on, `dropped` was switched off.
#[derive(Clone, Debug)]
pub struct Kept { pub kept: String, pub dropped: String, pub why: String }

/// What every `--dry-run --json` prints: the steps in run order, and what to know first.
#[derive(Clone, Debug, Default)]
pub struct Steps {
    pub action: &'static str, pub steps: Vec<Step>, pub warnings: Vec<String>, pub notices: Vec<String>, pub excluded: Vec<String>, pub kept: Vec<Kept>,
    /// On a preview made from intents: one plain label per intent, in the order sent.
    pub intents: Option<Vec<String>>,
}
impl Steps {
    pub fn title(&self) -> &'static str { match self.action { "deploy-app-save" => "Save this app?", "deploy-app-remove" => "Remove this app?", a if a.starts_with("runners-") => a, a => words::action(a) } }
    pub fn obj(&self) -> Obj {
        obj! {
            "action" => self.action, "title" => self.title(), "steps" => arr(&self.steps, Step::json), "warnings" => &self.warnings, "notices" => &self.notices, "excluded" => &self.excluded,
            "kept" => arr(&self.kept, |k| obj! { "kept" => &k.kept, "dropped" => &k.dropped, "why" => &k.why }.into()),
        }
            .maybe("intents", self.intents.as_ref().map(|l| arr(l, |t| obj! { "label" => t }.into()))).with("nothingToDo", self.steps.is_empty())
    }
    pub fn json(&self) -> Json { self.obj().into() }
}
pub fn steps_of(action: &'static str, steps: Vec<Step>) -> Steps { Steps { action, steps, ..Default::default() } }

/// A plan as `Steps`: each op's line, the selection's conflicts first among the warnings. `before` are steps that run ahead of the plan.
pub struct Planned<'a> { pub ops: &'a [Op], pub origin: &'a dyn Fn(&str) -> Option<String>, pub warnings: &'a [String], pub notices: &'a [String], pub conflicts: &'a [Warning] }
pub fn to_steps(action: &'static str, p: &Planned, before: Vec<Step>) -> Steps {
    let mut steps = before;
    steps.extend(p.ops.iter().map(|op| step(op.kind(), step_text(op, p.origin))));
    let mut warnings: Vec<String> = p.conflicts.iter().map(|w| format!("{}: {}", w.refs.join(" + "), w.why)).collect();
    warnings.extend_from_slice(p.warnings);
    Steps { warnings, notices: p.notices.to_vec(), ..steps_of(action, steps) }
}

/// The lines of every write that isn't a plan step. Paths arrive in their `~` form.
pub mod line {
    use super::*;
    fn cut(commit: &str) -> String { js::head(commit, 12) }
    pub fn backup(files: usize, dir: &str) -> Step { step("backup", format!("Back up {} to {dir}", plural(files, "rule and settings file"))) }
    pub fn copy_core(to: &str) -> Step { step("write", format!("Copy hashstack's rules to {to}")) }
    pub fn point_rules(file: &str) -> Step { step("write", format!("Point {file} at hashstack's rules")) }
    pub fn refresh_rules(file: &str) -> Step { step("write", format!("Refresh hashstack's rules in {file}")) }
    pub fn prepend_rules(file: &str) -> Step { step("write", format!("Add hashstack's rules to the top of {file}")) }
    pub fn set_up_rules(files: &[String]) -> Step { step("write", format!("Set up hashstack's rules in {}", files.join(", "))) }
    pub fn deploy_pointer(overlay: &str) -> Step { step("write", format!("Add one line to your personal rules ({overlay}) so agents know where deploy targets live")) }
    /// `how`: "new", "replace" or "merge".
    pub fn deploy_save(name: &str, how: &str) -> Step { step("write", format!("Save the deploy target {name}{}", match how { "replace" => ", replacing the saved one", "merge" => ", merged into the saved one", _ => "" })) }
    pub fn deploy_remove(name: &str) -> Step { step("remove", format!("Remove the deploy target {name}")).destructive() }
    pub fn setup_done() -> Step { step("write", "Mark first-run setup done") }
    pub fn agent_install(label: &str, command: &str) -> Step { step("run", format!("Run the official {label} installer: {command}")) }
    pub fn skill_update(r: &str, have: &str, pin: &str, disabled: bool) -> Step { step("install", format!("Update {r} from {} to the tested version {}{}", cut(have), cut(pin), if disabled { "; it stays disabled" } else { "" })) }
    pub fn skills_update(name: &str) -> Step { step("run", format!("Run skills update {name}: your own skill moves to whatever its skills lockfile entry names")) }
    pub fn plugin_update(plugin: &str) -> Step { step("run", format!("Run claude plugin update {plugin}")) }
    pub fn skill_remove(origin: &str) -> Step { step("remove", format!("Remove {origin}, keeping a backup")).destructive() }
    pub fn skill_restore(origin: &str) -> Step { step("restore", format!("Restore {origin}")).destructive() }
    pub fn manage(path: &str, r: &str) -> Step { step("write", format!("Let hashstack look after {path} as {r}")) }
    pub fn project_add(dir: &str) -> Step { step("write", format!("List the skills in {dir} too")) }
    pub fn project_remove(dir: &str) -> Step { step("write", format!("Stop listing the skills in {dir}; the folder and its skills stay as they are")) }
    pub fn hashstack_pull() -> Step { step("run", "Pull the newest hashstack into its checkout (git pull --ff-only)") }
    /// `replaces`: another saved profile has this name, and what it holds is lost.
    pub fn profile_save(name: &str, replaces: bool) -> Step { Step { destructive: replaces, ..step("write", format!("Save your rule files and stack as the profile {name}{}, and make it active", if replaces { ", replacing what it holds now" } else { "" })) } }
    pub fn profile_new(name: &str, empty: bool) -> Step { step("write", format!("Create the profile {name}{}", if empty { ", empty" } else { " from your rule files and stack" })) }
    pub fn profile_remove(name: &str) -> Step { step("remove", format!("Remove the saved profile {name}")).destructive() }
    /// What a switch saves first; `rules_only`: using the active profile again keeps its saved choices.
    pub fn profile_keep(name: &str, rules_only: bool) -> Step { step("backup", format!("Save your current {} as the profile {name}", if rules_only { "rule files" } else { "setup" })) }
    pub fn profile_use(name: &str) -> Step { step("write", format!("Switch the rule files to the profile {name}")) }
    pub fn hook_backup(files: usize, dir: &str) -> Step { step("backup", format!("Back up {} to {dir}", plural(files, "agent settings file"))) }
    pub fn hook_add(file: &str, events: &[&str]) -> Step { step("write", format!("Add hashstack's live-sync hooks ({}) to {file}", events.join(", "))) }
    pub fn hook_create(file: &str, events: &[&str]) -> Step { step("write", format!("Create {file} with hashstack's live-sync hooks ({})", events.join(", "))) }
    pub fn hook_update(file: &str) -> Step { step("write", format!("Bring hashstack's live-sync hooks in {file} up to date")) }
    pub fn folder_rules(files: &[&str], dir: &str) -> Step { step("write", format!("Write {} into {dir}, with hashstack's rules written out", files.join(", "))) }
    pub fn folder_use(dir: &str, before: bool) -> Step { step("write", format!("Make this the version {dir} holds{}", if before { ", keeping the one before it" } else { "" })) }
    pub fn folder_replace(parts: &[String], dir: &str, backups: &str) -> Step {
        let (isnt, it) = if parts.len() == 1 { ("isn't", "it") } else { ("aren't", "them") };
        step("write", format!("Replace {} in {dir}, which {isnt} as hashstack wrote {it}; a copy goes into {backups} first", parts.join(", "))).destructive()
    }
    pub fn folder_drop(parts: &[String], dir: &str) -> Step { step("remove", format!("Remove {} from {dir}: the profile doesn't have {} any more", parts.join(", "), if parts.len() == 1 { "it" } else { "them" })).destructive() }
    pub fn folder_record(dir: &str) -> Step { step("write", format!("List in {dir}/hashstack.json which files are hashstack's")) }
    /// `plugin`: whose skills they are; None for your own.
    pub fn folder_copy(names: &[&str], plugin: Option<&str>, dir: &str) -> Step { step("write", format!("Copy {} into {dir}: {}", plugin.map_or("your own skills".into(), |p| format!("the skills of {p}")), names.join(", "))) }
    pub fn folder_with(dir: &str, include: &[&str]) -> Step { step("write", if include.is_empty() { format!("From now on, {dir} gets only what the profile picks") } else { format!("From now on, {dir} also gets {}", include.join(", ")) }) }
    pub fn folder_follow(dir: &str, profile: &str, on: bool) -> Step { step("write", if on { format!("Keep {dir} up to date without asking when the profile {profile} or hashstack's versions change") } else { format!("Stop keeping {dir} up to date; it changes only when you apply it") }) }
    pub fn folder_remove(dir: &str) -> Step { step("remove", format!("Remove what hashstack put in {dir}; everything else there stays")).destructive() }
    pub fn hook_remove(file: &str) -> Step { step("remove", format!("Remove hashstack's live-sync hooks from {file}")) }
    pub fn backup_put(path: &str) -> Step { step("restore", format!("Put back {path} from the backup")).destructive() }
    pub fn backup_remove(path: &str) -> Step { step("remove", format!("Remove {path}: it didn't exist when the backup was made")).destructive() }
    /// `excluded`'s line for a path a backup holds but restore leaves alone.
    pub fn never_restored(path: &str) -> String { format!("{path} is backed up but never restored: restore never writes Claude's settings") }
    pub fn profile_split(mine: &str, ours: &str) -> Vec<Step> { vec![step("write", format!("Save your rule files and stack as the profile {mine}")), step("write", format!("Create the profile {ours} and switch to it"))] }
}
