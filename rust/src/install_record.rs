//! What hashstack itself installed (`~/.config/hashstack/installed.json`,
//! src/install-record.ts). Global installs are the managed set; installs into
//! one project (Try) are kept apart, by project.

use crate::fs::{self, R};
use crate::json::{Json, Map, Obj};
use crate::store::{config_dir, read_json, write_json};
use crate::types::Scope;
use crate::{bail, join, obj};

/// One skill's record, kept as written.
#[derive(Clone, Debug, PartialEq)]
pub struct Installed(pub Obj);
impl Installed {
    pub fn new(repo: &str, pin: &str, dir: &str, scope: &Scope) -> Self { Installed(obj! { "repo" => repo, "ref" => pin, "dir" => dir, "scope" => scope.json(), "installedAt" => crate::js::now() }) }
    pub fn repo(&self) -> &str { self.0.str("repo").unwrap_or("") }
    pub fn pin(&self) -> &str { self.0.str("ref").unwrap_or("") }
    pub fn dir(&self) -> &str { self.0.str("dir").unwrap_or("") }
    pub fn scope(&self) -> Scope { Scope::of(self.0.get("scope")) }
}

fn record_path(home: &str) -> String { join!(config_dir(home), "installed.json") }

fn load(home: &str) -> R<Obj> {
    let p = record_path(home);
    if !fs::exists(&p) { return Ok(obj! { "version" => 1usize, "skills" => Obj::new() }) }
    match read_json(&p)? {
        Json::Obj(f) if f.get("version").is_some_and(|v| v.is(1.0)) && f.get("skills").is_some_and(|s| s.as_obj().is_some()) && f.get("projects").is_none_or(|s| s.as_obj().is_some()) => Ok(f),
        _ => bail!("{p}: not a version 1 install record"),
    }
}
/// The entries for one scope, made when there are none.
fn entries<'a>(f: &'a mut Obj, scope: &Scope) -> &'a mut Obj {
    fn child<'a>(o: &'a mut Obj, key: &str) -> &'a mut Obj {
        if o.get(key).and_then(Json::as_obj).is_none() { o.set(key, Obj::new()) }
        o.get_mut(key).and_then(Json::as_obj_mut).expect("it is an object")
    }
    match scope { Scope::Global => child(f, "skills"), Scope::Project(p) => child(child(f, "projects"), p) }
}

/// What hashstack installed in one scope, by ref. The global ones are the set apply manages.
pub fn managed(home: &str, scope: &Scope) -> R<Map<Installed>> {
    let mut f = load(home)?;
    Ok(entries(&mut f, scope).iter().filter_map(|(k, v)| v.as_obj().map(|o| (k.clone(), Installed(o.clone())))).collect())
}

/// Records a skill under its own scope.
pub fn record(home: &str, r: &str, skill: &Installed) -> R<()> {
    let mut f = load(home)?;
    entries(&mut f, &skill.scope()).set(r, skill.0.clone());
    write_json(&record_path(home), f)
}

/// Drops a skill from its scope's record.
pub fn forget(home: &str, r: &str, scope: &Scope) -> R<()> {
    let mut f = load(home)?;
    let at = entries(&mut f, scope);
    if at.remove(r).is_none() { return Ok(()) }
    let empty = at.is_empty();
    if let Some(projects) = f.get_mut("projects").and_then(Json::as_obj_mut) {
        if let Scope::Project(p) = scope && empty { projects.remove(p); }
        if projects.is_empty() { f.remove("projects"); }
    }
    write_json(&record_path(home), f)
}
