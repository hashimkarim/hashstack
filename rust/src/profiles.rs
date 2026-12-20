//! Backups of agents' rule and settings files, and profiles: named copies of
//! the three rule files that can be swapped in place, each with the stack
//! choices saved beside them (src/profiles.ts). Paths are a fixed allowlist
//! relative to HOME, so a backup can never pick up sign-in tokens, chat
//! history or caches.

use crate::agents::{rule_file, RULE_FILES};
use crate::fs::{self, R};
use crate::inventory::{Enabled, PluginRecord};
use crate::js;
use crate::json::{quote, Json, Map};
use crate::manifest::Manifest;
use crate::pat;
use crate::path::dirname;
use crate::shipped::Root;
use crate::stack_config::{stack_fields, StackConfig, StackFields};
use crate::store::{read_json, stamp_id, write_json};
use crate::types::{Choice, Chosen, Key};
use crate::{bail, join, obj};

const BACKED_UP: [&str; 14] = [
    ".claude/CLAUDE.md", ".claude/settings.json", ".claude/keybindings.json", ".claude/skills", ".claude/commands", ".claude/agents",
    ".codex/AGENTS.md", ".codex/config.toml", ".codex/prompts", ".codex/skills",
    ".gemini/GEMINI.md", ".gemini/AGENTS.md", ".gemini/settings.json", ".gemini/commands",
];
/// Backed up, so a person can copy it back by hand, but never put back: restore never writes Claude's settings (D10).
pub const NEVER_RESTORED: [&str; 1] = [".claude/settings.json"];

/// Clears what a copy won't replace: a link where `from` has anything, and
/// anything where `from` has a link. A link is removed, never followed; what
/// only `to` has stays.
fn make_way(from: &str, to: &str) -> R<()> {
    let Ok(now) = fs::lstat(to) else { return Ok(()) };
    let then = fs::lstat(from)?;
    if then.is_dir() && now.is_dir() {
        for name in fs::read_dir(from)? { make_way(&join!(from, name), &join!(to, name))? }
        return Ok(());
    }
    if then.is_file() && now.is_file() { Ok(()) } else { fs::rm(to) }
}
fn copy(from: &str, to: &str) -> R<()> {
    make_way(from, to)?;
    fs::mkdirs_for(to)?;
    fs::copy(from, to, false)
}
/// Keeps what a live file or folder holds. One that is itself a link (a
/// dotfiles setup) is followed; links inside a folder stay links.
fn keep(live: &str, kept: &str) -> R<()> { copy(&fs::real(live)?, kept) }
/// Puts a kept file or folder back, into what the live path links to when that is of the same type, so the link stays.
fn put_back(kept: &str, live: &str) -> R<()> {
    let then = fs::lstat(kept)?;
    let through = (then.is_file() && fs::is_file(live)) || (then.is_dir() && fs::is_dir(live));
    copy(kept, &if through { fs::real(live)? } else { live.into() })
}

// ---------------------------------------------------------------- backups
pub struct Backup { pub id: String, pub created: Option<Json>, pub present: Vec<String>, pub absent: Vec<String> }

/// The backed-up paths that exist now: what a backup would copy.
pub fn backed_up_files(home: &str) -> Vec<String> { BACKED_UP.iter().filter(|p| fs::exists(&join!(home, p))).map(|p| p.to_string()).collect() }

pub fn backup(home: &str, dir: &str) -> R<Backup> {
    let id = stamp_id(dir, "");
    let present = backed_up_files(home);
    for p in &present { keep(&join!(home, p), &join!(dir, id, "files", p))? }
    let absent: Vec<String> = BACKED_UP.iter().filter(|p| !present.iter().any(|x| x == *p)).map(|p| p.to_string()).collect();
    let created: Json = js::now().into();
    write_json(&join!(dir, id, "manifest.json"), obj! { "id" => &id, "created" => created.clone(), "present" => &present, "absent" => &absent })?;
    Ok(Backup { id, created: Some(created), present, absent })
}

fn read_backup(dir: &str, id: &str) -> R<Backup> {
    let m = read_json(&join!(dir, id, "manifest.json"))?;
    let list = |k: &str| m.get(k).and_then(Json::strs).unwrap_or_default();
    Ok(Backup { id: m.get("id").and_then(Json::as_str).unwrap_or(id).into(), created: m.get("created").cloned(), present: list("present"), absent: list("absent") })
}
fn has_backup(dir: &str, id: &str) -> bool { pat::backup_id(id) && fs::exists(&join!(dir, id, "manifest.json")) }

pub fn backups(dir: &str) -> R<Vec<Backup>> {
    if !fs::exists(dir) { return Ok(vec![]) }
    fs::read_dir(dir)?.iter().filter(|id| has_backup(dir, id)).map(|id| read_backup(dir, id)).collect()
}

/// What putting a backup back does: the paths it copies back and the rule
/// files it removes (absent at backup time, files now), relative to HOME.
/// Folders are copied over; NEVER_RESTORED is left alone.
pub fn restore_plan(home: &str, dir: &str, id: &str) -> R<(Vec<String>, Vec<String>)> {
    if !has_backup(dir, id) { bail!("no backup {id}") }
    let m = read_backup(dir, id)?;
    // Only paths this code would have written.
    let restorable = |p: &String| BACKED_UP.contains(&p.as_str()) && !NEVER_RESTORED.contains(&p.as_str());
    Ok((m.present.into_iter().filter(restorable).collect(), m.absent.into_iter().filter(|p| restorable(p) && fs::is_file(&join!(home, p))).collect()))
}

/// Puts a backup back, as restore_plan says.
pub fn restore(home: &str, dir: &str, id: &str) -> R<()> {
    let (put, removed) = restore_plan(home, dir, id)?;
    for p in put { put_back(&join!(dir, id, "files", p), &join!(home, p))? }
    for p in removed { fs::rm(&join!(home, p))? }
    Ok(())
}

// ---------------------------------------------------------------- profiles
fn meta_path(dir: &str) -> String { join!(dir, "profiles.json") }
fn write_meta(dir: &str, active: &str) -> R<()> { write_json(&meta_path(dir), obj! { "active" => active }) }
fn check_name(name: &str) -> R<()> {
    if !pat::profile_name(name) { bail!("profile names are lowercase letters, digits and dashes: {}", quote(name)) }
    Ok(())
}

pub struct Profiles { pub active: Option<String>, pub list: Vec<(String, Vec<&'static str>)> }
pub fn profiles(dir: &str) -> R<Profiles> {
    let names: Vec<String> = if fs::exists(dir) { fs::read_dir(dir)?.into_iter().filter(|n| pat::profile_name(n) && fs::is_dir(&join!(dir, n))).collect() } else { vec![] };
    let meta = if fs::exists(&meta_path(dir)) { Some(read_json(&meta_path(dir))?) } else { None };
    let active = meta.and_then(|m| m.get("active").and_then(Json::as_str).map(String::from)).filter(|a| names.contains(a));
    let list = names.into_iter().map(|n| { let agents = RULE_FILES.iter().filter(|(_, rel)| fs::exists(&join!(dir, n, rel))).map(|(a, _)| *a).collect(); (n, agents) }).collect();
    Ok(Profiles { active, list })
}

/// Copies the live rule files into a profile; files that don't exist live are dropped from it.
fn snapshot(home: &str, dir: &str, name: &str) -> R<()> {
    fs::mkdirs(&join!(dir, name))?;
    for (_, rel) in RULE_FILES {
        let (live, kept) = (join!(home, rel), join!(dir, name, rel));
        if fs::exists(&live) { keep(&live, &kept)? } else { fs::rm_force(&kept)? }
    }
    Ok(())
}

// ---------------------------------------------------------------- stack choices
/// A profile's stack choices. A preset is saved with the picks it resolved to,
/// so a preset that disappears can become an own mix.
#[derive(Clone)]
pub struct StackProfile {
    pub stack: StackFields,
    /// Taken from config now, not read from a file: src/profiles.ts writes the two in different key orders.
    taken: bool,
}
impl StackProfile {
    /// Its fields in the order the TypeScript one holds them; `disabled` as the caller shows it.
    pub fn fields(&self, disabled: Json) -> crate::json::Obj {
        let s = &self.stack;
        let o = if self.taken { obj! { "categories" => s.categories_json(), "connected" => &s.connected } } else { obj! { "connected" => &s.connected, "categories" => s.categories_json() } };
        o.with("disabled", disabled).with("plugins", s.plugins_json())
    }
}
fn stack_path(dir: &str, name: &str) -> String { join!(dir, name, "stack.json") }

/// A stack profile's JSON, checked; `at` names it in errors.
pub fn parse_stack(json: &Json, at: &str) -> R<StackProfile> {
    let version = json.get("version").and_then(Json::as_num);
    // Nothing older is read (specs/panel/words.md "On disk").
    if version.is_some_and(|v| v < 2.0) { bail!("{at}: made by an older hashstack, save it again") }
    let Some(o) = json.as_obj().filter(|_| version == Some(2.0)) else { bail!("{at}: not a stack profile (\"version\": 2)") };
    Ok(StackProfile { stack: stack_fields(o, at, true)?, taken: false })
}

/// A profile's saved stack choices, or None when it holds rule files only.
pub fn read_stack(dir: &str, name: &str) -> R<Option<StackProfile>> {
    let p = stack_path(dir, name);
    if fs::exists(&p) { parse_stack(&read_json(&p)?, &p).map(Some) } else { Ok(None) }
}
fn write_stack(dir: &str, name: &str, p: &StackProfile) -> R<()> { write_json(&stack_path(dir, name), obj! { "version" => 2usize }.spread(&p.fields(p.stack.disabled_json()))) }

/// The shipped example profiles (stack/profiles/<name>.json), by name.
pub fn example_names(root: &Root) -> Vec<String> {
    let mut names: Vec<String> = root.list("stack/profiles").iter().filter_map(|f| f.strip_suffix(".json")).filter(|n| pat::profile_name(n)).map(String::from).collect();
    js::sort(&mut names);
    names
}
pub fn example(root: &Root, name: &str) -> R<Option<StackProfile>> {
    if !example_names(root).iter().any(|n| n == name) { return Ok(None) }
    let file = format!("stack/profiles/{name}.json");
    let at = root.0.as_ref().map_or(file.clone(), |r| join!(r, file));
    parse_stack(&crate::store::parse_json(&root.read(&file)?, &at)?, &at).map(Some)
}

/// The stack choices a profile saves: config's (the desired state), each
/// preset with the picks it resolves to, and every installed Claude plugin's
/// switch, config's first, else its live state.
pub fn stack_snapshot(cfg: &StackConfig, manifest: &Manifest, installed: &[PluginRecord]) -> StackProfile {
    let categories = cfg.stack.categories.iter().map(|(id, c)| (id.clone(), match c.view() {
        Chosen::Preset(p) => Choice(obj! { "preset" => p, "picks" => manifest.categories.get(id).and_then(|c| c.presets.get(p)).map_or(vec![], |x| x.picks.clone()) }.into()),
        _ => c.clone(),
    })).collect();
    let mut plugins = Map::new();
    for r in installed {
        if let Some(on) = cfg.stack.plugins.get(&r.id).copied().or(match r.enabled { Enabled::On => Some(true), Enabled::Off => Some(false), Enabled::Unknown => None }) { plugins.set(&r.id, on) }
    }
    StackProfile { stack: StackFields { connected: cfg.stack.connected.clone(), categories, disabled: cfg.stack.disabled.clone(), plugins }, taken: true }
}

pub struct Target { pub next: StackConfig, pub warnings: Vec<String>, pub notices: Vec<String> }
/// Config after switching to a profile's choices. Setup and project folders
/// stay. A preset that no longer exists becomes an own mix of its saved picks;
/// only plugins still installed are switched, with one warning per saved
/// plugin that isn't (D11), and installed ones the profile doesn't name are noted.
pub fn profile_config(cfg: &StackConfig, prof: &StackProfile, manifest: &Manifest, installed: &[PluginRecord]) -> Target {
    let saved = &prof.stack;
    let mut warnings = Vec::new();
    let mut categories = Map::new();
    for (id, c) in saved.categories.iter() {
        let next = match c.view() {
            Chosen::Preset(p) if manifest.categories.get(id).is_some_and(|c| c.presets.has(p)) => Choice::preset(p),
            Chosen::Preset(p) => {
                warnings.push(format!("{id}: the preset {p} no longer exists, so its saved skills are kept as your own mix"));
                Choice::own_mix(c.0.get("picks").and_then(Json::strs).unwrap_or_default())
            }
            _ => c.clone(),
        };
        categories.set(id, next);
    }
    let here = |id: &str| installed.iter().any(|r| r.id == id);
    let plugins = saved.plugins.iter().filter(|(id, _)| here(id)).map(|(id, on)| (id.clone(), *on)).collect();
    warnings.extend(saved.plugins.keys().filter(|id| !here(id)).map(|id| format!("{id} is saved in this profile but isn't installed in Claude, so it is skipped")));
    let later: Vec<&str> = installed.iter().filter(|r| !saved.plugins.has(&r.id)).map(|r| r.id.as_str()).collect();
    let notices = if later.is_empty() { vec![] } else { vec![format!("not in this profile, so left as they are: {}", later.join(", "))] };
    // Skills disabled by hand that this switch lets go of, and any an earlier switch couldn't enable yet: apply enables them, and settle_releasing forgets each once it is gone.
    let mut releasing: Vec<Key> = Vec::new();
    for k in cfg.releasing.iter().chain(&cfg.stack.disabled) {
        if !saved.disabled.iter().chain(&releasing).any(|x| x.id() == k.id()) { releasing.push(k.clone()) }
    }
    let stack = StackFields { categories, connected: saved.connected.clone(), disabled: saved.disabled.clone(), plugins };
    Target { next: StackConfig { stack, releasing, ..cfg.clone() }, warnings, notices }
}

/// Saves the current rule files and `stack` under a name, which becomes the active profile.
pub fn save_profile(home: &str, dir: &str, name: &str, stack: &StackProfile) -> R<()> {
    check_name(name)?;
    snapshot(home, dir, name)?;
    write_stack(dir, name, stack)?;
    write_meta(dir, name)
}

/// A new profile, holding the current rule files if `rules`, and `stack` if there is one. It doesn't become active.
pub fn new_profile(home: &str, dir: &str, name: &str, rules: bool, stack: Option<&StackProfile>) -> R<()> {
    check_new(dir, name)?;
    fs::mkdirs(&join!(dir, name))?;
    if rules { snapshot(home, dir, name)? }
    stack.map_or(Ok(()), |s| write_stack(dir, name, s))
}

/// A free name: `base`, else `base-2`, `base-3`…
pub fn free_name(dir: &str, base: &str) -> String {
    std::iter::once(base.to_string()).chain((2..).map(|i| format!("{base}-{i}"))).find(|n| !fs::exists(&join!(dir, n))).expect("some name is free")
}

/// The profile a switch saves the current setup into: the active one, else a new "my-setup".
pub fn outgoing_name(dir: &str) -> R<String> { Ok(profiles(dir)?.active.unwrap_or_else(|| free_name(dir, "my-setup"))) }

/// Switches the live rule files to a profile, saving the current ones and
/// `outgoing` (the stack choices now) into the active profile first. Using the
/// active profile again doesn't overwrite its stack choices: re-applying them
/// is how an interrupted switch is finished. Returns where the current files
/// were saved.
pub fn use_profile(home: &str, dir: &str, name: &str, outgoing: &StackProfile) -> R<String> {
    check_name(name)?;
    if !fs::exists(&join!(dir, name)) { bail!("no profile {name}") }
    let saved_as = outgoing_name(dir)?;
    snapshot(home, dir, &saved_as)?;
    if saved_as != name { write_stack(dir, &saved_as, outgoing)? }
    for (_, rel) in RULE_FILES {
        let (kept, live) = (join!(dir, name, rel), join!(home, rel));
        // Older profiles may hold a link that leads nowhere until it is put back.
        if fs::lexists(&kept) { put_back(&kept, &live)? } else if fs::exists(&live) {
            fs::rm(&live)?;
            // An agent folder left empty would read as an installed agent.
            let parent = dirname(&live);
            if fs::read_dir(&parent)?.is_empty() { fs::rm(&parent)? }
        }
    }
    write_meta(dir, name)?;
    Ok(saved_as)
}

/// Why a new profile can't take this name.
pub fn check_new(dir: &str, name: &str) -> R<()> {
    check_name(name)?;
    if fs::exists(&join!(dir, name)) { bail!("profile {name} already exists") }
    Ok(())
}
/// Why this profile can't be removed.
pub fn check_remove(dir: &str, name: &str) -> R<()> {
    check_name(name)?;
    if !fs::exists(&join!(dir, name)) { bail!("no profile {name}") }
    if profiles(dir)?.active.as_deref() == Some(name) { bail!("{name} is the active profile; switch to another first") }
    Ok(())
}
pub fn remove_profile(dir: &str, name: &str) -> R<()> {
    check_remove(dir, name)?;
    fs::rm(&join!(dir, name))
}

/// The rule files in their `~/` form, in order.
pub fn rule_files_shown() -> Vec<String> { RULE_FILES.iter().map(|(_, rel)| format!("~/{rel}")).collect() }
pub fn rule_file_shown(agent: &str) -> String { format!("~/{}", rule_file(agent).unwrap_or("")) }
