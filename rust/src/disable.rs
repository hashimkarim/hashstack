//! Disable, enable, remove with a backup, and restore (src/disable.ts). A
//! disabled skill's folder (or link) moves to ~/.config/hashstack/disabled/,
//! where no agent reads, with everything needed to put it back offline. Never
//! follows a link it doesn't own. A skill inside a Claude plugin disables as
//! that skill's folder only (or its SKILL.md); Claude's own records are never
//! touched.

use crate::fs::{self, Error, R};
use crate::install_record::{forget, managed, record, Installed};
use crate::inventory::{plugin_skills, Enabled, PluginRecord};
use crate::js;
use crate::json::{quote, Json, Obj};
use crate::pat;
use crate::path::{basename, dirname, inside, is_absolute, relative, resolve, SEP};
use crate::plugins::Ask;
use crate::readers::{root, root_dir, CLI_ROOT, ROOTS};
use crate::run::Env;
use crate::skills_cli::{find_lock_entry, lock_of, put_lock_entry, read_lock_entry, take_lock_entry, Lock, LockHit};
use crate::store::{config_dir, read_json, stamp_id, write_json};
use crate::types::{Key, Scope};
use crate::{bail, join, obj};

/// A disabled entry's meta.json, kept as written. A removed skill's holds `backupId`, `removedAt` and its install record too.
#[derive(Clone, Debug)]
pub struct Meta(pub Obj);
#[derive(Clone, Debug)]
pub struct Link { pub path: String, pub target: String }
impl Meta {
    pub fn id(&self) -> &str { self.0.str("disabledId").unwrap_or("") }
    pub fn key(&self) -> Key { Key(self.0.get("key").and_then(Json::as_obj).cloned().unwrap_or_default()) }
    pub fn origin(&self) -> &str { self.0.str("origin").unwrap_or("") }
    pub fn managed(&self) -> Option<&str> { self.0.str("managed").filter(|m| !m.is_empty()) }
    pub fn backup_id(&self) -> &str { self.0.str("backupId").unwrap_or("") }
    pub fn removed_at(&self) -> &str { self.0.str("removedAt").unwrap_or("") }
    /// The pin it was installed at, when its install record is kept with it.
    pub fn record(&self) -> Option<Installed> { self.0.get("record").and_then(Json::as_obj).map(|o| Installed(o.clone())) }
    fn links(&self) -> Vec<Link> { self.0.get("links").and_then(Json::as_arr).unwrap_or_default().iter().filter_map(|l| l.as_obj().map(|l| Link { path: l.text("path"), target: l.text("target") })).collect() }
    fn lock_entry(&self) -> Option<LockHit> {
        let e = self.0.get("lockEntry")?.as_obj()?;
        Some(LockHit { name: e.text("name"), entry: e.get("entry").cloned().unwrap_or(Json::Null), index: e.get("index").and_then(Json::as_num).unwrap_or(0.0) as usize })
    }
    fn with(&self, key: &str, v: impl Into<Json>) -> Meta { Meta(self.0.clone().with(key, v)) }
}

/// A plugin read from its marketplace folder: moving a skill out of the cache wouldn't hide it (probes.md).
pub const NOT_DISABLABLE: &str = "disabling is not supported for this plugin; disable the plugin instead";

pub fn disabled_store(home: &str) -> String { join!(config_dir(home), "disabled") }
pub fn skill_backups(home: &str) -> String { join!(config_dir(home), "backups", "skills") }

/// A skill address typed by hand: `<root>:<name>` for a skill folder or link in a global root.
pub fn parse_address(id: &str) -> R<Key> {
    match id.split_once(':').and_then(|(r, name)| root(r).zip(Some(name))) {
        Some((r, name)) if pat::folder(name) => Ok(Key::folder(&Scope::Global, r, name)),
        _ => bail!("not a skill id: {} (expected <{}>:<folder>)", quote(id), ROOTS.map(|(r, _)| r).join("|")),
    }
}

fn check_key(key: &Key) -> R<()> {
    if root(key.root()).is_none() || !pat::folder(key.name()) { bail!("not a skill address: {}", key.json().compact()) }
    if let Scope::Project(p) = key.scope() && (!is_absolute(&p) || !fs::is_real_dir(&p)) { bail!("not a project folder: {p}") }
    Ok(())
}

/// `~/…` for a path under home, else the path.
fn label_of(home: &str, p: &str) -> String { if inside(home, p) { format!("~/{}", relative(home, p).replace(SEP, "/")) } else { p.into() } }
fn path_of(home: &str, label: &str) -> String { label.strip_prefix("~/").map_or_else(|| label.into(), |r| join!(home, r)) }

/// Where a key lives on disk.
struct At { base: String, dir: String, origin: String, scope: Scope, label: String }
fn locate(home: &str, key: &Key) -> At {
    let scope = key.scope();
    let base = scope.base(home).to_string();
    let dir = root_dir(&base, key.root());
    let origin = join!(dir, key.name());
    let label = if scope == Scope::Global { label_of(home, &origin) } else { origin.clone() };
    At { base, dir, origin, scope, label }
}

/// No folder between `base` and `to` may be a link: hashstack doesn't move files it reaches through someone else's link.
fn no_linked_parents(base: &str, to: &str) -> R<()> {
    let mut p = base.to_string();
    for part in relative(base, to).split(SEP) {
        p = join!(p, part);
        if fs::is_link(&p) { bail!("{p} is a link; hashstack won't move files inside a folder it reaches through a link") }
    }
    Ok(())
}

/// The disabled store and backups sit outside every reader root, and none of their folders is a link.
fn check_store(home: &str, base: &str) -> R<()> {
    for store in [disabled_store(home), skill_backups(home)] {
        no_linked_parents(home, &store)?;
        for b in [home, base] {
            for (r, _) in ROOTS {
                let dir = root_dir(b, r);
                if inside(&dir, &store) || inside(&store, &dir) { bail!("{store} overlaps the skill root {dir}") }
            }
        }
    }
    Ok(())
}

/// A hash of a folder or link that never follows links: paths, types, link targets and file contents.
pub fn tree_hash(p: &str) -> R<String> {
    use sha2::Digest;
    fn walk(h: &mut sha2::Sha256, at: &str, rel: &str) -> R<()> {
        let st = fs::lstat(at)?;
        if st.is_symlink() { h.update(format!("L {rel} {}\0", fs::read_link(at)?)) } else if st.is_dir() {
            h.update(format!("D {rel}\0"));
            let mut names = fs::read_dir(at)?;
            js::sort(&mut names);
            for name in names { walk(h, &join!(at, name), &if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") })? }
        } else {
            h.update(format!("F {rel} {}\0", st.len()));
            h.update(fs::read_bytes(at)?);
        }
        Ok(())
    }
    let mut h = sha2::Sha256::new();
    walk(&mut h, p, "")?;
    Ok(js::hex(&h.finalize()))
}

/// rename, or across devices: copy without following links, verify, then remove. One complete copy always exists.
fn shift(from: &str, to: &str) -> R<()> {
    fs::mkdirs_for(to)?;
    match fs::rename(from, to) { Err(e) if e.code == "EXDEV" => across(from, to), r => r }
}
fn across(from: &str, to: &str) -> R<()> {
    let part = format!("{to}.part");
    fs::rm_force(&part)?;
    fs::copy(from, &part, true)?;
    if tree_hash(&part)? != tree_hash(from)? {
        fs::rm_force(&part)?;
        bail!("the copy of {from} didn't match; nothing was removed")
    }
    fs::rename(&part, to)?;
    fs::rm(from)
}

/// Links in any skill root of the same scope that point at `origin`. Real folders and other links are left alone.
fn links_to(base: &str, origin: &str) -> R<Vec<Link>> {
    let real = fs::real(origin)?;
    let mut out = Vec::new();
    for (r, _) in ROOTS {
        let dir = root_dir(base, r);
        if !fs::exists(&dir) || fs::is_link(&dir) { continue }
        for name in fs::read_dir(&dir)? {
            let path = join!(dir, name);
            if path == origin || !fs::is_link(&path) { continue }
            let target = fs::read_link(&path)?;
            let to = resolve(&[&dir, &target]);
            if to == origin || fs::real(&to).is_ok_and(|t| t == real) { out.push(Link { path, target }) }
        }
    }
    Ok(out)
}
fn links_json(links: &[Link]) -> Json { crate::types::arr(links, |l| obj! { "path" => &l.path, "target" => &l.target }.into()) }
/// The link is still as it was recorded.
fn same_link(l: &Link) -> bool { fs::is_link(&l.path) && fs::read_link(&l.path).is_ok_and(|t| t == l.target) }
/// Makes each link again that isn't there.
fn put_links(links: &[Link]) -> R<()> {
    for l in links {
        if fs::lexists(&l.path) { continue }
        fs::mkdirs_for(&l.path)?;
        fs::symlink(&l.target, &l.path)?;
    }
    Ok(())
}

fn read_meta(p: &str) -> R<Option<Meta>> {
    if !fs::exists(p) { return Ok(None) }
    match read_json(p)? { Json::Obj(o) => Ok(Some(Meta(o))), Json::Null => Ok(None), _ => Ok(Some(Meta(Obj::new()))) }
}
/// Where a disabled entry keeps its files: `files/<the moved folder, link or file>`.
fn stored_of(dir: &str, meta: &Meta) -> String { let k = meta.key(); join!(dir, "files", if k.plugin().is_some() { basename(meta.origin()) } else { k.name().into() }) }
/// A disabled entry's SKILL.md in the store: the moved file itself, or the one inside the moved folder or link.
pub fn stored_skill_md(home: &str, meta: &Meta) -> String {
    let stored = stored_of(&join!(disabled_store(home), meta.id()), meta);
    if meta.0.str("entry") == Some("file") { stored } else { join!(stored, "SKILL.md") }
}
/// A swap in progress keeps the incoming entry beside the outgoing one until it is finished.
fn incoming_of(slot: &str) -> String { join!(slot, "incoming.json") }
fn not_mid_swap(slot: &str) -> R<()> {
    if fs::exists(&incoming_of(slot)) { bail!("a swap of two skills in {slot} is unfinished; `hashstack stack apply` finishes it") }
    Ok(())
}
/// Which recorded skill a folder in a skills-CLI root is. Two picks that share
/// a folder can both be recorded; the lockfile entry's source says which one
/// is in place.
fn owner_of(home: &str, key: &Key, scope: &Scope, hit: Option<&LockHit>) -> R<Option<String>> {
    if key.root() != CLI_ROOT { return Ok(None) }
    let all = managed(home, scope)?;
    let mine: Vec<(&String, &Installed)> = all.iter().filter(|(_, s)| s.dir() == key.name()).collect();
    if mine.len() < 2 { return Ok(mine.first().map(|(r, _)| (*r).clone())) }
    let source = hit.and_then(|h| h.entry.get("source")).and_then(Json::as_str);
    Ok(mine.iter().find(|(_, s)| Some(s.repo()) == source).map(|(r, _)| (*r).clone()))
}
/// Of the global records that share folder `dir`, the one in place; None when the lockfile can't tell.
pub fn in_place(home: &str, dir: &str, env: &Env) -> R<Option<String>> {
    let Ok(hit) = find_lock_entry(&lock_of(home, &Scope::Global, env), dir) else { return Ok(None) };
    owner_of(home, &Key::folder(&Scope::Global, CLI_ROOT, dir), &Scope::Global, hit.as_ref())
}
fn occupied(origin: &str, copy: &str) -> Error { format!("{origin} is taken, and the disabled copy is at {copy}. Compare the two, remove the one you don't want, then retry.").into() }
fn gone(id: &str, label: &str) -> Error { format!("disabled {id} has no files, and {label} is gone").into() }
/// The skill is in place and disabled at once (an interrupted move, or a
/// reinstall while disabled). Identical copies are one skill, so the disabled
/// one is dropped; different copies are refused.
fn settle_two_copies(origin: &str, stored: &str) -> R<()> {
    if !fs::lexists(origin) || !fs::lexists(stored) { return Ok(()) }
    if tree_hash(origin)? != tree_hash(stored)? { return Err(occupied(origin, stored)) }
    fs::rm(stored)
}
fn lock_entry_json(lock: &Lock, hit: &LockHit) -> Obj { obj! { "lock" => lock.kind(), "name" => &hit.name, "entry" => &hit.entry, "index" => hit.index } }

/// Disables a skill, and whether that changed anything. Every step is checked
/// before the first move, and running it again finishes an interrupted disable.
pub fn disable(home: &str, key: &Key, env: &Env, plugins: Ask) -> R<(Meta, bool)> {
    if key.plugin().is_some() { return disable_plugin_skill(home, key, plugins) }
    check_key(key)?;
    let at = locate(home, key);
    let id = key.id();
    let slot = join!(disabled_store(home), id);
    let meta_path = join!(slot, "meta.json");
    let stored = join!(slot, "files", key.name());
    check_store(home, &at.base)?;
    no_linked_parents(&at.base, &at.dir)?;
    not_mid_swap(&slot)?;

    let mut changed = false;
    let meta = match read_meta(&meta_path)? {
        Some(m) => m,
        None => {
            if !fs::lexists(&at.origin) { bail!("nothing to disable at {}", at.label) }
            let st = fs::lstat(&at.origin)?;
            if !st.is_symlink() && !st.is_dir() { bail!("{} isn't a skill folder", at.label) }
            // A folder, or a link whose target is there, must hold SKILL.md: a whole synced root isn't one skill. A dangling link disables as itself.
            if (st.is_dir() || fs::exists(&at.origin)) && !fs::exists(&join!(at.origin, "SKILL.md")) { bail!("{} isn't a skill folder (no SKILL.md in it)", at.label) }
            let folder = !st.is_symlink();
            // Only the CLI's own folder has a lockfile entry; this reads and checks it before anything moves.
            let lock = (folder && key.root() == CLI_ROOT).then(|| lock_of(home, &at.scope, env));
            let hit = lock.as_ref().map_or(Ok(None), |l| find_lock_entry(l, key.name()))?;
            let owner = owner_of(home, key, &at.scope, hit.as_ref())?;
            let links = if folder { links_to(&at.base, &at.origin)? } else { vec![] };
            let m = obj! { "disabledId" => &id, "key" => key.json(), "origin" => &at.label, "entry" => if folder { "folder" } else { "link" }, "links" => links_json(&links) }
                .maybe("managed", owner)
                .maybe("lockEntry", lock.zip(hit).map(|(l, h)| lock_entry_json(&l, &h)))
                .with("folderHash", tree_hash(&at.origin)?).with("disabledAt", js::now());
            write_json(&meta_path, &m)?;
            changed = true;
            Meta(m)
        }
    };
    settle_two_copies(&at.origin, &stored)?;
    let here = fs::lexists(&at.origin);
    if !here && !fs::lexists(&stored) { return Err(gone(&id, &at.label)) }
    if here {
        if let Err(e) = shift(&at.origin, &stored) {
            if changed { fs::rm_force(&slot)? } // an entry that never moved isn't listed as disabled
            return Err(e);
        }
        changed = true;
    }
    for l in meta.links() { if same_link(&l) { fs::unlink(&l.path)?; changed = true } }
    if let Some(e) = meta.lock_entry() && take_lock_entry(&lock_of(home, &at.scope, env), &e.name)? { changed = true }
    Ok((meta, changed))
}

/// Everything enable needs is free: the origin, every link path, and the lockfile entry's name.
fn check_enable(home: &str, meta: &Meta, stored: &str, env: &Env) -> R<At> {
    check_key(&meta.key())?;
    let at = locate(home, &meta.key());
    no_linked_parents(&at.base, &at.dir)?;
    if fs::lexists(&at.origin) && fs::lexists(stored) && tree_hash(&at.origin)? != tree_hash(stored)? { return Err(occupied(&at.origin, stored)) }
    for l in meta.links() { if fs::lexists(&l.path) && !same_link(&l) { bail!("{} is taken; it was a link to {}. Move it aside, then retry.", l.path, l.target) } }
    if let Some(e) = meta.lock_entry() && let Some(have) = read_lock_entry(&lock_of(home, &at.scope, env), &e.name)? && have.compact() != e.entry.compact() {
        bail!("the skills lockfile has a different entry for {} now; not replacing it", e.name)
    }
    Ok(at)
}

fn bad_id(id: &str) -> R<()> { if pat::disabled_id(id) { Ok(()) } else { bail!("not a disabled id: {}", quote(id)) } }

/// Puts a disabled skill back, offline: its folder or link, other agents'
/// links, and its lockfile entry. A plugin skill goes into the plugin's
/// current version; the second value says that version already had it again,
/// so the disabled copy was let go instead.
pub fn enable(home: &str, id: &str, env: &Env, plugins: Ask) -> R<(Meta, bool)> {
    bad_id(id)?;
    let dir = join!(disabled_store(home), id);
    let Some(meta) = read_meta(&join!(dir, "meta.json"))? else { bail!("nothing is disabled as {id}") };
    not_mid_swap(&dir)?;
    if meta.key().plugin().is_some() { return enable_plugin_skill(home, &meta, &dir, plugins) }
    let stored = stored_of(&dir, &meta);
    let at = check_enable(home, &meta, &stored, env)?;
    settle_two_copies(&at.origin, &stored)?;
    if fs::lexists(&stored) { shift(&stored, &at.origin)? } else if !fs::lexists(&at.origin) { return Err(gone(id, &at.label)) }
    put_links(&meta.links())?;
    if let Some(e) = meta.lock_entry() { put_lock_entry(&lock_of(home, &at.scope, env), &e)? }
    fs::rm(&dir)?; // the record goes last, so an interrupted enable can be run again
    Ok((meta, false))
}

/// What to remove: a skill in place (disabled first), or one that is disabled.
pub enum Target<'a> { Key(&'a Key), Disabled(&'a str) }
/// Removes a skill: the disabled entry moves whole into backups/skills/, and hashstack forgets installing it.
pub fn remove(home: &str, target: Target, env: &Env, plugins: Ask) -> R<Meta> {
    let (id, by_id) = match target { Target::Disabled(id) => (id.to_string(), true), Target::Key(k) => (disable(home, k, env, plugins)?.0.id().to_string(), false) };
    bad_id(&id)?;
    let from = join!(disabled_store(home), id);
    let Some(mut meta) = read_meta(&join!(from, "meta.json"))? else { bail!("nothing is disabled as {id}") };
    not_mid_swap(&from)?;
    // A plugin update may have brought the skill back since it was disabled: disable it again, so the live copy goes too.
    // A folder that is in place again is disabled again too: an identical copy is one skill, a different one is refused.
    // Not when another recorded skill is in place: two picks that share a folder, the slot holding the one that isn't.
    let key = meta.key();
    let scope = key.scope();
    if by_id {
        let again = match key.plugin() {
            Some(p) => plugins().iter().any(|x| x.id == p),
            None => fs::lexists(&locate(home, &key).origin) && {
                let partner = if meta.managed().is_some() && scope == Scope::Global && key.root() == CLI_ROOT { in_place(home, key.name(), env)? } else { None };
                partner.is_none() || partner.as_deref() == meta.managed()
            },
        };
        if again { meta = disable(home, &key, env, plugins)?.0 }
    }
    if !fs::lexists(&stored_of(&from, &meta)) { bail!("disabled entry {id} is incomplete; run disable again first") }
    check_store(home, home)?;
    let backup_id = stamp_id(&skill_backups(home), &format!("-{id}"));
    let rec = match meta.managed() { Some(r) => managed(home, &scope)?.get(r).cloned(), None => None };
    let backup = Meta(meta.0.clone().with("backupId", &backup_id).with("removedAt", js::now()).maybe("record", rec.map(|r| r.0)));
    write_json(&join!(from, "meta.json"), &backup.0)?;
    shift(&from, &join!(skill_backups(home), backup_id))?;
    if let Some(r) = meta.managed() { forget(home, r, &scope)? }
    Ok(backup)
}

/// Two managed skills that install into one folder trade places, offline: the
/// one in place (`out`) is disabled into the folder's disabled slot, and the
/// one disabled there comes back. A folder has one slot, so the incoming entry
/// is written beside the outgoing one (`incoming.json`) and moves in last;
/// running it again after an interruption finishes the job.
pub fn swap(home: &str, id: &str, out: &str, env: &Env) -> R<Meta> {
    bad_id(id)?;
    let slot = join!(disabled_store(home), id);
    let back = match read_meta(&join!(slot, "meta.json"))? {
        Some(b) if b.key().plugin().is_none() && b.key().root() == CLI_ROOT && b.managed().is_some() => b,
        _ => bail!("disabled entry {id} isn't a disabled skill hashstack installed"),
    };
    let key = back.key();
    check_key(&key)?;
    let at = locate(home, &key);
    check_store(home, &at.base)?;
    no_linked_parents(&at.base, &at.dir)?;
    let lock = lock_of(home, &at.scope, env);
    let stored = stored_of(&slot, &back);
    let aside = join!(slot, "outgoing", key.name());

    let mut next = match read_meta(&incoming_of(&slot))? {
        Some(n) => n,
        None => {
            if !managed(home, &at.scope)?.get(out).is_some_and(|r| r.dir() == key.name()) || Some(out) == back.managed() { bail!("{out} isn't the skill hashstack installed in {}", at.label) }
            if !fs::lexists(&at.origin) || fs::is_link(&at.origin) { bail!("nothing to swap out at {}", at.label) }
            let hit = find_lock_entry(&lock, key.name())?;
            let n = obj! { "disabledId" => id, "key" => key.json(), "origin" => &at.label, "entry" => "folder", "links" => links_json(&links_to(&at.base, &at.origin)?), "managed" => out }
                .maybe("lockEntry", hit.map(|h| lock_entry_json(&lock, &h)))
                .with("folderHash", tree_hash(&at.origin)?).with("disabledAt", js::now());
            write_json(&incoming_of(&slot), &n)?;
            Meta(n)
        }
    };
    if next.0.get("moved") != Some(&Json::Bool(true)) {
        // The disabled copy steps aside, the one in place takes its files/ folder, then its links and lockfile entry go.
        if fs::lexists(&stored) && !fs::lexists(&aside) { shift(&stored, &aside)? }
        if !fs::lexists(&stored) { shift(&at.origin, &stored)? }
        for l in next.links() { if same_link(&l) { fs::unlink(&l.path)? } }
        if let Some(e) = next.lock_entry() { take_lock_entry(&lock, &e.name)?; }
        next = next.with("moved", true);
        write_json(&incoming_of(&slot), &next.0)?;
    }
    if fs::lexists(&aside) {
        if fs::lexists(&at.origin) { return Err(occupied(&at.origin, &aside)) }
        shift(&aside, &at.origin)?;
    }
    put_links(&back.links())?;
    if let Some(e) = back.lock_entry() { put_lock_entry(&lock, &e)? }
    next.0.remove("moved");
    write_json(&join!(slot, "meta.json"), &next.0)?; // the slot now holds the outgoing skill; the marker goes last
    fs::rm_force(&join!(slot, "outgoing"))?;
    fs::rm(&incoming_of(&slot))?;
    Ok(back)
}

/// Puts a removed skill back where it was, through the disabled store, and
/// records it as installed again. The second value as for enable.
pub fn restore(home: &str, backup_id: &str, env: &Env, plugins: Ask) -> R<(Meta, bool)> {
    if !pat::skill_backup_id(backup_id) { bail!("not a skill backup id: {}", quote(backup_id)) }
    let from = join!(skill_backups(home), backup_id);
    let Some(meta) = read_meta(&join!(from, "meta.json"))? else { bail!("no skill backup {backup_id}") };
    let to = join!(disabled_store(home), meta.id());
    if fs::exists(&to) { bail!("{} is disabled again ({}); enable or remove that first", meta.origin(), meta.id()) }
    // A plugin skill is checked by enable; if that refuses, it stays disabled.
    if meta.key().plugin().is_none() { check_enable(home, &meta, &stored_of(&from, &meta), env)?; }
    shift(&from, &to)?;
    let (back, dropped) = enable(home, meta.id(), env, plugins)?;
    if let (Some(r), Some(rec)) = (meta.managed(), meta.record()) { record(home, r, &rec)? }
    Ok((meta.with("origin", back.origin()), dropped))
}

// ---------------------------------------------------------------- skills inside Claude plugins

/// Why a skill in this plugin can't be disabled, or None. Claude must have said where it reads the plugin from.
pub fn plugin_disable_refusal(home: &str, plugin: &str, records: &[PluginRecord]) -> Option<String> {
    let Some(rec) = records.iter().find(|p| p.id == plugin) else { return Some(format!("{plugin} isn't an installed Claude plugin (claude plugin list)")) };
    if rec.read_from.is_some() { return Some(NOT_DISABLABLE.into()) }
    if rec.enabled == Enabled::Unknown { return Some(format!("`claude plugin list` didn't answer, so hashstack can't tell where Claude reads {plugin} from; disabling a plugin skill needs `claude` on your PATH")) }
    inside(&join!(home, ".claude", "plugins", "marketplaces"), &rec.install_path).then(|| NOT_DISABLABLE.into())
}

/// Disables one skill of a plugin: its folder (or SKILL.md) moves; the plugin's
/// other files stay. When an update has brought a disabled skill back,
/// disabling it again replaces the stored copy with the current version's.
fn disable_plugin_skill(home: &str, key: &Key, plugins: Ask) -> R<(Meta, bool)> {
    let (plugin, skill) = (key.plugin().unwrap_or(""), key.name());
    if !pat::plugin(plugin) || !pat::folder(skill) { bail!("not a skill address: {}", key.json().compact()) }
    let plugins = plugins();
    if let Some(why) = plugin_disable_refusal(home, plugin, &plugins) { return Err(why.into()) }
    let rec = plugins.iter().find(|p| p.id == plugin).expect("a refusal says when it isn't there");
    check_store(home, home)?;
    let id = key.id();
    let dir = join!(disabled_store(home), id);
    let old = read_meta(&join!(dir, "meta.json"))?;
    let Some(found) = plugin_skills(rec).into_iter().find(|s| s.skill == skill) else {
        if let Some(old) = old && fs::lexists(&stored_of(&dir, &old)) { return Ok((old, false)) }
        bail!("{plugin} {} has no skill {skill}", rec.version)
    };
    no_linked_parents(&rec.install_path, &dirname(&found.unit))?;
    let st = fs::lstat(&found.unit)?;
    let meta = Meta(obj! {
        "disabledId" => &id, "key" => Key::plugin_skill(plugin, skill).json(), "origin" => label_of(home, &found.unit),
        "entry" => if st.is_symlink() { "link" } else if st.is_dir() { "folder" } else { "file" },
        "links" => Json::Arr(vec![]),
        "plugin" => obj! { "id" => &rec.id, "version" => &rec.version, "installPath" => &rec.install_path },
        "folderHash" => tree_hash(&found.unit)?, "disabledAt" => js::now(),
    });
    // The record is written first, so an interrupted disable finishes when run again.
    write_json(&join!(dir, "meta.json"), &meta.0)?;
    fs::rm_force(&join!(dir, "files"))?; // re-enabled: an older version's copy, replaced by this one
    if let Err(e) = shift(&found.unit, &stored_of(&dir, &meta)) {
        if old.is_none() { fs::rm_force(&dir)? }
        return Err(e);
    }
    Ok((meta, true))
}

/// Puts a plugin skill back into the plugin's current version, at the same
/// place inside it. A version that differs from the disabled one and lacks the
/// skill means upstream moved or removed it: it stays disabled.
fn enable_plugin_skill(home: &str, meta: &Meta, dir: &str, plugins: Ask) -> R<(Meta, bool)> {
    let key = meta.key();
    let plugin = key.plugin().unwrap_or("");
    let was = meta.0.get("plugin").and_then(Json::as_obj).cloned().unwrap_or_default();
    let stored = stored_of(dir, meta);
    if !fs::lexists(&stored) { bail!("disabled {} has no files", meta.id()) }
    let plugins = plugins();
    let Some(rec) = plugins.iter().find(|p| p.id == plugin) else { bail!("{plugin} isn't installed any more; the disabled copy stays at {stored}") };
    let target = join!(rec.install_path, relative(&was.text("installPath"), &path_of(home, meta.origin())));
    if relative(&rec.install_path, &target).is_empty() || !inside(&rec.install_path, &target) { bail!("disabled {} doesn't point inside {plugin}", meta.id()) }
    let back = meta.with("origin", label_of(home, &target));
    if fs::lexists(&target) {
        fs::rm(dir)?; // the current version has the skill again; an older copy has nothing to add
        return Ok((back, true));
    }
    if was.str("version") != Some(&rec.version) || !fs::is_real_dir(&dirname(&target)) {
        bail!("{} moved or removed upstream: {plugin} {} doesn't have it. The disabled copy stays at {stored}.", key.name(), rec.version)
    }
    no_linked_parents(&rec.install_path, &dirname(&target))?;
    shift(&stored, &target)?;
    fs::rm(dir)?;
    Ok((back, false))
}

/// A disable key as hashstack writes it: a known reader root and a plain folder name, an absolute project, or a plugin id and skill folder.
pub fn is_disable_key(v: &Json) -> bool {
    let Some(o) = v.as_obj() else { return false };
    if o.has("plugin") { return o.str("plugin").is_some_and(pat::plugin) && o.str("skill").is_some_and(pat::folder) }
    o.str("root").is_some_and(|r| root(r).is_some()) && o.str("name").is_some_and(pat::folder) && o.get("project").is_none_or(|p| p.as_str().is_some_and(is_absolute))
}

/// Every disabled entry, and each one whose meta.json can't be read, reported rather than refused so read-only commands keep working.
pub fn read_disabled_store(home: &str) -> R<(Vec<Meta>, Vec<String>)> {
    let store = disabled_store(home);
    let (mut disabled, mut broken) = (Vec::new(), Vec::new());
    for id in (if fs::exists(&store) { fs::read_dir(&store)? } else { vec![] }).iter().filter(|id| pat::disabled_id(id)) {
        let p = join!(store, id, "meta.json");
        let why = match read_meta(&p) {
            Ok(None) => continue,
            Ok(Some(m)) if m.id() == id && m.0.get("key").is_some_and(is_disable_key) => { disabled.push(m); continue }
            Ok(_) => "not a disabled record".into(),
            Err(e) => e.msg,
        };
        broken.push(format!("{p} can't be read ({why}); that entry is ignored until it is fixed or removed"));
    }
    Ok((disabled, broken))
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Status { Disabled, Unfinished, Back, Both, Empty, Swapping }
/// Where a disabled entry stands. Unfinished: moved, but a link or the lockfile
/// entry is still there. Back: in place again with no disabled copy left, or
/// an identical one. Both: two different copies. Empty: no copy anywhere.
/// Plugin skills report Disabled: the inventory sees one that came back.
pub fn disabled_status(home: &str, meta: &Meta, env: &Env) -> R<Status> {
    let key = meta.key();
    if key.plugin().is_some() { return Ok(Status::Disabled) }
    let slot = join!(disabled_store(home), meta.id());
    if fs::exists(&incoming_of(&slot)) { return Ok(Status::Swapping) }
    let at = locate(home, &key);
    let stored = stored_of(&slot, meta);
    let there = fs::lexists(&stored);
    if fs::lexists(&at.origin) { return Ok(if there && tree_hash(&at.origin)? != tree_hash(&stored)? { Status::Both } else { Status::Back }) }
    if !there { return Ok(Status::Empty) }
    if meta.links().iter().any(same_link) { return Ok(Status::Unfinished) }
    // Disable itself reports what is wrong with the lockfile.
    Ok(if meta.lock_entry().is_none_or(|e| matches!(read_lock_entry(&lock_of(home, &at.scope, env), &e.name), Ok(None))) { Status::Disabled } else { Status::Unfinished })
}

pub fn list_skill_backups(home: &str) -> R<Vec<Meta>> {
    let dir = skill_backups(home);
    let mut ids: Vec<String> = if fs::exists(&dir) { fs::read_dir(&dir)? } else { vec![] };
    ids.retain(|id| pat::skill_backup_id(id));
    js::sort(&mut ids);
    Ok(ids.iter().map(|id| read_meta(&join!(dir, id, "meta.json"))).collect::<R<Vec<_>>>()?.into_iter().flatten().collect())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// A move between devices can't be arranged through the command line.
    #[test]
    fn a_move_across_devices_copies_links_as_links_then_removes() {
        let t = format!("{}/hs-across-{}", std::env::temp_dir().display(), std::process::id());
        fs::mkdirs(&format!("{t}/a/sub")).unwrap();
        fs::write(&format!("{t}/a/SKILL.md"), "x").unwrap();
        fs::chmod(&format!("{t}/a/SKILL.md"), 0o755).unwrap();
        fs::symlink("nowhere", &format!("{t}/a/sub/link")).unwrap();
        let (from, to) = (format!("{t}/a"), format!("{t}/b"));
        let hash = tree_hash(&from).unwrap();
        across(&from, &to).unwrap();
        assert_eq!(tree_hash(&to).unwrap(), hash);
        assert!(!fs::lexists(&from) && !fs::lexists(&format!("{to}.part")));
        assert_eq!(fs::mode(&format!("{to}/SKILL.md")).unwrap() & 0o777, 0o755);
        fs::symlink("b", &from).unwrap();
        across(&from, &format!("{t}/c")).unwrap();
        assert_eq!(fs::read_link(&format!("{t}/c")).unwrap(), "b", "a link moves as itself");
        assert!(fs::is_dir(&to));
        fs::rm(&t).unwrap();
    }
}
