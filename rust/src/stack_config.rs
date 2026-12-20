//! The desired stack (`~/.config/hashstack/config.json`, `version: 3`):
//! src/stack-config.ts. It is written before anything is applied, so a failed
//! or interrupted apply is finished by applying again. One without
//! `version: 3` reads as empty, and a save writes exactly these fields.

use crate::disable::is_disable_key;
use crate::fs::{self, R};
use crate::json::{quote, Json, Map, Obj};
use crate::pat;
use crate::path::{dirname, inside, is_absolute, SEP};
use crate::store::{config_dir, read_json, write_json};
use crate::types::{arr, object, Choice, Key};
use crate::{bail, join, js, obj};

/// The fields config and a stack profile share.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct StackFields {
    /// Connector ids: each one's skills are a fixed selection.
    pub connected: Vec<String>,
    pub categories: Map<Choice>,
    /// Skills disabled by hand, outside categories.
    pub disabled: Vec<Key>,
    /// Only the plugins switched through hashstack.
    pub plugins: Map<bool>,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct StackConfig {
    pub setup_done: bool,
    pub stack: StackFields,
    /// Skills disabled by hand that a profile switch let go of and apply hasn't enabled yet.
    pub releasing: Vec<Key>,
    pub projects: Vec<String>,
}
impl StackFields {
    pub fn choice(&self, category: &str) -> Option<&Choice> { self.categories.get(category) }
    pub fn categories_json(&self) -> Json { self.categories.iter().map(|(k, c)| (k.clone(), c.0.clone())).collect::<Obj>().into() }
    pub fn disabled_json(&self) -> Json { arr(&self.disabled, Key::json) }
    pub fn plugins_json(&self) -> Json { object(&self.plugins) }
}

pub fn config_path(home: &str) -> String { join!(config_dir(home), "config.json") }

fn raw(home: &str) -> R<Obj> {
    let p = config_path(home);
    if !fs::exists(&p) { return Ok(Obj::new()) }
    match read_json(&p)? { Json::Obj(o) => Ok(o), _ => bail!("{p}: not a JSON object") }
}
fn is_v3(r: &Obj) -> bool { r.get("version").is_some_and(|v| v.is(3.0)) }

fn is_str(v: &Json) -> bool { v.as_str().is_some_and(|s| !s.is_empty()) }
fn strs(v: &Json) -> bool { v.as_arr().is_some_and(|a| a.iter().all(is_str)) }
/// `saved` accepts a stack profile's preset with the picks it resolved to.
fn is_choice(v: &Json, saved: bool) -> bool {
    if v.as_str() == Some("off") { return true }
    let Some(o) = v.as_obj() else { return false };
    let preset = o.get("preset").is_some_and(is_str);
    (o.len() == 1 && (preset || o.get("ownMix").is_some_and(strs))) || (saved && o.len() == 2 && preset && o.get("picks").is_some_and(strs))
}

/// One line for `status` when the file is there but isn't `version: 3`, so it counts for nothing.
pub fn notice(home: &str) -> R<Option<String>> {
    let p = config_path(home);
    Ok((!is_v3(&raw(home)?) && fs::exists(&p)).then(|| format!("{p} is older than version 3 (it has no \"version\": 3), so it reads as empty; choose again and it is rewritten")))
}

/// Checks the shared fields of `r`, read from the file `at`.
pub fn stack_fields(r: &Obj, at: &str, saved: bool) -> R<StackFields> {
    let field = |name: &str| r.get(name).filter(|v| **v != Json::Null);
    let record = |name: &str, ok: &dyn Fn(&Json) -> bool, want: &str| -> R<Obj> {
        let Some(v) = field(name) else { return Ok(Obj::new()) };
        let Some(o) = v.as_obj() else { bail!("{at}: {name} must be an object") };
        if let Some((k, _)) = o.iter().find(|(_, x)| !ok(x)) { bail!("{at}: {name}.{k} must be {want}") }
        Ok(o.clone())
    };
    let list = |name: &str, ok: &dyn Fn(&Json) -> bool, want: &str| -> R<Vec<Json>> {
        let Some(v) = field(name) else { return Ok(vec![]) };
        match v.as_arr() { Some(a) if a.iter().all(ok) => Ok(a.to_vec()), _ => bail!("{at}: {name} must be a list of {want}") }
    };
    let plugins = record("plugins", &|v| v.as_bool().is_some(), "true or false")?;
    if let Some(id) = plugins.keys().find(|id| !pat::plugin(id)) { bail!("{at}: plugins.{id} must be keyed by <plugin>@<marketplace>") }
    Ok(StackFields {
        connected: Json::Arr(list("connected", &is_str, "connector names")?).strs().unwrap_or_default(),
        categories: record("categories", &|v| is_choice(v, saved), "\"off\", {\"preset\": …} or {\"ownMix\": […]}")?.iter().map(|(k, v)| (k.clone(), Choice(v.clone()))).collect(),
        disabled: keys(&list("disabled", &is_disable_key, "disable keys")?),
        plugins: plugins.iter().map(|(k, v)| (k.clone(), v.as_bool() == Some(true))).collect(),
    })
}
fn keys(list: &[Json]) -> Vec<Key> { list.iter().filter_map(|v| v.as_obj().map(|o| Key(o.clone()))).collect() }

pub fn load(home: &str) -> R<StackConfig> {
    let r = raw(home)?;
    if !is_v3(&r) { return Ok(StackConfig::default()) }
    let at = config_path(home);
    if r.get("setupDone").is_some_and(|v| v.as_bool().is_none()) { bail!("{at}: setupDone must be true or false") }
    if r.get("projects").is_some_and(|v| !strs(v)) { bail!("{at}: projects must be a list of folder paths") }
    if r.get("releasing").is_some_and(|v| !v.as_arr().is_some_and(|a| a.iter().all(is_disable_key))) { bail!("{at}: releasing must be a list of disable keys") }
    Ok(StackConfig {
        setup_done: r.get("setupDone").and_then(Json::as_bool) == Some(true),
        stack: stack_fields(&r, &at, false)?,
        releasing: keys(r.get("releasing").and_then(Json::as_arr).unwrap_or_default()),
        projects: r.get("projects").and_then(Json::strs).unwrap_or_default(),
    })
}

/// Writes `version: 3` and exactly these fields (`releasing` only when it lists something); anything else in the file is dropped.
pub fn save(home: &str, cfg: &StackConfig) -> R<()> {
    let s = &cfg.stack;
    let next = obj! {
        "version" => 3usize, "setupDone" => cfg.setup_done, "connected" => &s.connected, "categories" => s.categories_json(),
        "disabled" => s.disabled_json(), "plugins" => s.plugins_json(), "projects" => &cfg.projects,
    };
    write_json(&config_path(home), next.maybe("releasing", (!cfg.releasing.is_empty()).then(|| arr(&cfg.releasing, Key::json))))
}

/// The only way a project path is accepted: an absolute path of at most 1024
/// characters to an existing folder, which isn't a filesystem root, HOME, or
/// inside a folder agents or hashstack own. The checks run on the real path,
/// which is returned.
pub fn check_project_dir(home: &str, dir: &str) -> R<String> {
    if !is_absolute(dir) || dir.contains('\0') || js::len(dir) > 1024 { bail!("not a project folder: {} (an absolute path of at most 1024 characters is needed)", quote(&js::head(dir, 200))) }
    if !fs::is_dir(dir) { bail!("not a project folder: {dir} isn't a folder") }
    let real = fs::real(dir)?;
    if dirname(&real) == real { bail!("not a project folder: {dir} is a filesystem root") }
    let h = fs::real(home)?;
    if real == h { bail!("not a project folder: {dir} is your home folder") }
    for owned in [".claude", ".codex", ".gemini", ".cursor", ".agents", &join!(".config", "hashstack")] {
        if inside(&join!(h, owned), &real) { bail!("not a project folder: {dir} is inside ~/{}, a folder your agents or hashstack keep for themselves", owned.replace(SEP, "/")) }
    }
    Ok(real)
}

/// The configured project folders that pass check_project_dir, and a notice for each that doesn't.
pub fn project_dirs(home: &str, cfg: &StackConfig) -> (Vec<String>, Vec<String>) {
    let (mut dirs, mut notices) = (Vec::new(), Vec::new());
    for p in &cfg.projects { match check_project_dir(home, p) { Ok(d) => dirs.push(d), Err(e) => notices.push(format!("{e}; skipped")) } }
    (dirs, notices)
}
