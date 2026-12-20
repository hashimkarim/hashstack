//! Desired stack vs what is on disk → the steps that make them match: pure,
//! and src/plan.ts rule for rule (specs/done/stack/data.md, "Plan steps").
//! - Only skills hashstack installed, skills disabled by hand, and skills
//!   already in the disabled store are disabled (unless a profile switch
//!   releases them); a skill installed outside hashstack is left alone, and
//!   nothing is installed over another skill.
//! - Leaving a choice always disables. Removal is never a step.
//! - Whether a skill is disabled comes from the disabled store, not from a
//!   row's state.

use std::collections::{HashMap, HashSet};

use crate::disable::Status;
use crate::install_record::Installed;
use crate::inventory::{Enabled, PluginRecord};
use crate::json::Map;
use crate::manifest::folder_of;
use crate::readers::{CLI_ROOT, PLUGIN_ROOT};
use crate::selection::Desired;
use crate::steps::{key_label, Op};
use crate::types::{Key, Owner, Row, Scope};

pub struct Want<'a> {
    pub skills: &'a [Desired],
    /// Skills disabled by hand, outside categories.
    pub disabled: &'a [Key],
    /// Keys the previous config disabled by hand and this one doesn't: enabled unless something else disables them.
    pub released: &'a [Key],
    /// Plugins switched through hashstack.
    pub plugins: &'a Map<bool>,
    /// Manual and tool steps, worked out by the caller.
    pub more: Vec<Op>,
}
/// An entry in the disabled store, with where it stands.
pub struct Entry { pub id: String, pub key: Key, pub managed: Option<String>, pub status: Status }

/// A folder in a scope's skills-CLI root, as a disable key.
fn cli_key(scope: &Scope, name: &str) -> Key { Key::folder(scope, CLI_ROOT, name) }
/// Where an install-record entry lives on disk, as a disable key.
pub fn record_key(rec: &Installed) -> Key { cli_key(&rec.scope(), rec.dir()) }
/// The folder a skill fills on disk, as a disable key: its recorded folder once installed, else the one the skills CLI's naming rule predicts.
pub fn slot_key(rec: Option<&Installed>, name: &str) -> Key { rec.map_or_else(|| cli_key(&Scope::Global, &folder_of(name)), record_key) }
/// A row an agent reads now: not disabled, not a broken link.
pub fn live(row: Option<&Row>) -> Option<&Row> { row.filter(|r| r.on()) }

/// Chosen skills whose folder is also disabled by hand, with the folder's row id: they stay disabled, and health says so.
pub fn disabled_by_hand<'a>(skills: &'a [Desired], disabled: &[Key], record: &Map<Installed>) -> Vec<(&'a Desired, String)> {
    let by_hand: HashSet<String> = disabled.iter().map(Key::id).collect();
    skills.iter().map(|s| (s, slot_key(record.get(&s.r), &s.name).id())).filter(|(_, id)| by_hand.contains(id)).collect()
}

/// Warnings, each said once.
#[derive(Default)]
struct Said(Vec<String>);
impl Said {
    fn add(&mut self, w: String) { if !self.0.contains(&w) { self.0.push(w) } }
    fn both(&mut self, p: &Entry) { self.add(format!("{} is in place and disabled, and the two copies differ (disabled id {}). Compare them, remove the one you don't want, then apply again.", key_label(&p.key), p.id)) }
}

/// `plugins`: Claude's installed plugins, or None when they weren't asked for; then no plugin steps are planned.
pub fn plan(want: Want, rows: &[Row], disabled: &[Entry], record: &Map<Installed>, plugins: Option<&[PluginRecord]>) -> (Vec<Op>, Vec<String>) {
    let mut ops: Vec<Op> = Vec::new();
    let mut warnings = Said::default();
    let by_id: HashMap<&str, &Row> = rows.iter().map(|r| (r.id.as_str(), r)).collect();
    let entries: HashMap<&str, &Entry> = disabled.iter().map(|p| (p.id.as_str(), p)).collect();
    let selected: HashSet<&str> = want.skills.iter().map(|d| d.r.as_str()).collect();
    let row = |id: &str| by_id.get(id).copied();
    let mut wanted: HashSet<String> = HashSet::new();
    let mut installs: Vec<Op> = Vec::new();
    let mut claimed: HashSet<String> = HashSet::new();
    let by_hand: HashSet<String> = disabled_by_hand(want.skills, want.disabled, record).into_iter().map(|(s, _)| s.r.clone()).collect();
    // Managed skills nobody selects, by folder id: this plan disables them, so they don't block a pick for the same folder.
    let mut leaving: Map<Vec<String>> = Map::new();
    for (r, rec) in record.iter() { if !selected.contains(r.as_str()) { leaving.entry(&record_key(rec).id()).push(r.clone()) } }
    // A leaving pick frees its folder only when nothing of it is live there, or this plan disables the live copy.
    let freed = |id: &str| leaving.has(id) && (live(row(id)).is_none() || entries.get(id).is_none_or(|p| matches!(p.status, Status::Unfinished | Status::Back)));
    // An interrupted swap is finished before anything else touches its folder, whatever is selected now.
    let mut swapping: HashSet<&str> = HashSet::new();
    for p in disabled {
        let Some(managed) = p.managed.as_ref().filter(|_| p.status == Status::Swapping) else { continue };
        swapping.insert(&p.id);
        let out = record.iter().find(|(r, rec)| *r != managed && record_key(rec).id() == p.id).map_or(managed, |(r, _)| r);
        ops.push(Op::Swap { id: p.id.clone(), out: out.clone() });
        if !selected.contains(managed.as_str()) { warnings.add(format!("{}: finishing an interrupted swap that brings back {managed} (disabled id {}); apply again afterwards to match your choices.", key_label(&p.key), p.id)) }
    }

    for d in want.skills {
        let r = &d.r;
        let rec = record.get(r);
        let dir = rec.map_or_else(|| folder_of(&d.name), |x| x.dir().into());
        if !claimed.insert(dir.clone()) { warnings.add(format!("{r} installs into the folder {dir}, like another pick; only the first is installed.")); continue }
        let id = slot_key(rec, &d.name).id();
        if swapping.contains(id.as_str()) { continue }
        if by_hand.contains(r) { warnings.add(format!("{r} is selected, and also disabled outside categories; it stays disabled.")); continue }
        let entry = entries.get(id.as_str()).copied();
        if rec.is_some() { wanted.insert(id.clone()); }
        if let Some(p) = entry && rec.is_some() && p.managed.as_ref().is_none_or(|m| m == r) {
            match (leaving.get(&id).and_then(|l| l.first()), p.status) {
                (Some(out), Status::Both | Status::Swapping) if p.managed.is_some() => ops.push(Op::Swap { id, out: out.clone() }),
                (_, Status::Both) => warnings.both(p),
                (_, Status::Empty) => warnings.add(format!("{r} is disabled as {}, but the entry has no files.", p.id)),
                _ => ops.push(Op::Enable(id)),
            }
            continue;
        }
        if rec.is_some() && live(row(&id)).is_some() { continue }
        // A slot holding another managed pick's disabled copy doesn't block: the folder is free, and that pick can come back by a swap.
        if let Some(p) = entry && !p.managed.as_ref().is_some_and(|m| m != r && leaving.get(&id).is_some_and(|l| l.contains(m))) {
            warnings.add(format!("{r}: the folder {dir} belongs to the disabled skill {} (disabled id {}); remove or enable that first.", key_label(&p.key), p.id));
            continue;
        }
        // Nothing is installed over another skill, in any root: the skills CLI writes links into agents' folders too.
        if let Some(b) = rows.iter().find(|x| x.on() && x.at.scope == Scope::Global && x.at.root != PLUGIN_ROOT && x.dir == dir && !(rec.is_some() && x.id == id) && !freed(&x.id)) {
            let outside = b.at.root == CLI_ROOT && b.at.link.is_none() && b.owner == Owner::Yours;
            warnings.add(if outside { format!("{r} is installed outside hashstack ({}): hashstack leaves it alone. `hashstack stack manage {}` lets hashstack look after it.", b.at.path, b.id) }
                else { format!("{r}: {} already holds a skill named {dir}; not installing over it.", b.at.path) });
            continue;
        }
        batch(&mut installs, d, rec.map_or(Scope::Global, Installed::scope));
    }

    // Everything that should be disabled: managed skills nobody selects, skills disabled by hand, and everything already in the disabled store.
    let mut to_disable: Map<Key> = Map::new();
    for (r, rec) in record.iter() { if !selected.contains(r.as_str()) { let k = record_key(rec); to_disable.set(k.id(), k) } }
    for k in want.disabled { to_disable.set(k.id(), k.clone()) }
    let mut released: Vec<String> = Vec::new();
    for id in want.released.iter().map(Key::id) {
        if !released.contains(&id) && !to_disable.has(&id) && !wanted.contains(&id) && entries.contains_key(id.as_str()) && !swapping.contains(id.as_str()) { released.push(id) }
    }
    for p in disabled { if !released.contains(&p.id) { to_disable.set(p.id.clone(), p.key.clone()) } }
    for id in released {
        let p = entries[id.as_str()];
        match p.status {
            Status::Both => warnings.both(p),
            Status::Empty => warnings.add(format!("{} is disabled as {}, but the entry has no files.", key_label(&p.key), p.id)),
            _ => ops.push(Op::Enable(id)),
        }
    }
    for (id, key) in to_disable.iter() {
        if wanted.contains(id) || swapping.contains(id.as_str()) { continue }
        let Some(p) = entries.get(id.as_str()) else { if live(row(id)).is_some() { ops.push(Op::Disable(key.clone())) } continue };
        // A plugin update brought it back.
        if key.plugin().is_some() { if row(id).is_some_and(|r| r.state == "reenabled") { ops.push(Op::Disable(key.clone())) } continue }
        match p.status {
            Status::Unfinished | Status::Back => ops.push(Op::Disable(key.clone())),
            Status::Both => match p.managed.as_ref().and_then(|m| leaving.get(id)?.iter().find(|r| *r != m).map(|r| (m, r))) {
                Some((m, r)) => warnings.add(format!("{r} can't be disabled: the folder's disabled slot holds the disabled copy of {m} (disabled id {0}). `hashstack remove {0}` removes that copy, keeping a backup; then apply again.", p.id)),
                None => warnings.both(p),
            },
            _ => {}
        }
    }
    ops.extend(installs);

    if let Some(plugins) = plugins {
        for (id, on) in want.plugins.iter() {
            match plugins.iter().find(|p| p.id == *id).map(|p| p.enabled) {
                None => warnings.add(format!("{id} isn't an installed Claude plugin; its switch is skipped.")),
                Some(Enabled::Unknown) => warnings.add(format!("`claude plugin list` didn't answer, so {id} can't be {} now.", if *on { "enabled" } else { "disabled" })),
                Some(e) => if (e == Enabled::On) != *on { ops.push(Op::Plugin { id: id.clone(), on: *on }) },
            }
        }
    }
    ops.extend(want.more);
    ops.sort_by_key(|op| match op { Op::Enable(_) => 0, Op::Disable(_) => 1, Op::Swap { .. } => 2, Op::Install { .. } => 3, Op::Plugin { .. } => 4, Op::Tool { .. } => 5, Op::Manual { .. } => 6 });
    (ops, warnings.0)
}

/// Adds a skill to its install step: one `npx` per repo, pin and scope.
fn batch(installs: &mut Vec<Op>, d: &Desired, to: Scope) {
    for op in installs.iter_mut() {
        if let Op::Install { repo, pin, names, refs, scope } = op && *repo == d.repo && *pin == d.pin && *scope == to {
            names.push(d.name.clone());
            refs.push(d.r.clone());
            return;
        }
    }
    installs.push(Op::Install { repo: d.repo.clone(), pin: d.pin.clone(), names: vec![d.name.clone()], refs: vec![d.r.clone()], scope: to });
}

/// Try: picks installed into one project only, beside whatever is there.
/// Unlike plan() nothing is disabled; a pick tried here before and still in
/// place is left as it is, a pick disabled in the project is left disabled,
/// and nothing is installed over what `held` says occupies the folder.
pub fn plan_into(project: &str, picks: &[Desired], record: &Map<Installed>, disabled: &HashSet<String>, held: &dyn Fn(&str) -> Option<String>) -> (Vec<Op>, Vec<String>) {
    let scope = Scope::Project(project.into());
    let (mut warnings, mut installs, mut claimed) = (Vec::new(), Vec::new(), HashSet::new());
    for d in picks {
        let folder = folder_of(&d.name);
        let r = &d.r;
        if !claimed.insert(folder.clone()) { warnings.push(format!("{r} installs into the folder {folder}, like another pick; only the first is installed.")); continue }
        let there = held(&folder);
        if there.is_some() && record.get(r).is_some_and(|x| x.dir() == folder) { continue } // tried here before and still in place
        if disabled.contains(&cli_key(&scope, &folder).id()) { warnings.push(format!("{r} is disabled in this project; enable it from the skill list instead.")); continue }
        if let Some(at) = there { warnings.push(format!("{r}: {at} already holds a skill named {folder}; not installing over it.")); continue }
        batch(&mut installs, d, scope.clone());
    }
    (installs, warnings)
}
