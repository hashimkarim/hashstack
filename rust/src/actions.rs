//! The action allowlist (src/actions.ts): every action the panel may ask the
//! server to run, as the command line it runs and the same command's dry run.
//! The body's shape is checked here, so no value can reach a command line as a
//! flag or a path it shouldn't be; what a name means is the command line's to
//! check. Shapes: specs/panel/data.md, "Actions".

use crate::changes::{changes_of, Intent};
use crate::deploy::{check_profile, FIELDS};
use crate::folder_copies::include;
use crate::folders::rule_agent;
use crate::js;
use crate::json::{number, Json, Obj};
use crate::manifest::split_ref;
use crate::obj;
use crate::pat;
use crate::path::is_absolute;
use crate::types::arr;

type Args = Result<Vec<String>, String>;

/// Each action, and whether its command asks first (the action then answers yes).
pub const ACTIONS: [(&str, bool); 31] = [
    ("stack-apply", true), ("skill-remove", true), ("skill-restore", true), ("skill-update", true), ("skill-update-all", true), ("stack-manage", true), ("plugin-update", true),
    ("rules-refresh", true), ("rules-setup", true), ("rules-profiles", true), ("backup", false), ("backup-restore", true),
    ("profile-use", true), ("profile-save", false), ("profile-new", false), ("profile-remove", false),
    ("projects-add", true), ("projects-remove", true), ("folder-add", true), ("folder-apply", true), ("folder-follow", true), ("folder-remove", true), ("try", true), ("deploy-save", true), ("deploy-remove", false),
    ("agent-install", true), ("setup-done", false), ("hashstack-update", true), ("hook-install", true), ("hook-uninstall", true), ("changes-apply", true),
];

/// One allowed action.
#[derive(Clone, Copy)]
pub struct Action { name: &'static str, yes: bool }
pub fn action_of(name: &str) -> Option<Action> { ACTIONS.iter().find(|(n, _)| *n == name).map(|(name, yes)| Action { name, yes: *yes }) }

impl Action {
    /// The command line's arguments.
    pub fn args(self, b: &Obj) -> Args { let mut t = tail(self.name, b)?; if self.yes { t.push("--yes".into()) } Ok(t) }
    /// The same command with `--dry-run --json`: it prints one Steps and changes nothing.
    pub fn preview(self, b: &Obj) -> Args { let mut t = tail(self.name, b)?; t.extend(["--dry-run".into(), "--json".into()]); Ok(t) }
    /// The command line the panel shows: a deploy target's args hold values not to echo.
    pub fn shown(self, b: &Obj) -> Option<String> { (self.name == "deploy-save").then(|| format!("deploy add {}", target(b).map_or(String::new(), |t| t.text("name")))) }
    /// What both the command and its dry run read on stdin: a batch of changes.
    pub fn input(self, b: &Obj) -> Option<String> { if self.name == "changes-apply" { batch_of(b).ok() } else { None } }
}

fn words(list: &[&str]) -> Vec<String> { list.iter().map(|s| s.to_string()).collect() }
fn target(b: &Obj) -> Option<&Obj> { b.get("target")?.as_obj() }

fn batch_of(b: &Obj) -> Result<String, String> {
    let intents = changes_of(&obj! { "version" => 1usize, "intents" => b.get("intents").cloned() }.into()).map_err(|e| e.msg)?;
    Ok(Json::from(obj! { "version" => 1usize, "intents" => arr(&intents, Intent::json) }).compact())
}

/// An action's command without `--yes` or `--dry-run`, or why the body isn't one.
fn tail(name: &str, b: &Obj) -> Args {
    let named = |key: &str, ok: fn(&str) -> bool, cmd: &[&str], why: &str| match b.str(key).filter(|v| ok(v)) { Some(v) => Ok([words(cmd), vec![v.into()]].concat()), None => Err(why.to_string()) };
    let skill = |cmd: &[&str]| named("id", pat::disabled_id, cmd, "unknown skill");
    let profile = |sub: &str| named("name", pat::profile_name, &["profile", sub], "profile names are lowercase letters, digits and dashes");
    /// An absolute folder path, at most 1024 characters; check_project_dir checks the rest.
    fn folder(v: &str) -> bool { js::len(v) <= 1024 && !v.contains('\0') && is_absolute(v) }
    const FOLDER: &str = "a project folder is an absolute path";
    const CUSTOM_FOLDER: &str = "a folder is an absolute path";
    let plain = |cmd: &[&str]| Ok(words(cmd));
    match name {
        "stack-apply" => plain(&["stack", "apply"]),
        "skill-remove" => skill(&["remove"]),
        "skill-restore" => named("backup", pat::skill_backup_id, &["restore"], "unknown backup"),
        "skill-update" => skill(&["skill", "update"]),
        "skill-update-all" => plain(&["skill", "update", "--all"]),
        "stack-manage" => skill(&["stack", "manage"]),
        "plugin-update" => named("id", pat::plugin, &["plugin", "update"], "unknown plugin"),
        "rules-refresh" => plain(&["rules", "refresh"]),
        // The setup's two answers for rule files that already hold your own rules.
        "rules-setup" => plain(&["rules", "setup", "--backup"]),
        "rules-profiles" => plain(&["profile", "split"]),
        "backup" => plain(&["backup"]),
        "backup-restore" => named("backup", pat::backup_id, &["restore"], "unknown backup"),
        "profile-use" => profile("use"),
        "profile-save" => profile("save"),
        "profile-new" => profile("new").map(|mut t| { if b.get("empty").and_then(Json::as_bool) == Some(true) { t.push("--empty".into()) } t }),
        "profile-remove" => profile("remove"),
        "projects-add" => named("dir", folder, &["projects", "add"], FOLDER),
        // Matched against the listed folders by the command line, which refuses one that isn't listed.
        "projects-remove" => named("dir", folder, &["projects", "remove"], FOLDER),
        // A custom folder (specs/folders): its shape here, what may be written there by the command line. `with` answers what to add beside the profile's picks.
        "folder-add" => {
            let mut t = named("dir", folder, &["folder", "add"], CUSTOM_FOLDER)?;
            t.extend(words(&["--profile", b.str("profile").filter(|p| pat::profile_name(p)).ok_or("unknown profile")?]));
            if let Some(a) = b.get("agent") { t.extend(words(&["--agent", a.as_str().filter(|a| rule_agent(a).is_some()).ok_or("unknown agent")?])) }
            let with = b.get("with").and_then(Json::strs).filter(|l| l.iter().all(|i| include(i).is_some())).ok_or("unknown skills to add")?;
            t.extend(["--with".into(), if with.is_empty() { "none".into() } else { with.join(",") }]);
            if b.get("follow").and_then(Json::as_bool) == Some(true) { t.push("--follow".into()) }
            Ok(t)
        }
        "folder-apply" => named("dir", folder, &["folder", "apply"], CUSTOM_FOLDER),
        "folder-follow" => named("dir", folder, &["folder", "follow"], CUSTOM_FOLDER).map(|mut t| { t.push(if b.get("on").and_then(Json::as_bool) == Some(true) { "on" } else { "off" }.into()); t }),
        "folder-remove" => named("dir", folder, &["folder", "remove"], CUSTOM_FOLDER),
        // The project path reaches the skills CLI only as its working directory.
        "try" => {
            let category = b.str("category").filter(|c| pat::manifest_id(c)).ok_or("unknown category")?;
            let project = b.str("project").filter(|p| folder(p)).ok_or(FOLDER)?;
            let picks = match b.get("preset") {
                Some(p) => vec![p.as_str().filter(|p| pat::manifest_id(p)).ok_or("unknown preset")?.to_string()],
                // Up to 64 strings shaped like refs. Whether each may be picked is the command line's rule.
                None => b.get("picks").and_then(Json::strs).filter(|l| (1..=64).contains(&l.len()) && l.iter().all(|r| is_ref(r))).ok_or("unknown skill")?,
            };
            Ok([words(&["try", category]), picks, words(&["--project", project])].concat())
        }
        "deploy-save" => deploy_tail(b),
        "deploy-remove" => named("name", pat::deploy_name, &["deploy", "remove"], "unknown deploy target"),
        // Only catalog ids with an official installer; the command itself comes from the catalog, never the request.
        "agent-install" => {
            let env = crate::run::Env::default();
            let name = b.str("name").filter(|n| crate::agents::catalog("", &env).iter().any(|s| s.install.is_some() && s.id == *n)).ok_or("unknown agent")?;
            plain(&["agents", "install", name])
        }
        "setup-done" => plain(&["init", "--done"]),
        "hashstack-update" => plain(&["update"]),
        "hook-install" => plain(&["hook", "install"]),
        "hook-uninstall" => plain(&["hook", "uninstall"]),
        // A batch of intents on stdin: its shape here, what each means by `intend`, whose refusal is the preview's answer.
        _ => batch_of(b).map(|_| words(&["stack", "apply", "--changes", "-"])),
    }
}

/// Whether text is shaped like a ref, `<source>:<skill>`.
pub fn is_ref(r: &str) -> bool { let (source, skill) = split_ref(r); pat::manifest_id(source) && pat::skill_name(skill) }

/// A deploy target from the page, checked by the command line's own rules before anything reaches a command line.
fn deploy_tail(b: &Obj) -> Args {
    const BAD: &str = "malformed target";
    let t = target(b).ok_or(BAD)?;
    let name = t.str("name").ok_or(BAD)?;
    let empty = |v: &Json| matches!(v, Json::Null) || v.as_str() == Some("");
    let mut p = Obj::new();
    let mut args = words(&["deploy", "add", name, "--replace"]);
    for (key, max) in FIELDS.into_iter().zip([64, 255, 64, 2048, 4000]) {
        match t.get(key).filter(|v| !empty(v)) {
            None => {}
            Some(Json::Str(s)) if js::len(s) <= max => { p.set(key, s); args.extend([format!("--{key}"), s.clone()]) }
            Some(_) => return Err(BAD.into()),
        }
    }
    let port = t.get("port").filter(|v| !empty(v)).map(|v| match v { Json::Num(n) => *n, Json::Str(s) => js::to_number(s), Json::Bool(b) => f64::from(u8::from(*b)), _ => f64::NAN });
    let mut secrets = Obj::new();
    for x in t.get("secrets").and_then(Json::as_arr).filter(|l| l.len() <= 32).ok_or(BAD)? {
        let (key, r) = x.as_obj().and_then(|o| o.str("key").zip(o.str("ref"))).filter(|(_, r)| js::len(r) <= 512).ok_or(BAD)?;
        secrets.set(key, r);
    }
    p.set("secrets", secrets.clone());
    if let Some(n) = port { p.set("port", n); args.extend(["--port".into(), number(n)]) }
    check_profile(name, &p)?;
    for (key, r) in secrets.iter() { args.extend(["--secret".into(), format!("{key}={}", r.as_str().unwrap_or(""))]) }
    Ok(args)
}
