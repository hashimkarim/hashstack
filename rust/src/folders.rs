//! Custom folders: a profile's skills and rules put in a folder a person
//! chose, for a program that loads them from there (src/folders.ts). Nothing
//! else changes. The format and its promises: specs/folders/README.md.

use std::collections::{HashMap, HashSet};

use crate::agents::{MARK_BEGIN, MARK_END, RULE_FILES};
use crate::folder_copies::{copies_json, copy_of_skill, include, write_copies, Copied, Found, INCLUDES};
use crate::fs::{self, R};
use crate::inventory::{frontmatter, plugin_skills, PluginRecord};
use crate::js::{self, sha256};
use crate::json::{quote, Json, Map, Obj};
use crate::manifest::{all_sources, folder_of, split_ref, Connector, Manifest};
use crate::path::{basename, dirname, is_absolute, relative, WIN};
use crate::plan::slot_key;
use crate::profiles::{profile_config, StackProfile};
use crate::run::Env;
use crate::selection::{resolve, Context};
use crate::skills_cli::{install, skills_root, InstallSpec};
use crate::stack_config::StackConfig;
use crate::store::{canonical, config_dir, parse_json, read_json, stamp_id, write_json};
use crate::types::{arr, Key, Scope};
use crate::{bail, join, obj, pat};

pub const FORMAT: usize = 1;
pub const POINTER: &str = "hashstack.json";
pub const OTHER_LAYOUT: &str = "already holds a profile in another layout; take it out first with hashstack folder remove";
const VERSIONS: &str = "versions";
const MANIFEST: &str = "manifest.json";

// ---------------------------------------------------------------- the list of folders
#[derive(Clone)]
pub struct Folder {
    pub path: String,
    pub profile: String,
    /// Laid out as that agent's own config folder (folder_agent.rs), not in versions.
    pub agent: Option<&'static str>,
    /// Kept up to date after each command that changes something.
    pub follow: bool,
    /// What a person added to the profile's picks (`INCLUDES`).
    pub with: Vec<&'static str>,
}
/// `with`, as saved and listed: left out when it is empty.
pub fn with_json(with: &[&'static str]) -> Option<Json> { (!with.is_empty()).then(|| arr(with, |i| (*i).into())) }
pub fn rule_agent(name: &str) -> Option<&'static str> { RULE_FILES.iter().find(|(a, _)| *a == name).map(|(a, _)| *a) }
fn list_path(home: &str) -> String { join!(config_dir(home), "folders.json") }

pub fn read_folders(home: &str) -> R<Vec<Folder>> {
    let p = list_path(home);
    if !fs::exists(&p) { return Ok(vec![]) }
    let json = read_json(&p)?;
    let one = |f: &Json| Some(Folder { path: f.get("path")?.as_str().filter(|p| is_absolute(p))?.into(), profile: f.get("profile")?.as_str().filter(|n| pat::profile_name(n))?.into(), agent: match f.get("agent") { None => None, Some(a) => Some(rule_agent(a.as_str()?)?) }, follow: match f.get("follow") { None => false, Some(v) => (*v == Json::Bool(true)).then_some(true)? }, with: match f.get("with") { None => vec![], Some(l) => { let l = l.as_arr()?.iter().map(|i| include(i.as_str()?)).collect::<Option<Vec<_>>>()?; INCLUDES.into_iter().filter(|i| l.contains(i)).collect() } } });
    let list = json.get("folders").filter(|_| json.get("version").is_some_and(|v| v.is(1.0))).and_then(Json::as_arr).and_then(|l| l.iter().map(one).collect());
    list.ok_or_else(|| format!("{p}: not a list of folders (\"version\": 1)").into())
}
pub fn save_folders(home: &str, folders: &[Folder]) -> R<()> {
    write_json(&list_path(home), obj! { "version" => 1usize, "folders" => arr(folders, |f| obj! { "path" => &f.path, "profile" => &f.profile }.maybe("agent", f.agent).maybe("follow", f.follow.then_some(true)).maybe("with", with_json(&f.with)).into()) })
}

/// The only way a folder's path is accepted: absolute, at most 1024
/// characters, and a folder now or a new name in one. Its real path is
/// returned. Only a drive's root and hashstack's own folder are refused (F5).
pub fn check_folder(home: &str, dir: &str) -> R<String> {
    let bad = |why: &str| -> R<String> { bail!("can't use {}: {why}", quote(&js::head(dir, 200))) };
    if !is_absolute(dir) || dir.contains('\0') || js::len(dir) > 1024 { return bad("an absolute path of at most 1024 characters is needed") }
    let real = if fs::exists(dir) {
        if !fs::is_dir(dir) { return bad("it isn't a folder") }
        fs::real(dir)?
    } else {
        if fs::lexists(dir) { return bad("it is a link that leads nowhere") }
        if !fs::is_dir(&dirname(dir)) { return bad("the folder it would be in doesn't exist") }
        join!(fs::real(&dirname(dir))?, basename(dir))
    };
    if dirname(&real) == real { return bad("it is the root of a drive") }
    let rel = relative(&config_dir(&if fs::exists(home) { fs::real(home)? } else { home.into() }), &real);
    if rel.is_empty() || (!rel.starts_with("..") && !is_absolute(&rel)) { return bad("it is inside hashstack's own folder") }
    Ok(real)
}

// ---------------------------------------------------------------- what a profile puts there
pub struct LeftOut { pub kind: &'static str, pub name: String, pub reason: String }
#[derive(Clone)]
pub struct FolderSkill { pub r: String, pub name: String, pub folder: String, pub repo: String, pub commit: String }
pub struct Rule { pub agent: &'static str, pub file: String, pub text: String }
pub struct Contents { pub profile: String, pub skills: Vec<FolderSkill>, pub copied: Vec<Copied>, pub rules: Vec<Rule>, pub left_out: Vec<LeftOut>, pub warnings: Vec<String>, pub personal: bool }
impl Contents {
    /// The section for copied skills, only when there are any.
    pub fn copied_json(&self) -> Option<Json> { (!self.copied.is_empty()).then(|| copies_json(&self.copied)) }
    pub fn skill_folders(&self) -> Vec<&String> { self.skills.iter().map(|s| &s.folder).chain(self.copied.iter().map(|c| &c.folder)).collect() }
    pub fn skills_json(&self) -> Json { arr(&self.skills, |s| obj! { "ref" => &s.r, "name" => &s.name, "folder" => &s.folder, "repo" => &s.repo, "commit" => &s.commit }.into()) }
    pub fn left_out_json(&self) -> Json { arr(&self.left_out, |l| obj! { "kind" => l.kind, "name" => &l.name, "reason" => &l.reason }.into()) }
    /// What decides whether a version is still what the profile says: everything but the id and the time.
    pub fn essence(&self) -> String {
        let rules = arr(&self.rules, |r| obj! { "agent" => r.agent, "file" => &r.file, "sha256" => sha256(r.text.as_bytes()) }.into());
        canonical(&obj! { "profile" => &self.profile, "skills" => self.skills_json(), "leftOut" => self.left_out_json(), "rules" => rules }.maybe("copiedSkills", self.copied_json()).into())
    }
}
/// What `contents_of` reads: the profile's folder, its saved choices, and this hashstack's rules and your own.
/// With `agent`, only that agent's rule file, straight in the folder.
pub struct Sources<'a> {
    pub manifest: &'a Manifest, pub connectors: &'a Map<Connector>, pub dir: &'a str, pub stack: Option<&'a StackProfile>,
    pub core: &'a str, pub personal: Option<&'a str>, pub personal_import: &'a str, pub listed: &'a dyn Fn(&str) -> bool, pub agent: Option<&'static str>,
    pub include: &'a [&'static str], pub own: &'a dyn Fn() -> R<Vec<OwnSkill>>, pub plugins: &'a dyn Fn() -> Vec<PluginRecord>,
}
/// A skill of your own in this computer's skill folders. `off`: disabled there now.
pub struct OwnSkill { pub id: String, pub off: bool, pub found: Found }
fn by_hand(stack: Option<&StackProfile>) -> HashSet<String> { stack.iter().flat_map(|p| p.stack.disabled.iter()).map(|k| k.id()).collect() }
/// Your own skills a folder of this profile could hold: every one the profile doesn't have disabled.
pub fn own_in(stack: Option<&StackProfile>, own: Vec<OwnSkill>) -> Vec<OwnSkill> { let off = by_hand(stack); own.into_iter().filter(|o| !off.contains(&o.id)).collect() }

/// A line that is one import and nothing else (`@path`, spaces escaped), as its path.
fn import_in(line: &str) -> Option<&str> {
    let t = js::trim(line);
    t.strip_prefix('@').filter(|p| !p.is_empty() && !t.replace("\\ ", "").contains([' ', '\t']))
}
fn is_core_import(path: &str) -> bool { path.len() > "/core/AGENTS.md".len() && path.ends_with("/core/AGENTS.md") }
fn is_fence(line: &str) -> bool { let t = line.trim_start_matches(' '); line.len() - t.len() <= 3 && (t.starts_with("```") || t.starts_with("~~~")) }

/// The imports of one rule file as they are written out: each of hashstack's and your own once.
struct Writer<'a> { s: &'a Sources<'a>, imports: Vec<String>, core: bool, personal: bool }
impl Writer<'_> {
    fn lines(&mut self, body: &str, top: bool) -> String {
        let mut out: Vec<String> = Vec::new();
        let mut fence = false;
        for line in js::lines(body) {
            if is_fence(line) { fence = !fence }
            let Some(path) = import_in(line).filter(|_| !fence) else { out.push(line.into()); continue };
            let whole = |t: &str| t.strip_suffix('\n').unwrap_or(t).to_string();
            if is_core_import(path) {
                if !std::mem::replace(&mut self.core, true) { out.push(whole(self.s.core)) }
            } else if top && format!("@{path}") == self.s.personal_import {
                if let Some(own) = self.s.personal && !std::mem::replace(&mut self.personal, true) { let own = self.lines(own, false); out.push(whole(&own)) }
            } else { self.imports.push(path.into()) }
        }
        out.join("\n")
    }
}

/// A rule file written out in full (F7), the imports left out of it, and
/// whether your personal rules are in it. Claude's file imports; the other
/// agents' files hold hashstack's block, brought up to date.
fn written_out(agent: &str, text: &str, s: &Sources) -> (String, Vec<String>, bool) {
    if agent == "claude" {
        let mut w = Writer { s, imports: vec![], core: false, personal: false };
        let text = w.lines(text, true);
        return (text, w.imports, w.personal);
    }
    match text.find(MARK_BEGIN).zip(text.find(MARK_END)).filter(|(start, end)| end >= start) {
        None => (text.into(), vec![], false),
        Some((start, end)) => {
            let own = s.personal.map_or(String::new(), |p| format!("\n{p}"));
            (format!("{}{MARK_BEGIN}\n{}{own}\n{MARK_END}{}", &text[..start], s.core, &text[end + MARK_END.len()..]), vec![], s.personal.is_some())
        }
    }
}

/// Everything a profile puts in a folder, and what it leaves out, without fetching anything.
pub fn contents_of(profile: &str, s: &Sources) -> R<Contents> {
    let mut c = Contents { profile: profile.into(), skills: vec![], copied: vec![], rules: vec![], left_out: vec![], warnings: vec![], personal: false };
    let mut left = |kind: &'static str, name: &str, reason: String| c.left_out.push(LeftOut { kind, name: name.into(), reason });
    let (apps, by_hand) = (s.include.contains(&"apps"), by_hand(s.stack));
    let mut claimed: HashMap<String, String> = HashMap::new();
    if let Some(prof) = s.stack {
        let mut bare = prof.clone();
        bare.stack.plugins = Map::new();
        let t = profile_config(&StackConfig::default(), &bare, s.manifest, &[]);
        c.warnings.extend(t.warnings);
        let r = resolve(s.manifest, &t.next.stack.categories, &Context { listed: Some(s.listed), connectors: apps.then_some(s.connectors), connected: if apps { &prof.stack.connected } else { &[] }, ..Default::default() });
        c.warnings.extend(r.ignored);
        c.warnings.extend(r.warnings.iter().filter(|w| w.kind == "conflict").map(|w| format!("{}: {}", w.refs.join(" + "), w.why)));
        for d in r.desired {
            let folder = folder_of(&d.name);
            if by_hand.contains(&slot_key(None, &d.name).id()) { left("skill", &d.r, "disabled by hand in this profile".into()) }
            else if let Some(other) = claimed.get(&folder) { left("skill", &d.r, format!("uses the same folder as {other}")) }
            else {
                claimed.insert(folder.clone(), d.r.clone());
                c.skills.push(FolderSkill { r: d.r, name: d.name, folder, repo: d.repo, commit: d.pin });
            }
        }
        for (_, source) in &r.manual { left("manual", source, "set up by hand, so hashstack can't install it".into()) }
        let sources = all_sources(s.manifest, s.connectors);
        let mut seen: Vec<&str> = Vec::new();
        for k in &c.skills {
            let id = split_ref(&k.r).0;
            if seen.contains(&id) { continue }
            seen.push(id);
            for q in sources.get(id).map_or(&[][..], |x| x.requires()) { left("program", &q.label, format!("{id} needs it on the computer that runs the skill")) }
        }
        for id in &prof.stack.connected {
            if !apps { left("connector", id, "connected apps aren't included".into()) }
            else if s.connectors.get(id).is_some_and(|c| c.source.skills().is_none()) { left("connector", id, "it has no skills to install".into()) }
        }
    }
    if s.include.contains(&"own") {
        for o in own_in(s.stack, (s.own)()?) {
            if o.off { left("skill", &o.found.name, "disabled on this computer now".into()); continue }
            match copy_of_skill(&o.found, &mut claimed) { Ok(k) => c.copied.push(k), Err(why) => left("skill", &o.found.name, why) }
        }
    }
    for (id, on) in s.stack.iter().flat_map(|p| p.stack.plugins.iter()) {
        if !*on { continue }
        if !s.include.contains(&"plugins") { left("plugin", id, "Claude plugins aren't included".into()); continue }
        let Some(has) = (s.plugins)().into_iter().find(|p| p.id == *id) else { left("plugin", id, "it isn't installed on this computer".into()); continue };
        left("plugin", id, "only its skills are included, not its hooks, commands, agents or servers".into());
        let mut skills = plugin_skills(&has);
        skills.sort_by(|a, b| js::order(&a.skill, &b.skill));
        for k in skills {
            if by_hand.contains(&Key::plugin_skill(id, &k.skill).id()) { continue }
            let description = frontmatter(&fs::read(&join!(k.path, "SKILL.md"))?).description.unwrap_or_default();
            match copy_of_skill(&Found { name: k.skill.clone(), from: id.clone(), path: k.path, description }, &mut claimed) { Ok(k) => c.copied.push(k), Err(why) => left("plugin", &format!("{id}: {}", k.skill), why) }
        }
    }
    for (agent, rel) in RULE_FILES {
        let kept = join!(s.dir, rel);
        if s.agent.is_some_and(|a| a != agent) || !fs::exists(&kept) { continue }
        let (text, imports, personal) = written_out(agent, &fs::read(&kept)?, s);
        c.personal |= personal;
        let file = basename(rel);
        for path in imports { left("import", &path, format!("{file} imports it, and it is outside this folder")) }
        c.rules.push(Rule { agent, file: if s.agent.is_some() { file } else { format!("rules/{file}") }, text });
    }
    Ok(c)
}

// ---------------------------------------------------------------- what is there now
struct Pointer { current: String, manifest_sha256: String }

/// hashstack.json, or None when there is none. Anyone else's is refused, never replaced.
fn read_pointer(path: &str) -> R<Option<Pointer>> {
    let p = join!(path, POINTER);
    if !fs::lexists(&p) { return Ok(None) }
    let j = if fs::lstat(&p)?.is_file() { parse_json(&fs::read(&p)?, &p)? } else { Json::Null };
    let text = |k: &str| j.get(k).and_then(Json::as_str);
    if text("madeBy") != Some("hashstack") { bail!("{p} isn't hashstack's, so this folder is left alone") }
    if j.get("layout").is_some() { bail!("{path} {OTHER_LAYOUT}") }
    let previous = j.get("previous").is_some_and(|v| *v == Json::Null || v.as_str().is_some_and(pat::backup_id));
    match (text("current").filter(|id| pat::backup_id(id)), text("manifestSha256")) {
        (Some(current), Some(sha)) if previous && j.get("formatVersion").is_some_and(|v| v.is(FORMAT as f64)) => Ok(Some(Pointer { current: current.into(), manifest_sha256: sha.into() })),
        _ => bail!("{p}: not in a format this hashstack knows"),
    }
}

/// What is in versions/, every name hashstack's own; anything else there stops the command.
fn read_versions(path: &str) -> R<Vec<String>> {
    let p = join!(path, VERSIONS);
    if !fs::lexists(&p) { return Ok(vec![]) }
    if !fs::is_real_dir(&p) { bail!("{p} isn't a folder hashstack made, so this folder is left alone") }
    let names = fs::read_dir(&p)?;
    if let Some(other) = names.iter().find(|n| !pat::backup_id(n.strip_suffix(".part").unwrap_or(n))) { bail!("{p} holds {other}, which isn't hashstack's, so this folder is left alone") }
    Ok(names)
}

/// Every file under `dir`, sorted by path; a link or anything else that isn't a file is an error.
/// The execute bit isn't read: some drives give it to every file.
pub fn files_in(dir: &str) -> R<Vec<(String, Obj)>> {
    fn walk(at: &str, rel: &str, out: &mut Vec<(String, Obj)>) -> R<()> {
        for name in fs::read_dir(at)? {
            let (p, r) = (join!(at, name), if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") });
            let st = fs::lstat(&p)?;
            if st.is_dir() { walk(&p, &r, out)? }
            else if st.is_file() {
                let bytes = fs::read_bytes(&p)?;
                let entry = obj! { "path" => &r, "sha256" => sha256(&bytes), "bytes" => bytes.len() };
                out.push((r, entry));
            } else { bail!("{p} is a link or something else that isn't a plain file") }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(dir, "", &mut out)?;
    out.sort_by(|a, b| js::order(&a.0, &b.0));
    Ok(out)
}
/// `files` as the manifest lists them; `more` adds what only the writer knows.
fn entries(files: Vec<(String, Obj)>, more: impl Fn(&str, Obj) -> Obj) -> Json { Json::Arr(files.into_iter().filter(|(p, _)| p != MANIFEST).map(|(p, e)| more(&p, e).into()).collect()) }

/// How a folder stands against `want`: `upToDate`, `changed`, `damaged` or
/// `notWritten`. Reads and hashes every file of its current version.
pub fn state_of(path: &str, want: &Contents) -> R<&'static str> {
    let p = read_pointer(path)?;
    read_versions(path)?;
    let Some(p) = p else { return Ok("notWritten") };
    let dir = join!(path, VERSIONS, p.current);
    let have = || -> Option<String> {
        let raw = fs::read_bytes(&join!(dir, MANIFEST)).ok()?;
        if sha256(&raw) != p.manifest_sha256 { return None }
        let m = crate::json::parse(&fs::text_of(raw))?;
        let files = files_in(&dir).ok()?;
        let hash = |file: &str| files.iter().find(|(p, _)| p == file).and_then(|(_, e)| e.get("sha256").cloned());
        let rules = m.get("rules")?.as_arr()?.iter().map(|r| Some(r.as_obj()?.clone().with("sha256", hash(r.get("file")?.as_str()?)).into())).collect::<Option<Vec<Json>>>()?;
        let essence = obj! { "profile" => m.get("profile")?, "skills" => m.get("skills")?, "leftOut" => m.get("leftOut")?, "rules" => rules }.maybe("copiedSkills", m.get("copiedSkills").cloned());
        let listed = Json::Arr(m.get("files")?.as_arr()?.iter().map(|f| Some(obj! { "path" => f.get("path")?, "sha256" => f.get("sha256")?, "bytes" => f.get("bytes")? }.into())).collect::<Option<_>>()?);
        (canonical(&entries(files, |_, e| e)) == canonical(&listed)).then(|| canonical(&essence.into()))
    };
    Ok(match have() { None => "damaged", Some(h) if h == want.essence() => "upToDate", Some(_) => "changed" })
}

/// Whether the folder holds things hashstack didn't put there.
pub fn holds_others(path: &str) -> R<bool> { Ok(fs::exists(path) && fs::read_dir(path)?.iter().any(|n| n != POINTER && n != VERSIONS)) }

// ---------------------------------------------------------------- writing
pub struct Batch { pub repo: String, pub commit: String, pub skills: Vec<FolderSkill> }
/// One download per repo and commit, in the order the profile picks them.
pub fn batches(skills: &[FolderSkill]) -> Vec<Batch> {
    let mut out: Vec<Batch> = Vec::new();
    for s in skills {
        match out.iter_mut().find(|b| b.repo == s.repo && b.commit == s.commit) {
            Some(b) => b.skills.push(s.clone()),
            None => out.push(Batch { repo: s.repo.clone(), commit: s.commit.clone(), skills: vec![s.clone()] }),
        }
    }
    out
}

/// The environment for installing into the throwaway home `scratch`. Every
/// variable that names an agent's folder goes, or the skills CLI would write to
/// the real one. npm's cache and gh's sign-in stay where they are.
fn scratch_env(env: &Env, home: &str, scratch: &str) -> Env {
    let mut out = env.clone().only(|k| { let k = k.to_uppercase(); !(k.starts_with("XDG_") || k.ends_with("_HOME") || k.ends_with("_CONFIG_DIR")) }).with("HOME", scratch).with("USERPROFILE", scratch);
    let gh = env.some("GH_CONFIG_DIR").map(String::from).or_else(|| (!WIN).then(|| join!(env.some("XDG_CONFIG_HOME").map_or_else(|| join!(home, ".config"), String::from), "gh")));
    if let Some(gh) = gh { out = out.with("GH_CONFIG_DIR", gh) }
    if !WIN && env.some("npm_config_cache").is_none() { out = out.with("npm_config_cache", join!(home, ".npm")) }
    out
}

pub fn mkdir(p: &str) -> R<()> { fs::mkdirs_private(p)?; fs::chmod(p, 0o700) }
pub fn write_file(p: &str, bytes: &[u8], executable: bool) -> R<()> { let mode = if executable { 0o700 } else { 0o600 }; fs::write_bytes(p, bytes, mode)?; fs::chmod(p, mode) }
/// Copies plain files and folders only, private to this user; the owner's execute bit stays, and `ran` gets each file that has it.
fn copy_tree(from: &str, to: &str, ran: &mut HashSet<String>) -> R<()> {
    let st = fs::lstat(from)?;
    if st.is_dir() {
        mkdir(to)?;
        for n in fs::read_dir(from)? { copy_tree(&join!(from, n), &join!(to, n), ran)? }
        return Ok(());
    }
    if !st.is_file() { bail!("{from} is a link or something else that isn't a plain file; not copying it") }
    let executable = fs::mode(from).is_some_and(|m| m & 0o100 != 0);
    if executable { ran.insert(to.into()); }
    write_file(to, &fs::read_bytes(from)?, executable)
}
/// Removes a folder only if nothing is in it.
pub fn drop_empty(dir: &str) { let _ = std::fs::remove_dir(dir); }

struct Scratch(String);
impl Drop for Scratch { fn drop(&mut self) { let _ = fs::rm_force(&self.0); } }
/// A new folder of our own under the system's temporary one.
fn scratch() -> R<Scratch> {
    let base = std::env::temp_dir().to_string_lossy().into_owned();
    for n in 0..100 {
        let p = join!(base, format!("hashstack-folder-{}-{}-{n}", std::process::id(), js::now_ms()));
        if fs::mkdir_new(&p)? { return Ok(Scratch(p)) }
    }
    bail!("couldn't make a temporary folder in {base}")
}

/// Puts every skill of `want` in `<to>/skills/`: the pinned ones through an
/// install in a throwaway home, the others copied from this computer.
/// Returns the full paths of the files meant to be executable.
pub fn fetch_skills(home: &str, to: &str, want: &Contents, env: &Env, stream: bool, on_batch: &dyn Fn(&Batch)) -> R<HashSet<String>> {
    let skills = &want.skills;
    if !want.skill_folders().is_empty() { mkdir(&join!(to, "skills"))? }
    let mut executable: HashSet<String> = write_copies(to, &want.copied)?.into_iter().collect();
    if skills.is_empty() { return Ok(executable) }
    let scratch = scratch()?;
    // One agent, so the skills CLI doesn't link into every agent it knows.
    mkdir(&join!(scratch.0, ".claude"))?;
    let inside = scratch_env(env, home, &scratch.0);
    for b in batches(skills) {
        on_batch(&b);
        let names: Vec<String> = b.skills.iter().map(|s| s.name.clone()).collect();
        let landed = install(&scratch.0, &InstallSpec { repo: &b.repo, pin: &b.commit, names: &names, scope: &Scope::Global }, &inside, stream)?;
        for (s, l) in b.skills.iter().zip(&landed) { copy_tree(&join!(skills_root(&scratch.0, &Scope::Global), l.dir), &join!(to, "skills", s.folder), &mut executable)? }
    }
    Ok(executable)
}

/// Writes `want` as a new version, then makes it the current one. Until that
/// last rename the folder still names the version it had, whatever fails.
pub fn write_folder(home: &str, path: &str, want: &Contents, env: &Env, stream: bool, on_batch: &dyn Fn(&Batch)) -> R<()> {
    let was = read_pointer(path)?.map(|p| p.current);
    let versions = join!(path, VERSIONS);
    read_versions(path)?;
    let made: Vec<&str> = [path, versions.as_str()].into_iter().filter(|d| !fs::exists(d)).collect();
    let mut part = None;
    let done = write_version(home, path, want, env, stream, on_batch, was.as_deref(), &made, &mut part);
    if done.is_err() {
        if let Some(p) = part { let _ = fs::rm_force(&p); }
        for d in made.iter().rev() { drop_empty(d) }
    }
    done
}

#[allow(clippy::too_many_arguments)]
fn write_version(home: &str, path: &str, want: &Contents, env: &Env, stream: bool, on_batch: &dyn Fn(&Batch), was: Option<&str>, made: &[&str], part: &mut Option<String>) -> R<()> {
    let versions = join!(path, VERSIONS);
    for d in made { mkdir(d)? }
    let id = stamp_id(&versions, "");
    let at = join!(versions, format!("{id}.part"));
    *part = Some(at.clone());
    mkdir(&at)?;
    let executable = fetch_skills(home, &at, want, env, stream, on_batch)?;
    if !want.rules.is_empty() { mkdir(&join!(at, "rules"))? }
    for r in &want.rules { write_file(&join!(at, r.file), r.text.as_bytes(), false)? }
    let manifest = format!("{}\n", Json::from(obj! { "formatVersion" => FORMAT, "id" => &id, "created" => js::now(), "profile" => &want.profile, "skills" => want.skills_json() }
        .maybe("copiedSkills", want.copied_json())
        .with("rules", arr(&want.rules, |r| obj! { "agent" => r.agent, "file" => &r.file }.into())).with("leftOut", want.left_out_json())
        .with("files", entries(files_in(&at)?, |p, e| e.with("executable", executable.contains(&join!(at, p)))))).pretty());
    write_file(&join!(at, MANIFEST), manifest.as_bytes(), false)?;
    fs::rename(&at, &join!(versions, id))?;
    // Beside the versions, where a leftover from a crash is cleared next time.
    let pointer = obj! { "formatVersion" => FORMAT, "madeBy" => "hashstack", "current" => &id, "previous" => was, "manifestSha256" => sha256(manifest.as_bytes()) };
    write_file(&at, format!("{}\n", Json::from(pointer).pretty()).as_bytes(), false)?;
    fs::rename(&at, &join!(path, POINTER))?;
    *part = None;
    for n in read_versions(path)? { if n != id && Some(n.as_str()) != was { fs::rm_force(&join!(versions, n))? } }
    Ok(())
}

/// Takes out what hashstack put in a folder. The folder and everything else in it stay.
pub fn clear_folder(path: &str) -> R<()> {
    if !fs::exists(path) { return Ok(()) }
    let (p, names) = (read_pointer(path)?, read_versions(path)?);
    if p.is_some() { fs::rm(&join!(path, POINTER))? }
    for n in names { fs::rm_force(&join!(path, VERSIONS, n))? }
    drop_empty(&join!(path, VERSIONS));
    Ok(())
}
/// Refuses a folder hashstack can't write in or clear, before anything is asked.
pub fn check_ours(path: &str) -> R<()> { read_pointer(path)?; read_versions(path).map(drop) }
